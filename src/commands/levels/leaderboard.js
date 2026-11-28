const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { get_level_progress } = require("../../services/levels");
const { reply_private } = require("../../services/replies");
const { create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder()
    .setName("leaderboard")
    .setDescription("Explore the community leaderboards")
    .addSubcommand(sub=>sub.setName("xp").setDescription("Top ten members by XP"))
    .addSubcommand(sub=>sub.setName("rep").setDescription("Top ten members by reputation")),

  async execute(interaction) {
    const t = get_translator(interaction);
    if (interaction.options.getSubcommand() === "rep") {
      const s = interaction.client.store, g = interaction.guildId;
      if (!s.get_settings(g).rep_board) return reply_private(interaction,t("Staff have disabled this leaderboard.","Staf menonaktifkan peringkat ini."));
      const entries = s.rep_board(g).map((r,n)=>`**${n+1}.**  <@${r.user_id}>  ·  ${r.reputation} REP`);
      return interaction.reply({embeds:[create_themed_embed(interaction.client,t("Recognition","Apresiasi"),"rose").setTitle(t("Reputation leaderboard","Papan peringkat reputasi"))
        .setDescription(entries.join("\n") || t("No reputation awarded yet.","Belum ada reputasi yang diberikan."))],allowedMentions:{parse:[]}});
    }
    const members = interaction.client.store.get_leaderboard(interaction.guildId);
    if (!members.length) return reply_private(interaction, t("No one has earned XP here yet. Start chatting!", "Belum ada anggota yang mendapatkan XP. Ayo mulai mengobrol!"));

    const entries = members.map(({ user_id, xp }, index) => {
      const { level } = get_level_progress(xp);
      const place = ["🥇", "🥈", "🥉"][index] ?? `**${index + 1}.**`;
      return `${place} <@${user_id}> · Level ${level} · ${xp.toLocaleString(t("en", "id-ID"))} XP`;
    });

    const embed = create_themed_embed(interaction.client, t("Levels", "Level"), "gold")
      .setTitle(t("Server leaderboard", "Papan peringkat server"))
      .setDescription(entries.join("\n"));

    return interaction.reply({ embeds: [embed] });
  }
};
