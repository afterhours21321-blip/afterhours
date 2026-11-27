const { MessageFlags: message_flags } = require("discord.js");

function reply_private(interaction, content) {
  const reply = { content, flags: message_flags.Ephemeral };

  if (interaction.replied) return interaction.followUp(reply);
  if (interaction.deferred) return interaction.editReply({ content });
  return interaction.reply(reply);
}

module.exports = { reply_private };
