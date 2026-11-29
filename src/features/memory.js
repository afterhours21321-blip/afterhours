const { text, bool, card, send_card } = require("../services/command_tools");
const { reply_private } = require("../services/replies");
const { get_translator } = require("../services/i18n");

const actions = {
  ai_cancel:["Cancel your waiting or in-flight AI reply in this server"],
  ai_privacy: ["Control whether the AI room can send your messages to Groq", bool("allow", "False blocks forwarding and deletes saved preferences")],
  memory: [
    "Control the preferences shared with AI for your replies in this server",
    text("action", "View, opt in, save or delete preferences, or opt out", {
      choices: ["view", "enable", "save", "forget_genre", "forget_style", "clear", "disable"]
    }),
    text("genre", "Favorite music genre", {
      choices: ["jazz", "lo-fi", "pop", "rock", "metal", "classical", "electronic", "hip-hop", "folk", "ambient", "other"]
    }),
    text("style", "Preferred conversation style", { choices: ["casual", "formal", "brief", "detailed", "playful"] })
  ]
};
function execute(i, action) {
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    u = i.user.id;
  if (action === "ai_cancel") return reply_private(i,i.client.groq_chat?.cancel(g,u) ? t("Reply cancelled. Text already sent to the provider cannot be recalled.","Balasan dibatalkan. Teks yang sudah dikirim ke penyedia tidak dapat ditarik.") : t("No pending AI request.","Tidak ada permintaan AI tertunda."));
  if (action === "ai_privacy") {
    const allow = i.options.getBoolean("allow");
    if (allow != null) s.set_ai_blocked(g, u, !allow);
    if (allow === false) i.client.groq_chat?.cancel(g,u);
    return reply_private(i, s.ai_blocked(g,u) ? t("Your messages are blocked from AI chat in this server.", "Pesanmu tidak dikirim ke AI di server ini.")
      : t("Messages you send in the configured AI room can go to Groq. Set allow:false to opt out.", "Pesanmu di kanal AI yang dikonfigurasi dapat dikirim ke Groq. Pilih allow:false untuk menolak."));
  }
  if (s.ai_blocked(g,u)) return reply_private(i, t("AI forwarding and memory are off. See `/afterhours ai_privacy`.", "Penerusan AI dan memori nonaktif. Lihat `/afterhours ai_privacy`."));
  const mode = i.options.getString("action") || "view";
  const old = s.memory(g, u);
  if (mode === "enable") s.enable_memory(g, u);
  if (mode === "disable") s.forget_memory(g, u);
  if (["save", "forget_genre", "forget_style", "clear"].includes(mode)) {
    if (!old)
      return reply_private(
        i,
        t(
          "Opt in with `action:enable` first. Only selected preferences are shared with Groq.",
          "Aktifkan dengan `action:enable` dulu. Hanya preferensi yang dipilih yang dibagikan ke Groq."
        )
      );
    s.set_memory(
      g,
      u,
      ["clear", "forget_genre"].includes(mode) ? null : (i.options.getString("genre") ?? old.genre),
      ["clear", "forget_style"].includes(mode) ? null : (i.options.getString("style") ?? old.style)
    );
  }
  const prefs = s.memory(g, u),
    none = t("Not set", "Belum diatur");
  const embed = card(
    i,
    "Afterhours AI",
    t("Your memory settings", "Pengaturan memorimu"),
    prefs
      ? t(
          "On for this server. These preferences go to Groq with your AI messages. Use `save` to update, `clear` to erase both, or `disable` to delete and opt out.",
          "Aktif untuk server ini. Preferensi ini dikirim ke Groq bersama pesan AI-mu. Gunakan `save`, `clear`, atau `disable` untuk menghapus dan keluar."
        )
      : t(
          "Off. Nothing is stored. Choose `action:enable` to opt in, then `save` to pick a genre or style.",
          "Nonaktif. Tidak ada data tersimpan. Pilih `action:enable`, lalu `save` untuk memilih genre atau gaya."
        )
  );
  if (prefs)
    embed.addFields(
      { name: t("Music genre", "Genre musik"), value: prefs.genre || none, inline: true },
      { name: t("Conversation style", "Gaya obrolan"), value: prefs.style || none, inline: true }
    );
  return send_card(i, embed, true);
}
module.exports = { actions, execute };
