const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");
const { card, send_card } = require("../../services/command_tools");

module.exports = {
  data: new slash_command_builder()
    .setName("rep")
    .setDescription("Give a member one reputation point (once a day per server)")
    .addUserOption(option => option
      .setName("member").setDescription("The member you want to recognize").setRequired(true)),

  async execute(interaction) {
    const t = get_translator(interaction);
    const recipient = interaction.options.getUser("member", true);
    if (recipient.id === interaction.user.id) return reply_private(interaction, t("You can't give reputation to yourself.", "Kamu tidak dapat memberi reputasi pada diri sendiri."));
    if (recipient.bot) return reply_private(interaction, t("Reputation is for people, not bots.", "Reputasi hanya untuk anggota, bukan bot."));
    if (!interaction.options.getMember("member")) return reply_private(interaction,t("Choose a current server member.","Pilih anggota server saat ini."));

    const result = interaction.client.store.give_reputation(interaction.guildId, interaction.user.id, recipient.id);
    if (result.retry_at) {
      const time = `<t:${Math.ceil(result.retry_at / 1000)}:R>`;
      return reply_private(interaction, t(`You can give reputation again ${time}.`, `Kamu dapat memberi reputasi lagi ${time}.`));
    }

    return send_card(interaction,card(interaction,t("Recognition","Apresiasi"),t("A little recognition","Sedikit apresiasi"),
      t(`<@${interaction.user.id}> gave <@${recipient.id}> a reputation point.`,`<@${interaction.user.id}> memberi satu poin reputasi kepada <@${recipient.id}>.`),"gold")
      .addFields({name:t("Reputation","Reputasi"),value:`✦  **${result.reputation}**`,inline:true}));
  }
};
