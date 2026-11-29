const assert = require("node:assert/strict");
const test = require("node:test");
const {
  ChannelType: channel_type, Collection: collection, PermissionFlagsBits: permissions, PermissionsBitField: permission_set
} = require("discord.js");
const { create_store } = require("../src/services/store");
const { handle_interaction_error } = require("../src/services/interaction_errors");
const { create_now_playing_embed } = require("../src/services/music_panel");
const { create_help_view } = require("../src/services/help_view");
const { open_ticket, close_ticket } = require("../src/services/tickets");
const { enter_lounge_hub, cleanup_empty_lounge } = require("../src/services/lounge");
const settings = require("../src/commands/community/settings");

test("timeouts and expired callbacks don't retry and don't print callback tokens", async context => {
  const logs = [];
  context.mock.method(console, "warn", message => logs.push(message));
  const replies = [];
  const interaction = { createdTimestamp: 1_000, async reply(payload) { replies.push(payload); } };
  const secret = "fake_callback_secret";
  const timeout = Object.assign(new Error("Connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" });
  const expired = Object.assign(new Error(`Unknown interaction https://discord.com/api/v10/interactions/123/${secret}/callback`), {
    code: 10062, url: `https://discord.com/api/v10/interactions/123/${secret}/callback`
  });

  await handle_interaction_error(interaction, "afterhours", timeout, 11_000);
  await handle_interaction_error(interaction, "afterhours", expired, 2_000);
  await handle_interaction_error(interaction, "afterhours", new Error("bad input"), 11_000);
  assert.equal(replies.length, 0);
  assert.match(logs[0], /UND_ERR_CONNECT_TIMEOUT/);
  assert.match(logs[1], /10062, 1000 ms old.*No reply retried/);
  assert.equal(logs.some(log => log.includes(secret)), false);

  await handle_interaction_error(interaction, "afterhours", new Error("bad input"), 1_100);
  assert.equal(replies.length, 1);
});

test("an acknowledged help menu error uses a private follow-up instead of rewriting the menu", async context => {
  context.mock.method(console, "warn", () => {});
  const replies = [];
  const interaction = {
    deferred: true,
    async editReply() { assert.fail("the original menu should stay available"); },
    async followUp(payload) { replies.push(payload); }
  };
  await handle_interaction_error(interaction, "afterhours_help", new Error("Could not build the next page"), 1_100, true);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, 64);
});

test("language and banner settings switch the panel and help together", async context => {
  const store = create_store(":memory:");
  context.after(() => store.close());
  const guild_id = "guild";
  const client = { store };
  const replies = [];
  const banner = "https://cdn.example.org/music-banner.png";
  const artwork = "https://i.ytimg.com/vi/example/hqdefault.jpg";
  let action = "language";
  let value = "id";
  const interaction = {
    client, guildId: guild_id, memberPermissions: new permission_set(permissions.ManageGuild),
    options: { getSubcommand: () => action, getString: () => value }, async reply(payload) { replies.push(payload); }
  };

  await settings.execute(interaction);
  assert.match(replies[0].content, /Bahasa Indonesia/);
  action = "banner";
  value = "http://cdn.example.org/unsuitable.png";
  await settings.execute(interaction);
  assert.equal(store.get_settings(guild_id).banner_url, null);
  value = banner;
  await settings.execute(interaction);
  assert.equal(store.get_settings(guild_id).banner_url, banner);
  assert.equal(store.get_settings("other_guild").language, "en");

  const queue = { id: guild_id, songs: [{ name: "Track", thumbnail: artwork, formattedDuration: "3:00" }],
    voice: {}, formattedCurrentTime: "0:28", volume: 50, repeatMode: 0 };
  const indonesian = create_now_playing_embed(queue, client).toJSON();
  assert.match(indonesian.title, /Sedang diputar/);
  assert.equal(indonesian.image.url, banner);
  assert.equal(indonesian.thumbnail.url, artwork);
  assert.match(create_help_view(client, "store", guild_id).embeds[0].toJSON().description, /pembayaran uji/);

  action = "language";
  value = "en";
  await settings.execute(interaction);
  action = "banner";
  value = null;
  await settings.execute(interaction);
  const english = create_now_playing_embed(queue, client).toJSON();
  assert.match(english.title, /Now playing/);
  assert.equal(english.image.url, artwork);
});

test("tickets deny public access, prevent duplicates, and archive instead of deleting", async context => {
  const store = create_store(":memory:");
  context.after(() => store.close());
  const guild = { id: "guild", channels: { cache: new collection() }, roles: { cache: new collection() }, members: { me: { id: "bot" } } };
  const client = { store };
  const opener = { id: "opener" };
  const category = { id: "category", permissionsFor: () => new permission_set(permission_set.All), type: channel_type.GuildCategory };
  guild.channels.cache.set(category.id, category);
  guild.roles.cache.set("staff", { id: "staff" });
  store.set_settings(guild.id, { ticket_category_id: category.id, ticket_staff_role_id: "staff" });

  const creations = [];
  const edits = [];
  const headers=[];
  const channel = { id: "ticket", async send(payload) {headers.push(payload);}, permissionOverwrites: { async edit(...args) { edits.push(args); } } };
  guild.channels.create = async options => {
    creations.push(options);
    guild.channels.cache.set(channel.id, channel);
    return channel;
  };
  const replies = [];
  const interaction = {
    client, guild, user: opener, channel,
    async deferReply() { this.deferred = true; },
    async editReply(payload) { replies.push(payload); },
    async reply(payload) { replies.push(payload); }
  };

  store.set_ticket_intro(guild.id,"order","Supply the order reference");
  await open_ticket(interaction, "Help with a test order","order");
  assert.equal(headers[0].embeds[0].data.fields.at(-1).value,"Supply the order reference");
  await open_ticket(interaction);
  assert.equal(creations.length, 1);
  assert.deepEqual(creations[0].permissionOverwrites.find(entry => entry.id === guild.id).deny, [permissions.ViewChannel]);
  assert.deepEqual(creations[0].permissionOverwrites.map(entry => entry.id), [guild.id, "staff", opener.id, "bot"]);
  assert.match(replies[1].content, /already have a ticket/);
  assert.equal(store.get_open_ticket(guild.id, opener.id).channel_id, channel.id);

  await close_ticket({ ...interaction, user: { id: "different_member" }, deferred: false });
  assert.equal(edits.length, 0);
  await close_ticket(interaction);
  assert.equal(edits.length, 1);
  assert.equal(edits[0][1].ViewChannel, false);
  assert.ok(store.get_ticket(channel.id).closed_at);
  assert.equal(guild.channels.cache.has(channel.id), true);
});

test("lounge rooms are created from the hub and only tracked empty rooms are removed", async context => {
  const store = create_store(":memory:");
  context.after(() => store.close());
  const client = { store };
  const guild = { id: "guild", client, members: { me: { id: "bot" } }, channels: { cache: new collection() } };
  const hub = { id: "hub", type: channel_type.GuildVoice, permissionOverwrites: { cache: new collection() },
    permissionsFor: () => new permission_set(permission_set.All) };
  guild.channels.cache.set(hub.id, hub);
  let deleted = false;
  const room = { id: "room", type: channel_type.GuildVoice, deletable: true, members: new collection(), async delete() { deleted = true; } };
  guild.channels.create = async options => {
    assert.equal(options.type, channel_type.GuildVoice);
    guild.channels.cache.set(room.id, room);
    return room;
  };
  const member = { id: "host", displayName: "Host", user: { bot: false }, voice: { channelId: hub.id,
    async setChannel(channel) { this.channelId = channel.id; channel.members.set(member.id, member); } } };

  await enter_lounge_hub({ client, guild, member }, hub);
  assert.equal(member.voice.channelId, room.id);
  assert.equal(store.get_owned_lounge(guild.id, "host").channel_id, room.id);
  assert.equal(await cleanup_empty_lounge(guild, hub.id), false);
  assert.equal(await cleanup_empty_lounge(guild, room.id), false);
  room.members.clear();
  room.members.set("other-bot", {user:{bot:true}});
  assert.equal(await cleanup_empty_lounge(guild, room.id),false);
  room.members.clear();
  assert.equal(await cleanup_empty_lounge(guild, room.id), true);
  assert.equal(deleted, true);
  assert.equal(store.get_lounge(room.id), undefined);
});
