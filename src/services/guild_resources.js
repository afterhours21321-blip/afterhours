const { ChannelType, PermissionFlagsBits: P } = require("discord.js");

function normalized_name(name) {
  return String(name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
function matching_channels(guild, types, names) {
  return [...guild.channels.cache.values()].filter(
    ch => types.includes(ch.type) && names.includes(normalized_name(ch.name))
  );
}
function unique_channel(guild, types, names) {
  const candidates = matching_channels(guild, types, names);
  return candidates.length === 1 ? candidates[0] : null;
}
const voice_names = ["join to create", "join to create voice", "buat lounge"];
const announcement_names = ["announcement", "announcements", "pengumuman"];
const private_category_name = "Afterhours · Private tickets";
function hub_for(guild, cfg) {
  if (cfg.lounge_disabled) return null;
  if (cfg.lounge_hub_id) return guild.channels.cache.get(cfg.lounge_hub_id) ?? null;
  const hub = unique_channel(guild, [ChannelType.GuildVoice], voice_names);
  return hub && !guild.client.store.get_lounge(hub.id) ? hub : null;
}
function missing_permissions(channel, bot, bits) {
  const effective = bot && channel?.permissionsFor(bot);
  return Object.entries(P)
    .filter(([, bit]) => bits.includes(bit) && !effective?.has(bit))
    .map(([name]) => name);
}
async function resolve_resource(manager, id, missing_code) {
  if (!id) return null;
  const cached = manager.cache.get(id);
  if (cached) return cached;
  try {
    return (await manager.fetch(id)) ?? null;
  } catch (error) {
    if (Number(error.code) === missing_code) return null;
    throw error;
  }
}
function voice_occupants(channel) {
  const states = channel.guild?.voiceStates?.cache;
  if (!states) return channel.members.filter(member => !member.user.bot).size;
  let count = 0;
  const bot_id = channel.guild.members.me?.id ?? channel.client?.user?.id;
  for (const state of states.values())
    if (state.channelId === channel.id && state.id !== bot_id && !state.member?.user.bot) count++;
  return count;
}
module.exports = {
  normalized_name,
  matching_channels,
  unique_channel,
  voice_names,
  announcement_names,
  private_category_name,
  hub_for,
  missing_permissions,
  resolve_resource,
  voice_occupants
};
