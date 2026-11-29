const { queries } = require("./sql");

function create_personal_store(db) {
  const { stmt, transaction } = queries(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_preferences (guild TEXT NOT NULL, user TEXT NOT NULL, genre TEXT, style TEXT, PRIMARY KEY(guild,user)) STRICT;
    CREATE TABLE IF NOT EXISTS profile_cards (guild TEXT NOT NULL, user TEXT NOT NULL, accent TEXT, bio TEXT,
      ship_enabled INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(guild,user)) STRICT;
    CREATE TABLE IF NOT EXISTS favorites (guild TEXT NOT NULL, user TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL, PRIMARY KEY(guild,user,url)) STRICT;
    CREATE TABLE IF NOT EXISTS playlists (guild TEXT NOT NULL, user TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY(guild,user,name)) STRICT;
    CREATE TABLE IF NOT EXISTS playlist_tracks (guild TEXT NOT NULL, user TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, url TEXT NOT NULL, title TEXT NOT NULL,
      PRIMARY KEY(guild,user,name,url)) STRICT;
    CREATE TABLE IF NOT EXISTS channel_audio (guild TEXT NOT NULL, channel TEXT NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL,
      message TEXT NOT NULL, attachment TEXT NOT NULL, PRIMARY KEY(guild,channel,name)) STRICT;
  `);
  return {
    channel_audio: (g, ch, name) =>
      stmt("SELECT * FROM channel_audio WHERE guild=? AND channel=? AND name=?").get(g, ch, name),
    save_channel_audio: (g, ch, name, title, message, attachment) =>
      stmt(`INSERT INTO channel_audio SELECT ?,?,?,?,?,?
      WHERE EXISTS(SELECT 1 FROM channel_audio WHERE guild=? AND channel=? AND name=?) OR (SELECT COUNT(*) FROM channel_audio WHERE guild=? AND channel=?)<100
      ON CONFLICT(guild,channel,name) DO UPDATE SET title=excluded.title,message=excluded.message,attachment=excluded.attachment`).run(
        g,
        ch,
        name,
        title,
        message,
        attachment,
        g,
        ch,
        name,
        g,
        ch
      ).changes,
    remove_channel_audio: (g, ch, name) =>
      stmt("DELETE FROM channel_audio WHERE guild=? AND channel=? AND name=?").run(g, ch, name),
    clear_channel_audio: (g, ch) => stmt("DELETE FROM channel_audio WHERE guild=? AND channel=?").run(g, ch),
    memory: (g, u) => stmt("SELECT genre,style FROM ai_preferences WHERE guild=? AND user=?").get(g, u),
    ai_blocked: (g, u) => Boolean(stmt("SELECT 1 FROM ai_opt_outs WHERE guild=? AND user=?").get(g,u)),
    set_ai_blocked: (g, u, blocked) => transaction(() => {
      if (!blocked) return stmt("DELETE FROM ai_opt_outs WHERE guild=? AND user=?").run(g,u);
      stmt("INSERT OR IGNORE INTO ai_opt_outs VALUES(?,?)").run(g,u);
      stmt("DELETE FROM ai_preferences WHERE guild=? AND user=?").run(g,u);
    }),
    enable_memory: (g, u) => stmt("INSERT OR IGNORE INTO ai_preferences(guild,user) VALUES(?,?)").run(g, u),
    set_memory: (g, u, genre, style) =>
      stmt("UPDATE ai_preferences SET genre=?,style=? WHERE guild=? AND user=?").run(genre, style, g, u).changes,
    forget_memory: (g, u) => stmt("DELETE FROM ai_preferences WHERE guild=? AND user=?").run(g, u),
    profile: (g, u) =>
      stmt("SELECT accent,bio,ship_enabled FROM profile_cards WHERE guild=? AND user=?").get(g, u) ?? {
        accent: null,
        bio: null,
        ship_enabled: 1
      },
    set_profile: (g, u, accent, bio) =>
      stmt(`INSERT INTO profile_cards(guild,user,accent,bio) VALUES(?,?,?,?) ON CONFLICT(guild,user)
      DO UPDATE SET accent=excluded.accent,bio=excluded.bio`).run(g, u, accent, bio),
    set_shipping: (g, u, on) =>
      stmt(
        "INSERT INTO profile_cards(guild,user,ship_enabled) VALUES(?,?,?) ON CONFLICT(guild,user) DO UPDATE SET ship_enabled=excluded.ship_enabled"
      ).run(g, u, on ? 1 : 0),
    favorites: (g, u) => stmt("SELECT url,title FROM favorites WHERE guild=? AND user=? ORDER BY rowid DESC").all(g, u),
    save_favorite: (g, u, url, title) =>
      stmt(
        `INSERT OR IGNORE INTO favorites SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM favorites WHERE guild=? AND user=?)<100`
      ).run(g, u, url, title, g, u).changes,
    remove_favorite: (g, u, url) => stmt("DELETE FROM favorites WHERE guild=? AND user=? AND url=?").run(g, u, url).changes,
    playlists: (g, u) =>
      stmt(`SELECT p.name, COUNT(t.url) AS size FROM playlists p LEFT JOIN playlist_tracks t USING(guild,user,name)
      WHERE p.guild=? AND p.user=? GROUP BY p.name ORDER BY p.name`).all(g, u),
    create_playlist: (g, u, name) =>
      stmt(
        `INSERT OR IGNORE INTO playlists(guild,user,name) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM playlists WHERE guild=? AND user=?)<20`
      ).run(g, u, name, g, u).changes,
    playlist_tracks: (g, u, name) =>
      stmt("SELECT url,title FROM playlist_tracks WHERE guild=? AND user=? AND name=? ORDER BY position,rowid").all(g, u, name),
    add_track: (g, u, name, url, title) =>
      stmt(`INSERT OR IGNORE INTO playlist_tracks(guild,user,name,url,title,position) SELECT ?,?,?,?,?,
      (SELECT COALESCE(MAX(position),0)+1 FROM playlist_tracks WHERE guild=? AND user=? AND name=?)
      WHERE EXISTS(SELECT 1 FROM playlists WHERE guild=? AND user=? AND name=?)
      AND (SELECT COUNT(*) FROM playlist_tracks WHERE guild=? AND user=? AND name=?)<25`).run(
        g,
        u,
        name,
        url,
        title,
        g, u, name,
        g,
        u,
        name,
        g,
        u,
        name
      ).changes,
    remove_track: (g, u, name, url) =>
      stmt("DELETE FROM playlist_tracks WHERE guild=? AND user=? AND name=? AND url=?").run(g, u, name, url).changes,
    rename_playlist: (g, u, name, next) => transaction(() => {
      if (!next || next.length > 40 || !stmt("UPDATE OR IGNORE playlists SET name=? WHERE guild=? AND user=? AND name=?").run(next, g, u, name).changes) return false;
      stmt("UPDATE playlist_tracks SET name=? WHERE guild=? AND user=? AND name=?").run(next, g, u, name);
      return true;
    }),
    move_track: (g, u, name, from, to) => transaction(() => {
      const rows = stmt("SELECT rowid FROM playlist_tracks WHERE guild=? AND user=? AND name=? ORDER BY position,rowid").all(g, u, name);
      if (![from, to].every(n => Number.isInteger(n) && n >= 1 && n <= rows.length)) return false;
      rows.splice(to - 1, 0, rows.splice(from - 1, 1)[0]);
      rows.forEach((row, index) => stmt("UPDATE playlist_tracks SET position=? WHERE rowid=?").run(index + 1, row.rowid));
      return true;
    }),
    delete_playlist: (g, u, name) =>
      transaction(() => {
        stmt("DELETE FROM playlist_tracks WHERE guild=? AND user=? AND name=?").run(g, u, name);
        return stmt("DELETE FROM playlists WHERE guild=? AND user=? AND name=?").run(g, u, name).changes;
      })
  };
}
module.exports = { create_personal_store };
