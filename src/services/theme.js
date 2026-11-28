const { EmbedBuilder: embed_builder } = require("discord.js");

const colors = {
  violet: 0xac91ff,
  blue: 0x80b7ff,
  mint: 0x59d8bc,
  gold: 0xffc477,
  rose: 0xff95b5
};
const marks = { violet: "☾", blue: "◈", mint: "✧", gold: "✦", rose: "♡" };

function create_themed_embed(client, label, tone = "violet") {
  const icon = client?.application?.iconURL?.({ size: 64 }) ?? client?.user?.avatarURL?.({ size: 64 });
  const author = { name: `${marks[tone] ?? "☾"}  AFTERHOURS  /  ${label}` };
  if (icon) author.iconURL = icon;
  return new embed_builder().setColor(colors[tone] ?? colors.violet).setAuthor(author)
    .setFooter({ text: `☾  Afterhours   ·   ${label}` });
}

function create_progress_bar(value, total, width = 12) {
  const ratio = Number.isFinite(value) && total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  const filled = Math.floor(ratio * width);
  return "▰".repeat(filled) + "▱".repeat(width - filled);
}

module.exports = { create_themed_embed, create_progress_bar };
