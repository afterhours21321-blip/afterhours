const { is_quiet, local_clock } = require("./clock");
const { create_themed_embed } = require("./theme");
const { clean, stamp } = require("./command_tools");
const { get_translator } = require("./i18n");
const { log_error, get_error_code } = require("./errors");
const { sync_order } = require("./orders");
const { checkout_window_ms } = require("./midtrans");
const { announce_release } = require("./releases");

async function announce(guild, now) {
  const { store } = guild.client,
    g = guild.id,
    settings = store.get_settings(g);
  if (is_quiet(settings, now)) return;
  const t = get_translator(guild);
  for (const event of store.due_events(g, now)) {
    const ch = guild.channels.cache.get(event.channel);
    if (!ch?.isSendable()) continue;
    const embed = create_themed_embed(guild.client, t("Calendar", "Kalender"), "mint")
      .setTitle(t("Starting soon", "Segera dimulai"))
      .setDescription(
        `[${clean(event.title)}](https://discord.com/channels/${g}/${event.channel}/${event.message})  ·  ${stamp(event.starts)}`
      );
    try {
      await ch.send({ embeds: [embed], allowedMentions: { parse: [] } });
      store.mark_reminded(event.id);
    } catch (error) {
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
function start_scheduler(client) {
  let busy = false;
  const retry_release = new Map();
  async function tick() {
    if (busy || !client.isReady()) return;
    busy = true;
    try {
      const now = Date.now();
      client.store.prune_ephemeral(now);
      client.store.purge_transcripts(now);
      for (const guild of client.guilds.cache.values()) if (guild.available) {
        try {
          if (now >= (retry_release.get(guild.id) ?? 0)) await announce_release(guild, now);
        } catch (error) {
          retry_release.set(guild.id, now + 300000);
          log_error("release announcement", error);
        }
        try { await announce(guild, now); } catch (error) { log_error("guild calendar", error); }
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
    }
  }
  void tick();
  return setInterval(tick, 60000).unref();
}
module.exports = { announce, start_scheduler };
