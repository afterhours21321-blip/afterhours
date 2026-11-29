const assert = require("node:assert/strict");
const test = require("node:test");
const { Collection, PermissionsBitField, PermissionFlagsBits: P, ActivityType } = require("discord.js");
const { create_store } = require("../src/services/store");
const { load_commands } = require("../src/handlers/command_handler");
const { execute: route } = require("../src/events/interaction_create");
const { announce } = require("../src/services/scheduler");
const { timezone, event_time, is_quiet, birthday_day } = require("../src/services/clock");
const { configure_groq_chat } = require("../src/handlers/groq_chat_handler");
const { execute: message_create } = require("../src/events/message_create");
const { trivia } = require("../src/features/game_deck");

function fixture(ctx) {
  const store = create_store(":memory:");
  ctx.after(() => store.close());
  const client = { store, commands: new Map() },
    sent = [],
    replies = [],
    edits = [];
  load_commands(client);
  const guild = {
    id: "guild",
    name: "Afterhours",
    client,
    channels: { cache: new Collection() },
    members: { me: { id: "bot" }, fetch: async () => ({}) }
  };
  const access = new PermissionsBitField([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory]);
  const channel = {
    id: "room",
    isSendable: () => true,
    isThread: () => false,
    permissionsFor: m => m.perms ?? access,
    async send(payload) {
      sent.push(payload);
      return { id: "post", url: "https://discord.com/channels/guild/room/post" };
    }
  };
  guild.channels.cache.set(channel.id, channel);
  let serial = 1000;
  function interaction(user = "member", values = {}, perms = access) {
    const get = name => values[name] ?? null;
    const i = {
      client,
      guild,
      guildId: guild.id,
      channel,
      channelId: channel.id,
      id: String(++serial),
      user: { id: user, displayName: user },
      member: { id: user, perms, roles: { cache: new Collection() } },
      memberPermissions: perms,
      appPermissions: access,
      options: {
        getSubcommand: () => {
          if (!values.sub) throw Error("No subcommand on a shortcut");
          return values.sub;
        },
        getString: get,
        getInteger: get,
        getBoolean: get,
        getUser: get,
        getMember: get,
        getChannel: get
      },
      isChatInputCommand: () => true,
      isButton: () => false,
      isStringSelectMenu: () => false,
      async reply(v) {
        this.replied = true;
        replies.push(v);
      },
      async editReply(v) {
        edits.push(v);
      },
      async followUp(v) {
        replies.push(v);
      },
      async deferReply(v) {
        this.deferred = true;
        replies.push(v);
      },
      async deferUpdate() {
        this.deferred = true;
      },
      async showModal(v) {
        replies.push(v.toJSON());
      }
    };
    return i;
  }
  async function run(name, user, values, perms) {
    const i = interaction(user, values, perms);
    i.commandName = name;
    await route(i);
    return i;
  }
  async function click(id, user, extras = {}) {
    const i = Object.assign(
      interaction(user),
      { customId: id, isButton: () => true, isChatInputCommand: () => false },
      extras
    );
    await route(i);
    return i;
  }
  return {
    store,
    client,
    guild,
    channel,
    sent,
    replies,
    edits,
    run,
    click,
    interaction,
    manage: new PermissionsBitField(P.Administrator)
  };
}

test("ready publishes the listening presence and the entire live command payload", async ctx => {
  const f = fixture(ctx),
    registered = [],
    presences = [];
  ctx.mock.method(console, "log", () => {});
  const commands = { set: async values => registered.push(...values) };
  const guild = { available: false, commands };
  await require("../src/events/ready").execute({
    ...f.client,
    user: { tag: "bot", setPresence: v => presences.push(v) },
    guilds: { cache: new Map([[process.env.dev_guild_id || "guild", guild]]) },
    application: { fetch: async () => {}, commands },
    isReady: () => false
  });
  assert.deepEqual(presences, [{ status: "online", activities: [{ type: ActivityType.Listening, name: "afterhours" }] }]);
  assert.deepEqual(registered.map(command => command.name).sort(), [...f.client.commands.keys()].sort());
  assert.ok(registered.find(c => c.name === "social").options.some(o => o.name === "confession"));
});

test("server dates reject DST gaps/folds, and quiet hours span midnight in local time", () => {
  const zone = "America/New_York";
  assert.equal(timezone("Not/A_City"), null);
  assert.equal(event_time("2026-03-08 02:30", zone), null);
  assert.equal(event_time("2026-11-01 01:30", zone), null);
  assert.equal(event_time("2026-04-02 20:00", zone), Date.parse("2026-04-03T00:00Z"));
  const settings = { timezone: zone, quiet_start: "22:00", quiet_end: "08:00" };
  assert.equal(is_quiet(settings, Date.parse("2026-04-03T03:00Z")), true);
  assert.equal(is_quiet(settings, Date.parse("2026-04-03T12:00Z")), false);
  assert.equal(birthday_day("02-29"), true);
  assert.equal(birthday_day("02-30"), false);
});

test("arcade routes invitations and moves to the named players only and scores a completed line once",async t=>{
  const f=fixture(t);const game=await f.run('fun','a',{sub:'tic_tac_toe',opponent:{id:'b'}});const prefix=`game:${game.id}:`;
  await f.click(prefix+'accept','c');assert.match(f.replies.at(-1).content,/challenged/);await f.click(prefix+'accept','b');
  const move=(user,turn,slot)=>f.click(prefix+`move:${turn}`,user,{isButton:()=>false,isStringSelectMenu:()=>true,values:[String(slot)]});
  await move('b',0,0);assert.match(f.replies.at(-1).content,/current turn/);
  for(const [n,slot] of [0,3,1,4,2].entries())await move(n%2?'b':'a',n,slot);
  assert.deepEqual(f.edits.at(-1).components,[]);await move('a',4,2);assert.equal(f.store.journal('guild','a').cards.find(m=>m.metric==='boards').value,1);
});

test("claim buttons are personal, refresh does not claim, and revisiting a journal never mints twice",async t=>{
  const f=fixture(t);for(let n=0;n<5;n++)f.store.award_xp('guild','a',n*60000);
  await f.run('profile','a',{sub:'journal'});const view=f.replies.at(-1);assert.equal(view.flags,64);
  const claim=view.components[1].toJSON().components[0].custom_id;
  await f.click(claim,'b');assert.equal(f.store.journal('guild','a').balance,0);
  await f.click(claim,'a');await f.click(claim,'a');assert.equal(f.store.journal('guild','a').balance,2);
  await f.click('journal:a:wallet','a');assert.match(f.edits.at(-1).embeds[0].data.fields[0].value,/award:regular/);
});

test("board pages and staff case browsing recheck the reader at click time",async t=>{
  const f=fixture(t);f.store.set_suggestions_channel('guild','room');for(let n=0;n<9;n++)f.store.add_idea('guild','room',String(n),n);
  await f.run('community','a',{sub:'ideas'});const next=f.replies.at(-1).components[0].toJSON().components.at(-1).custom_id;
  await f.click(next,'b');assert.match(f.replies.at(-1).content,/your own/);
  await f.click(next,'a');assert.match(f.edits.at(-1).embeds[0].data.footer.text,/Page 2/);
  await f.run('moderation','staff',{sub:'desk'},f.manage);const refresh=f.replies.at(-1).components[0].toJSON().components[1].custom_id;
  await f.click(refresh,'staff');assert.match(f.replies.at(-1).content,/Moderate Members/);
});

test("settings navigation rechecks staff access and private clocks do not change the server calendar",async t=>{
  const f=fixture(t);await f.run('settings','staff',{sub:'overview'},f.manage);const menu=f.replies.at(-1).components[0].toJSON().components[0].custom_id;
  const click={isButton:()=>false,isStringSelectMenu:()=>true,values:['privacy']};await f.click(menu,'staff',click);assert.match(f.replies.at(-1).content,/Manage Server/);
  await f.click(menu,'staff',{...click,memberPermissions:f.manage});assert.equal(f.edits.at(-1).embeds[0].data.title,'AI & privacy');
  await f.run('profile','guest',{sub:'preferences',zone:'Asia/Jakarta',level_notices:false});await f.run('community','guest',{sub:'time',date:'2030-01-01 00:00'});
  assert.match(f.replies.at(-1).embeds[0].data.description,new RegExp(String(Date.parse('2029-12-31T17:00Z')/1000)));assert.equal(f.store.get_settings('guild').timezone,'UTC');
});

test("event edits preserve attendees; cancellations invalidate old buttons and suppress reminders and awards", async ctx => {
  const f=fixture(ctx), now=Date.now();
  f.store.add_event('e','guild','room','Before','Details',now+60000);
  f.store.publish_event('e','post');
  f.store.rsvp('e','member',true);
  const message = {id:'post',edit:async v=>{message.view=v;}};
  f.channel.messages={fetch:async()=>message};
  await f.run('community','member',{sub:'event_edit',id:'e',title:'Denied'});
  assert.equal(f.store.event('guild','e').title,'Before');
  await f.run('community','staff',{sub:'event_edit',id:'e',title:'After'},f.manage);
  assert.equal(message.view.embeds[0].data.title,'After');
  assert.equal(f.store.rsvp_count('e'),1);
  await f.run('community','staff',{sub:'event_cancel',id:'e'},f.manage);
  assert.deepEqual(message.view.components,[]);
  assert.deepEqual(f.store.upcoming('guild',now),[]);
  assert.deepEqual(f.store.due_events('guild',now),[]);
  assert.deepEqual(f.store.badges('guild','member',now+60001),[]);
  await f.click('rsvp:e:yes','late',{message});
  assert.equal(f.store.rsvp_count('e'),1);
});

test("events require staff, RSVP toggles are durable and lists respect channel visibility", async ctx => {
  const f = fixture(ctx),
    values = { sub: "event_create", title: "Listening party", date: "2099-08-06 18:00", description: "Bring a record" };
  await f.run("community", "member", values);
  assert.equal(f.sent.length, 0);
  f.store.set_settings("guild", { timezone: "Asia/Jakarta" });
  const event = await f.run("community", "staff", values, f.manage);
  const row = f.sent[0].components[0].toJSON().components,
    message = { id: "post", edit: async () => {} };
  await f.click(row[0].custom_id, "guest", { message });
  await f.click(row[0].custom_id, "guest", { message });
  assert.equal(f.store.rsvp_count(event.id), 1);
  await f.click(row[1].custom_id, "guest", { message: { ...message, id: "different" } });
  assert.equal(f.store.rsvp_count(event.id), 1);
  await f.click(row[1].custom_id, "guest", { message });
  assert.equal(f.store.rsvp_count(event.id), 0);
  await f.run("events", "guest", {});
  assert.match(f.replies.at(-1).embeds[0].toJSON().description, /Listening party/);
  await f.run("events", "guest", {}, new PermissionsBitField(0n));
  assert.doesNotMatch(f.replies.at(-1).embeds[0].toJSON().description, /Listening party/);
  assert.equal(f.store.event("guild", event.id).starts, Date.parse("2099-08-06T11:00Z"));
});

test("scheduler defers announcements, honors birthday privacy and does not repeat a delivered notification", async ctx => {
  const f = fixture(ctx),
    now = Date.parse("2030-12-01T02:00Z");
  f.store.set_settings("guild", {
    announcements_id: "room",
    timezone: "Asia/Jakarta",
    quiet_start: "23:00",
    quiet_end: "09:15"
  });
  await f.run("birthday", "private", { date: "12-01" });
  await f.run("birthday", "shared", { date: "12-01", share: true });
  assert.equal(f.replies.at(-1).flags, 64);
  f.store.add_event("id", "guild", "room", "Breakfast", "Coffee", now + 25 * 60000);
  f.store.publish_event("id", "post");
  await announce(f.guild, now);
  assert.equal(f.sent.length, 0);
  await announce(f.guild, now + 16 * 60000);
  await announce(f.guild, now + 17 * 60000);
  assert.equal(f.sent.length, 2);
  assert.match(JSON.stringify(f.sent), /Breakfast/);
  assert.match(JSON.stringify(f.sent), /<@shared>/);
  assert.doesNotMatch(JSON.stringify(f.sent), /<@private>/);
  await f.run("birthday", "shared", { delete: true });
  assert.equal(f.store.birthday("guild", "shared"), undefined);
});

test("AI room, prefix and two cooldown scopes work with consent and deletion at request time", async ctx => {
  const f = fixture(ctx),
    requests = [];
  let clock = 1000;
  f.client.groq_chat = configure_groq_chat(
    { groq_api_key: "test" },
    async (_url, r) => {
      requests.push(JSON.parse(r.body));
      return Response.json({ choices: [{ message: { content: "hi" } }] });
    },
    () => clock
  );
  await f.run("settings", "staff", { sub: "ai_channel", channel: f.channel }, f.manage);
  await f.run("settings", "staff", { sub: "prefix", value: "ah!" }, f.manage);
  await f.run("settings", "staff", { sub: "ai_cooldown", scope: "global", seconds: 10 }, f.manage);
  await f.run("settings", "staff", { sub: "ai_cooldown", scope: "member", seconds: 30 }, f.manage);
  const msg = (id, content = "hello") =>
    message_create({
      inGuild: () => true,
      channelId: "room",
      guildId: "guild",
      client: f.client,
      author: { id },
      content,
      channel: {},
      reply: async () => {}
    });
  await f.run("memory", "me", { action: "save", genre: "jazz" });
  assert.equal(f.store.memory("guild", "me"), undefined);
  await f.run("memory", "me", { action: "enable" });
  await f.run("memory", "me", { action: "save", genre: "jazz", style: "brief" });
  await msg("me", "ah!unknown");
  assert.equal(requests.length, 0);
  await msg("me");
  await msg("someone");
  assert.equal(requests.length, 1);
  assert.match(requests[0].messages[0].content, /Favorite music genre: jazz/);
  clock += 11000;
  await msg("me");
  assert.equal(requests.length, 1);
  await msg("someone");
  assert.equal(requests.length, 2);
  assert.doesNotMatch(requests[1].messages[0].content, /Favorite music genre/);
  await f.run("memory", "me", { action: "disable" });
  clock += 31000;
  await msg("me");
  assert.doesNotMatch(requests[2].messages[0].content, /Favorite music genre/);
  await f.run("settings", "staff", { sub: "ai_channel" }, f.manage);
  clock += 31000;
  await msg("me");
  assert.equal(requests.length, 3);
});

test("confessions require moderation, preserve anonymity, rate-limit submitters and cannot be approved twice", async ctx => {
  const f = fixture(ctx);
  await f.run("social", "moderator", { sub: "confession_channel", channel: f.channel }, f.manage);
  await f.run("confess", "writer", { message: "@everyone hello" });
  assert.equal(f.store.review_queue("guild", "room").length, 0);
  const note = await f.run("confess", "writer", { message: "I love this station" });
  await f.run("confess", "writer", { message: "again" });
  assert.equal(f.replies.at(-1).flags, 64);
  assert.equal(f.sent.length, 0);
  const [pending] = f.store.review_queue("guild", "room");
  assert.doesNotMatch(JSON.stringify(pending), /writer/);
  assert.notEqual(pending.id, note.id);
  const approve = { sub: "confession_review", action: "approve", id: pending.id };
  await f.run("social", "writer", approve);
  assert.equal(f.sent.length, 0);
  await f.run("social", "moderator", approve, f.manage);
  await f.run("social", "moderator", approve, f.manage);
  assert.equal(f.sent.length, 1);
  assert.match(JSON.stringify(f.sent[0]), /I love this station/);
  assert.doesNotMatch(JSON.stringify(f.sent[0]), /writer/);
});

test("badge types, giving cooldowns, ship opt-outs and the rep leaderboard respect guild boundaries", async ctx => {
  const f = fixture(ctx),
    member = { id: "friend" };
  await f.run("community", "staff", { sub: "badge_types", action: "enable", badge: "Night Owl" }, f.manage);
  await f.run("give", "giver", { member, badge: "night owl" });
  await f.run("give", "giver", { member: { id: "other" }, badge: "Night Owl" });
  assert.deepEqual(f.store.badges("guild", "friend"), ["Night Owl"]);
  assert.deepEqual(f.store.badges("guild", "other"), []);
  await f.run("social", "friend", { sub: "ship_opt", enabled: false });
  await f.run("ship", "giver", { first: member, second: { id: "other" } });
  assert.equal(f.replies.at(-1).flags, 64);
  assert.match(f.replies.at(-1).content, /isn’t available/);
  f.store.give_reputation("guild", "giver", "friend");
  f.store.award_xp("guild", "other");
  await f.run("leaderboard", "viewer", { sub: "rep" });
  assert.match(f.replies.at(-1).embeds[0].toJSON().description, /<@friend>/);
  await f.run("settings", "staff", { sub: "rep_leaderboard", enabled: false }, f.manage);
  await f.run("leaderboard", "viewer", { sub: "rep" });
  assert.match(f.replies.at(-1).content, /disabled/);
  assert.deepEqual(f.store.rep_board("different"), []);
});

test("trivia scores only the first correct guess; losing players cannot change their answer", async ctx => {
  const f = fixture(ctx),
    game = await f.run("trivia", "host", { category: "music" });
  const embed = f.replies[0].embeds[0].toJSON(),
    correct = trivia.music.find(q => q[0][0] === embed.title)[1];
  const answer = Array.isArray(correct) ? correct[0] : correct;
  const n = embed.description.split("\n").findIndex(line => line.endsWith(`   ${answer}`));
  assert.ok(n >= 0);
  const id = `game:${game.id}:answer:`;
  await f.click(id + ((n + 1) % 4), "a");
  await f.click(id + n, "a");
  await f.click(id + n, "b");
  await f.click(id + n, "c");
  assert.deepEqual(
    f.store.trivia_board("guild").map(r => [r.user, r.points]),
    [["b", 1]]
  );
  assert.deepEqual(f.store.badges("guild", "b"), ["Trivia champion"]);
  assert.deepEqual(f.edits.at(-1).components, []);
});

test("wordchain validates words, invited players, turn tokens and the automatic turn deadline", async ctx => {
  ctx.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const f = fixture(ctx),
    game = await f.run("wordchain", "first", { opponent: { id: "second" } }),
    id = `game:${game.id}:`;
  await f.click(id + "accept", "spectator");
  assert.match(f.replies.at(-1).content, /challenged member/);
  await f.click(id + "accept", "second");
  const board = f.edits.at(-1).embeds[0].toJSON(),
    letter = board.description.match(/Next letter: \*\*([A-Z])/)[1];
  const word = { N: "nest", D: "desk", Z: "zebra", E: "echo", O: "ocean", T: "table" }[letter];
  await f.click(id + "enter:0", "second");
  assert.match(f.replies.at(-1).content, /your current turn/);
  await f.click(id + "enter:0", "first");
  const modal = f.replies.at(-1);
  assert.equal(modal.custom_id, id + "word:0");
  const submit = value =>
    f.click(modal.custom_id, "first", {
      isButton: () => false,
      isModalSubmit: () => true,
      fields: { getTextInputValue: () => value }
    });
  await submit("zzzznotaword");
  assert.match(f.replies.at(-1).content, /unused English word/);
  await submit(word);
  assert.match(f.edits.at(-1).embeds[0].toJSON().description, new RegExp(word));
  await submit(word);
  assert.match(f.replies.at(-1).content, /current turn/);
  ctx.mock.timers.tick(30001);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.edits.at(-1).components, []);
  assert.match(f.edits.at(-1).embeds[0].toJSON().fields.at(-1).value, /first.*wins/);
});
