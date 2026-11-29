const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { create_store } = require("../src/services/store");
const { week_number } = require("../src/services/journal");

function memory(t) {
  const s = create_store(":memory:");
  t.after(() => s.close());
  return s;
}
function disk(t) {
  const dir = mkdtempSync(join(tmpdir(), "ah-evolution-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "bot.sqlite");
}

test("a v6 case archive and ordered playlists survive the 2.1 migration and re-open", t => {
  const path = disk(t),
    db = new DatabaseSync(path);
  db.exec(`PRAGMA user_version=6; CREATE TABLE moderation_cases(id TEXT PRIMARY KEY,guild TEXT,target TEXT,actor TEXT,kind TEXT,reason TEXT,created INTEGER,minutes INTEGER) STRICT;
    INSERT INTO moderation_cases VALUES('old','g','u','mod','timeout','previous reason',20,5);
    CREATE TABLE ideas(guild TEXT NOT NULL,channel TEXT NOT NULL,message TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',created INTEGER NOT NULL,PRIMARY KEY(guild,channel,message)) STRICT;
    CREATE TABLE playlists(guild TEXT,user TEXT,name TEXT COLLATE NOCASE,PRIMARY KEY(guild,user,name)) STRICT;
    INSERT INTO playlists VALUES('g','u','Old');
    CREATE TABLE playlist_tracks(guild TEXT,user TEXT,name TEXT COLLATE NOCASE,url TEXT,title TEXT,position INTEGER,PRIMARY KEY(guild,user,name,url)) STRICT;
    INSERT INTO playlist_tracks VALUES('g','u','Old','second','B',2),('g','u','Old','first','A',1);`);
  db.close();
  for (let n = 0; n < 2; n++) {
    const s = create_store(path);
    try {
      assert.equal(s.find_case("g", "old", 30).reason, "previous reason");
      assert.equal(s.find_case("g", "old", 30).minutes, 5);
      assert.deepEqual(
        s.playlist_tracks("g", "u", "old").map(r => r.title),
        ["A", "B"]
      );
      assert.ok(s.schema_version() > 6);
    } finally {
      s.close();
    }
  }
  const check = new DatabaseSync(path);
  try {
    assert.equal(check.prepare("pragma quick_check").get().quick_check, "ok");
  } finally {
    check.close();
  }
});

test("failed v7 conversion rolls back the entire upgrade, including renamed tables", t => {
  const path = disk(t),
    db = new DatabaseSync(path);
  db.exec(`PRAGMA user_version=6;CREATE TABLE moderation_cases(id TEXT PRIMARY KEY,guild TEXT,target TEXT,actor TEXT,kind TEXT,reason TEXT,created INTEGER,minutes INTEGER);
    INSERT INTO moderation_cases VALUES('keep','g','u','m','unknown','preserve',0,NULL)`);
  db.close();
  assert.throws(() => create_store(path));
  const after = new DatabaseSync(path);
  try {
    assert.equal(after.prepare("pragma user_version").get().user_version, 6);
    assert.equal(after.prepare("SELECT reason FROM moderation_cases").get().reason, "preserve");
    assert.deepEqual(
      after
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map(r => r.name),
      ["moderation_cases"]
    );
  } finally {
    after.close();
  }
});

test("RSVP capacity, FIFO promotion and withdrawal remain consistent across two database connections", t => {
  const path = disk(t),
    a = create_store(path),
    b = create_store(path);
  try {
    a.add_event("e", "guild", "ch", "Games", "Details", 1000);
    a.publish_event("e", "card");
    a.rsvp("e", "existing", true);
    assert.equal(a.event_capacity("guild", "ch", "e", 1, 10), true);
    const r = (s, u, verb = "yes") => s.register_event("guild", "ch", "card", "e", u, verb, 10);
    assert.equal(r(a, "one").position, 1);
    assert.equal(r(b, "two").position, 2);
    assert.equal(r(b, "one").changed, undefined);
    assert.equal(b.register_event("other", "ch", "card", "e", "x", "yes", 10).state, "closed");
    r(b, "existing", "no");
    assert.equal(r(a, "one", "status").state, "going");
    assert.equal(r(b, "two", "status").position, 1);
    assert.equal(a.event_capacity("guild", "ch", "e", null, 10), true);
    assert.equal(r(b, "two", "status").state, "going");
    assert.equal(b.event_capacity("guild", "ch", "e", 1, 10), false);
    assert.equal(a.rsvp_count("e"), 2);
    b.cancel_event("guild", "ch", "e", 10);
    assert.equal(r(a, "three").state, "closed");
  } finally {
    a.close();
    b.close();
  }
});

test("share codes survive renames but copies never inherit sharing, ownership or later edits", t => {
  const s = memory(t);
  s.create_playlist("g", "a", "Night");
  s.add_track("g", "a", "Night", "1", "One");
  s.add_track("g", "a", "Night", "2", "Two");
  s.move_track("g", "a", "Night", 2, 1);
  const { share_code: code } = s.share_playlist("g", "a", "Night", true);
  s.rename_playlist("g", "a", "Night", "New");
  assert.equal(s.share_playlist("g", "b", "New", false), undefined);
  assert.equal(s.import_playlist("other", "b", "Copy", code), false);
  assert.equal(s.import_playlist("g", "b", "Copy", code), true);
  assert.equal(s.import_playlist("g", "b", "copy", code), false);
  s.remove_track("g", "a", "New", "2");
  s.share_playlist("g", "a", "New", false);
  assert.equal(s.import_playlist("g", "b", "Another", code), false);
  assert.deepEqual(
    s.playlist_tracks("g", "b", "Copy").map(r => r.url),
    ["2", "1"]
  );
  assert.notEqual(s.share_playlist("g", "b", "Copy", true).share_code, code);
});

test("stamps cannot be double claimed or double spent; a chosen title is isolated by owner and guild", t => {
  const s = memory(t);
  assert.equal(s.equip_title("g", "u", "night_owl"), false);
  for (let n = 0; n < 5; n++) s.award_xp("g", "u", 60000 * n);
  assert.equal(s.claim_stamps("g", "u", 400000), 2);
  assert.equal(s.claim_stamps("g", "u", 400001), 0);
  assert.equal(s.equip_title("g", "u", "night_owl", 400002), true);
  assert.equal(s.equip_title("g", "u", "night_owl"), true);
  assert.equal(s.journal("g", "u").balance, 0);
  assert.equal(s.equip_title("g", "u", "resident"), false);
  assert.equal(s.stamp_history("g", "u").length, 2);
  assert.equal(s.profile_title("g", "u"), "Night Owl");
  assert.equal(s.profile_title("other", "u"), undefined);
  assert.deepEqual(s.owned_titles("g", "v"), []);
  s.equip_title("g", "u", "off");
  assert.equal(s.profile_title("g", "u"), undefined);
  assert.deepEqual(s.owned_titles("g", "u"), ["night_owl"]);
});

test("community puzzle goal uses distinct solvers, locks its target and pays only participants once", t => {
  const path = disk(t),
    s = create_store(path),
    db = new DatabaseSync(path),
    now = Date.UTC(2026, 10, 24),
    day = Math.floor(now / 86400000);
  try {
    s.set_settings("g", { quest_target: 2 });
    for (const user of ["a", "b"]) {
      db.prepare(
        "INSERT INTO challenge_cards(guild,user,day,guesses,solved,week,weekly,wins,code) VALUES('g',?,?,'[]',0,?,0,0,'531')"
      ).run(user, day, week_number(now));
      assert.equal(s.daily_challenge("g", user, "531", now).reward, 25);
      assert.equal(s.daily_challenge("g", user, "531", now).reward, 0);
      s.set_settings("g", { quest_target: 9 });
    }
    assert.equal(s.journal("g", "a", now).count, 2);
    assert.equal(s.journal("g", "a", now).goal, 2);
    assert.equal(s.claim_stamps("g", "a", now), 3);
    assert.equal(s.claim_stamps("g", "a", now), 0);
    assert.equal(s.claim_stamps("g", "c", now), 0);
    s.prune_quests(now + 7 * 86400000);
    assert.equal(s.journal("g", "a", now + 7 * 86400000).goal, 9);
    assert.equal(s.journal("g", "a", now + 7 * 86400000).count, 0);
  } finally {
    db.close();
    s.close();
  }
});

test("board decisions retain notes only for valid transitions in the configured guild and channel", t => {
  const s = memory(t);
  s.add_idea("g", "ch", "m", 1, "games");
  assert.equal(s.review_idea("g", "wrong", "m", "accepted", "no"), 0);
  assert.equal(s.review_idea("g", "ch", "m", "accepted", "Next Friday", 2), 1);
  assert.equal(s.review_idea("g", "ch", "m", "declined", "late", 3), 0);
  assert.equal(s.review_idea("g", "ch", "m", "implemented", "Done", 4), 1);
  assert.deepEqual(
    s.idea_timeline("g", "ch", "m").map(r => r.note),
    ["Next Friday", "Done"]
  );
  assert.deepEqual(s.idea_page("g", "ch", "open", 1), []);
  assert.equal(s.idea_page("g", "ch", "implemented", 1)[0].category, "games");
});

test("event attendance requires a confirmed RSVP on the original card in the two-hour window", t => {
  const s = memory(t);
  s.add_event("e", "g", "ch", "Evening", "Meet", 1000);
  s.publish_event("e", "m");
  s.rsvp("e", "u", true);
  assert.equal(s.check_in("g", "ch", "m", "e", "u", 999), 0);
  assert.equal(s.check_in("g", "ch", "wrong", "e", "u", 1001), 0);
  assert.equal(s.check_in("g", "ch", "m", "e", "guest", 1001), 0);
  assert.equal(s.check_in("g", "ch", "m", "e", "u", 1001), 1);
  assert.equal(s.check_in("g", "ch", "m", "e", "u", 1002), 0);
  assert.equal(s.checkin_count("e"), 1);
  s.rsvp("e", "late", true);
  assert.equal(s.check_in("g", "ch", "m", "e", "late", 7201000), 0);
  assert.equal(s.journal("g", "u").cards.find(m => m.metric === "events").value, 1);
});

test("custom XP uses the server interval and exact award for level changes without duplicate timestamps", t => {
  const s = memory(t);
  s.set_settings("g", { xp_points: 50, xp_minutes: 2 });
  assert.equal(s.award_xp("g", "u", 0).xp, 50);
  assert.equal(s.award_xp("g", "u", 0), null);
  assert.equal(s.award_xp("g", "u", 119999), null);
  assert.deepEqual(s.award_xp("g", "u", 120000), { xp: 100, level: 1, leveled_up: true });
  assert.equal(s.award_xp("other", "u", 0).xp, 20);
  s.set_settings("g", { chat_xp: 0 });
  assert.equal(s.award_xp("g", "u", 360000), null);
  assert.throws(() => s.set_settings("g", { xp_minutes: 0 }));
});

test("templates, private settings and ticket history stay guild- and owner-scoped", t => {
  const s = memory(t);
  s.set_ticket_intro("g", "order", "Include the order reference");
  assert.equal(s.ticket_intro("g", "order"), "Include the order reference");
  assert.equal(s.ticket_intro("h", "order"), undefined);
  s.add_ticket("ch", "g", "a", "staff", 10);
  s.close_ticket("ch", "g", 12);
  s.add_ticket("other", "g", "b", "staff", 15);
  assert.deepEqual(
    s.ticket_history("g", "a", 1).map(r => [r.channel_id, r.closed_at]),
    [["ch", 12]]
  );
  s.set_preferences("g", "a", "Asia/Jakarta", false);
  assert.equal(s.preferences("g", "a").level_notices, 0);
  assert.equal(s.preferences("h", "a").zone, null);
  s.set_preferences("g", "a", null, true);
  assert.equal(s.preferences("g", "a").zone, null);
});
