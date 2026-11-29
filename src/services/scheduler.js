const { is_quiet, local_clock } = require("./clock");
const { create_themed_embed } = require("./theme");
const { clean, stamp } = require("./command_tools");
const { get_translator } = require("./i18n");
const { log_error, get_error_code } = require("./errors");
const { sync_order } = require("./orders");
const { checkout_window_ms } = require("./midtrans");
const { announce_release } = require("./releases");
const { deliver_reminders } = require("./reminders");
const { createHash } = require("node:crypto");

async function announce(guild, now) {
  const { store } = guild.client,
    g = guild.id,
    settings = store.get_settings(g);
  if (is_quiet(settings, now)) return;
  const t = get_translator(guild);
  for (const event of store.due_events(g, now)) {
    const current = store.event(g, event.id);
    if (!current || current.cancelled || current.starts !== event.starts) continue;
    const ch = guild.channels.cache.get(event.channel);
    if (!ch?.isSendable()) continue;
    const embed = create_themed_embed(guild.client, t("Calendar", "Kalender"), "mint")
      .setTitle(t("Starting soon", "Segera dimulai"))
      .setDescription(
        `[${clean(event.title)}](https://discord.com/channels/${g}/${event.channel}/${event.message})  ·  ${stamp(event.starts)}`
      );
    try {
      if (!store.claim_event_reminder(event.id,event.starts)) continue;
      const nonce=createHash("sha256").update(`${event.id}:${event.starts}`).digest("hex").slice(0,24);
      await ch.send({ embeds: [embed], allowedMentions: { parse: [] }, nonce, enforceNonce: true });
    } catch (error) {
      if ([403,429].includes(error.status)) store.release_event_reminder(event.id,event.starts);
      log_error("event reminder", error);
    }
  }
  const ch = guild.channels.cache.get(settings.announcements_id);
  if (!ch?.isSendable()) return;
  const { year, day, time } = local_clock(settings.timezone, now);
  if (time < "09:00") return;
  for (const { user } of store.due_birthdays(g, day, year)) {
    try {
      await guild.members.fetch({ user, force: true });
      const current = store.birthday(g, user),
        config = store.get_settings(g);
      if (!current?.shared || current.day !== day || config.announcements_id !== ch.id || is_quiet(config, now)) continue;
      const embed = create_themed_embed(guild.client, t("Calendar", "Kalender"), "rose")
        .setTitle(t("A birthday in the lounge", "Ulang tahun di lounge"))
        .setDescription(t(`Happy birthday, <@${user}>! 🎂`, `Selamat ulang tahun, <@${user}>! 🎂`));
      await ch.send({ embeds: [embed], allowedMentions: { parse: [] } });
      store.announced(g, user, year);
    } catch (error) {
      if (Number(get_error_code(error)) === 10007) store.delete_birthday(g, user);
      else log_error("birthday announcement", error);
    }
  }
}
const schedules = new WeakMap();
function scheduler_health(client) {
  const state = schedules.get(client);
  return state ? {last:state.last, running:state.running} : null;
}
function stop_scheduler(client) {
  clearInterval(schedules.get(client)?.timer ?? client.scheduler);
  schedules.delete(client);
}
function start_scheduler(client) {
  if (schedules.has(client)) return schedules.get(client).timer;
  const state = {last:null,running:false,timer:null};
  schedules.set(client,state);
  let busy = false;
  const retry_release = new Map();
  async function tick() {
    if (busy || !client.isReady()) return;
    busy = true;
    state.running = true;
    try {
      const now = Date.now();
      client.store.prune_ephemeral(now);
      client.store.purge_transcripts(now);
      client.store.purge_cases(now);
      client.store.prune_reminders(now);
      client.store.prune_quests(now);
      for (const guild of client.guilds.cache.values()) if (guild.available) {
        try {
          if (now >= (retry_release.get(guild.id) ?? 0)) await announce_release(guild, now);
        } catch (error) {
          retry_release.set(guild.id, now + 300000);
          log_error("release announcement", error);
        }
        try { await announce(guild, now); } catch (error) { log_error("guild calendar", error); }
        try { await deliver_reminders(guild, now); } catch (error) { log_error("personal reminder schedule", error); }
      }
      if (client.payments)
        for (const order of client.store.stale_reservations(
          client.payments.guild_id,
          now - checkout_window_ms - 600000,
          now
        )) {
          try {
            await sync_order(client, order, false, true);
          } catch (error) {
            log_error("stock reservation refresh", error);
          }
        }
    } catch (error) {
      log_error("Afterhours scheduler", error);
    } finally {
      busy = false;
      state.last=Date.now();
      state.running=false;
    }
  }
  const scheduled = () => client.runtime ? client.runtime.run(tick) : tick();
  void scheduled();
  state.timer=setInterval(scheduled, 60000).unref();
  return state.timer;
}
module.exports = { announce, start_scheduler, stop_scheduler, scheduler_health };
