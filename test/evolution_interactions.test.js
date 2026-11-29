const test = require("node:test");
const assert = require("node:assert/strict");
const { PermissionFlagsBits: P, PermissionsBitField } = require("discord.js");
const { confirm_action, handle_confirmation } = require("../src/services/confirmation");
const { review_membership } = require("../src/features/membership_actions");
const { create_store } = require("../src/services/store");
const { validate_command } = require("../src/services/command_schema");
const { read_configuration } = require("../src/services/configuration");
const { execute: route } = require("../src/events/interaction_create");
const { create_grid, place } = require("../src/features/grid_arcade");
const { start_scheduler, stop_scheduler, scheduler_health } = require("../src/services/scheduler");
const store_command = require("../src/commands/store/store");

function panel(client = {}) {
  const edits = [],
    replies = [];
  const base = {
    client,
    guildId: "g",
    channelId: "ch",
    guild: { id: "g" },
    id: "case",
    user: { id: "moderator" },
    deferReply: async function () {
      this.deferred = true;
    },
    editReply: async p => {
      edits.push(p);
      return { id: "message" };
    },
    reply: async p => replies.push(p)
  };
  const click = (choice = 0, other = {}) => ({
    ...base,
    deferred: false,
    customId: edits.findLast(p => p.components?.length).components[0].toJSON().components[choice].custom_id,
    message: { id: "message" },
    deferUpdate: async () => {},
    ...other
  });
  return { base, click, edits, replies };
}

test("confirmation rejects cross-context clicks and consumes the first valid click before async work", async () => {
  const f = panel();
  let count = 0;
  await confirm_action(
    f.base,
    "Title",
    "Details",
    "Apply",
    async () => {
      count++;
      return "Done";
    },
    5000
  );
  for (const other of [
    { user: { id: "other" } },
    { guildId: "other" },
    { channelId: "other" },
    { message: { id: "other" } }
  ])
    await handle_confirmation(f.click(0, other), 5010);
  assert.equal(count, 0);
  const valid = f.click();
  await Promise.all([handle_confirmation(valid, 5020), handle_confirmation({ ...valid }, 5020)]);
  assert.equal(count, 1);
  assert.deepEqual(f.edits.at(-1).components, []);
  await confirm_action(
    f.base,
    "Title",
    "Details",
    "Apply",
    () => {
      count++;
    },
    6000
  );
  await handle_confirmation(f.click(1), 6001);
  await confirm_action(
    f.base,
    "Title",
    "Details",
    "Apply",
    () => {
      count++;
    },
    7000
  );
  await handle_confirmation(f.click(), 67000);
  assert.equal(count, 1);
});

test("single-target kick, ban and unban require fresh permission and successful Discord execution", async t => {
  const s = create_store(":memory:");
  t.after(() => s.close());
  const f = panel({ store: s });
  const calls = [];
  const perms = new PermissionsBitField([P.KickMembers, P.BanMembers]);
  let allowed = true,
    rank = 1;
  const target = {
    id: "123456789012345678",
    user: { username: "member" },
    permissions: new PermissionsBitField(),
    roles: { highest: { position: 1 } },
    kickable: true,
    bannable: true,
    kick: async reason => calls.push(["kick", reason]),
    ban: async options => calls.push(["ban", options.deleteMessageSeconds])
  };
  const actor = { id: f.base.user.id, permissions: perms, roles: { highest: { comparePositionTo: () => rank } } };
  Object.assign(f.base, {
    memberPermissions: perms,
    options: { getUser: () => target, getString: k => (k === "user_id" ? target.id : "staff reason") },
    guild: {
      id: "g",
      ownerId: "owner",
      members: {
        fetch: async ({ user }) =>
          user === actor.id ? { ...actor, permissions: allowed ? perms : new PermissionsBitField() } : target,
        fetchMe: async () => actor
      },
      bans: {
        fetch: async () => ({ user: { id: target.id, username: "member" } }),
        remove: async id => calls.push(["unban", id])
      }
    }
  });
  await review_membership(f.base, "ban");
  allowed = false;
  await handle_confirmation(f.click());
  assert.deepEqual(calls, []);
  allowed = true;
  await review_membership(f.base, "kick");
  rank = 0;
  await handle_confirmation(f.click());
  assert.deepEqual(calls, []);
  rank = 1;
  for (const action of ["kick", "ban", "unban"]) {
    f.base.id = action;
    await review_membership(f.base, action);
    await handle_confirmation(f.click());
  }
  assert.deepEqual(
    calls.map(c => c[0]),
    ["kick", "ban", "unban"]
  );
  assert.equal(calls[1][1], 0);
  assert.equal(s.recent_cases("g", 1).length, 3);
  target.kick = async () => {
    throw Error("denied");
  };
  f.base.id = "failed";
  await review_membership(f.base, "kick");
  await handle_confirmation(f.click());
  assert.match(f.edits.at(-1).content, /outcome was not confirmed/);
  assert.equal(s.find_case("g", "failed"), undefined);
});

test("schema validation rejects nested duplicate names, bad ordering and autocomplete without a handler", () => {
  const opt = { type: 3, name: "name", description: "Name" };
  const validate = opts =>
    validate_command(
      { name: "valid", description: "Valid", options: [{ name: "sub", type: 1, description: "Sub", options: opts }] },
      { execute() {} }
    );
  for (const options of [
    [opt, opt],
    [opt, { ...opt, name: "other", required: true }],
    [{ ...opt, autocomplete: true }],
    [{ ...opt, type: 77 }]
  ])
    assert.throws(() => validate(options), /Invalid command/);
  assert.doesNotThrow(() => validate([{ ...opt, required: true }]));
});

test("duplicate gateway delivery is ignored during execution; distinct invocations still execute", async () => {
  let runs = 0,
    release;
  const gate = new Promise(r => {
    release = r;
  });
  const i = {
    guild: { id: "g" },
    client: {
      commands: new Map([
        [
          "sample",
          {
            execute: async () => {
              runs++;
              await gate;
            }
          }
        ]
      ])
    },
    commandName: "sample",
    id: "a",
    isChatInputCommand: () => true
  };
  const first = route(i);
  await route({ ...i });
  assert.equal(runs, 1);
  release();
  await first;
  await route({ ...i, id: "b" });
  assert.equal(runs, 2);
});

test("configuration errors identify the field without echoing its value and validation precedes startup", () => {
  const env = { discord_token: "private-test-value", enable_member_onboarding: " TRUE " };
  assert.equal(read_configuration(env).onboarding, true);
  for (const key of ["dev_guild_id", "enable_member_onboarding", "music_reader"])
    assert.throws(
      () => read_configuration({ ...env, [key]: "private-test-value" }),
      e => e.message.includes(key) && !e.message.includes("private-test-value")
    );
  assert.throws(
    () => read_configuration({ ...env, midtrans_sandbox_server_key: "test", webhook_port: "65536" }),
    /webhook_port/
  );
});

test("board games handle gravity, diagonal wins, full columns and drawn boards", () => {
  const b = create_grid("connect_four");
  for (let n = 0; n < 6; n++) place(b, 0, n % 2 ? "O" : "X");
  assert.equal(place(b, 0, "X"), null);
  const diag = create_grid("connect_four");
  for (const [col, marks] of [
    [0, "X"],
    [1, "OX"],
    [2, "OOX"],
    [3, "OOO"]
  ])
    for (const mark of marks) assert.equal(place(diag, col, mark), "next");
  assert.equal(place(diag, 3, "X"), "win");
  const small = create_grid("tic_tac_toe");
  const moves = [0, 1, 2, 4, 3, 5, 7, 6, 8];
  for (const [n, slot] of moves.entries())
    assert.equal(place(small, slot, n % 2 ? "O" : "X"), n === 8 ? "draw" : "next");
});

test("starting a scheduler twice yields one timer, and shutdown releases its tracked state", () => {
  const client = { isReady: () => false };
  const a = start_scheduler(client);
  assert.equal(a, start_scheduler(client));
  assert.equal(scheduler_health(client).running, false);
  stop_scheduler(client);
  assert.equal(scheduler_health(client), null);
});

test("checkout reserves nothing before confirmation and rejects a stale price without contacting the gateway", async t => {
  const store = create_store(":memory:");
  t.after(() => store.close());
  store.set_product("g", "pass", "Pass", 1000, true);
  store.stock_limit("g", "pass", 1);
  let calls = 0;
  const f = panel({
    store,
    payments: {
      guild_id: "g",
      gateway: {
        create_checkout: async () => {
          calls++;
          return "https://app.sandbox.midtrans.com/snap/test";
        }
      }
    }
  });
  f.base.options = { getSubcommand: () => "checkout", getString: k => (k === "product_id" ? "pass" : null) };
  await store_command.execute(f.base);
  assert.equal(store.inventory("g")[0].reserved, 0);
  const first = f.click();
  store.set_product("g", "pass", "Pass", 1500, true);
  await handle_confirmation(first);
  assert.match(f.edits.at(-1).content, /changed/);
  assert.equal(calls, 0);
  await store_command.execute(f.base);
  const valid = f.click();
  await handle_confirmation(valid);
  await handle_confirmation({ ...valid });
  assert.equal(calls, 1);
  assert.equal(store.inventory("g")[0].reserved, 1);
  assert.equal(store.list_orders("g", f.base.user.id)[0].amount, 1500);
});
