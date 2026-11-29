const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");

function page_controls(prefix, page, more, t) {
  const button = (target, label, disabled) =>
    new ButtonBuilder()
      .setCustomId(`${prefix}:${target}`)
      .setLabel(label)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled);
  return [
    new ActionRowBuilder().addComponents(
      button(Math.max(1, page - 1), t("Previous", "Sebelumnya"), page <= 1),
      button(page, t("Refresh", "Perbarui"), false).setCustomId(`${prefix}:${page}:refresh`),
      button(page + 1, t("Next", "Berikutnya"), !more)
    )
  ];
}

module.exports = { page_controls };
