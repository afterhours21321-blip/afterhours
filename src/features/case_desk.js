const { PermissionFlagsBits: P } = require("discord.js");
const { card, clean, stamp, private_flags } = require("../services/command_tools");
const { page_controls } = require("../services/page_controls");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");

function case_view(i, page, ref) {
  const s = i.client.store,
    g = i.guildId,
    t = get_translator(i);
  const rows = ref ? [s.find_case(g, ref)].filter(Boolean) : s.recent_cases(g, page);
  const embed = card(
    i,
    t("Moderation desk", "Meja moderasi"),
    ref ? t("Case details", "Detail kasus") : t("Recent cases", "Kasus terbaru"),
    null,
    "gold"
  );
  if (!ref) {
    const totals = s.case_totals(g);
    embed.setDescription(
      totals.map(r => `${r.kind} **${r.total}**`).join(" · ") ||
        t("No cases in the last 90 days.", "Tidak ada kasus dalam 90 hari terakhir.")
    );
  }
  for (const r of rows.slice(0, 5))
    embed.addFields({
      name: `${r.kind} · ${r.id}`,
      value: `<@${r.target}> · ${stamp(r.created, "f")} · ${t("Staff", "Staf")}: <@${r.actor}>\n${clean(r.reason)}${r.minutes ? ` · ${r.minutes} min` : ""}`
    });
  if (!rows.length && ref)
    embed.setDescription(
      t(
        "No retained case with that reference in this server.",
        "Tidak ada kasus tersimpan dengan referensi itu di server ini."
      )
    );
  embed.setFooter({ text: t(`Staff only · 90 days · Page ${page}`, `Khusus staf · 90 hari · Halaman ${page}`) });
  return {
    embeds: [embed],
    components: ref ? [] : page_controls(`cases:${i.user.id}`, page, rows.length > 5, t),
    allowedMentions: { parse: [] }
  };
}

async function case_desk(i, button = false) {
  const t = get_translator(i);
  const [, owner, value] = button ? i.customId.split(":") : [];
  if (!i.memberPermissions?.has(P.ModerateMembers) || (button && i.user.id !== owner))
    return reply_private(
      i,
      t("Open your own moderation desk with Moderate Members.", "Buka meja moderasimu dengan izin Moderasi Anggota.")
    );
  const page = button ? Number(value) : 1;
  if (!Number.isInteger(page) || page < 1 || page > 100000)
    return reply_private(i, t("Open the desk again.", "Buka kembali meja moderasi."));
  if (button) {
    await i.deferUpdate();
    return i.editReply(case_view(i, page));
  }
  return i.reply({ ...case_view(i, page, i.options.getString("case")), ...private_flags });
}

module.exports = { case_desk };
