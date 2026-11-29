const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { randomUUID } = require("node:crypto");
const { card, private_flags, stamp } = require("./command_tools");
const { reply_private } = require("./replies");
const { get_translator } = require("./i18n");
const { log_error } = require("./errors");

const registries = new WeakMap();
const lifetime = 60000;

function discard(entries, id) {
  clearTimeout(entries.get(id)?.timer);
  entries.delete(id);
}

function registry(client, now) {
  let entries = registries.get(client);
  if (!entries) registries.set(client, (entries = new Map()));
  for (const [id, entry] of entries) {
    if (entry.expires > now) break;
    discard(entries, id);
  }
  return entries;
}

async function confirm_action(i, title, description, label, apply, now = Date.now()) {
  const t = get_translator(i);
  if (!i.deferred) await i.deferReply(private_flags);
  const entries = registry(i.client, now);
  for (const [id, entry] of entries) {
    if (entry.guild === i.guildId && entry.user === i.user.id) discard(entries, id);
  }
  if (entries.size >= 1024)
    return reply_private(
      i,
      t("Too many open confirmations. Try again in a minute.", "Konfirmasi sedang penuh. Coba lagi satu menit.")
    );
  const id = randomUUID(),
    expires = now + lifetime;
  const entry = { guild: i.guildId, channel: i.channelId, user: i.user.id, expires, apply, message: null };
  entries.set(id, entry);
  entry.timer = setTimeout(() => discard(entries, id), lifetime).unref();
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`confirm:${id}:yes`).setStyle(ButtonStyle.Danger).setLabel(label),
    new ButtonBuilder().setCustomId(`confirm:${id}:no`).setStyle(ButtonStyle.Secondary).setLabel(t("Cancel", "Batal"))
  );
  try {
    const message = await i.editReply({
      embeds: [
        card(i, t("Review action", "Tinjau tindakan"), title, description, "gold").addFields({
          name: t("Expires", "Kedaluwarsa"),
          value: stamp(expires)
        })
      ],
      components: [row],
      allowedMentions: { parse: [] }
    });
    entry.message = message.id;
    return message;
  } catch (error) {
    discard(entries, id);
    throw error;
  }
}

async function handle_confirmation(i, now = Date.now()) {
  const [, id, choice] = i.customId.split(":"),
    entries = registry(i.client, now),
    entry = entries.get(id);
  const t = get_translator(i);
  if (
    !entry ||
    !["yes", "no"].includes(choice) ||
    entry.guild !== i.guildId ||
    entry.channel !== i.channelId ||
    entry.user !== i.user.id ||
    !entry.message ||
    entry.message !== i.message?.id
  ) {
    return reply_private(
      i,
      t(
        "This confirmation is no longer available to you. Run the command again.",
        "Konfirmasi ini tidak tersedia. Jalankan perintah lagi."
      )
    );
  }
  discard(entries, id);
  await i.deferUpdate();
  let result;
  try {
    result =
      choice === "no" ? t("Cancelled. Nothing changed.", "Dibatalkan. Tidak ada perubahan.") : await entry.apply(i);
  } catch (error) {
    log_error("confirmed action", error);
    result = t(
      "The outcome was not confirmed. Check the current state or audit log before starting another action.",
      "Hasil belum terkonfirmasi. Periksa keadaan saat ini atau log audit sebelum tindakan berikutnya."
    );
  }
  const payload = typeof result === "string" ? { content: result } : result;
  return i.editReply({ content: null, embeds: [], components: [], ...payload, allowedMentions: { parse: [] } });
}

module.exports = { confirm_action, handle_confirmation };
