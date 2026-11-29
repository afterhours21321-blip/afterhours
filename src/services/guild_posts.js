const { createHash } = require("node:crypto");
const { PermissionFlagsBits: P } = require("discord.js");

const writing = new Map();
async function publish(guild, channel, kind, payload, matches, once, edit_existing) {
  const store = guild.client.store,
    previous = store.get_post(guild.id, kind);
  if (once && previous) return previous;
  if (!channel.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])) {
    throw new Error("ViewChannel, SendMessages, EmbedLinks and ReadMessageHistory are required to maintain this post");
  }
  const mine = m => m.author?.id === guild.client.user.id && matches(m);
  let message;
  if (previous?.channel === channel.id) {
    try {
      message = await channel.messages.fetch(previous.message);
    } catch (e) {
      if (Number(e.code) !== 10008) throw e;
    }
  }
  if (!message || !mine(message)) {
    message = (await channel.messages.fetch({ limit: 50, cache: false })).find(mine);
  }
  if (!message) {
    const nonce = createHash("sha256").update(`${guild.id}:${channel.id}:${kind}`).digest("hex").slice(0, 24);
    message = await channel.send({ ...payload, allowedMentions: { parse: [] }, nonce, enforceNonce: true });
  } else if ((!once || edit_existing?.(message)) && !message.webhookId) {
    await message.edit({ ...payload, allowedMentions: { parse: [] } });
  }
  store.save_post(guild.id, kind, channel.id, message.id);
  return { channel: channel.id, message: message.id };
}
function guild_post(guild, channel, kind, payload, matches, once = false, edit_existing) {
  const key = `${guild.id}:${kind}`;
  if (!writing.has(key))
    writing.set(
      key,
      publish(guild, channel, kind, payload, matches, once, edit_existing).finally(() => writing.delete(key))
    );
  return writing.get(key);
}
module.exports = { guild_post };
