const { PermissionFlagsBits: P, OverwriteType } = require("discord.js");
const { get_translator } = require("./i18n");
const { reply_private } = require("./replies");
const { private_flags } = require("./command_tools");

function plan_lock(channel, room, restore) {
  const entries = new Map(
    [...channel.permissionOverwrites.cache.values()].map(o => [
      o.id,
      { id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield }
    ])
  );
  const changes = [];
  const state = e => ((e?.allow ?? 0n) & P.Connect ? 1 : (e?.deny ?? 0n) & P.Connect ? -1 : 0);
  function set(id, type, value) {
    const e = entries.get(id) ?? { id, type, allow: 0n, deny: 0n };
    e.allow = (e.allow & ~P.Connect) | (value === 1 ? P.Connect : 0n);
    e.deny = (e.deny & ~P.Connect) | (value === -1 ? P.Connect : 0n);
    if (e.allow || e.deny) entries.set(id, e);
    else entries.delete(id);
  }
  if (restore) {
    for (const [id, type, before, locked] of JSON.parse(room.lock_state)) {
      const e = entries.get(id);
      if (state(e) === locked && (type !== OverwriteType.Role || channel.guild.roles.cache.has(id))) set(id, type, before);
    }
  } else {
    function change(id, type, after) {
      const before = state(entries.get(id));
      if (before !== after) {
        changes.push([id, type, before, after]);
        set(id, type, after);
      }
    }
    const bot = channel.guild.members.me;
    const exceptions = new Set([room.owner_id, bot.id].filter(id => channel.permissionsFor(id)?.has(P.Connect)));
    for (const e of [...entries.values()])
      if (e.id !== room.guild_id && !exceptions.has(e.id) && state(e) === 1) change(e.id, e.type, -1);
    change(room.guild_id, OverwriteType.Role, -1);
    for (const id of exceptions) change(id, OverwriteType.Member, 1);
  }
  return { overwrites: [...entries.values()], snapshot: JSON.stringify(changes) };
}

const updating = new Set();
async function manage_access(i, action, channel, room, panel=false) {
  const t = get_translator(i),
    s = i.client.store;
  if (updating.has(channel.id))
    return reply_private(i, t("A room change is in progress.", "Perubahan kanal sedang berlangsung."));
  const handoff = action === "transfer", ownership = handoff || action === "claim";
  const next = handoff ? i.options.getUser("member", true) : i.user;
  if (handoff && (room.owner_id !== i.user.id || next.id === i.user.id || next.bot || !channel.members.has(next.id) || s.get_owned_lounge(i.guild.id, next.id)))
    return reply_private(i,t("Only the host can hand off to another listener who does not already host a room.", "Hanya pemilik dapat menyerahkan kanal kepada pendengar lain yang belum memiliki kanal."));
  if (action === "claim") {
    if (channel.members.has(room.owner_id) || s.get_owned_lounge(i.guild.id, i.user.id))
      return reply_private(
        i,
        t(
          "The host must be absent and you must not already host a lounge.",
          "Tuan rumah harus tidak ada dan kamu tidak boleh memiliki lounge lain."
        )
      );
  } else if (room.owner_id !== i.user.id && !channel.permissionsFor(i.member)?.has(P.ManageChannels)) {
    return reply_private(
      i,
      t("Only the host or staff can change room access.", "Hanya tuan rumah atau staf yang bisa mengubah akses.")
    );
  }
  if ((action === "lock" && room.lock_state) || (action === "unlock" && !room.lock_state))
    return reply_private(i, t("The room already has that access setting.", "Pengaturan akses kanal sudah sesuai."));
  updating.add(channel.id);
  try {
    if (panel) await i.deferUpdate();
    else await i.deferReply(private_flags);
    const current=s.get_lounge(channel.id);
    if (!current || current.owner_id!==room.owner_id || (i.guild.voiceStates && i.guild.voiceStates.cache.get(i.user.id)?.channelId!==channel.id))
      return reply_private(i,t("Room membership or ownership changed. Open the room again.","Anggota atau pemilik kanal berubah. Buka kembali lounge."));
    const edit_access = !ownership || room.lock_state;
    if (edit_access && !channel.permissionsFor(i.guild.members.me)?.has(P.ManageRoles)) {
      return reply_private(i, t("Afterhours needs Manage Roles in this lounge to change access.",
        "Afterhours perlu izin Kelola Peran di lounge ini untuk mengubah akses."));
    }
    if (ownership && (!channel.members.has(next.id) || channel.members.has(room.owner_id) !== handoff
      || !s.claim_lounge(channel.id, i.guild.id, room.owner_id, next.id))) {
      return reply_private(i, t("Room ownership changed; try again.", "Kepemilikan kanal berubah; coba lagi."));
    }
    if (edit_access) {
      const locking = action === "lock",
        plan = plan_lock(channel, room, !locking);
      if (locking) s.set_lounge_lock(channel.id, plan.snapshot);
      try {
        await channel.permissionOverwrites.set(plan.overwrites, `Afterhours lounge ${action}`);
      } catch (error) {
        if (locking && error.status >= 400 && error.status < 500) s.set_lounge_lock(channel.id, null);
        if (ownership) s.claim_lounge(channel.id, i.guild.id, next.id, room.owner_id);
        throw error;
      }
      if (!locking) s.set_lounge_lock(channel.id, null);
    }
    if(panel) return i.editReply({...require("./lounge").create_lounge_view(i,s.get_lounge(channel.id),channel),content:t("Room updated.","Lounge diperbarui.")});
    if (handoff) return reply_private(i,t(`<@${next.id}> now hosts the lounge. Original room access restored.`, `<@${next.id}> kini memiliki lounge. Akses awal dipulihkan.`));
    if (action === "claim") {
      return reply_private(
        i,
        t(
          "You now host this lounge. Its original access rules apply.",
          "Kamu sekarang menjadi tuan rumah. Aturan akses awal berlaku."
        )
      );
    }
    return reply_private(
      i,
      action === "lock"
        ? t("Room locked. Current listeners can stay.", "Kanal dikunci. Pendengar saat ini bisa tetap tinggal.")
        : t("Original room access restored.", "Akses awal kanal dipulihkan.")
    );
  } finally {
    updating.delete(channel.id);
  }
}
module.exports = { plan_lock, manage_access };
