const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");
const { create_lounge_view } = require("../services/lounge");
const { manage_access } = require("../services/lounge_lock");

async function room_click(i) {
  const [, user, id, action] = i.customId.split(":"),
    t = get_translator(i);
  const channel = i.guild.voiceStates.cache.get(i.user.id)?.channel,
    room = i.client.store.get_lounge(id);
  if (
    user !== i.user.id ||
    !room ||
    room.guild_id !== i.guildId ||
    channel?.id !== id ||
    !["refresh", "lock", "unlock", "claim"].includes(action)
  )
    return reply_private(
      i,
      t("Open /lounge room from your current temporary room.", "Buka /lounge room dari lounge sementaramu.")
    );
  if (action !== "refresh") return manage_access(i, action, channel, room, true);
  await i.deferUpdate();
  return i.editReply({ ...create_lounge_view(i, room, channel), content: null });
}

module.exports = { room_click };
