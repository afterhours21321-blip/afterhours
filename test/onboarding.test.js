const assert = require("node:assert/strict");
const test = require("node:test");
const {
  Collection: collection,
  MessageFlags: message_flags,
  PermissionFlagsBits: permissions,
  PermissionsBitField: permission_set
} = require("discord.js");
const onboarding = require("../src/commands/community/onboarding");
const roles_command = require("../src/commands/community/roles");
const { execute: on_member_add } = require("../src/events/guild_member_add");
const { execute: on_member_update } = require("../src/events/guild_member_update");
const { execute: on_interaction } = require("../src/events/interaction_create");
const { get_role_error } = require("../src/services/member_roles");
const { create_store } = require("../src/services/store");

function create_fixture(context) {
  const store = create_store(":memory:");
  context.after(() => store.close());
  const messages = [];
  const replies = [];
  const changes = [];
  const bot_member = { id: "123456789012345670" };
  const client = { store };
  const guild = {
    id: "123456789012345671",
    ownerId: "123456789012345672",
    name: "The Lounge",
    memberCount: 42,
    client,
    members: { me: bot_member },
    channels: { cache: new collection() },
    roles: { cache: new collection() }
  };
  const role = {
    id: "123456789012345673", name: "Music", position: 2, managed: false, editable: true,
    permissions: new permission_set(permissions.ViewChannel)
  };
  guild.roles.cache.set(role.id, role);

  const channel = {
    id: "123456789012345674",
    isSendable: () => true,
    permissionsFor(target) {
      assert.equal(target, bot_member);
      return new permission_set([permissions.ViewChannel, permissions.SendMessages, permissions.EmbedLinks]);
    },
    async send(payload) { messages.push(payload); }
  };
  const rules_channel = { id: "123456789012345675" };
  guild.channels.cache.set(channel.id, channel).set(rules_channel.id, rules_channel);

  const user = {
    id: "123456789012345676", bot: false,
    displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png"
  };
  const member = {
    id: user.id, user, client, guild, pending: false,
    roles: {
      cache: new collection(),
      highest: { comparePositionTo: other => 4 - other.position },
      async add(selected_role) {
        changes.push(["add", selected_role.id]);
        this.cache.set(selected_role.id, selected_role);
        return member;
      },
      async remove(selected_role) {
        changes.push(["remove", selected_role.id]);
        this.cache.delete(selected_role.id);
        return member;
      }
    }
  };

  const interaction = {
    client, guild, user, member,
    memberPermissions: new permission_set([permissions.ManageGuild, permissions.ManageRoles]),
    async reply(payload) { replies.push(payload); },
    async editReply(payload) { replies.push(payload); }
  };

  return { store, guild, role, channel, rules_channel, member, interaction, messages, replies, changes };
}

test("autorole and welcome wait for screening and ignore bot joins", async context => {
  const { store, guild, role, channel, rules_channel, member, messages, changes } = create_fixture(context);
  store.set_auto_role(guild.id, role.id);
  store.set_welcome(guild.id, channel.id, rules_channel.id, "Grab a seat!");

  member.pending = true;
  await on_member_add(member);
  assert.equal(messages.length, 0);
  assert.equal(changes.length, 0);

  member.pending = false;
  await on_member_update({ pending: true }, member);
  await on_member_update({ pending: false }, member);
  await on_member_add({ ...member, user: { ...member.user, bot: true } });

  assert.deepEqual(changes, [["add", role.id]]);
  assert.equal(messages.length, 1);
  assert.match(messages[0].embeds[0].toJSON().description, /Grab a seat!/);
  assert.equal(messages[0].components[0].toJSON().components[0].url, `https://discord.com/channels/${guild.id}/${rules_channel.id}`);
});

test("role checks reject privileged overrides, unmanageable roles, and roles above staff", context => {
  const { guild, role, member, channel } = create_fixture(context);
  assert.equal(get_role_error(guild, role, member), null);
  assert.match(get_role_error(guild, { ...role, position: 5 }, member), /below your highest role/);
  assert.match(get_role_error(guild, { ...role, editable: false }), /Manage Roles/);
  assert.match(get_role_error(guild, { ...role, managed: true }), /integration role/);
  assert.match(get_role_error(guild, { ...role, permissions: new permission_set(permissions.Administrator) }), /staff permissions/);

  channel.permissionOverwrites = { cache: new collection([[role.id, { allow: new permission_set(permissions.ManageMessages) }]]) };
  assert.match(get_role_error(guild, role), /channel overrides/);
});

test("staff can configure and clear a join role without changing the welcome settings", async context => {
  const { guild, store, role, channel, rules_channel, interaction, replies } = create_fixture(context);
  store.set_welcome(guild.id, channel.id, rules_channel.id);
  interaction.options = { getSubcommand: () => "auto_role", getRole: () => role };

  interaction.memberPermissions = new permission_set(permissions.ManageGuild);
  await onboarding.execute(interaction);
  assert.match(replies[0].content, /Manage Roles/);
  assert.equal(store.get_onboarding(guild.id).auto_role_id, null);

  interaction.memberPermissions = new permission_set([permissions.ManageGuild, permissions.ManageRoles]);
  await onboarding.execute(interaction);
  assert.match(replies[1].content, /Server Members Intent/);
  assert.equal(store.get_onboarding(guild.id).auto_role_id, role.id);

  interaction.options.getRole = () => null;
  await onboarding.execute(interaction);
  assert.equal(store.get_onboarding(guild.id).auto_role_id, null);
  assert.equal(store.get_onboarding(guild.id).welcome_channel_id, channel.id);
});

test("support roles protecting existing archives remain unavailable for onboarding even after settings change", context => {
  const {guild,store,role} = create_fixture(context);
  store.add_ticket('archived',guild.id,'member',role.id);
  store.close_ticket('archived',guild.id);
  store.set_settings(guild.id,{ticket_staff_role_id:null});
  assert.match(get_role_error(guild,role),/cannot be self-assigned/);
});

test("self-serve menus add and remove opted-in roles but reject stale or privileged selections", async context => {
  const { guild, store, role, changes, interaction, replies } = create_fixture(context);
  store.set_self_roles(guild.id, [role.id]);
  await roles_command.execute(interaction);
  assert.equal(replies[0].flags, message_flags.Ephemeral);

  const menu = replies[0].components[0].toJSON().components[0];
  const click = {
    ...interaction,
    isButton: () => false,
    isChatInputCommand: () => false,
    isStringSelectMenu: () => true,
    customId: menu.custom_id,
    values: [menu.options[0].value],
    async deferUpdate() {}
  };

  await on_interaction(click);
  assert.deepEqual(changes, [["add", role.id]]);
  click.values = [replies[1].components[0].toJSON().components[0].options[0].value];
  await on_interaction(click);
  assert.deepEqual(changes, [["add", role.id], ["remove", role.id]]);

  role.permissions = new permission_set(permissions.ManageRoles);
  click.values = [`add:${role.id}`];
  await on_interaction(click);
  assert.equal(changes.length, 2);
  assert.deepEqual(replies[3].components, []);

  role.permissions = new permission_set(0n);
  store.set_self_roles(guild.id, []);
  await on_interaction(click);
  assert.equal(changes.length, 2);
});
