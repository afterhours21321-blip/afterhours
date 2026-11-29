const {
  ChannelType: channel_type,
  PermissionFlagsBits: permissions,
  SlashCommandBuilder: slash_command_builder
} = require("discord.js");
const { get_poll_permission_error } = require("../../services/polls");
const { reply_private } = require("../../services/replies");
const { create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");

const { extend_command } = require("../../services/command_tools");
const calendar = extend_command({
  data: new slash_command_builder()
    .setName("community")
    .setDescription("See server info or configure community features")
    .addSubcommand(command => command.setName("info").setDescription("See a snapshot of this server"))
    .addSubcommand(command => command
      .setName("set_suggestions").setDescription("Set where /suggest posts for community voting (Manage Server)")
      .addChannelOption(option => option
        .setName("channel").setDescription("Text channel for community suggestions")
        .addChannelTypes(channel_type.GuildText).setRequired(true)))
    .addSubcommand(command => command
      .setName("disable_suggestions").setDescription("Turn off new suggestions (Manage Server)")),

  async execute(interaction) {
    const action = interaction.options.getSubcommand();
    const { guild, client } = interaction;
    const t = get_translator(interaction);

    if (action === "info") {
      const channels = guild.channels.cache.filter(channel => !channel.isThread());
      const embed = create_themed_embed(client, t("Community", "Komunitas"), "mint")
        .setTitle(guild.name)
        .setDescription(t("Your corner of Afterhours. Check the calendar for the next hangout.", "Ruang Afterhours-mu. Lihat kalender untuk acara berikutnya."))
        .addFields(
          { name: t("Members", "Anggota"), value: guild.memberCount.toLocaleString(t("en", "id-ID")), inline: true },
          { name: t("Channels", "Kanal"), value: channels.size.toLocaleString(t("en", "id-ID")), inline: true },
          { name: t("Created", "Dibuat"), value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:D>`, inline: true }
        ).setFooter({ text: `${client.store.get_settings(guild.id).timezone}   ·   /events   ·   /community milestones` });

      const icon = guild.iconURL();
      if (icon) embed.setThumbnail(icon);
      return interaction.reply({ embeds: [embed] });
    }

    if (!interaction.memberPermissions?.has(permissions.ManageGuild)) {
      return reply_private(interaction, t("You need the Manage Server permission to change this setting.", "Kamu perlu izin Kelola Server untuk mengubah pengaturan ini."));
    }

    if (action === "disable_suggestions") {
      client.store.set_suggestions_channel(guild.id, null);
      return reply_private(interaction, t("Suggestions are now off. Existing votes are unaffected.", "Saran dinonaktifkan. Pemungutan suara yang ada tidak terpengaruh."));
    }

    const channel = interaction.options.getChannel("channel", true);
    const error = get_poll_permission_error(channel, channel.permissionsFor(client.user), t);
    if (error) return reply_private(interaction, error);

    client.store.set_suggestions_channel(guild.id, channel.id);
    return reply_private(interaction, t(`Suggestions will be posted in ${channel}.`, `Saran akan dikirim ke ${channel}.`));
  }
}, require("../../features/community"));

module.exports = extend_command(calendar, require("../../features/idea_board"));
