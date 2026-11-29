const { randomBytes } = require("node:crypto");
const { queries } = require("./sql");

function create_playlist_exchange(db) {
  const { stmt, transaction } = queries(db);
  return {
    share_playlist(g, u, name, enabled) {
      return stmt(`UPDATE playlists SET share_code=CASE WHEN ? THEN COALESCE(share_code,?) ELSE NULL END
        WHERE guild=? AND user=? AND name=? RETURNING share_code`).get(
        Number(enabled),
        randomBytes(12).toString("hex"),
        g,
        u,
        name
      );
    },
    import_playlist(g, u, name, code) {
      if (!name?.trim() || name.length > 40 || !/^[a-f0-9]{24}$/.test(code)) return false;
      return transaction(() => {
        const source = stmt("SELECT user,name FROM playlists WHERE guild=? AND share_code=?").get(g, code);
        if (
          !source ||
          !stmt(`INSERT OR IGNORE INTO playlists(guild,user,name) SELECT ?,?,?
          WHERE (SELECT COUNT(*) FROM playlists WHERE guild=? AND user=?)<20`).run(g, u, name, g, u).changes
        )
          return false;
        stmt(`INSERT INTO playlist_tracks(guild,user,name,url,title,position) SELECT guild,?,?,url,title,position FROM playlist_tracks
          WHERE guild=? AND user=? AND name=? ORDER BY position,rowid LIMIT 25`).run(
          u,
          name,
          g,
          source.user,
          source.name
        );
        return true;
      });
    }
  };
}

module.exports = { create_playlist_exchange };
