const {
  ActionRowBuilder: action_row_builder,
  ButtonBuilder: button_builder,
  ButtonStyle: button_style,
  SlashCommandBuilder: slash_command_builder
} = require("discord.js");
const { create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder().setName("avatar").setDescription("See a member's profile picture at full size")
    .addUserOption(option => option.setName("member").setDescription("Member to look up (default: you)")),

  async execute(interaction) {
    const t = get_translator(interaction);
    const user = interaction.options.getUser("member") ?? interaction.user;
    const member = interaction.guild.members.cache.get(user.id);
    const avatar = member?.displayAvatarURL({ size: 1024 }) ?? user.displayAvatarURL({ size: 1024 });
    const embed = create_themed_embed(interaction.client, t("Social", "Sosial"), "rose")
      .setTitle(`${member?.displayName ?? user.displayName} · ${t("Avatar", "Foto profil")}`)
      .setImage(avatar);
    const accent = interaction.client.store.profile(interaction.guildId, user.id).accent;
    if (accent) embed.setColor(accent);
    const link = new button_builder().setStyle(button_style.Link).setLabel(t("Open full size", "Buka ukuran penuh")).setURL(avatar);

    return interaction.reply({ embeds: [embed], components: [new action_row_builder().addComponents(link)] });
  }
};
