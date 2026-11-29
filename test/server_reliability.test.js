const test = require("node:test");
const assert = require("node:assert/strict");
const { ChannelType: C, Collection, PermissionFlagsBits: P, PermissionsBitField } = require("discord.js");
const { create_store } = require("../src/services/store");
const { setup_layout } = require("../src/services/server_layout");
const { announce_release, start_release_probe } = require("../src/services/releases");
const { execute: voice_event } = require("../src/events/lounge_voice_update");
const { cleanup_empty_lounge, recover_lounges } = require("../src/services/lounge");
const { open_ticket } = require("../src/services/tickets");

function fixture(ctx) {
  const store = create_store(":memory:");
  ctx.after(() => store.close());
  const client = { store, user: { id: "bot" } },
    all = new PermissionsBitField(P.Administrator);
  const guild = {
    id: "g",
    client,
    members: { me: { id: "bot", permissions: all }, cache: new Collection() },
    roles: { everyone: { id: "g" }, cache: new Collection() },
    channels: { cache: new Collection() },
    voiceStates: { cache: new Collection() }
  };
  const posts = [],
    creations = [];
  let seq = 0;
  function make(id, name, type, overwrites = []) {
    const history = new Collection();
    const ch = {
      id,
      name,
      type,
      guild,
      client,
      members: new Collection(),
      deletable: true,
      isSendable: () => true,
      permissionsFor: () => all,
      permissionOverwrites: {
        cache: new Collection(
          overwrites.map(o => [
            o.id,
            { ...o, allow: new PermissionsBitField(o.allow), deny: new PermissionsBitField(o.deny) }
          ])
        )
      },
      setTopic: async topic => {
        ch.topic = topic;
      },
      delete: async () => guild.channels.cache.delete(ch.id),
      messages: { fetch: async arg => (typeof arg === "object" ? history : history.get(arg)) },
      async send(payload) {
        const m = {
          id: String(++seq),
          author: client.user,
          embeds: payload.embeds?.map(e => e.toJSON()) ?? [],
          components: (payload.components ?? []).map(r => ({
            components: r.toJSON().components.map(b => ({ customId: b.custom_id }))
          })),
          async edit(next) {
            this.embeds = next.embeds?.map(e => e.toJSON()) ?? this.embeds;
          }
        };
        posts.push({ ch, m, payload });
        history.set(m.id, m);
        return m;
      }
    };
    guild.channels.cache.set(id, ch);
    return ch;
  }
  guild.channels.create = async opts => {
    creations.push(opts);
    return make(String(++seq), opts.name, opts.type, opts.permissionOverwrites);
  };
  guild.channels.fetch = async id =>
    guild.channels.cache.get(id) ?? Promise.reject(Object.assign(new Error("gone"), { code: 10003 }));
  return { store, guild, client, posts, creations, make };
}

test("room joins resolve an uncached member, recover an existing named hub, and keep occupied rooms", async ctx => {
  const f = fixture(ctx),
    hub = f.make("hub", "＋・join to create", C.GuildVoice);
  const state = { id: "u", channelId: hub.id, channel: hub, client: f.client, guild: f.guild, member: null };
  f.guild.voiceStates.cache.set("u", state);
  const member = {
    id: "u",
    user: { bot: false },
    displayName: "Host",
    voice: {
      channelId: "hub",
      async setChannel(ch) {
        this.channelId = ch.id;
        state.channelId = ch.id;
        state.channel = ch;
      }
    }
  };
  f.guild.members.fetch = async id => {
    assert.equal(id, "u");
    return member;
  };
  await voice_event({ channelId: null }, state);
  const room = f.store.get_owned_lounge("g", "u");
  assert.ok(room);
  assert.equal(member.voice.channelId, room.channel_id);
  assert.equal(await cleanup_empty_lounge(f.guild, room.channel_id), false);
  member.voice.channelId = state.channelId = "hub";
  state.channel = hub;
  await recover_lounges(f.guild);
  assert.equal(f.creations.length, 1);
  assert.equal(member.voice.channelId, room.channel_id);
  f.store.set_settings("g", { lounge_disabled: 1 });
  member.voice.channelId = state.channelId = "hub";
  state.channel = hub;
  await voice_event({ channelId: null }, state);
  assert.equal(member.voice.channelId, "hub");
});

test("layout reuses decorated channels, creates a private ticket area and maintains one panel and directory", async ctx => {
  const f = fixture(ctx);
  f.make("v", "＋・join to create", C.GuildVoice);
  f.make("news", "📣・announcements", C.GuildAnnouncement);
  f.make("guide", "guide", C.GuildText);
  f.make("music", "🎵・music", C.GuildText);
  f.make("desk", "ticket", C.GuildText);
  const first = await setup_layout(f.guild);
  assert.deepEqual(first.created, []);
  assert.deepEqual(first.notices, []);
  assert.equal(f.creations.length, 1);
  const private_area = f.creations[0];
  assert.equal(private_area.type, C.GuildCategory);
  assert.deepEqual(private_area.permissionOverwrites[0].deny, [P.ViewChannel]);
  assert.equal(f.store.get_settings("g").ticket_staff_role_id, null);
  const again = await setup_layout(f.guild);
  assert.deepEqual(again.directory, first.directory);
  assert.equal(f.posts.length, 2);
  assert.equal(f.creations.length, 1);
  const user = { id: "opener" };
  const reply = [];
  const i = {
    client: f.client,
    guild: f.guild,
    user,
    deferred: false,
    deferReply: async function () {
      this.deferred = true;
    },
    editReply: async p => reply.push(p)
  };
  await open_ticket(i);
  const creation = f.creations.at(-1);
  assert.equal(creation.type, C.GuildText);
  assert.deepEqual(
    creation.permissionOverwrites.map(x => x.id),
    ["g", "opener", "bot"]
  );
  assert.equal(
    creation.permissionOverwrites.some(o => o.allow?.includes(P.ManageRoles)),
    false
  );
  f.store.set_settings("g", { tickets_disabled: 1 });
  await open_ticket(i);
  assert.match(reply.at(-1).content, /already have a ticket/);
});

test("release posts respect quiet hours, retry errors, and deduplicate concurrent ticks and database loss", async ctx => {
  const f = fixture(ctx),
    ch = f.make("news", "📣・announcements", C.GuildText),
    at = Date.parse("2031-05-01T06:00:00Z");
  f.store.set_settings("g", { quiet_start: "23:00", quiet_end: "08:00" });
  assert.equal(await announce_release(f.guild, at), "quiet");
  assert.equal(f.posts.length, 0);
  const send = ch.send;
  ch.send = async () => {
    throw Error("offline");
  };
  await assert.rejects(announce_release(f.guild, at + 7200000), /offline/);
  ch.send = send;
  await Promise.all([announce_release(f.guild, at + 7200000), announce_release(f.guild, at + 7200000)]);
  assert.equal(f.posts.length, 1);
  await announce_release(f.guild, at + 7201000);
  assert.equal(f.posts.length, 1);
  assert.deepEqual(f.posts[0].payload.allowedMentions, { parse: [] });
  const empty = create_store(":memory:");
  ctx.after(() => empty.close());
  f.client.store = empty;
  await announce_release(f.guild, at + 7200000);
  assert.equal(f.posts.length, 1);
});

test("the Railway release receipt uses one real check result and never reports a failed check as successful", async ctx => {
  ctx.mock.method(console, "warn", () => {});
  const client = {};
  let calls = 0,
    finish;
  const pending = new Promise(resolve => {
    finish = resolve;
  });
  const check = async () => {
    calls++;
    await pending;
    throw Object.assign(new Error(), { code: "BOT_CHECK" });
  };
  const first = start_release_probe(client, check),
    again = start_release_probe(client, check);
  assert.equal(first, again);
  assert.equal(first.pending, true);
  finish();
  await first.done;
  assert.equal(calls, 1);
  assert.equal(first.pending, false);
  assert.equal(first.failure, "BOT_CHECK");
  assert.equal(first.result, undefined);
});

test("a local announcement is promoted in-place when the same build goes live on another host", async ctx => {
  const f = fixture(ctx);
  f.make("news", "📣・announcements", C.GuildText);
  const now = Date.parse("2031-05-01T12:00:00Z");
  assert.equal(await announce_release(f.guild, now, { preview: true }), "announced");
  assert.equal(await announce_release(f.guild, now, { preview: true }), "announced");
  assert.equal(f.posts[0].m.embeds[0].description, "Update ready locally · Not deployed yet.");
  const deployed_store = create_store(":memory:");
  ctx.after(() => deployed_store.close());
  f.client.store = deployed_store;
  assert.equal(await announce_release(f.guild, now), "delivered");
  assert.equal(f.posts.length, 1);
  assert.match(f.posts[0].m.embeds[0].footer.text, /Afterhours release/);
  assert.doesNotMatch(f.posts[0].m.embeds[0].description, /Not deployed/);
});
