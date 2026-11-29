const { PermissionFlagsBits: P, SlashCommandBuilder } = require("discord.js");
const { card, send_card, clean, stamp, private_flags } = require("../../services/command_tools");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");
const {
  add_membership_commands,
  review_membership,
  membership_permissions
} = require("../../features/membership_actions");

const data = new SlashCommandBuilder()
  .setName("moderation")
  .setDescription("Member warnings, timeouts and private case history")
  .setDefaultMemberPermissions(P.ModerateMembers);
for (const [name, description] of Object.entries({
  warn: "Record a private staff warning",
  timeout: "Temporarily restrict a member",
  untimeout: "End an active timeout",
  history: "Read a member’s staff case history from the last 90 days"
})) {
  data.addSubcommand(sub => {
    sub
      .setName(name)
      .setDescription(description)
      .addUserOption(o => o.setName("member").setDescription("Member in this server").setRequired(true));
    if (name === "history")
      return sub.addIntegerOption(o =>
        o.setName("page").setDescription("Case history page").setMinValue(1).setMaxValue(100000)
      );
    if (name === "timeout")
      sub.addIntegerOption(o =>
        o
          .setName("minutes")
          .setDescription("Timeout duration in minutes")
          .setRequired(true)
          .setMinValue(1)
          .setMaxValue(40320)
      );
    return sub.addStringOption(o =>
      o
        .setName("reason")
        .setDescription("Staff reason, recorded for 90 days")
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(240)
    );
  });
}

add_membership_commands(data);
data.addSubcommand(sub =>
  sub
    .setName("desk")
    .setDescription("Browse recent cases and action totals, or open a case by reference")
    .addStringOption(o => o.setName("case").setDescription("Case reference").setMaxLength(20))
);

async function execute(i) {
  const t = get_translator(i),
    say = (en, id) => reply_private(i, t(en, id));
  const action = i.options.getSubcommand();
  if (action === "desk") return require("../../features/case_desk").case_desk(i);
  if (["kick", "ban", "unban"].includes(action)) return review_membership(i, action);
  if (!i.memberPermissions?.has(P.ModerateMembers))
    return say("Moderate Members is required.", "Izin Moderasi Anggota diperlukan.");
  const user = i.options.getUser("member", true),
    store = i.client.store;
  if (action === "history") {
    const page = i.options.getInteger("page") ?? 1;
    const rows = store.member_cases(i.guildId, user.id, page);
    const embed = card(
      i,
      t("Staff records", "Catatan staf"),
      t("Case history", "Riwayat kasus"),
      `<@${user.id}> · ${t("Last 90 days", "90 hari terakhir")}`,
      "gold"
    );
    for (const r of rows)
      embed.addFields({
        name: `${r.kind} · ${r.id}`,
        value: `${stamp(r.created, "f")} · <@${r.actor}>${r.minutes ? ` · ${r.minutes} min` : ""}\n${clean(r.reason)}`
      });
    if (!rows.length)
      embed.addFields({
        name: t("Cases", "Kasus"),
        value: t("No cases on this page.", "Tidak ada kasus di halaman ini.")
      });
    return send_card(i, embed.setFooter({ text: `${t("Staff only · Page", "Khusus staf · Halaman")} ${page}` }), true);
  }
  const target = i.options.getMember("member"),
    actor = i.member,
    highest = target?.roles?.highest;
  if (
    !highest ||
    user.bot ||
    user.id === actor.id ||
    user.id === i.guild.ownerId ||
    target.permissions.has(P.Administrator) ||
    (actor.id !== i.guild.ownerId && !(actor.roles?.highest?.comparePositionTo(highest) > 0)) ||
    !(i.guild.members.me?.roles.highest.comparePositionTo(highest) > 0)
  )
    return say(
      "Choose a human member below you and Afterhours in the role hierarchy.",
      "Pilih anggota dengan peran lebih rendah dari kamu dan Afterhours."
    );
  const reason = i.options.getString("reason", true).trim();
  if (!reason) return say("Enter a reason for the case.", "Berikan alasan untuk kasus ini.");
  const minutes = action === "timeout" ? i.options.getInteger("minutes", true) : null;
  if (action !== "warn" && !target.moderatable)
    return say("Afterhours cannot moderate this member.", "Afterhours tidak dapat memoderasi anggota ini.");
  if (action === "untimeout" && !target.isCommunicationDisabled())
    return say("This member has no active timeout.", "Anggota ini tidak sedang dibatasi.");
  await i.deferReply(private_flags);
  if (action !== "warn")
    await target.timeout(minutes === null ? null : minutes * 60000, `Afterhours ${i.id} · ${actor.id}: ${reason}`);
  store.record_case(i.id, i.guildId, user.id, actor.id, action, reason, minutes);
  return say(
    `Recorded **${action}** for <@${user.id}>. Case \`${i.id}\`.`,
    `**${action}** untuk <@${user.id}> dicatat. Kasus \`${i.id}\`.`
  );
}

module.exports = { data, execute, action_permissions: membership_permissions };
