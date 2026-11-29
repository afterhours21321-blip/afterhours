const { ChannelType, MessageFlags, PermissionFlagsBits: P, escapeMarkdown } = require("discord.js");
const { get_translator } = require("./i18n");
const { reply_private } = require("./replies");
const { create_themed_embed } = require("./theme");

function option(type, name, description, config = {}) {
  return command =>
    command[`add${type}Option`](input => {
      input
        .setName(name)
        .setDescription(description)
        .setRequired(config.required ?? false);
      if (config.max != null) type === "String" ? input.setMaxLength(config.max) : input.setMaxValue(config.max);
      if (config.min != null) type === "String" ? input.setMinLength(config.min) : input.setMinValue(config.min);
      if (config.choices)
        input.addChoices(...config.choices.map(value => (typeof value === "string" ? { name: value, value } : value)));
      if (type === "Channel") input.addChannelTypes(...(config.types ?? [ChannelType.GuildText]));
      return input;
    });
}
const text = (...args) => option("String", ...args);
const integer = (...args) => option("Integer", ...args);
const bool = (...args) => option("Boolean", ...args);
const member = (...args) => option("User", ...args);
const channel = (...args) => option("Channel", ...args);
const page = integer("page", "Page number", { min: 1, max: 100000 });

function extend_command(base, feature) {
  for (const [name, [description, ...options]] of Object.entries(feature.actions)) {
    base.data.addSubcommand(sub => {
      sub.setName(name).setDescription(description);
      for (const add of options) add(sub);
      return sub;
    });
  }
  return {
    data: base.data,
    execute(interaction, action = interaction.options.getSubcommand()) {
      return Object.hasOwn(feature.actions, action)
        ? feature.execute(interaction, action)
        : base.execute(interaction, action);
    }
  };
}

function card(i, label, title, description, tone = "violet") {
  const embed = create_themed_embed(i.client, label, tone).setTitle(title);
  if (description) embed.setDescription(description);
  return embed;
}
const private_flags = { flags: MessageFlags.Ephemeral };
function send_card(i, embed, personal = false) {
  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  if (i.deferred) return i.editReply(payload);
  return i.reply({ ...payload, ...(personal && private_flags) });
}
function staff(i) {
  return !!i.memberPermissions?.has(P.ManageGuild);
}
function staff_only(i) {
  return reply_private(
    i,
    get_translator(i)("You need Manage Server to change this.", "Kamu perlu izin Kelola Server untuk mengubah ini.")
  );
}
function can_post(i, ch, embeds = true) {
  const required = [P.ViewChannel, P.SendMessages];
  if (embeds) required.push(P.EmbedLinks);
  return ch?.isSendable?.() && ch.permissionsFor(i.guild.members.me)?.has(required);
}
function clean(value) {
  return escapeMarkdown(value).replace(/@/g, "@\u200b");
}
function stamp(time, style = "R") {
  return `<t:${Math.floor(time / 1000)}:${style}>`;
}
function page_of(rows, requested, size = 10) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.max(1, Math.min(Number.isSafeInteger(requested) ? requested : 1, pages));
  const offset = (current - 1) * size;
  return { rows: rows.slice(offset, offset + size), offset, current, pages, footer: `${current} / ${pages}` };
}
module.exports = {
  text,
  integer,
  bool,
  member,
  channel,
  page,
  extend_command,
  card,
  send_card,
  staff,
  staff_only,
  can_post,
  private_flags,
  clean,
  stamp,
  page_of
};
