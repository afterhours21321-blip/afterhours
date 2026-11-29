const { SlashCommandBuilder } = require("discord.js");
const { card, send_card, clean, stamp } = require("../../services/command_tools");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");

const data = new SlashCommandBuilder()
  .setName("reminder")
  .setDescription("Manage your private DM reminders for this server")
  .addSubcommand(sub =>
    sub
      .setName("set")
      .setDescription("Ask Afterhours to DM you a reminder; delivery is checked every minute")
      .addIntegerOption(o =>
        o
          .setName("minutes")
          .setDescription("Minutes from now, up to 90 days")
          .setMinValue(1)
          .setMaxValue(129600)
          .setRequired(true)
      )
      .addStringOption(o =>
        o.setName("note").setDescription("Short reminder to send privately").setMaxLength(240).setRequired(true)
      )
  )
  .addSubcommand(sub => sub.setName("list").setDescription("See your pending reminders and recent delivery failures"))
  .addSubcommand(sub =>
    sub
      .setName("cancel")
      .setDescription("Remove one of your reminders before delivery")
      .addStringOption(o =>
        o.setName("id").setDescription("Reference from /reminder list").setMaxLength(20).setRequired(true)
      )
  );

function execute(i) {
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    u = i.user.id;
  const action = i.options.getSubcommand();
  if (action === "set") {
    const now = Date.now(),
      due = now + i.options.getInteger("minutes", true) * 60000;
    if (!s.add_reminder(i.id, g, u, i.options.getString("note", true), due, now))
      return reply_private(
        i,
        t(
          "Enter a note and keep at most ten reminders in this server.",
          "Masukkan catatan dan simpan maksimal sepuluh pengingat di server ini."
        )
      );
    return reply_private(
      i,
      t(
        `I’ll DM you around ${stamp(due)}. Allow DMs from this server. Reference: \`${i.id}\`.`,
        `Saya akan mengirim DM sekitar ${stamp(due)}. Izinkan DM dari server ini. Referensi: \`${i.id}\`.`
      )
    );
  }
  if (action === "cancel")
    return reply_private(
      i,
      s.cancel_reminder(g, u, i.options.getString("id", true))
        ? t("Reminder removed.", "Pengingat dihapus.")
        : t(
            "No cancellable reminder with that reference.",
            "Tidak ada pengingat yang dapat dibatalkan dengan referensi itu."
          )
    );
  const rows = s.reminders(g, u);
  const embed = card(
    i,
    t("Personal desk", "Meja pribadi"),
    t("Your reminders", "Pengingatmu"),
    rows.length
      ? null
      : t("Your list is empty. Start with `/reminder set`.", "Daftarmu kosong. Mulai dengan `/reminder set`."),
    "blue"
  );
  for (const row of rows)
    embed.addFields({
      name: row.id,
      value: `${stamp(row.due)} · ${row.state === "pending" ? clean(row.note) : row.state === "failed" ? t("Delivery failed; check your DMs.", "Gagal terkirim; periksa DM.") : t("Delivery started; it will not be retried.", "Pengiriman dimulai; tidak akan dicoba ulang.")}`
    });
  return send_card(i, embed, true);
}

module.exports = { data, execute };
