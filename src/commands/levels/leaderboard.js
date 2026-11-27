const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { get_level_progress } = require("../../services/levels");
const { reply_private } = require("../../services/replies");
const { create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder()
    .setName("leaderboard")
    .setDescription("Show the top ten members by XP in this server"),

  async execute(interaction) {
    const t = get_translator(interaction);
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
