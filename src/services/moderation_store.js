const { queries } = require("./sql");

const retention = 90 * 86400000;
function create_moderation_store(db) {
  const { stmt } = queries(db);
  return {
    find_case:(g,id,now=Date.now())=>stmt("SELECT * FROM moderation_cases WHERE guild=? AND id=? AND created>?").get(g,id,now-retention),
    recent_cases:(g,page,now=Date.now())=>stmt("SELECT * FROM moderation_cases WHERE guild=? AND created>? ORDER BY created DESC,id DESC LIMIT 6 OFFSET ?").all(g,now-retention,(page-1)*5),
    case_totals:(g,now=Date.now())=>stmt("SELECT kind,COUNT(*) total FROM moderation_cases WHERE guild=? AND created>? GROUP BY kind ORDER BY kind").all(g,now-retention),
    record_case: (id, guild, target, actor, kind, reason, minutes, now = Date.now()) =>
      stmt("INSERT INTO moderation_cases VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING").run(
        id,
        guild,
        target,
        actor,
        kind,
        reason,
        now,
        minutes
      ).changes,
    member_cases: (guild, target, page, now = Date.now()) =>
      stmt(`SELECT * FROM moderation_cases
      WHERE guild=? AND target=? AND created>? ORDER BY created DESC,id DESC LIMIT 5 OFFSET ?`).all(
        guild,
        target,
        now - retention,
        (page - 1) * 5
      ),
    purge_cases: now => stmt("DELETE FROM moderation_cases WHERE created<=?").run(now - retention)
  };
}

module.exports = { create_moderation_store };
