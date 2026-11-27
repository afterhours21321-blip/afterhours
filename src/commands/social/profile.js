const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder()
    .setName("profile")
    .setDescription("Show a member's Afterhours profile")
    .addUserOption(option => option.setName("member").setDescription("Member to look up (default: you)")),

  async execute(interaction) {
    const t = get_translator(interaction);
    const locale = t("en", "id-ID");
    const user = interaction.options.getUser("member") ?? interaction.user;
    const member = interaction.guild.members.cache.get(user.id) ?? interaction.options.getMember("member");
    const { level, reputation, xp, position } = interaction.client.store.get_member_stats(interaction.guildId, user.id);
    const joined_at = member?.joinedTimestamp ?? Date.parse(member?.joined_at);

    const embed = create_themed_embed(interaction.client, t("Social", "Sosial"), "rose")
      .setTitle(`${member?.displayName ?? user.displayName} · ${t("Profile", "Profil")}`)
      .setDescription(`<@${user.id}>`)
      .setThumbnail(member?.displayAvatarURL?.() ?? user.displayAvatarURL())
      .addFields(
        { name: "Level", value: String(level), inline: true },
        { name: t("Reputation", "Reputasi"), value: reputation.toLocaleString(locale), inline: true },
        { name: t("Server rank", "Peringkat server"), value: position ? `#${position} · ${xp.toLocaleString(locale)} XP` : t("Unranked", "Belum ada peringkat"), inline: true },
        { name: t("Joined this server", "Bergabung ke server"), value: joined_at ? `<t:${Math.floor(joined_at / 1000)}:D>` : "—", inline: true }
      );

    return interaction.reply({ embeds: [embed] });
  }
};
