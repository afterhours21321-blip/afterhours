const { DatabaseSync } = require("node:sqlite");
const { mkdirSync } = require("node:fs");
const { dirname } = require("node:path");
const { queries } = require("./sql");

function post_records(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS guild_posts (guild TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL,
    message TEXT NOT NULL, PRIMARY KEY(guild,kind)) STRICT`);
  const { stmt } = queries(db);
  return {
    get_post: (g, kind) => stmt("SELECT channel,message FROM guild_posts WHERE guild=? AND kind=?").get(g, kind),
    save_post: (g, kind, ch, msg) =>
      stmt(`INSERT INTO guild_posts VALUES(?,?,?,?) ON CONFLICT(guild,kind)
      DO UPDATE SET channel=excluded.channel,message=excluded.message`).run(g, kind, ch, msg)
  };
}

function create_preview_store(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const settings = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='guild_settings'").get()
      ? db.prepare("SELECT * FROM guild_settings WHERE guild_id=?")
      : null;
    return { ...post_records(db), get_settings: g => settings?.get(g) ?? {}, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { create_preview_store, post_records };
