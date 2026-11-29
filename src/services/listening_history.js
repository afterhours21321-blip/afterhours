const { queries } = require("./sql");

function create_history_store(db) {
  const { stmt, transaction } = queries(db);
  const enabled = (g, u) => Boolean(stmt("SELECT 1 FROM listening_preferences WHERE guild=? AND user=?").get(g, u));
  return {
    history_enabled: enabled,
    set_history: (g, u, on) =>
      transaction(() => {
        if (on) return stmt("INSERT OR IGNORE INTO listening_preferences VALUES(?,?)").run(g, u);
        stmt("DELETE FROM listening_preferences WHERE guild=? AND user=?").run(g, u);
        stmt("DELETE FROM listening_history WHERE guild=? AND user=?").run(g, u);
      }),
    track_started(g, u, video, title, now = Date.now()) {
      if (!u || !/^[\w-]{11}$/.test(video) || !enabled(g, u)) return;
      transaction(() => {
        stmt("INSERT INTO listening_history VALUES(?,?,?,?,?)").run(
          g,
          u,
          video,
          String(title || video).slice(0, 100),
          now
        );
        stmt(`DELETE FROM listening_history WHERE rowid IN (SELECT rowid FROM listening_history
          WHERE guild=? AND user=? ORDER BY started DESC,rowid DESC LIMIT -1 OFFSET 25)`).run(g, u);
      });
    },
    recent_tracks: (g, u) =>
      stmt(
        "SELECT video,title,started FROM listening_history WHERE guild=? AND user=? ORDER BY started DESC,rowid DESC"
      ).all(g, u)
  };
}

module.exports = { create_history_store };
