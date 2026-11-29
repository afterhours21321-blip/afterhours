const { PermissionFlagsBits: P } = require("discord.js");
const { text, page, card, send_card, stamp, clean, private_flags } = require("../services/command_tools");
const { page_controls } = require("../services/page_controls");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");

const actions = {
  ideas: [
    "Browse suggestions, filter by status or read the decision history for one reference",
    page,
    text("status", "Filter decisions", { choices: ["open", "accepted", "declined", "implemented"] }),
    text("message", "Read the staff response timeline for this message ID", { max: 20 })
  ],
  idea_review: [
    "Review a tracked suggestion (Manage Messages in the suggestions channel)",
    text("message", "Suggestion message ID from the board", { required: true, max: 20 }),
    text("status", "Decision", { required: true, choices: ["accepted", "declined", "implemented"] }),
    text("response", "Explanation visible to board readers", { max: 240 })
  ]
};

async function execute(i, action) {
  const t = get_translator(i),
    s = i.client.store;
  const ch = i.guild.channels.cache.get(s.get_suggestions_channel(i.guildId));
  const perms = ch?.permissionsFor(i.member);
  if (!perms?.has([P.ViewChannel, P.ReadMessageHistory]))
    return reply_private(i, t("No accessible suggestion board.", "Tidak ada papan saran yang dapat diakses."));
  if (action === "idea_review") {
    if (!perms.has(P.ManageMessages))
      return reply_private(
        i,
        t("You need Manage Messages in the board channel.", "Kamu perlu Kelola Pesan di kanal saran.")
      );
    const status = i.options.getString("status", true);
    const changed = s.review_idea(
      i.guildId,
      ch.id,
      i.options.getString("message", true),
      status,
      i.options.getString("response")?.trim() || ""
    );
    return reply_private(
      i,
      changed
        ? t(`Board updated: **${status}**.`, `Papan diperbarui: **${status}**.`)
        : t(
            "Choose an open idea to accept or decline, or an accepted idea to mark implemented.",
            "Terima atau tolak ide terbuka, atau tandai ide yang diterima sebagai diterapkan."
          )
    );
  }
  const click = action === "page";
  const [, owner, channel, status, number] = click ? i.customId.split(":") : [];
  if (click && (owner !== i.user.id || channel !== ch.id))
    return reply_private(i, t("Open your own current suggestion board.", "Buka papan saranmu yang terbaru."));
  const ref = !click && i.options.getString("message");
  if (ref) {
    const history = s.idea_timeline(i.guildId, ch.id, ref);
    return send_card(
      i,
      card(
        i,
        t("Suggestions", "Saran"),
        t("Decision history", "Riwayat keputusan"),
        history.map(r => `**${r.status}** · ${stamp(r.created)}\n${r.note ? clean(r.note) : "—"}`).join("\n\n") ||
          t("No recorded decisions for that reference.", "Tidak ada keputusan tercatat untuk referensi itu."),
        "mint"
      ),
      true
    );
  }
  const filter = click ? (status === "all" ? null : status) : i.options.getString("status");
  const n = click ? Number(number) : (i.options.getInteger("page") ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 100000)
    return reply_private(i, t("Reopen the board.", "Buka kembali papan saran."));
  if (click) await i.deferUpdate();
  const rows = s.idea_page(i.guildId, ch.id, filter, n);
  const embed = card(
    i,
    t("Community", "Komunitas"),
    t("Suggestion board", "Papan saran"),
    rows
      .slice(0, 8)
      .map(
        row =>
          `[${row.message}](https://discord.com/channels/${i.guildId}/${ch.id}/${row.message}) · **${row.status}** · ${row.category} · ${stamp(row.created)}`
      )
      .join("\n\n") ||
      t(
        "No tracked ideas on this page. Start with `/suggest`.",
        "Belum ada ide di halaman ini. Mulai dengan `/suggest`."
      ),
    "mint"
  ).setFooter({ text: `${filter ?? t("All ideas", "Semua ide")} · ${t("Page", "Halaman")} ${n}` });
  const payload = {
    embeds: [embed],
    components: page_controls(`ideas:${i.user.id}:${ch.id}:${filter ?? "all"}`, n, rows.length > 8, t)
  };
  return click ? i.editReply(payload) : i.reply({ ...payload, ...private_flags });
}

module.exports = { actions, execute };
