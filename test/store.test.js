const assert = require("node:assert/strict");
const { mkdtempSync: make_temp_directory, rmSync: remove_path } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const { get_level_progress, xp_cooldown_ms } = require("../src/services/levels");
const { create_store } = require("../src/services/store");

test("XP is server-scoped, respects the cooldown, and announces level changes once", context => {
  const store = create_store(":memory:");
  context.after(() => store.close());

  assert.deepEqual(store.award_xp("guild_a", "member", 0), { xp: 20, level: 0, leveled_up: false });
  assert.equal(store.award_xp("guild_a", "member", xp_cooldown_ms - 1), null);
  assert.equal(store.award_xp("guild_b", "member", 0).xp, 20);

  for (let index = 1; index <= 3; index++) {
    assert.equal(store.award_xp("guild_a", "member", xp_cooldown_ms * index).leveled_up, false);
  }

  assert.deepEqual(store.award_xp("guild_a", "member", xp_cooldown_ms * 4), { xp: 100, level: 1, leveled_up: true });
  assert.deepEqual(get_level_progress(100), { level: 1, progress_xp: 0, needed_xp: 300 });
  assert.equal(store.get_member_stats("guild_b", "member").level, 0);
});

test("leaderboards show only the top ten and rank ties consistently", context => {
  const store = create_store(":memory:");
  context.after(() => store.close());

  for (let index = 11; index >= 0; index--) {
    store.award_xp("guild", `user_${String(index).padStart(2, "0")}`, 0);
  }
  store.award_xp("guild", "user_11", xp_cooldown_ms);
  store.give_reputation("guild", "user_00", "no_xp", 0);

  const leaderboard = store.get_leaderboard("guild");
  assert.equal(leaderboard.length, 10);
  assert.deepEqual(leaderboard.slice(0, 3).map(row => row.user_id), ["user_11", "user_00", "user_01"]);
  assert.equal(store.get_member_stats("guild", "user_04").position, 6);
  assert.equal(store.get_member_stats("guild", "no_xp").position, null);
});

test("XP, reputation cooldowns, and community settings survive reopening the database", context => {
  const directory = make_temp_directory(join(tmpdir(), "afterhours-test-"));
  const database_path = join(directory, "data", "afterhours.sqlite");
  let store = create_store(database_path);
  context.after(() => {
    store.close();
    remove_path(directory, { recursive: true, force: true });
  });

  const day_ms = 86_400_000;
  store.award_xp("guild_a", "friend", 1000);
  assert.equal(store.give_reputation("guild_a", "giver", "friend", 1000).reputation, 1);
  assert.throws(() => store.give_reputation("guild_a", "giver", "giver", 1000), /yourself/);
  store.set_suggestions_channel("guild_a", "suggestions");
  store.set_auto_role("guild_a", "member_role");
  store.set_welcome("guild_a", "welcome", "rules", "Welcome to the lounge!");
  store.set_self_roles("guild_a", ["music_role"]);
  store.close();
  store = create_store(database_path);

  assert.equal(store.get_member_stats("guild_a", "friend").xp, 20);
  assert.equal(store.award_xp("guild_a", "friend", 2000), null);
  assert.deepEqual(store.give_reputation("guild_a", "giver", "other_friend", 2000), { retry_at: 1000 + day_ms });
  assert.equal(store.give_reputation("guild_b", "giver", "friend", 2000).reputation, 1);
  assert.equal(store.give_reputation("guild_a", "giver", "friend", 1000 + day_ms).reputation, 2);
  assert.equal(store.award_xp("guild_b", "friend", 2000).xp, 20);

  assert.equal(store.get_suggestions_channel("guild_a"), "suggestions");
  assert.equal(store.get_suggestions_channel("guild_b"), null);
  store.set_suggestions_channel("guild_a", null);
  assert.equal(store.get_suggestions_channel("guild_a"), null);

  assert.deepEqual(store.get_onboarding("guild_a"), {
    auto_role_id: "member_role", welcome_channel_id: "welcome", rules_channel_id: "rules",
    welcome_message: "Welcome to the lounge!", self_role_ids: ["music_role"]
  });
  assert.equal(store.get_onboarding("guild_b").auto_role_id, null);
  store.set_welcome("guild_a", null);
  assert.equal(store.get_onboarding("guild_a").rules_channel_id, null);
  assert.deepEqual(store.get_onboarding("guild_a").self_role_ids, ["music_role"]);
});
