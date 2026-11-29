const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { create_store } = require("../src/services/store");
const { feedback } = require("../src/services/daily_challenge");
const { create_preview_store } = require("../src/services/release_store");

const day = 86400000;
function fixture(t) {
  const s = create_store(":memory:");
  t.after(() => s.close());
  return s;
}
function path_for(t) {
  const dir = mkdtempSync(join(tmpdir(), "afterhours-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "bot.sqlite");
}

test("legacy playlist order survives migration, conflicting renames, moves and reopening", t => {
  const path = path_for(t),
    legacy = new DatabaseSync(path);
  legacy.exec(`CREATE TABLE playlists(guild TEXT,user TEXT,name TEXT COLLATE NOCASE,PRIMARY KEY(guild,user,name)) STRICT;
    CREATE TABLE playlist_tracks(guild TEXT,user TEXT,name TEXT COLLATE NOCASE,url TEXT,title TEXT,PRIMARY KEY(guild,user,name,url)) STRICT;
    INSERT INTO playlists VALUES('g','u','Mix'),('g','u','Taken'),('g','v','Mix');
    INSERT INTO playlist_tracks VALUES('g','u','Mix','z','First'),('g','v','Mix','m','Private'),('g','u','Mix','a','Next');`);
  legacy.close();
  const s = create_store(path);
  try {
    assert.deepEqual(
      s.playlist_tracks("g", "u", "Mix").map(x => x.url),
      ["z", "a"]
    );
    assert.equal(s.rename_playlist("g", "u", "Mix", "taken"), false);
    assert.equal(s.rename_playlist("g", "u", "mix", "Set"), true);
    s.add_track("g", "u", "Set", "c", "Last");
    assert.equal(s.move_track("g", "u", "Set", 3, 1), true);
    assert.equal(s.move_track("g", "u", "Set", 4, 1), false);
  } finally {
    s.close();
  }
  const again = create_store(path);
  try {
    assert.deepEqual(
      again.playlist_tracks("g", "u", "set").map(x => x.url),
      ["c", "z", "a"]
    );
    assert.deepEqual(
      again.playlist_tracks("g", "v", "mix").map(x => x.url),
      ["m"]
    );
  } finally {
    again.close();
  }
  const check = new DatabaseSync(path);
  try {
    assert.equal(check.prepare("PRAGMA quick_check").get().quick_check, "ok");
  } finally {
    check.close();
  }
});

test("an incompatible database is refused without leaving newly initialized tables", t => {
  const path = path_for(t),
    db = new DatabaseSync(path);
  db.exec("CREATE TABLE keeper(value TEXT); INSERT INTO keeper VALUES('unchanged'); PRAGMA user_version=300;");
  db.close();
  assert.throws(() => create_store(path), /newer/);
  const check = new DatabaseSync(path);
  try {
    assert.deepEqual(
      check
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map(r => r.name),
      ["keeper"]
    );
    assert.equal(check.prepare("SELECT value FROM keeper").get().value, "unchanged");
  } finally {
    check.close();
  }
});

test("local release previews can write receipts without migrating a previous installation", t => {
  const path = path_for(t),
    db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE guild_settings(guild_id TEXT PRIMARY KEY,updates_channel_id TEXT); INSERT INTO guild_settings VALUES('g','news');"
  );
  const preview = create_preview_store(path);
  try {
    assert.equal(preview.get_settings("g").updates_channel_id, "news");
    preview.save_post("g", "preview:local", "news", "msg");
    assert.equal(preview.get_post("g", "preview:local").message, "msg");
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM pragma_table_info('guild_settings')").get().n, 2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table'").get().n, 2);
  } finally {
    preview.close();
    db.close();
  }
});

test("daily lock rejects repeated guesses, reveals only at completion, caps attempts and isolates members", t => {
  const path = path_for(t),
    s = create_store(path),
    db = new DatabaseSync(path),
    code = "654";
  db.prepare("INSERT INTO challenge_cards VALUES('g','u',4,'[]',0,1,0,0,?)").run(code);
  db.close();
  assert.deepEqual(feedback("123", "132"), { exact: 1, misplaced: 2 });
  try {
    const guesses = ["123", "124", "125", "126", "132", "134", "135"].filter(g => g !== code);
    const attempt = guess => s.daily_challenge("g", "u", guess, 4 * day);
    assert.equal(attempt("111").status, "invalid");
    assert.equal(attempt(guesses[0]).reveal, null);
    assert.equal(attempt(guesses[0]).status, "duplicate");
    for (const guess of guesses.slice(1, 6)) attempt(guess);
    assert.equal(attempt(code).status, "closed");
    assert.equal(attempt().reveal, code);
    assert.equal(attempt().reward, 0);
    assert.deepEqual(s.daily_challenge("g", "other", null, 4 * day).guesses, []);
  } finally {
    s.close();
  }
});

test("daily and Monday-based weekly rewards are atomic across connections and survive restarts", t => {
  const path = path_for(t),
    first = create_store(path),
    second = create_store(path),
    db = new DatabaseSync(path);
  try {
    for (let d = 4; d <= 10; d++) {
      const opening = first.daily_challenge("g", "u", "123", d * day);
      const code = db.prepare("SELECT code FROM challenge_cards WHERE guild='g' AND user='u'").get().code;
      assert.equal(opening.reward || first.daily_challenge("g", "u", code, d * day).reward, d === 6 ? 100 : 25);
      assert.equal(second.daily_challenge("g", "u", code, d * day).reward, 0);
    }
    assert.equal(first.get_member_stats("g", "u").xp, 250);
    assert.equal(first.daily_challenge("g", "u", null, 11 * day).weekly, 0);
    assert.deepEqual(second.badges("g", "u"), ["Puzzle regular"]);
    assert.equal(second.get_member_stats("other", "u").xp, 0);
    assert.equal(first.daily_challenge("g", "u", "123", 4 * day).reward, 0);
  } finally {
    first.close();
    second.close();
    db.close();
  }
  const again = create_store(path);
  try {
    assert.equal(again.daily_challenge("g", "u", null, 11 * day).wins, 7);
  } finally {
    again.close();
  }
});

test("listening history is bounded, opt-in and erased without changing another listener", t => {
  const s = fixture(t),
    add = (u, n) => s.track_started("g", u, "abcdefghijk", `Title ${n}`, n);
  add("u", 0);
  assert.deepEqual(s.recent_tracks("g", "u"), []);
  s.set_history("g", "u", true);
  s.set_history("g", "v", true);
  add("v", 1);
  for (let n = 1; n <= 27; n++) add("u", n);
  const rows = s.recent_tracks("g", "u");
  assert.equal(rows.length, 25);
  assert.equal(rows.at(-1).title, "Title 3");
  assert.equal(rows[0].title, "Title 27");
  s.set_history("g", "u", false);
  add("u", 28);
  assert.deepEqual(s.recent_tracks("g", "u"), []);
  assert.equal(s.recent_tracks("g", "v").length, 1);
});

test("case retention, suggestion transitions and stock validation are scoped at write time", t => {
  const s = fixture(t);
  s.record_case("c", "g", "u", "staff", "warn", "reason", null, 100);
  assert.equal(s.record_case("c", "g", "u", "staff", "warn", "reason", null, 101), 0);
  assert.equal(s.member_cases("g", "u", 1, 100).length, 1);
  assert.equal(s.member_cases("other", "u", 1, 100).length, 0);
  assert.equal(s.purge_cases(100 + 90 * day).changes, 1);
  s.add_idea("g", "ch", "msg");
  assert.equal(s.review_idea("g", "ch", "msg", "implemented"), 0);
  assert.equal(s.review_idea("g", "other", "msg", "accepted"), 0);
  assert.equal(s.review_idea("g", "ch", "msg", "accepted"), 1);
  assert.equal(s.review_idea("g", "ch", "msg", "declined"), 0);
  assert.equal(s.review_idea("g", "ch", "msg", "implemented"), 1);
  const order = { guild_id: "g", product_id: "p", amount: 1000 };
  assert.equal(s.reserve_order(order), false);
  s.set_product("g", "p", "P", 1000, false);
  assert.equal(s.reserve_order(order), false);
  s.set_product("g", "p", "P", 2000, true);
  assert.equal(s.reserve_order(order), false);
});
