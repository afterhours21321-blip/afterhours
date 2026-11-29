const { queries } = require("./sql");

function create_event_registration(db) {
  const { stmt, transaction } = queries(db);
  const going = id => stmt("SELECT COUNT(*) n FROM rsvps WHERE event=?").get(id).n;
  function promote(event) {
    const space = event.capacity == null ? -1 : Math.max(0, event.capacity - going(event.id));
    if (!space) return;
    const promoted = stmt(
      `DELETE FROM event_waitlist WHERE seq IN (SELECT seq FROM event_waitlist WHERE event=? ORDER BY seq LIMIT ?) RETURNING user`
    ).all(event.id, space);
    for (const { user } of promoted) stmt("INSERT OR IGNORE INTO rsvps(event,user) VALUES(?,?)").run(event.id, user);
  }
  function state(id, user) {
    if (stmt("SELECT 1 FROM rsvps WHERE event=? AND user=?").get(id, user)) return { state: "going" };
    const waiting = stmt("SELECT seq FROM event_waitlist WHERE event=? AND user=?").get(id, user);
    if (!waiting) return { state: "none" };
    return {
      state: "waiting",
      position: stmt("SELECT COUNT(*) n FROM event_waitlist WHERE event=? AND seq<=?").get(id, waiting.seq).n
    };
  }
  return {
    checkin_count: id => stmt("SELECT COUNT(*) n FROM event_checkins WHERE event=?").get(id).n,
    check_in: (g, ch, message, id, user, now = Date.now()) =>
      stmt(`INSERT OR IGNORE INTO event_checkins(event,user,at)
      SELECT e.id,r.user,? FROM events e JOIN rsvps r ON e.id=r.event WHERE e.guild=? AND e.channel=? AND e.message=? AND e.id=? AND r.user=?
      AND e.cancelled=0 AND e.starts<=? AND e.starts>?`).run(now, g, ch, message, id, user, now, now - 7200000).changes,
    waiting_count: id => stmt("SELECT COUNT(*) n FROM event_waitlist WHERE event=?").get(id).n,
    register_event(guild, channel, message, id, user, choice, now = Date.now()) {
      return transaction(() => {
        const event = stmt(
          "SELECT id,capacity FROM events WHERE guild=? AND channel=? AND message=? AND id=? AND starts>? AND cancelled=0"
        ).get(guild, channel, message, id, now);
        if (!event) return { state: "closed" };
        const before = state(id, user);
        if (choice === "status" || (choice === "yes" && before.state !== "none")) return before;
        if (choice === "no") {
          stmt("DELETE FROM rsvps WHERE event=? AND user=?").run(id, user);
          stmt("DELETE FROM event_waitlist WHERE event=? AND user=?").run(id, user);
          if (before.state === "going") promote(event);
        } else if (choice === "yes") {
          if (event.capacity != null && going(id) >= event.capacity)
            stmt("INSERT INTO event_waitlist(event,user) VALUES(?,?)").run(id, user);
          else stmt("INSERT INTO rsvps(event,user) VALUES(?,?)").run(id, user);
        } else throw new Error("Invalid RSVP choice");
        return { ...state(id, user), changed: choice === "yes" || before.state !== "none" };
      });
    },
    event_capacity(guild, channel, id, capacity, now = Date.now()) {
      if (capacity !== null && !(Number.isInteger(capacity) && capacity >= 1 && capacity <= 1000)) return false;
      return transaction(() => {
        if (capacity !== null && going(id) > capacity) return false;
        const changed = stmt(
          "UPDATE events SET capacity=? WHERE guild=? AND channel=? AND id=? AND starts>? AND cancelled=0"
        ).run(capacity, guild, channel, id, now).changes;
        if (changed) promote({ id, capacity });
        return Boolean(changed);
      });
    }
  };
}

module.exports = { create_event_registration };
