const { MessageFlags: message_flags } = require("discord.js");
const { get_translator } = require("./i18n");
const { get_error_code, is_connection_error, log_error } = require("./errors");
const { reply_private } = require("./replies");

const unavailable_callbacks = new Map([
  ["10062", "Discord no longer accepts this interaction"],
  ["10015", "Discord no longer accepts this reply token"],
  ["40060", "Discord says this interaction was already acknowledged"],
  ["InteractionAlreadyReplied", "This interaction was already acknowledged"]
]);

async function handle_interaction_error(interaction, label, error, now = Date.now(), preserve_menu = false) {
  const code = String(get_error_code(error));
  const acknowledged = interaction.deferred || interaction.replied;
  const age = Number.isFinite(interaction.createdTimestamp) ? Math.max(0, now - interaction.createdTimestamp) : null;
  const unavailable = unavailable_callbacks.get(code);
  if (unavailable) {
    const timing = age === null ? "" : `, ${age} ms old`;
    console.warn(`interaction ${label}: ${unavailable} (${code}${timing}). No reply retried.`);
    return;
  }

  log_error(`interaction ${label}`, error);
  if (is_connection_error(error) || (!acknowledged && age !== null && age >= 2_700)) return;

  try {
    const t = get_translator(interaction);
    const content = t("Afterhours couldn't finish that request. Try again in a moment.",
      "Afterhours nggak bisa menyelesaikan permintaan ini. Coba lagi bentar ya.");
    if (preserve_menu && acknowledged) await interaction.followUp({ content, flags: message_flags.Ephemeral });
    else await reply_private(interaction, content);
  } catch (reply_error) {
    log_error(`could not send fallback for ${label}`, reply_error);
  }
}

module.exports = { handle_interaction_error };
