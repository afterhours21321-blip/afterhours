const migrations = [
  `ALTER TABLE playlist_tracks ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
   UPDATE playlist_tracks SET position=rowid;
   CREATE INDEX playlist_order ON playlist_tracks(guild,user,name,position);
   CREATE INDEX rep_ranking ON member_stats(guild_id,reputation DESC,user_id) WHERE reputation>0;
   CREATE INDEX trivia_ranking ON trivia_scores(guild,points DESC,user);`,
  `ALTER TABLE guild_settings ADD COLUMN dj_role_id TEXT;`,
  `CREATE TABLE challenge_cards (
     guild TEXT NOT NULL, user TEXT NOT NULL, day INTEGER NOT NULL, guesses TEXT NOT NULL,
     solved INTEGER NOT NULL CHECK(solved IN (0,1)), week INTEGER NOT NULL, weekly INTEGER NOT NULL,
     wins INTEGER NOT NULL, code TEXT NOT NULL CHECK(length(code)=3), PRIMARY KEY(guild,user)
   ) STRICT;
   CREATE TABLE moderation_cases (
     id TEXT PRIMARY KEY, guild TEXT NOT NULL, target TEXT NOT NULL, actor TEXT NOT NULL,
     kind TEXT NOT NULL CHECK(kind IN ('warn','timeout','untimeout')), reason TEXT NOT NULL,
     created INTEGER NOT NULL, minutes INTEGER
   ) STRICT;
   CREATE INDEX cases_by_member ON moderation_cases(guild,target,created DESC,id DESC);
   CREATE INDEX cases_expiry ON moderation_cases(created);
   ALTER TABLE events ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1));
   ALTER TABLE guild_settings ADD COLUMN chat_xp INTEGER NOT NULL DEFAULT 1 CHECK(chat_xp IN (0,1));
   ALTER TABLE guild_settings ADD COLUMN level_notices INTEGER NOT NULL DEFAULT 1 CHECK(level_notices IN (0,1));`,
  `CREATE TABLE ai_opt_outs (guild TEXT NOT NULL,user TEXT NOT NULL,PRIMARY KEY(guild,user)) STRICT;
   CREATE INDEX ticket_support_roles ON tickets(guild_id,staff_role_id);
   CREATE TABLE ideas (guild TEXT NOT NULL, channel TEXT NOT NULL, message TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','accepted','declined','implemented')),
     created INTEGER NOT NULL, PRIMARY KEY(guild,channel,message)) STRICT;
   CREATE INDEX ideas_timeline ON ideas(guild,channel,created DESC,message DESC);`,
  `CREATE TABLE listening_preferences (guild TEXT NOT NULL,user TEXT NOT NULL,PRIMARY KEY(guild,user)) STRICT;
   CREATE TABLE listening_history (guild TEXT NOT NULL,user TEXT NOT NULL,video TEXT NOT NULL,title TEXT NOT NULL,started INTEGER NOT NULL) STRICT;
   CREATE INDEX history_by_listener ON listening_history(guild,user,started DESC);`,
  `CREATE TABLE reminders (id TEXT PRIMARY KEY,guild TEXT NOT NULL,user TEXT NOT NULL,note TEXT NOT NULL,
     due INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','failed'))) STRICT;
   CREATE INDEX reminder_due ON reminders(guild,due) WHERE state='pending';
   CREATE INDEX reminder_owner ON reminders(guild,user,due);`
];

function migrate(db) {
  const { user_version } = db.prepare("PRAGMA user_version").get();
  if (user_version > migrations.length) throw new Error("Database is newer than this build of Afterhours");
  for (let index = user_version; index < migrations.length; index++) {
    db.exec(migrations[index]);
    db.exec(`PRAGMA user_version=${index + 1}`);
  }
}

module.exports = { migrate };
