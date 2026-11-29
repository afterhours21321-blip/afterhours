const { queries } = require("./sql");

function create_community_store(db) {
  const { stmt, transaction } = queries(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, guild TEXT NOT NULL, channel TEXT NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL, starts INTEGER NOT NULL, message TEXT, reminded INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE INDEX IF NOT EXISTS events_upcoming ON events(guild,starts);
    CREATE TABLE IF NOT EXISTS rsvps (event TEXT NOT NULL, user TEXT NOT NULL, PRIMARY KEY(event,user)) STRICT;
    CREATE TABLE IF NOT EXISTS birthdays (guild TEXT NOT NULL, user TEXT NOT NULL, day TEXT NOT NULL, shared INTEGER NOT NULL,
      last_year INTEGER, PRIMARY KEY(guild,user)) STRICT;
    CREATE INDEX IF NOT EXISTS birthday_calendar ON birthdays(guild,day) WHERE shared=1;
    CREATE TABLE IF NOT EXISTS community_counts (guild TEXT NOT NULL, kind TEXT NOT NULL, total INTEGER NOT NULL, PRIMARY KEY(guild,kind)) STRICT;
    CREATE TABLE IF NOT EXISTS badge_types (guild TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY(guild,name)) STRICT;
    CREATE TABLE IF NOT EXISTS member_badges (guild TEXT NOT NULL, user TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY(guild,user,name)) STRICT;
    CREATE TABLE IF NOT EXISTS cooldowns (guild TEXT NOT NULL, user TEXT NOT NULL, kind TEXT NOT NULL, until_ms INTEGER NOT NULL, PRIMARY KEY(guild,user,kind)) STRICT;
    CREATE TABLE IF NOT EXISTS confessions (id TEXT PRIMARY KEY, guild TEXT NOT NULL, channel TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS trivia_scores (guild TEXT NOT NULL, user TEXT NOT NULL, points INTEGER NOT NULL, PRIMARY KEY(guild,user)) STRICT;
  `);

  function take_cooldown(guild, user, kind, duration, now = Date.now()) {
    const changed =
      stmt(`INSERT INTO cooldowns VALUES(?,?,?,?) ON CONFLICT(guild,user,kind) DO UPDATE SET until_ms=excluded.until_ms
      WHERE cooldowns.until_ms <= ?`).run(guild, user, kind, now + duration, now).changes;
    return changed
      ? null
      : stmt("SELECT until_ms FROM cooldowns WHERE guild=? AND user=? AND kind=?").get(guild, user, kind).until_ms;
  }
  function award_badge(guild, user, name) {
    return stmt("INSERT OR IGNORE INTO member_badges VALUES(?,?,?)").run(guild, user, name).changes;
  }
  const week = 7 * 86400000;
  return {
    take_cooldown,
    add_idea: (g,ch,message,now = Date.now(),category="general") => stmt("INSERT OR IGNORE INTO ideas(guild,channel,message,created,category) VALUES(?,?,?,?,?)").run(g,ch,message,now,category),
    list_ideas: (g,ch,page) => stmt("SELECT message,status,created FROM ideas WHERE guild=? AND channel=? ORDER BY created DESC,message DESC LIMIT 8 OFFSET ?").all(g,ch,(page-1)*8),
    idea_page:(g,ch,status,page)=>stmt(`SELECT message,category,status,created FROM ideas WHERE guild=? AND channel=? ${status ? "AND status=?" : ""} ORDER BY created DESC,message DESC LIMIT 9 OFFSET ?`).all(g,ch,...(status?[status]:[]),(page-1)*8),
    idea_timeline:(g,ch,msg)=>stmt("SELECT status,note,created FROM idea_decisions WHERE guild=? AND channel=? AND message=? ORDER BY created,rowid").all(g,ch,msg),
    review_idea: (g,ch,message,next,note="",now=Date.now()) => transaction(()=>{
      const changed=stmt(`UPDATE ideas SET status=? WHERE guild=? AND channel=? AND message=?
      AND ((status='open' AND ? IN ('accepted','declined')) OR (status='accepted' AND ?='implemented'))`).run(next,g,ch,message,next,next).changes;
      if(changed) stmt("INSERT INTO idea_decisions VALUES(?,?,?,?,?,?)").run(g,ch,message,next,note,now);
      return changed;
    }),
    increment_count: (g, k) =>
      stmt("INSERT INTO community_counts VALUES(?,?,1) ON CONFLICT(guild,kind) DO UPDATE SET total=total+1").run(g, k),
    milestones(g) {
      return {
        ...Object.fromEntries(
          stmt("SELECT kind,total FROM community_counts WHERE guild=?")
            .all(g)
            .map(r => [r.kind, r.total])
        ),
        events: stmt("SELECT COUNT(*) n FROM events WHERE guild=? AND message IS NOT NULL").get(g).n,
        rsvps: stmt("SELECT COUNT(*) n FROM rsvps JOIN events ON events.id=rsvps.event WHERE guild=?").get(g).n,
        players: stmt("SELECT COUNT(*) n FROM trivia_scores WHERE guild=?").get(g).n
      };
    },
    add_event: (id, g, ch, title, desc, starts) =>
      stmt("INSERT INTO events(id,guild,channel,title,description,starts) VALUES(?,?,?,?,?,?)").run(
        id,
        g,
        ch,
        title,
        desc,
        starts
      ),
    publish_event: (id, message) => stmt("UPDATE events SET message=? WHERE id=?").run(message, id),
    discard_event: id => stmt("DELETE FROM events WHERE id=? AND message IS NULL").run(id),
    event: (g, id) => stmt("SELECT * FROM events WHERE guild=? AND id=?").get(g, id),
    upcoming: (g, now) =>
      stmt("SELECT * FROM events WHERE guild=? AND starts>? AND message IS NOT NULL AND cancelled=0 ORDER BY starts,id").all(g, now),
    due_events: (g, now) =>
      stmt(
        "SELECT * FROM events WHERE guild=? AND starts>? AND starts<=? AND message IS NOT NULL AND reminded=0 AND cancelled=0 ORDER BY starts LIMIT 25"
      ).all(g, now, now + 1800000),
    claim_event_reminder: (id, starts) => stmt("UPDATE events SET reminded=1 WHERE id=? AND starts=? AND cancelled=0 AND reminded=0").run(id, starts).changes,
    release_event_reminder: (id,starts) => stmt("UPDATE events SET reminded=0 WHERE id=? AND starts=? AND cancelled=0").run(id,starts),
    edit_event: (g, ch, id, title, description, starts, now) => stmt(`UPDATE events SET title=?,description=?,
      reminded=CASE WHEN starts=? THEN reminded ELSE 0 END,starts=? WHERE guild=? AND channel=? AND id=? AND starts>? AND cancelled=0 AND message IS NOT NULL`)
      .run(title, description, starts, starts, g, ch, id, now).changes,
    cancel_event: (g, ch, id, now) => stmt("UPDATE events SET cancelled=1 WHERE guild=? AND channel=? AND id=? AND starts>? AND cancelled=0 AND message IS NOT NULL").run(g, ch, id, now).changes,
    rsvp(id, user, going) {
      return going
        ? stmt("INSERT OR IGNORE INTO rsvps VALUES(?,?)").run(id, user).changes
        : stmt("DELETE FROM rsvps WHERE event=? AND user=?").run(id, user).changes;
    },
    rsvp_count: id => stmt("SELECT COUNT(*) n FROM rsvps WHERE event=?").get(id).n,
    birthday: (g, u) => stmt("SELECT * FROM birthdays WHERE guild=? AND user=?").get(g, u),
    set_birthday: (g, u, d, s) =>
      stmt(
        `INSERT INTO birthdays(guild,user,day,shared) VALUES(?,?,?,?) ON CONFLICT(guild,user) DO UPDATE SET day=excluded.day,shared=excluded.shared`
      ).run(g, u, d, s ? 1 : 0),
    delete_birthday: (g, u) => stmt("DELETE FROM birthdays WHERE guild=? AND user=?").run(g, u),
    due_birthdays: (g, d, y) =>
      stmt("SELECT user FROM birthdays WHERE guild=? AND day=? AND shared=1 AND last_year IS NOT ?").all(g, d, y),
    announced: (g, u, y) => stmt("UPDATE birthdays SET last_year=? WHERE guild=? AND user=?").run(y, g, u),
    badge_types: g =>
      stmt("SELECT name FROM badge_types WHERE guild=? ORDER BY name")
        .all(g)
        .map(r => r.name),
    badge_type: (g, name, enabled) =>
      (enabled
        ? stmt("INSERT OR IGNORE INTO badge_types VALUES(?,?)")
        : stmt("DELETE FROM badge_types WHERE guild=? AND name=?")
      ).run(g, name),
    give_badge(g, u, target, name, now = Date.now()) {
      return transaction(() => {
        const type = stmt("SELECT name FROM badge_types WHERE guild=? AND name=?").get(g, name);
        if (!type || u === target) return { invalid: true };
        if (stmt("SELECT 1 FROM member_badges WHERE guild=? AND user=? AND name=?").get(g, target, name))
          return { duplicate: true };
        const retry = take_cooldown(g, u, "badge", 86400000, now);
        if (retry) return { retry };
        award_badge(g, target, type.name);
        return { name: type.name };
      });
    },
    badges(g, u, now = Date.now()) {
      const rows = stmt("SELECT name FROM member_badges WHERE guild=? AND user=? ORDER BY name")
        .all(g, u)
        .map(r => r.name);
      if (stmt("SELECT 1 FROM member_stats WHERE guild_id=? AND user_id=? AND reputation>=5").get(g, u))
        rows.unshift("Community contributor");
      if (
        stmt("SELECT 1 FROM rsvps JOIN events ON events.id=rsvps.event WHERE guild=? AND user=? AND starts<=? AND cancelled=0 LIMIT 1").get(
          g,
          u,
           now
        )
      )
        rows.unshift("Event participant");
      const leader = stmt("SELECT user FROM trivia_scores WHERE guild=? ORDER BY points DESC,user LIMIT 1").get(g);
      if (leader?.user === u) rows.unshift("Trivia champion");
      if (stmt("SELECT 1 FROM challenge_cards WHERE guild=? AND user=? AND wins>=7").get(g, u)) rows.unshift("Puzzle regular");
      return [...new Set(rows)];
    },
    score_trivia: (g, u) =>
      stmt(
        "INSERT INTO trivia_scores VALUES(?,?,1) ON CONFLICT(guild,user) DO UPDATE SET points=points+1 RETURNING points"
      ).get(g, u).points,
    trivia_board: g => stmt("SELECT user,points FROM trivia_scores WHERE guild=? ORDER BY points DESC,user LIMIT 10").all(g),
    rep_board: g =>
      stmt(
        "SELECT user_id,reputation FROM member_stats WHERE guild_id=? AND reputation>0 ORDER BY reputation DESC,user_id LIMIT 10"
      ).all(g),
    submit_confession(g, u, ch, id, body, now = Date.now()) {
      return transaction(() => {
        if (stmt("SELECT COUNT(*) n FROM confessions WHERE guild=? AND created>?").get(g, now - week).n >= 100)
          return { full: true };
        const retry = take_cooldown(g, u, "confession", 3600000, now);
        if (retry) return { retry };
        stmt("INSERT INTO confessions VALUES(?,?,?,?,?)").run(id, g, ch, body, now);
        return { queued: true };
      });
    },
    review_queue: (g, ch, now = Date.now()) =>
      stmt("SELECT * FROM confessions WHERE guild=? AND channel=? AND created>? ORDER BY created,id").all(g, ch, now - week),
    take_confession: (g, ch, id, now = Date.now()) =>
      stmt("DELETE FROM confessions WHERE guild=? AND channel=? AND id=? AND created>? RETURNING *").get(
        g,
        ch,
        id,
        now - week
      ),
    restore_confession: r =>
      stmt("INSERT OR IGNORE INTO confessions VALUES(?,?,?,?,?)").run(r.id, r.guild, r.channel, r.body, r.created),
    clear_confessions: g => stmt("DELETE FROM confessions WHERE guild=?").run(g),
    prune_ephemeral(now) {
      stmt("DELETE FROM event_waitlist WHERE EXISTS(SELECT 1 FROM events WHERE id=event_waitlist.event AND (cancelled=1 OR starts<=?))").run(now);
      stmt("DELETE FROM confessions WHERE created<=?").run(now - week);
      stmt("DELETE FROM cooldowns WHERE until_ms<=?").run(now);
    }
  };
}
module.exports = { create_community_store };
