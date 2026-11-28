const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_progress_bar, create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder()
    .setName("rank")
    .setDescription("Check a member's level and XP in this server")
    .addUserOption(option => option.setName("member").setDescription("Member to look up (default: you)")),

  async execute(interaction) {
    const t = get_translator(interaction);
    const locale = t("en", "id-ID");
    const user = interaction.options.getUser("member") ?? interaction.user;
    const { xp, level, position, progress_xp, needed_xp } = interaction.client.store.get_member_stats(interaction.guildId, user.id);
    const progress_bar = create_progress_bar(progress_xp, needed_xp);

    const embed = create_themed_embed(interaction.client, t("Levels", "Level"), "gold")
      .setTitle(`${user.displayName} · ${t("Rank", "Peringkat")}`)
      .setThumbnail(user.displayAvatarURL())
      .addFields(
        { name: "Level", value: String(level), inline: true },
        { name: "Total XP", value: xp.toLocaleString(locale), inline: true },
        { name: t("Server rank", "Peringkat server"), value: position ? `#${position}` : t("Unranked", "Belum ada peringkat"), inline: true },
        { name: t(`Progress to level ${level + 1}`, `Menuju level ${level + 1}`), value: `${progress_bar}  **${progress_xp.toLocaleString(locale)} / ${needed_xp.toLocaleString(locale)} XP**` }
      ).setFooter({ text: t(`${(needed_xp-progress_xp).toLocaleString(locale)} XP to the next level   ·   /leaderboard xp`,
        `${(needed_xp-progress_xp).toLocaleString(locale)} XP menuju level berikutnya   ·   /leaderboard xp`) });

    return interaction.reply({ embeds: [embed] });
  }
};
