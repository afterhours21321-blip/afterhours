const { Temporal } = require("@js-temporal/polyfill");

const time_pattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function timezone(value) {
  if (!/^[A-Za-z][A-Za-z0-9_+/.-]{0,79}$/.test(value)) return null;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}
function event_time(value, zone) {
  if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d$/.test(value)) return null;
  try {
    return Temporal.ZonedDateTime.from(`${value.replace(" ", "T")}[${zone}]`, {
      disambiguation: "reject",
      overflow: "reject"
    }).epochMilliseconds;
  } catch {
    return null;
  }
}
function birthday_day(value) {
  if (!/^\d\d-\d\d$/.test(value)) return false;
  try {
    Temporal.PlainDate.from(`2000-${value}`);
    return true;
  } catch {
    return false;
  }
}
function local_clock(zone, now = Date.now()) {
  const local = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone || "UTC");
  return {
    year: local.year,
    day: local.toPlainDate().toString().slice(5),
    time: local.toPlainTime().toString().slice(0, 5)
  };
}
function is_quiet(settings, now = Date.now()) {
  if (!settings?.quiet_start || !settings.quiet_end) return false;
  const { quiet_start: start, quiet_end: end } = settings;
  const { time } = local_clock(settings.timezone, now);
  return start < end ? time >= start && time < end : time >= start || time < end;
}
module.exports = { time_pattern, timezone, event_time, birthday_day, local_clock, is_quiet };
