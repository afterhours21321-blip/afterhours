const { EmbedBuilder: embed_builder } = require("discord.js");

const colors = {
  violet: 0xa78bfa,
  blue: 0x7c9dff,
  mint: 0x64d7bc,
  gold: 0xf8bf75,
  rose: 0xf0a1c4
};

function create_themed_embed(client, label, tone = "violet") {
  const icon = client?.application?.iconURL?.({ size: 64 }) ?? client?.user?.avatarURL?.({ size: 64 });
  const author = { name: `Afterhours › ${label}` };
  if (icon) author.iconURL = icon;
  return new embed_builder().setColor(colors[tone]).setAuthor(author);
}

function create_progress_bar(value, total, width = 12) {
  const ratio = Number.isFinite(value) && total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  const filled = Math.floor(ratio * width);
  return "▰".repeat(filled) + "▱".repeat(width - filled);
}

module.exports = { create_themed_embed, create_progress_bar };
