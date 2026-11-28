const { text, integer, bool, channel, staff, staff_only, can_post, card, send_card } = require("../services/command_tools");
const { reply_private } = require("../services/replies");
const { get_translator } = require("../services/i18n");

const actions = {
  overview: ["View this server’s AI, scheduling, legacy command and ranking settings"],
  ai_channel: [
    "Choose the only text channel for AI replies, or omit it to turn them off",
    channel("channel", "AI chat channel")
  ],
  ai_cooldown: [
    "Set the minimum seconds between AI requests per member or across this server",
    text("scope", "Who shares the cooldown?", { required: true, choices: ["member", "global"] }),
    integer("seconds", "0 disables this cooldown", { required: true, min: 0, max: 3600 })
  ],
  prefix: [
    "Change the legacy play/skip prefix, or omit it to restore S!",
    text("value", "1–8 visible characters, such as ah!", { max: 8 })
  ],
  rep_leaderboard: [
    "Enable or disable the public reputation leaderboard",
    bool("enabled", "Show the reputation leaderboard", { required: true })
  ]
};
function execute(i, action) {
  if (!staff(i)) return staff_only(i);
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    o = i.options;
  if (action === "overview") {
    const cfg = s.get_settings(g),
      ai = s.get_ai_chat_channel(g),
      off = t("Off", "Nonaktif");
    const fields = [
      [t("AI room", "Kanal AI"), ai ? `<#${ai}>` : off],
      [t("Member / server cooldown", "Jeda anggota / server"), `${cfg.ai_member_seconds}s / ${cfg.ai_global_seconds}s`],
      [t("Timezone", "Zona waktu"), cfg.timezone],
      [t("Quiet hours", "Jam tenang"), cfg.quiet_start ? `${cfg.quiet_start}–${cfg.quiet_end}` : off],
      [t("Prefix", "Awalan"), `\`${cfg.prefix}\``],
      [t("Reputation board", "Peringkat reputasi"), cfg.rep_board ? t("On", "Aktif") : off]
    ];
    return send_card(
      i,
      card(i, t("Control room", "Ruang kontrol"), i.guild.name, null, "blue").addFields(
        fields.map(([name, value]) => ({ name, value, inline: true }))
      ),
      true
    );
  }
  if (action === "ai_channel") {
    const ch = o.getChannel("channel");
    if (ch && !can_post(i, ch, false))
      return reply_private(
        i,
        t(
          "Choose a text channel where Afterhours can read and reply.",
          "Pilih kanal teks tempat Afterhours bisa membaca dan membalas."
        )
      );
    s.set_ai_chat_channel(g, ch?.id ?? null);
    return reply_private(
      i,
      ch
        ? t(`AI room: <#${ch.id}>.`, `Kanal AI: <#${ch.id}>.`) +
            (i.client.groq_chat
              ? ""
              : t(
                  " Set groq_api_key on the host to enable the provider.",
                  " Atur groq_api_key di host untuk mengaktifkan layanan."
                ))
        : t("AI replies are off in this server.", "Balasan AI di server ini dinonaktifkan.")
    );
  }
  if (action === "ai_cooldown") {
    const scope = o.getString("scope", true),
      seconds = o.getInteger("seconds", true);
    s.set_settings(g, { [scope === "member" ? "ai_member_seconds" : "ai_global_seconds"]: seconds });
    return reply_private(i, t(`AI cooldown (${scope}): ${seconds}s.`, `Jeda AI (${scope}): ${seconds} detik.`));
  }
  if (action === "prefix") {
    const prefix = o.getString("value") ?? "S!";
    if (!/^[A-Za-z0-9!$%^&*+?.:_~-]{1,8}$/.test(prefix))
      return reply_private(
        i,
        t(
          "Use 1–8 letters, digits or punctuation, e.g. `ah!`.",
          "Gunakan 1–8 huruf, angka, atau tanda baca, misalnya `ah!`."
        )
      );
    s.set_settings(g, { prefix });
    return reply_private(
      i,
      t(
        `Prefix saved. Try \`${prefix}play\` or \`${prefix}skip\`.`,
        `Awalan disimpan. Coba \`${prefix}play\` atau \`${prefix}skip\`.`
      )
    );
  }
  const on = o.getBoolean("enabled", true);
  s.set_settings(g, { rep_board: on ? 1 : 0 });
  return reply_private(
    i,
    on
      ? t("Reputation leaderboard enabled.", "Peringkat reputasi aktif.")
      : t("Reputation leaderboard disabled.", "Peringkat reputasi nonaktif.")
  );
}
module.exports = { actions, execute };
