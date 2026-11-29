const assert = require("node:assert/strict");
const test = require("node:test");
const {
  Collection,
  PermissionFlagsBits: P,
  PermissionsBitField,
  AutoModerationRuleTriggerType
} = require("discord.js");
const { create_store } = require("../src/services/store");
const { load_commands } = require("../src/handlers/command_handler");
const { execute: route } = require("../src/events/interaction_create");
const { execute: moderation } = require("../src/commands/community/moderation");
const { mention_guard } = require("../src/features/mention_guard");
const { deliver_reminders } = require("../src/services/reminders");
const { create_runtime } = require("../src/services/runtime");
const { directory_view, catalog } = require("../src/services/command_directory");

function store_for(t) {
  const store = create_store(":memory:");
  t.after(() => store.close());
  return store;
}

test("help searches registered aliases, paginates every canonical path and resolves option details", async () => {
  const client = { commands: new Map() };
  load_commands(client);
  let choices;
  await route({
    guildId: "g",
    client,
    commandName: "help",
    isAutocomplete: () => true,
    options: { getFocused: () => "/confess" },
    respond: r => {
      choices = r;
    }
  });
  assert.ok(choices.some(r => r.value === "social confession"));
  const entries = catalog(client.commands),
    paths = [];
  for (let page = 1; page <= Math.ceil(entries.length / 8); page++) {
    const view = directory_view(client, "g", page);
    paths.push(...view.components[0].toJSON().components[0].options.map(o => o.value));
  }
  assert.deepEqual(
    paths,
    entries.map(e => e.path)
  );
  const detail = directory_view(client, "g", 1, "queue").embeds[0].toJSON();
  assert.equal(detail.title, "/music queue");
  assert.match(detail.fields.find(f => f.name === "Usage").value, /\[page\]/);
  assert.match(detail.fields.find(f => f.name === "Shortcut").value, /\/queue/);
  assert.match(directory_view(client, "g", 1, "nonexistent-feature").embeds[0].data.description, /No matching/);
  const category=directory_view(client,"g",1,null,"music");
  assert.ok(category.components[0].toJSON().components[0].options.every(o=>entries.find(item=>item.path===o.value)?.category==="music"));
  assert.match(directory_view(client,"g",1,"moderation ban").embeds[0].data.fields.find(f=>f.name==="Actor and bot permission").value,/BanMembers/);
});

test("moderation enforces the invoker and bot hierarchy and only records successful Discord changes", async t => {
  const store = store_for(t),
    replies = [],
    calls = [];
  let actorHeight = 3,
    botHeight = 4,
    action = "timeout";
  const target = {
    id: "u",
    roles: { highest: { position: 2 } },
    permissions: new PermissionsBitField(),
    moderatable: true,
    timeout: async ms => calls.push(ms),
    isCommunicationDisabled: () => true
  };
  const i = {
    guild: {
      id: "g",
      ownerId: "owner",
      members: { me: { roles: { highest: { comparePositionTo: r => botHeight - r.position } } } }
    },
    guildId: "g",
    client: { store },
    id: "case",
    user: { id: "mod" },
    member: { id: "mod", roles: { highest: { comparePositionTo: r => actorHeight - r.position } } },
    memberPermissions: new PermissionsBitField(),
    options: {
      getSubcommand: () => action,
      getUser: () => ({ id: "u" }),
      getMember: () => target,
      getString: () => "private reason",
      getInteger: () => 5
    },
    reply: async p => replies.push(p),
    deferReply: async function () {
      this.deferred = true;
    },
    editReply: async p => replies.push(p)
  };
  await moderation(i);
  assert.match(replies.at(-1).content, /Moderate Members/);
  i.memberPermissions.add(P.ModerateMembers);
  actorHeight = 2;
  await moderation(i);
  actorHeight = 3;
  botHeight = 1;
  await moderation(i);
  assert.deepEqual(calls, []);
  assert.equal(store.member_cases("g", "u", 1).length, 0);
  botHeight = 5;
  await moderation(i);
  assert.deepEqual(calls, [300000]);
  assert.equal(store.member_cases("g", "u", 1)[0].kind, "timeout");
  target.timeout = async () => {
    throw Error("Discord denied");
  };
  i.id = "other";
  action = "untimeout";
  await assert.rejects(moderation(i), /denied/);
  assert.equal(store.member_cases("g", "u", 1).length, 1);
});

test("mention guard preserves other creators’ rules and keeps exemptions during edits", async () => {
  const writes = [],
    rules = new Collection(),
    replies = [];
  const manager = {
    fetch: async () => rules,
    create: async p => writes.push(p),
    edit: async (id, p) => writes.push({ id, ...p })
  };
  const perms = new PermissionsBitField(P.ManageGuild);
  let limit = 5;
  const i = {
    guildId: "g",
    guild: { members: { me: { permissions: perms } }, autoModerationRules: manager },
    client: { user: { id: "bot" } },
    user: { id: "staff" },
    memberPermissions: perms,
    options: { getInteger: () => limit },
    deferReply: async function () {
      this.deferred = true;
    },
    editReply: async r => replies.push(r)
  };
  rules.set("r", {
    id: "r",
    name: "My staff rule",
    creatorId: "staff",
    triggerType: AutoModerationRuleTriggerType.MentionSpam
  });
  await mention_guard(i);
  assert.equal(writes.length, 0);
  rules.clear();
  await mention_guard(i);
  assert.equal(writes[0].triggerMetadata.mentionTotalLimit, 5);
  rules.set("r", { ...writes[0], id: "r", creatorId: "bot", exemptRoles: ["staff"] });
  limit = 2;
  await mention_guard(i);
  assert.equal(writes[1].triggerMetadata.mentionTotalLimit, 2);
  assert.equal(writes[1].exemptRoles, undefined);
  limit = 0;
  await mention_guard(i);
  assert.equal(writes[2].enabled, false);
  i.options={getSubcommand:()=>"spam_guard",getBoolean:()=>true};
  await mention_guard(i);
  assert.equal(writes[3].triggerType,AutoModerationRuleTriggerType.Spam);
  assert.equal(writes[3].triggerMetadata,undefined);
  assert.deepEqual(writes[3].actions,[{type:1}]);
});

test("DM reminder ownership, cutoff, duplicate scheduler ticks and uncertain delivery", async t => {
  const s = store_for(t),
    sent = [];
  const g = {
    id: "g",
    name: "Guild",
    client: { store: s },
    members: { fetch: async u => ({ send: async r => sent.push([u, r]) }) }
  };
  s.add_reminder("a", "g", "alice", "tea", 100, 1);
  s.add_reminder("b", "g", "bob", "coffee", 200, 1);
  assert.equal(s.cancel_reminder("g", "bob", "a"), 0);
  await deliver_reminders(g, 99);
  assert.deepEqual(sent, []);
  await Promise.all([deliver_reminders(g, 100), deliver_reminders(g, 100)]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0][1].allowedMentions, { parse: [] });
  assert.equal(sent[0][0], "alice");
  assert.equal(s.reminders("g", "alice").length, 0);
  assert.equal(s.next_reminder("g", 200).id, "b");
  await deliver_reminders(g, 201);
  assert.equal(sent.length, 1);
  s.prune_reminders(86400200);
  assert.deepEqual(s.reminders("g", "bob"), []);
});

test("shutdown drains running work before closing storage, refuses new work and releases once", async () => {
  const steps = [],
    client = {
      guilds: { cache: new Map() },
      destroy: async () => steps.push("client"),
      store: { close: () => steps.push("store") }
    };
  const runtime = create_runtime(client, () => steps.push("release"));
  let finish;
  const gate = new Promise(r => {
    finish = r;
  });
  const work = runtime.run(async () => {
    await gate;
    steps.push("work");
  });
  const end = runtime.close();
  assert.equal(end, runtime.close());
  runtime.run(() => steps.push("unexpected"));
  assert.deepEqual(steps, []);
  finish();
  await Promise.all([work, end]);
  assert.deepEqual(steps, ["work", "client", "store", "release"]);
});
