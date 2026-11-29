const {
  ActionRowBuilder: action_row_builder, ButtonBuilder: button_builder, ButtonStyle: button_style,
  ChannelType: channel_type, PermissionFlagsBits: permissions
} = require("discord.js");
const { get_translator } = require("./i18n");
const { create_themed_embed } = require("./theme");
const { get_error_code, log_error } = require("./errors");
const { notify_event } = require("./event_notifier");
const { hub_for, missing_permissions, resolve_resource } = require("./guild_resources");

const active_joins = new Set();
const pending_cleanups = new Set();
const cleanup_delay_ms = 8_000;
const last_failures = new Map();
const deleting_rooms = new Map();

function hub_problem(guild, hub, t = get_translator(guild), needs_room = true) {
  if (hub?.type !== channel_type.GuildVoice) return t("Select a permanent voice channel with `/lounge setup`.","Pilih kanal suara permanen dengan `/lounge setup`.");
  const bot = guild.members.me;
  const missing = missing_permissions(hub, bot, [permissions.ViewChannel, permissions.Connect, permissions.MoveMembers]);
  if (missing.length) return `${t("Missing in the hub", "Izin kurang di hub")}: ${missing.join(", ")}`;
  if (!needs_room) return null;
  const target = hub.parent || hub;
  const management = missing_permissions(target, bot, [permissions.ManageChannels]);
  if (management.length) return t("Afterhours needs Manage Channels where new rooms are created.","Afterhours perlu Kelola Kanal di tempat lounge dibuat.");
  if (hub.parent?.children?.cache?.size >= 50) return t("The voice category is full (50 channels). Free a slot or move the hub.","Kategori suara penuh (50 kanal). Kosongkan satu slot atau pindahkan hub.");
  return null;
}

function can_use_hub(guild, hub) {
  return !hub_problem(guild, hub);
}

function has_listeners(channel) {
  return channel.members.size > 0 || [...(channel.guild?.voiceStates?.cache?.values() ?? [])].some(state => state.channelId === channel.id);
}

async function cleanup_empty_lounge(guild, channel_id) {
  const { client } = guild;
  const room = client.store.get_lounge(channel_id);
  const channel = guild.channels.cache.get(channel_id);
  if (guild.available === false || !room || room.guild_id !== guild.id || channel?.type !== channel_type.GuildVoice || !channel.deletable || has_listeners(channel)
    || active_joins.has(`${guild.id}:${room.owner_id}`)) return false;

  if (deleting_rooms.has(channel_id)) return false;
  const deletion = (async () => {
    try { await channel.delete("Afterhours temporary voice lounge emptied"); }
    catch (error) { if (Number(get_error_code(error)) !== 10003) throw error; }
    client.store.remove_lounge(channel_id, guild.id);
  })();
  deleting_rooms.set(channel_id, deletion);
  try { await deletion; } finally { deleting_rooms.delete(channel_id); }
  const t = get_translator(guild);
  void notify_event(client, guild.id, t(`**Temporary lounge cleaned up** · \`${channel_id}\``, `**Lounge sementara dibersihkan** · \`${channel_id}\``));
  return true;
}

function schedule_lounge_cleanup(guild, channel_id) {
  const channel = guild.channels.cache.get(channel_id);
  if (!guild.client.store.get_lounge(channel_id) || channel?.type !== channel_type.GuildVoice
    || has_listeners(channel) || pending_cleanups.has(channel_id)) return;

  pending_cleanups.add(channel_id);
  setTimeout(() => {
    if (guild.client.runtime?.stopping) return pending_cleanups.delete(channel_id);
    void cleanup_empty_lounge(guild, channel_id).catch(error => log_error("could not clean up a temporary lounge", error))
      .finally(() => pending_cleanups.delete(channel_id));
  }, cleanup_delay_ms).unref();
}

async function recover_lounges(guild) {
  const { store } = guild.client;
  const cfg = store.get_settings(guild.id);
  if (!cfg.lounge_disabled && cfg.lounge_hub_id && !guild.channels.cache.has(cfg.lounge_hub_id)) {
    const saved = await resolve_resource(guild.channels, cfg.lounge_hub_id, 10003);
    if (!saved && store.get_settings(guild.id).lounge_hub_id === cfg.lounge_hub_id) store.set_settings(guild.id,{lounge_hub_id:null});
  }
  for (const room of store.list_lounges(guild.id)) {
    try {
      const ch = await resolve_resource(guild.channels, room.channel_id, 10003);
      if (!ch) store.remove_lounge(room.channel_id, guild.id);
      else schedule_lounge_cleanup(guild, ch.id);
    } catch (e) { log_error("recovering a temporary room",e); }
  }
  const hub = hub_for(guild, store.get_settings(guild.id));
  if (hub) for (const state of guild.voiceStates.cache.values()) {
    if (state.channelId === hub.id) await enter_lounge_hub(state, hub);
  }
}
function schedule_existing_lounges(client) {
  for (const guild of client.guilds.cache.values()) if (guild.available) {
    void recover_lounges(guild).catch(e => log_error("lounge recovery", e));
  }
}

async function enter_lounge_hub(state, hub) {
  const { client, guild } = state;
  const id = state.id ?? state.member?.id;
  if (!id || id === client.user?.id || state.member?.user.bot) return;
  const key = `${guild.id}:${id}`;
  if (active_joins.has(key)) return;

  const store = client.store;
  active_joins.add(key);
  let channel;
  try {
    const member = state.member ?? await resolve_resource(guild.members, id, 10007);
    if (!member || member.user.bot || member.voice.channelId !== hub.id) return;
    if (!guild.members.me) await guild.members.fetchMe();
    let existing = store.get_owned_lounge(guild.id, member.id);
    if (existing && deleting_rooms.has(existing.channel_id)) {
      await deleting_rooms.get(existing.channel_id);
      existing = store.get_owned_lounge(guild.id, member.id);
    }
    if (existing) {
      channel = guild.channels.cache.get(existing.channel_id);
      if (!channel) {
        try {
          channel = await guild.channels.fetch(existing.channel_id);
        } catch (error) {
          if (Number(get_error_code(error)) !== 10003) throw error;
        }
      }
      if (!channel) store.remove_lounge(existing.channel_id, guild.id);
    }
    if (member.voice.channelId !== hub.id) return;
    const cfg = store.get_settings(guild.id);
    if (cfg.lounge_disabled || (cfg.lounge_hub_id && cfg.lounge_hub_id !== hub.id)) return;
    const reason = hub_problem(guild, hub, get_translator(guild), !channel);
    if (reason) throw new Error(reason);

    if (!channel) {
      const t = get_translator(guild);
      channel = await guild.channels.create({
        name: `${member.displayName}${t("’s lounge", " · Lounge")}`.slice(0, 100),
        type: channel_type.GuildVoice,
        parent: hub.parentId ?? undefined,
        permissionOverwrites: hub.parentId && hub.permissionsLocked ? undefined : hub.permissionOverwrites.cache.map(overwrite => ({
          id: overwrite.id, type: overwrite.type, allow: overwrite.allow, deny: overwrite.deny
        })),
        reason: "Afterhours temporary voice lounge"
      });
      try {
        store.add_lounge(channel.id, guild.id, member.id);
      } catch (error) {
        if (!has_listeners(channel)) await channel.delete("Afterhours could not save temporary lounge")
          .catch(cleanup_error => log_error("could not clean up unsaved lounge", cleanup_error));
        throw error;
      }
      if (member.voice.channelId === hub.id) {
        await member.voice.setChannel(channel, "Afterhours lounge hub");
        store.increment_count(guild.id,"sessions");
        void notify_event(client, guild.id, t(`**Temporary lounge opened** · <#${channel.id}>`, `**Lounge sementara dibuka** · <#${channel.id}>`));
        last_failures.delete(guild.id);
      }
      return;
    }

    if (member.voice.channelId === hub.id) await member.voice.setChannel(channel, "Afterhours lounge hub");
    last_failures.delete(guild.id);
  } catch (error) {
    const code = Number(get_error_code(error));
    const t = get_translator(guild);
    const problem = hub_problem(guild, hub) || (code === 50013 || code === 50001 ? t("Discord denied creating or moving. Check Manage Channels on the category, Move Members and Connect in both voice channels, and Manage Roles for custom overwrites.","Discord menolak pembuatan atau pemindahan. Periksa Kelola Kanal di kategori, Pindah Anggota dan Hubungkan di kedua kanal, serta Kelola Peran untuk izin khusus.")
      : t("Discord could not finish the room move. Leave and rejoin the hub.","Discord gagal memindahkan anggota. Keluar lalu masuk kembali ke hub."));
    const last = last_failures.get(guild.id)?.at || 0;
    last_failures.set(guild.id, { at: Date.now(), problem });
    if (Date.now()-last > 30000) {
      log_error("join-to-create", error);
      if (hub.isSendable?.()) await hub.send({content:`${problem}  ·  \`/lounge diagnose\``, allowedMentions:{parse:[]}}).catch(()=>{});
    }
  } finally {
    active_joins.delete(key);
    if (channel) schedule_lounge_cleanup(guild, channel.id);
  }
}

function create_lounge_view(interaction, room, channel) {
  const t = get_translator(interaction);
  const listeners = channel.members.filter(member => !member.user.bot).size;
  const minutes = Math.max(0,Math.floor((Date.now()-(room.started_at || channel.createdTimestamp))/60000));
  const embed = create_themed_embed(interaction.client, "Lounge", "rose")
    .setTitle(channel.name)
    .setDescription(t("Make yourself at home. This voice room goes away when everyone leaves.",
      "Selamat bersantai. Kanal suara ini akan dihapus setelah semua orang keluar."))
    .addFields(
      { name: t("Host", "Tuan rumah"), value: `<@${room.owner_id}>`, inline: true },
      { name: t("Listeners", "Pendengar"), value: `${listeners}${channel.userLimit ? ` / ${channel.userLimit}` : ""}`, inline: true },
      { name: t("Access", "Akses"), value: room.lock_state ? t("Locked","Terkunci") : t("Hub rules","Aturan hub"), inline:true },
      { name: t("Session duration", "Durasi sesi"), value:`${Math.floor(minutes/60)}h ${minutes%60}m`,inline:true },
      { name: t("Arrivals / peak", "Kedatangan / puncak"), value:`${room.joins} / ${Math.max(room.peak,listeners)}`,inline:true },
      { name: t("Last movement", "Aktivitas terakhir"), value:room.last_activity ? `<t:${Math.floor(room.last_activity/1000)}:R>` : "—",inline:true }
    );
  const people = channel.members.filter(member=>!member.user.bot).first(8);
  if (people.length) embed.addFields({name:t("In the room","Di dalam kanal"),value:people.map(m=>`<@${m.id}>`).join("  ·  ") + (listeners>8?`  +${listeners-8}`:"")});
  const link = new button_builder().setStyle(button_style.Link).setLabel(t("Open voice room", "Buka kanal suara"))
    .setURL(`https://discord.com/channels/${room.guild_id}/${room.channel_id}`);
  const row = new action_row_builder().addComponents(link);
  const control=(id,label)=>new button_builder().setStyle(button_style.Secondary).setLabel(label).setCustomId(`room:${interaction.user.id}:${channel.id}:${id}`);
  row.addComponents(control("refresh",t("Refresh","Perbarui")));
  if (room.owner_id===interaction.user.id || channel.permissionsFor(interaction.member)?.has(permissions.ManageChannels)) row.addComponents(room.lock_state ? control("unlock",t("Unlock","Buka akses")) : control("lock",t("Lock","Kunci")));
  else if (!channel.members.has(room.owner_id)) row.addComponents(control("claim",t("Claim room","Ambil alih")));
  return { embeds: [embed], components: [row] };
}

module.exports = { can_use_hub, hub_problem, enter_lounge_hub, recover_lounges, schedule_lounge_cleanup, schedule_existing_lounges, cleanup_empty_lounge, create_lounge_view, last_failures };
