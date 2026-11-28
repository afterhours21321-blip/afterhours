const {
  ActionRowBuilder: action_row_builder, ButtonBuilder: button_builder, ButtonStyle: button_style,
  ChannelType: channel_type, PermissionFlagsBits: permissions
} = require("discord.js");
const { get_translator } = require("./i18n");
const { create_themed_embed } = require("./theme");
const { get_error_code, log_error } = require("./errors");
const { notify_event } = require("./event_notifier");

const active_joins = new Set();
const pending_cleanups = new Set();
const cleanup_delay_ms = 8_000;

function can_use_hub(guild, hub) {
  const bot = guild.members.me;
  return hub?.type === channel_type.GuildVoice && bot && hub.permissionsFor(bot)?.has([
    permissions.ViewChannel, permissions.Connect, permissions.ManageChannels, permissions.MoveMembers
  ]) && (!hub.parent || hub.parent.permissionsFor(bot)?.has(permissions.ManageChannels));
}

function has_listeners(channel) {
  return channel.members.some(member => !member.user.bot);
}

async function cleanup_empty_lounge(guild, channel_id) {
  const { client } = guild;
  const room = client.store.get_lounge(channel_id);
  const channel = guild.channels.cache.get(channel_id);
  if (!room || room.guild_id !== guild.id || channel?.type !== channel_type.GuildVoice || !channel.deletable || has_listeners(channel)
    || active_joins.has(`${guild.id}:${room.owner_id}`)) return false;

  try {
    await channel.delete("Afterhours temporary voice lounge emptied");
  } catch (error) {
    if (Number(get_error_code(error)) !== 10003) throw error;
  }
  client.store.remove_lounge(channel_id, guild.id);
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
    void cleanup_empty_lounge(guild, channel_id).catch(error => log_error("could not clean up a temporary lounge", error))
      .finally(() => pending_cleanups.delete(channel_id));
  }, cleanup_delay_ms).unref();
}

function schedule_existing_lounges(client) {
  for (const guild of client.guilds.cache.values()) {
    if (!guild.available) continue;
    for (const room of client.store.list_lounges(guild.id)) schedule_lounge_cleanup(guild, room.channel_id);
  }
}

async function enter_lounge_hub(state, hub) {
  const { client, guild, member } = state;
  if (!member || member.user.bot || !can_use_hub(guild, hub)) return;
  const key = `${guild.id}:${member.id}`;
  if (active_joins.has(key)) return;

  const store = client.store;
  active_joins.add(key);
  let channel;
  try {
    const existing = store.get_owned_lounge(guild.id, member.id);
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

    if (!channel) {
      const t = get_translator(guild);
      channel = await guild.channels.create({
        name: `${member.displayName}${t("’s lounge", " · Lounge")}`.slice(0, 100),
        type: channel_type.GuildVoice,
        parent: hub.parentId ?? undefined,
        permissionOverwrites: hub.permissionOverwrites.cache.map(overwrite => ({
          id: overwrite.id, type: overwrite.type, allow: overwrite.allow, deny: overwrite.deny
        })),
        reason: "Afterhours temporary voice lounge"
      });
      try {
        store.add_lounge(channel.id, guild.id, member.id);
        store.increment_count(guild.id,"sessions");
      } catch (error) {
        await channel.delete("Afterhours could not save temporary lounge")
          .catch(cleanup_error => log_error("could not clean up unsaved lounge", cleanup_error));
        throw error;
      }
      void notify_event(client, guild.id, t(`**Temporary lounge opened** · <#${channel.id}>`, `**Lounge sementara dibuka** · <#${channel.id}>`));
    }

    if (member.voice.channelId === hub.id) await member.voice.setChannel(channel, "Afterhours lounge hub");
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
  return { embeds: [embed], components: [new action_row_builder().addComponents(link)] };
}

module.exports = { can_use_hub, enter_lounge_hub, schedule_lounge_cleanup, schedule_existing_lounges, cleanup_empty_lounge, create_lounge_view };
