const { mkdirSync: mkdir_sync } = require("node:fs");
const { dirname } = require("node:path");
const { DatabaseSync: database_sync } = require("node:sqlite");
const { xp_per_message, xp_cooldown_ms, get_level_progress } = require("./levels");
const { create_feature_store } = require("./feature_store");
const { create_community_store } = require("./community_store");
const { create_personal_store } = require("./personal_store");
const { create_commerce_store } = require("./commerce_store");
const { migrate } = require("./migrations");
const { create_challenge_store } = require("./daily_challenge");
const { create_history_store } = require("./listening_history");
const { create_reminder_store } = require("./reminders");
const { create_moderation_store } = require("./moderation_store");
const { create_event_registration } = require("./event_registration");
const { create_playlist_exchange } = require("./playlist_exchange");
const { create_journal } = require("./journal");
const {create_preferences} = require("./member_preferences");
const { queries } = require("./sql");

const reputation_cooldown_ms = 24 * 60 * 60 * 1000;

function create_store(database_path) {
  if (database_path !== ":memory:") mkdir_sync(dirname(database_path), { recursive: true });

  const database = new database_sync(database_path);
  try {
    database.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    return queries(database).transaction(() => initialize_store(database));
  } catch (error) {
    database.close();
    throw error;
  }
}

function initialize_store(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS member_stats (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      xp INTEGER NOT NULL DEFAULT 0,
      last_xp_at INTEGER,
      reputation INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, user_id)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS leaderboard_order
    ON member_stats (guild_id, xp DESC, user_id) WHERE xp > 0;

    CREATE TABLE IF NOT EXISTS reputation_cooldowns (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_given_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS suggestions_channels (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS onboarding_settings (
      guild_id TEXT PRIMARY KEY,
      auto_role_id TEXT,
      welcome_channel_id TEXT,
      rules_channel_id TEXT,
      welcome_message TEXT,
      self_role_ids TEXT NOT NULL DEFAULT '[]'
    ) STRICT;
  `);

  const {stmt} = queries(database);
  const award_xp_sql = `WITH rate AS (SELECT COALESCE((SELECT xp_points FROM guild_settings WHERE guild_id=:g),${xp_per_message}) points,
    COALESCE((SELECT xp_minutes FROM guild_settings WHERE guild_id=:g),1)*${xp_cooldown_ms} cooldown)
    INSERT INTO member_stats (guild_id, user_id, xp, last_xp_at) SELECT :g,:u,points,:at FROM rate
    WHERE COALESCE((SELECT chat_xp FROM guild_settings WHERE guild_id=:g),1)=1
    ON CONFLICT (guild_id, user_id) DO UPDATE SET
      xp = xp + excluded.xp,
      last_xp_at = excluded.last_xp_at
    WHERE last_xp_at IS NULL OR last_xp_at <= :at-(SELECT cooldown FROM rate)
    RETURNING xp,(SELECT points FROM rate) points`;
  const member_stats_query = database.prepare(`
    SELECT xp, reputation FROM member_stats WHERE guild_id = ? AND user_id = ?
  `);
  const rank_query = database.prepare(`
    SELECT COUNT(*) + 1 AS position FROM member_stats
    WHERE guild_id = ? AND xp > 0 AND (xp > ? OR (xp = ? AND user_id < ?))
  `);
  const leaderboard_query = database.prepare(`
    SELECT user_id, xp FROM member_stats WHERE guild_id = ? AND xp > 0
    ORDER BY xp DESC, user_id LIMIT 10
  `);
  const reputation_cooldown_query = database.prepare(`
    SELECT last_given_at FROM reputation_cooldowns WHERE guild_id = ? AND user_id = ?
  `);
  const set_reputation_cooldown_query = database.prepare(`
    INSERT INTO reputation_cooldowns (guild_id, user_id, last_given_at) VALUES (?, ?, ?)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET last_given_at = excluded.last_given_at
  `);
  const award_reputation_query = database.prepare(`
    INSERT INTO member_stats (guild_id, user_id, reputation) VALUES (?, ?, 1)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET reputation = reputation + 1
    RETURNING reputation
  `);
  const suggestions_channel_query = database.prepare(`
    SELECT channel_id FROM suggestions_channels WHERE guild_id = ?
  `);
  const set_suggestions_channel_query = database.prepare(`
    INSERT INTO suggestions_channels (guild_id, channel_id) VALUES (?, ?)
    ON CONFLICT (guild_id) DO UPDATE SET channel_id = excluded.channel_id
  `);
  const clear_suggestions_channel_query = database.prepare(`
    DELETE FROM suggestions_channels WHERE guild_id = ?
  `);
  const onboarding_query = database.prepare(`
    SELECT auto_role_id, welcome_channel_id, rules_channel_id, welcome_message, self_role_ids
    FROM onboarding_settings WHERE guild_id = ?
  `);
  const auto_role_query = database.prepare(`
    INSERT INTO onboarding_settings (guild_id, auto_role_id) VALUES (?, ?)
    ON CONFLICT (guild_id) DO UPDATE SET auto_role_id = excluded.auto_role_id
  `);
  const welcome_query = database.prepare(`
    INSERT INTO onboarding_settings (guild_id, welcome_channel_id, rules_channel_id, welcome_message) VALUES (?, ?, ?, ?)
    ON CONFLICT (guild_id) DO UPDATE SET
      welcome_channel_id = excluded.welcome_channel_id,
      rules_channel_id = excluded.rules_channel_id,
      welcome_message = excluded.welcome_message
  `);
  const self_roles_query = database.prepare(`
    INSERT INTO onboarding_settings (guild_id, self_role_ids) VALUES (?, ?)
    ON CONFLICT (guild_id) DO UPDATE SET self_role_ids = excluded.self_role_ids
  `);

  function award_xp(guild_id, user_id, now = Date.now()) {
    const row = stmt(award_xp_sql).get({g:guild_id,u:user_id,at:now});
    if (!row) return null;

    const { level } = get_level_progress(row.xp);
    return { xp: row.xp, level, leveled_up: level > get_level_progress(row.xp - row.points).level };
  }

  function get_member_stats(guild_id, user_id) {
    const { xp, reputation } = member_stats_query.get(guild_id, user_id) ?? { xp: 0, reputation: 0 };
    const position = xp > 0 ? rank_query.get(guild_id, xp, xp, user_id).position : null;

    return { xp, reputation, position, ...get_level_progress(xp) };
  }

  function get_leaderboard(guild_id) {
    return leaderboard_query.all(guild_id);
  }

  function give_reputation(guild_id, giver_id, recipient_id, now = Date.now()) {
    if (giver_id === recipient_id) throw new Error("cannot give reputation to yourself");

    database.exec("BEGIN IMMEDIATE");
    try {
      const cooldown = reputation_cooldown_query.get(guild_id, giver_id);
      if (cooldown && now < cooldown.last_given_at + reputation_cooldown_ms) {
        database.exec("COMMIT");
        return { retry_at: cooldown.last_given_at + reputation_cooldown_ms };
      }

      set_reputation_cooldown_query.run(guild_id, giver_id, now);
      const { reputation } = award_reputation_query.get(guild_id, recipient_id);
      database.exec("COMMIT");
      return { reputation };
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }

  function get_suggestions_channel(guild_id) {
    return suggestions_channel_query.get(guild_id)?.channel_id ?? null;
  }

  function set_suggestions_channel(guild_id, channel_id) {
    if (channel_id === null) clear_suggestions_channel_query.run(guild_id);
    else set_suggestions_channel_query.run(guild_id, channel_id);
  }

  function get_onboarding(guild_id) {
    const row = onboarding_query.get(guild_id);
    return {
      auto_role_id: row?.auto_role_id ?? null,
      welcome_channel_id: row?.welcome_channel_id ?? null,
      rules_channel_id: row?.rules_channel_id ?? null,
      welcome_message: row?.welcome_message ?? null,
      self_role_ids: JSON.parse(row?.self_role_ids ?? "[]")
    };
  }

  function set_auto_role(guild_id, role_id) {
    auto_role_query.run(guild_id, role_id);
  }

  function set_welcome(guild_id, channel_id, rules_channel_id = null, message = null) {
    welcome_query.run(guild_id, channel_id, rules_channel_id, message);
  }

  function set_self_roles(guild_id, role_ids) {
    self_roles_query.run(guild_id, JSON.stringify(role_ids));
  }

  function close() {
    database.close();
  }

  const {contribution,...journal} = create_journal(database);
  const stores = {
    ...create_preferences(database),
    ...journal,
    schema_version:()=>database.prepare("PRAGMA user_version").get().user_version,
    ...create_event_registration(database),
    ...create_playlist_exchange(database),
    ...create_challenge_store(database,contribution),
    ...create_history_store(database),
    ...create_reminder_store(database),
    ...create_moderation_store(database),
    ...create_feature_store(database),
    ...create_community_store(database), ...create_personal_store(database), ...create_commerce_store(database),
    award_xp,
    get_member_stats,
    get_leaderboard,
    give_reputation,
    get_suggestions_channel,
    set_suggestions_channel,
    get_onboarding,
    set_auto_role,
    set_welcome,
    set_self_roles,
    close
  };
  migrate(database);
  return stores;
}

module.exports = { create_store };
