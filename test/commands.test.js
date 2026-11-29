const assert = require("node:assert/strict");
const test = require("node:test");
const { MessageFlags: message_flags, PermissionFlagsBits: permissions, PermissionsBitField: permission_set } = require("discord.js");
const { load_commands, shortcuts } = require("../src/handlers/command_handler");
const { execute: on_interaction } = require("../src/events/interaction_create");
const { execute: on_message } = require("../src/events/message_create");
const { parse_choices } = require("../src/services/polls");
const poll = require("../src/commands/community/poll");
const community = require("../src/commands/community/community");
const suggest = require("../src/commands/community/suggest");
const afterhours = require("../src/commands/afterhours/afterhours");

const poll_permissions = new permission_set([permissions.SendMessages, permissions.ViewChannel, permissions.SendPolls]);

function create_interaction(values = {}) {
  const messages = [];
  const replies = [];
  const bot = { id: "bot" };
  const user = { id: "user" };
  const channel = {
    id: "channel",
    isSendable: () => true,
    isThread: () => false,
    permissionsFor: target => target === bot ? poll_permissions : new permission_set([permissions.ViewChannel, permissions.SendMessages]),
    async send(payload) {
      messages.push(payload);
      return { id: "message", url: "https://discord.com/channels/server/channel/message" };
    }
  };
  const interaction = {
    user,
    channel,
    guild: { id: "server", channels: { cache: new Map([[channel.id, channel]]) } },
    client: { user: bot },
    options: {
      getSubcommand: () => values.action,
      getChannel: () => channel,
      getString: name => values[name],
      getInteger: name => values[name],
      getBoolean: name => values[name]
    },
    appPermissions: poll_permissions,
    memberPermissions: poll_permissions,
    async reply(payload) { replies.push(payload); },
    async deferReply(payload) {
      this.deferred = true;
      replies.push(payload);
    },
    async editReply(payload) { replies.push(payload); }
  };
  return { interaction, messages, replies };
}

test("the command loader registers every slash command with valid snake_case names", () => {
  const client = { commands: new Map() };
  load_commands(client);

  assert.deepEqual([...client.commands.values()].filter(c=>!c.shortcut).map(c=>c.data.name).sort(), [
    "afterhours", "avatar", "community", "compliment", "fun", "help", "leaderboard", "lounge", "moderation", "music", "onboarding",
    "play", "poll", "profile", "rank", "reminder", "rep", "roles", "settings", "skip", "social", "store", "suggest", "ticket"
  ]);
  assert.ok(client.commands.size >= 45 && client.commands.size <= 100);
  for (const [name,path] of Object.entries(shortcuts)) {
    const [group,action] = path.split(" ");
    const canonical = client.commands.get(group).data.toJSON().options.find(opt=>opt.name === action);
    assert.deepEqual(client.commands.get(name).data.toJSON().options, canonical.options ?? []);
  }

  function check_names(command) {
    assert.match(command.name, /^[a-z]+(?:_[a-z]+)*$/);
    assert.ok((command.options?.length ?? 0) <= 25);
    for (const option of command.options ?? []) check_names(option);
  }

  for (const command of client.commands.values()) check_names(command.data.toJSON());
});

test("ordinary messages get XP while bots, DMs and prefix commands do not", async () => {
  const awards = [];
  const replies = [];
  const client = {
    store: {
      award_xp(...args) {
        awards.push(args);
        return { level: 1, leveled_up: true };
      }
    },
    distube: { getQueue: () => null }
  };
  const message = {
    client,
    author: { id: "member", bot: false },
    content: "good evening",
    createdTimestamp: 123456,
    guildId: "server",
    guild: { id: "server" },
    inGuild: () => true,
    async reply(payload) { replies.push(payload); }
  };

  await on_message({ ...message, author: { bot: true } });
  await on_message({ ...message, inGuild: () => false });
  await on_message({ ...message, content: "  " });
  await on_message({ ...message, content: "S!skip" });
  await on_message(message);

  assert.deepEqual(awards, [["server", "member", 123456]]);
  assert.match(replies[0], /Nothing is playing/);
  assert.match(replies[1].content, /Level 1/);
  assert.deepEqual(replies[1].allowedMentions.users, ["member"]);
});

test("poll options are trimmed, bounded, and distinct", () => {
  assert.deepEqual(parse_choices(" Tea | Coffee ").choices, ["Tea", "Coffee"]);
  assert.match(parse_choices("Tea | ").error, /2–10/);
  assert.match(parse_choices("Tea | tea").error, /different/);
  assert.match(parse_choices(`Tea | ${"a".repeat(56)}`).error, /55/);
});

test("poll uses Discord's native voting and checks the user's permission", async () => {
  const { interaction, messages, replies } = create_interaction({
    question: "Movie night?", choices: "Friday | Saturday", hours: 2, allow_multiple: true
  });

  interaction.memberPermissions = new permission_set(permissions.SendMessages);
  await poll.execute(interaction);
  assert.match(replies[0].content, /You need the Send Polls permission/);
  assert.equal(messages.length, 0);

  interaction.memberPermissions = new permission_set(permissions.SendPolls);
  await poll.execute(interaction);
  assert.match(replies[1].content, /permission to post messages/);
  assert.equal(messages.length, 0);

  interaction.memberPermissions = poll_permissions;
  await poll.execute(interaction);
  assert.equal(replies[2].flags, message_flags.Ephemeral);
  assert.deepEqual(messages[0].poll, {
    question: { text: "Movie night?" },
    answers: [{ text: "Friday" }, { text: "Saturday" }],
    duration: 2,
    allowMultiselect: true
  });
});

test("a moderator can configure suggestions, and /suggest posts a native vote there", async () => {
  const { interaction, messages, replies } = create_interaction({ action: "set_suggestions", idea: "Movie night" });
  let channel_id = null;
  interaction.client.store = {
    take_cooldown: () => null,
    add_idea: (g,ch,id) => assert.deepEqual([g,ch,id], ["server","channel","message"]),
    set_suggestions_channel(guild_id, id) {
      assert.equal(guild_id, "server");
      channel_id = id;
    },
    get_suggestions_channel: () => channel_id
  };

  await community.execute(interaction);
  assert.equal(channel_id, null);
  assert.match(replies[0].content, /Manage Server/);

  interaction.memberPermissions = new permission_set(permissions.ManageGuild);
  await community.execute(interaction);
  assert.equal(channel_id, interaction.channel.id);
  await suggest.execute(interaction);
  assert.match(messages[0].content, /Movie night/);
  assert.equal(messages[0].poll.duration, 48);
});

test("Afterhours posts a Nightcap and a native one-hour mood check-in", async () => {
  const prompt_view = create_interaction({ action: "prompt", theme: "reflective" });
  await afterhours.execute(prompt_view.interaction);
  assert.match(prompt_view.replies[0].embeds[0].toJSON().title, /Nightcap/);

  const check_in_view = create_interaction({ action: "check_in" });
  await afterhours.execute(check_in_view.interaction);
  assert.equal(check_in_view.messages[0].poll.duration, 1);
  assert.equal(check_in_view.messages[0].poll.answers.length, 5);
});

test("the interaction router ignores buttons outside the music panel", async () => {
  await on_interaction({
    isButton: () => true,
    isChatInputCommand: () => false,
    customId: "unrelated_button",
    reply: () => assert.fail("an unrelated button should not get a reply")
  });
});

test("the help menu acknowledges before building the next category", async () => {
  const icon = "https://cdn.discordapp.com/app-icons/123456789012345678/logo.png";
  const steps = [];
  let view;
  await on_interaction({
    guild: { id: "guild" },
    client: { application: { iconURL: () => icon }, store: { get_settings() { steps.push("read_settings"); } } },
    isButton: () => false,
    isChatInputCommand: () => false,
    isStringSelectMenu: () => true,
    customId: "afterhours_help",
    values: ["community"],
    async deferUpdate() { steps.push("acknowledged"); this.deferred = true; },
    async editReply(payload) { steps.push("edited"); view = payload; }
  });

  assert.deepEqual(steps, ["acknowledged", "read_settings", "edited"]);
  const embed = view.embeds[0].toJSON();
  assert.equal(embed.author.icon_url, icon);
  assert.match(embed.description, /\/roles/);
  const menu = view.components[0].toJSON().components[0];
  assert.equal(menu.options.find(option => option.default).value, "community");
});

test("/help can open a topic directly after an ephemeral acknowledgement", async () => {
  const help = require("../src/commands/community/help");
  const steps = [];
  await help.execute({
    guildId: "guild",
    client: {},
    async deferReply(options) { steps.push(options.flags); },
    options: { getString(name) { if (name === "command") return null; assert.equal(name, "topic"); steps.push("read_topic"); return "music"; } },
    async editReply(payload) { steps.push(payload.embeds[0].toJSON().title); }
  });
  assert.deepEqual(steps, [64, "read_topic", "Take the aux"]);
});
