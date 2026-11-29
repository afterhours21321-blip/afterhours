const { queries } = require("./sql");
const { timezone } = require("./clock");

function create_preferences(db) {
  const { stmt } = queries(db);
  return {
    preferences: (g, u) =>
      stmt("SELECT zone,level_notices FROM member_preferences WHERE guild=? AND user=?").get(g, u) ?? {
        zone: null,
        level_notices: 1
      },
    set_preferences(g, u, zone, notices) {
      if (zone !== null && !timezone(zone)) throw new RangeError("Invalid timezone");
      if (zone === null && notices) return stmt("DELETE FROM member_preferences WHERE guild=? AND user=?").run(g, u);
      return stmt(
        `INSERT INTO member_preferences VALUES(?,?,?,?) ON CONFLICT(guild,user) DO UPDATE SET zone=excluded.zone,level_notices=excluded.level_notices`
      ).run(g, u, zone, Number(notices));
    },
    ticket_history: (g, u, page) =>
      stmt(
        "SELECT channel_id,created_at,closed_at,priority FROM tickets WHERE guild_id=? AND opener_id=? ORDER BY created_at DESC,channel_id DESC LIMIT 8 OFFSET ?"
      ).all(g, u, (page - 1) * 8),
    ticket_intro: (g, kind) => stmt("SELECT intro FROM ticket_templates WHERE guild=? AND kind=?").get(g, kind)?.intro,
    set_ticket_intro: (g, kind, intro) =>
      intro
        ? stmt(
            "INSERT INTO ticket_templates VALUES(?,?,?) ON CONFLICT(guild,kind) DO UPDATE SET intro=excluded.intro"
          ).run(g, kind, intro)
        : stmt("DELETE FROM ticket_templates WHERE guild=? AND kind=?").run(g, kind)
  };
}

module.exports = { create_preferences };
