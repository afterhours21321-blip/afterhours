const {
  MessageFlags: message_flags,
  PermissionFlagsBits: permissions,
  SlashCommandBuilder: slash_command_builder
} = require("discord.js");
const { create_poll, get_poll_permission_error } = require("../../services/polls");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder()
    .setName("suggest")
    .setDescription("Post an idea for the community to vote on")
    .addStringOption(option => option
      .setName("idea").setDescription("What should the server try?").setMaxLength(1000).setRequired(true))
    .addStringOption(o=>o.setName("category").setDescription("Board category").addChoices(...["general","music","events","games"].map(value=>({name:value,value})))),

  async execute(interaction) {
    const { client, guild, user } = interaction;
    const t = get_translator(interaction);
    const idea = interaction.options.getString("idea", true).trim();
    if (!idea) return reply_private(interaction, t("Enter an idea to suggest.", "Masukkan ide yang ingin disarankan."));

    const channel_id = client.store.get_suggestions_channel(guild.id);
    const channel = channel_id ? guild.channels.cache.get(channel_id) : null;
    if (!channel) {
      return reply_private(interaction, t("Suggestions aren't set up. Ask a moderator to use `/community set_suggestions`.",
        "Saran belum diatur. Minta moderator menggunakan `/community set_suggestions`."));
    }
    if (!channel.permissionsFor(user)?.has([permissions.ViewChannel, permissions.SendMessages]) || interaction.member?.communicationDisabledUntilTimestamp > Date.now()) {
      return reply_private(interaction, t("You need access to the suggestions channel to post an idea.", "Kamu perlu akses ke kanal saran untuk mengirim ide."));
    }

    const error = get_poll_permission_error(channel, channel.permissionsFor(client.user), t);
    if (error) return reply_private(interaction, error);

    const retry = client.store.take_cooldown(guild.id,user.id,"suggestion",60000);
    if (retry) return reply_private(interaction,t("Give the board a minute before posting another idea.", "Tunggu satu menit sebelum mengirim ide berikutnya."));
    await interaction.deferReply({ flags: message_flags.Ephemeral });
    const message = await channel.send({
      content: `${t(`**Suggestion from <@${user.id}>**`, `**Saran dari <@${user.id}>**`)}\n\n${idea}`,
      flags: message_flags.SuppressEmbeds,
      allowedMentions: {parse: []}, nonce: interaction.id, enforceNonce: true,
      poll: create_poll(t("Should we try this suggestion?", "Apakah kita perlu mencoba saran ini?"),
        t(["Yes", "No", "Needs discussion"], ["Ya", "Tidak", "Perlu dibahas"]), 48)
    });
    client.store.add_idea(guild.id,channel.id,message.id,Date.now(),interaction.options.getString("category") || "general");
    client.store.increment_count?.(guild.id,"polls");
    return interaction.editReply(t(`Suggestion posted: ${message.url}`, `Saran dikirim: ${message.url}`));
  }
};
