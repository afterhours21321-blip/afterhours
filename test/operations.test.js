const assert = require("node:assert/strict");
const test = require("node:test");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { Collection, PermissionsBitField, PermissionFlagsBits: P, OverwriteType, ChannelType } = require("discord.js");
const { create_store } = require("../src/services/store");
const { open_checkout } = require("../src/services/orders");
const { plan_lock, manage_access } = require("../src/services/lounge_lock");
const desk = require("../src/features/ticket_desk");
const music = require("../src/features/music_library");
const { lookup_lyrics } = require("../src/services/lyrics");

function open_store(ctx) {
  const s = create_store(":memory:");
  ctx.after(() => s.close());
  return s;
}

test("an existing installation keeps its settings, AI room and open ticket through repeated migrations", ctx => {
  const dir = mkdtempSync(join(tmpdir(), "afterhours-upgrade-")),
    path = join(dir, "guild.sqlite");
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE guild_settings(guild_id TEXT PRIMARY KEY,language TEXT NOT NULL DEFAULT 'en',banner_url TEXT,lounge_hub_id TEXT,ticket_category_id TEXT,ticket_staff_role_id TEXT) STRICT;
    INSERT INTO guild_settings VALUES('g','id',NULL,'voice','tickets','staff');
    CREATE TABLE tickets(channel_id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,opener_id TEXT NOT NULL,staff_role_id TEXT NOT NULL,created_at INTEGER NOT NULL,closed_at INTEGER) STRICT;
    INSERT INTO tickets VALUES('ch','g','u','staff',10,NULL);
    CREATE TABLE ai_chat_channels(guild_id TEXT PRIMARY KEY,channel_id TEXT NOT NULL) STRICT; INSERT INTO ai_chat_channels VALUES('g','ai');`);
  db.close();
  for (let n = 0; n < 2; n++) {
    const s = create_store(path);
    try {
      assert.equal(s.get_settings("g").language, "id");
      assert.equal(s.get_settings("g").lounge_hub_id, "voice");
      assert.equal(s.get_settings("g").ai_member_seconds, 10);
      assert.equal(s.get_ai_chat_channel("g"), "ai");
      assert.equal(s.get_open_ticket("g", "u").priority, "normal");
      if (!n) s.set_settings("g", { prefix: "!" });
      else assert.equal(s.get_settings("g").prefix, "!");
    } finally {
      s.close();
    }
  }
});

test("the last unit is reserved before contacting Midtrans; verified payments, single-use rewards and histories stay independent", async ctx => {
  const s = open_store(ctx);
  s.set_product("g", "pass", "Lounge pass", 1000, true);
  s.stock_limit("g", "pass", 1);
  const product = s.get_product("g", "pass");
  let finish;
  const client = {
    store: s,
    payments: {
      gateway: {
        create_checkout: () =>
          new Promise(resolve => {
            finish = resolve;
          })
      }
    }
  };
  const first = open_checkout(client, "g", "alice", product);
  const second = await open_checkout(client, "g", "bob", product);
  assert.deepEqual(second, { sold_out: true });
  assert.equal(s.inventory("g")[0].reserved, 1);
  finish("https://example.com/test");
  const { order } = await first;
  assert.equal(s.deliver_order("g", order.order_id, "access"), 0);
  s.update_order_status(order, "paid", "tx");
  assert.equal(s.inventory("g")[0].sales, 1);
  assert.equal(s.inventory("g")[0].reserved, 0);
  assert.equal(s.deliver_order("g", order.order_id, "access"), 1);
  assert.equal(s.deliver_order("g", order.order_id, "second delivery"), 0);
  assert.equal(s.stock_limit("g", "pass", 0), false);
  const code = s.issue_code("g", "Bonus pin");
  assert.equal(s.redeem_code("elsewhere", "bob", code), undefined);
  assert.equal(s.redeem_code("g", "alice", code.toLowerCase()), "Bonus pin");
  assert.equal(s.redeem_code("g", "bob", code), undefined);
  assert.deepEqual(s.history("g", "bob", 5, 0), []);
  assert.deepEqual(
    s
      .history("g", "alice", 5, 0)
      .map(r => r.delivery)
      .sort(),
    ["Bonus pin", "access"]
  );
  s.update_order_status(order, "refunded", "tx");
  client.payments.gateway.create_checkout = async () => {
    throw Object.assign(Error("rejected"),{status:422});
  };
  await assert.rejects(open_checkout(client, "g", "bob", product), /rejected/);
  assert.equal(s.inventory("g")[0].reserved, 0);
  const at = Date.now() + 11000;
  let attempts = 0;
  client.payments.gateway.create_checkout = async () => { attempts++; throw Error("connection lost"); };
  const uncertain = await open_checkout(client,"g","bob",product,"all",at);
  assert.equal(uncertain.unconfirmed,true);
  assert.equal(s.inventory("g")[0].reserved,1);
  assert.equal((await open_checkout(client,"g","bob",product,"all",at+15000)).order.order_id,uncertain.order.order_id);
  assert.equal(attempts,1);
});

test("ticket owners cannot export; claims are exclusive and manager-only transcript retention is enforced", async ctx => {
  const s = open_store(ctx),
    now = Date.now(),
    answers = [],
    edits = [],
    user = { id: "opener" };
  let reads = 0;
  const message = (id, content, time) => ({
    id,
    content,
    createdTimestamp: time,
    author: { username: "Author", id: "owner" },
    attachments: new Map()
  });
  const i = {
    client: { store: s },
    guild: { id: "g" },
    channelId: "ticket",
    user,
    member: { roles: { cache: new Set() } },
    memberPermissions: new PermissionsBitField([P.ViewChannel, P.ReadMessageHistory]),
    channel: {
      messages: {
        fetch: async () => {
          reads++;
          return new Map([
            ["3", message("3", "AFTER", now + 100)],
            ["2", message("2", "second", now - 20)],
            ["1", message("1", "first", now - 30)]
          ]);
        }
      }
    },
    options: { getInteger: () => 0, getString: () => "managers" },
    reply: async p => answers.push(p),
    deferReply: async p => answers.push(p),
    editReply: async p => edits.push(p)
  };
  s.add_ticket("ticket", "g", "opener", "staff", now - 1000);
  await desk.execute(i, "transcript");
  assert.equal(reads, 0);
  i.member.roles.cache.add("staff");
  i.user = { id: "staff1" };
  await desk.execute(i, "claim");
  i.user = { id: "staff2" };
  await desk.execute(i, "claim");
  assert.equal(s.get_ticket("ticket").claimed_by, "staff1");
  assert.match(answers.at(-1).content, /staff1/);
  s.close_ticket("ticket", "g", now);
  s.set_settings("g", { transcript_access: "managers" });
  await desk.execute(i, "transcript");
  assert.equal(reads, 0);
  i.memberPermissions = new PermissionsBitField(P.Administrator);
  await desk.execute(i, "transcript");
  await desk.execute(i, "transcript");
  assert.equal(reads, 1);
  assert.equal(answers.at(-1).flags, 64);
  const text = edits.at(-1).files[0].attachment.toString();
  assert.match(text, /first[\s\S]*second/);
  assert.doesNotMatch(text, /AFTER/);
  await desk.execute(i, "transcript_policy");
  assert.equal(s.transcript("g", "ticket", 0), undefined);
  await desk.execute(i, "transcript");
  assert.equal(reads, 1);
  assert.match(answers.at(-1).content, /retention/);
});

test("locking a role-gated lounge preserves the old access rules and unrelated staff changes on unlock", () => {
  const perms = n => new PermissionsBitField(n),
    full = perms(P.Administrator);
  function cache(entries) {
    return new Collection(entries.map(e => [e.id, { ...e, allow: perms(e.allow), deny: perms(e.deny) }]));
  }
  const initial = [
    { id: "guild", type: OverwriteType.Role, allow: 0n, deny: P.Connect },
    { id: "listeners", type: OverwriteType.Role, allow: P.Connect, deny: 0n }
  ];
  const room = { owner_id: "host", guild_id: "guild" };
  const ch = {
    guild: { members: { me: { id: "bot" } }, roles: { cache: new Set(["guild", "listeners"]) } },
    permissionsFor: () => full,
    permissionOverwrites: { cache: cache(initial) }
  };
  const locked = plan_lock(ch, room, false);
  const row = id => locked.overwrites.find(e => e.id === id);
  assert.ok(row("listeners").deny & P.Connect);
  assert.ok(row("host").allow & P.Connect);
  assert.ok(row("guild").deny & P.Connect);
  row("listeners").deny |= P.Speak;
  ch.permissionOverwrites.cache = cache(locked.overwrites);
  const restored = plan_lock(ch, { ...room, lock_state: locked.snapshot }, true).overwrites;
  assert.equal(restored.length, 2);
  assert.equal(restored.find(e => e.id === "guild").deny, P.Connect);
  assert.equal(restored.find(e => e.id === "listeners").allow, P.Connect);
  assert.equal(restored.find(e => e.id === "listeners").deny, P.Speak);
});

test("a lounge guest cannot claim while the host is present or while they own another room", async ctx => {
  const s = open_store(ctx),
    ch = { id: "room", members: new Set(["host", "guest"]) };
  s.add_lounge(ch.id, "g", "host");
  const i = {
    client: { store: s },
    guild: { id: "g" },
    user: { id: "guest" },
    reply: async () => {},
    deferReply: async () => {},
    editReply: async () => {}
  };
  const claim = () => manage_access(i, "claim", ch, s.get_lounge(ch.id));
  await claim();
  assert.equal(s.get_lounge(ch.id).owner_id, "host");
  ch.members.delete("host");
  s.add_lounge("other", "g", "guest");
  await claim();
  assert.equal(s.get_lounge(ch.id).owner_id, "host");
  s.remove_lounge("other", "g");
  await claim();
  assert.equal(s.get_lounge(ch.id).owner_id, "guest");
  ch.members.add("listener");
  i.options = { getUser: () => ({id:"listener",bot:false}) };
  await manage_access(i,"transfer",ch,s.get_lounge(ch.id));
  assert.equal(s.get_lounge(ch.id).owner_id,"listener");
});

test("personal playlists queue only their owner's tracks, in order, and respect existing voice sessions", async ctx => {
  const s = open_store(ctx),
    urls = ["aaaaaaaaaaa", "bbbbbbbbbbb"].map(id => `https://www.youtube.com/watch?v=${id}`);
  s.create_playlist("g", "member", "Set");
  urls.forEach((url, n) => s.add_track("g", "member", "set", url, `Track ${n}`));
  s.create_playlist("g", "other", "Set");
  s.add_track("g", "other", "set", "https://www.youtube.com/watch?v=ccccccccccc", "Private");
  const voice = {
    id: "v",
    type: ChannelType.GuildVoice,
    joinable: true,
    speakable: true,
    members: new Collection([["member", { user: { bot: false } }]])
  };
  const member = { voice: { channel: voice, channelId: "v" } },
    guild = { id: "g", members: { cache: new Map([["member", member]]), me: { voice: { channelId: "different" } } } };
  let queued, resolved, queue;
  const replies = [];
  const i = {
    guild,
    guildId: "g",
    user: { id: "member" },
    member,
    options: { getString: () => "Set" },
    deferReply: async () => {},
    editReply: async r => replies.push(r),
    client: {
      store: s,
      distube: {
        getQueue: () => queue,
        createCustomPlaylist: async list => {
          resolved = list;
          return { songs: list };
        },
        play: async (_, pl, { metadata }) => {
          queued = pl.songs;
          queue = { songs: pl.songs.map(url => ({ url, name: url, metadata })) };
        }
      }
    }
  };
  await music.execute(i, "playlist_play");
  assert.equal(resolved, undefined);
  assert.match(replies.at(-1), /Join my voice channel/);
  guild.members.me.voice.channelId = null;
  await music.execute(i, "playlist_play");
  assert.deepEqual(queued, urls);
  assert.equal(s.remove_track("g", "other", "Set", urls[0]), 0);
  assert.equal(s.delete_playlist("g", "member", "Set"), 1);
  assert.equal(s.playlist_tracks("g", "other", "Set").length, 1);
  assert.deepEqual(s.playlist_tracks("g", "member", "Set"), []);
});

test("lyrics require both the recording match and a supported display license, with source attribution", async () => {
  const song = { name: "Artist - Blue Night (Official Audio)" };
  const row = {
    id: "42",
    artist_name: "Artist",
    name: "Blue Night",
    lyrics: "Example words",
    license_ccurl: "http://creativecommons.org/licenses/by-sa/3.0/"
  };
  const provider = entries => async url => {
    assert.equal(url.searchParams.get("artist_name"), "Artist");
    return Response.json({ headers: { status: "success" }, results: entries });
  };
  assert.equal(
    await lookup_lyrics(
      song,
      "id",
      provider([
        { ...row, artist_name: "Wrong" },
        { ...row, license_ccurl: "https://creativecommons.org/licenses/by-nc/4.0/" }
      ])
    ),
    null
  );
  const ok = await lookup_lyrics(song, "id", provider([row]));
  assert.equal(ok.license, "CC BY-SA 3.0");
  assert.match(ok.source, /jamendo\.com\/track\/42/);
  const traditional = await lookup_lyrics({ name: "Twinkle, Twinkle, Little Star" }, null);
  assert.match(traditional.lyrics, /diamond in the sky/);
  assert.equal(await lookup_lyrics({ name: "Unknown" }, null), null);
});
