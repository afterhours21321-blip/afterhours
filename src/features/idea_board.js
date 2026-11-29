const { PermissionFlagsBits: P } = require("discord.js");
const { text, page, card, send_card, stamp } = require("../services/command_tools");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");

const actions = {
  ideas: ["Browse tracked suggestions and staff decisions in the configured board", page],
  idea_review: [
    "Review a tracked suggestion (Manage Messages in the suggestions channel)",
    text("message", "Suggestion message ID from the board", { required: true, max: 20 }),
    text("status", "Decision", { required: true, choices: ["accepted", "declined", "implemented"] })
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
    const changed = s.review_idea(i.guildId, ch.id, i.options.getString("message", true), status);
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
  const n = i.options.getInteger("page") ?? 1;
  const rows = s.list_ideas(i.guildId, ch.id, n);
  return send_card(
    i,
    card(
      i,
      t("Community", "Komunitas"),
      t("Suggestion board", "Papan saran"),
      rows
        .map(
          row =>
            `[${row.message}](https://discord.com/channels/${i.guildId}/${ch.id}/${row.message}) · **${row.status}** · ${stamp(row.created)}`
        )
        .join("\n\n") ||
        t(
          "No tracked ideas on this page. Start with `/suggest`.",
          "Belum ada ide di halaman ini. Mulai dengan `/suggest`."
        ),
      "mint"
    ).setFooter({ text: `${t("Page", "Halaman")} ${n}` }),
    true
  );
}

module.exports = { actions, execute };
