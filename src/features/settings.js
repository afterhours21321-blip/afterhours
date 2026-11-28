const { text, integer, bool, channel, staff, staff_only, can_post, card, send_card } = require("../services/command_tools");
const { reply_private } = require("../services/replies");
const { get_translator } = require("../services/i18n");
const { ChannelType: C, PermissionFlagsBits: P } = require("discord.js");
const { setup_layout } = require("../services/server_layout");
const { announce_release, update_channel } = require("../services/releases");
const { private_flags } = require("../services/command_tools");

const actions = {
  server_layout: ["Connect or create the server guide, music channel, voice hub, updates and private ticket desk"],
  update_channel: ["Set where the bot announces releases, use auto-discovery, or turn updates off",
    text("mode","How to route release notes",{required:true,choices:["set","auto","off"]}),
    channel("channel","Destination for set mode",{types:[C.GuildText,C.GuildAnnouncement]})],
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
async function execute(i, action) {
  if (!staff(i)) return staff_only(i);
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    o = i.options;
  if (action === "server_layout") {
    if (!i.memberPermissions.has(P.ManageChannels)) return reply_private(i,t("Manage Channels is required to organize the server.","Kelola Kanal diperlukan untuk mengatur server."));
    await i.deferReply(private_flags);
    const result = await setup_layout(i.guild);
    const url = `https://discord.com/channels/${g}/${result.directory.channel}/${result.directory.message}`;
    return i.editReply([t(`Server directory: ${url}`,`Direktori server: ${url}`),...result.notices].join("\n"));
  }
  if (action === "update_channel") {
    const mode = o.getString("mode",true), ch = o.getChannel("channel");
    if (mode === "set" && (!ch || !can_post(i,ch) || !ch.permissionsFor(i.guild.members.me).has(P.ReadMessageHistory))) {
      return reply_private(i,t("Select a text or announcement channel where I can post cards and read history.","Pilih kanal teks atau pengumuman tempat saya bisa mengirim kartu dan membaca riwayat."));
    }
    if (ch && mode !== "set") return reply_private(i,t("Use mode:set when supplying a channel.","Gunakan mode:set saat memilih kanal."));
    s.set_settings(g,{updates_disabled:mode === "off" ? 1 : 0,updates_channel_id:mode === "set" ? ch.id : null});
    if (mode === "off") return reply_private(i,t("Release announcements are off.","Pengumuman rilis dinonaktifkan."));
    await i.deferReply(private_flags);
    const target = update_channel(i.guild,s.get_settings(g));
    if (!target) return reply_private(i,t("No unique announcement channel found. Use mode:set.","Tidak ditemukan kanal pengumuman unik. Gunakan mode:set."));
    await announce_release(i.guild);
    return reply_private(i,t(`Release notes go to <#${target.id}> once per release, outside quiet hours.`,`Catatan rilis dikirim ke <#${target.id}> sekali per rilis, di luar jam tenang.`));
  }
  if (action === "overview") {
    const cfg = s.get_settings(g),
      ai = s.get_ai_chat_channel(g),
      updates = update_channel(i.guild,cfg),
      off = t("Off", "Nonaktif");
    const fields = [
      [t("AI room", "Kanal AI"), ai ? `<#${ai}>` : off],
      [t("Member / server cooldown", "Jeda anggota / server"), `${cfg.ai_member_seconds}s / ${cfg.ai_global_seconds}s`],
      [t("Timezone", "Zona waktu"), cfg.timezone],
      [t("Quiet hours", "Jam tenang"), cfg.quiet_start ? `${cfg.quiet_start}–${cfg.quiet_end}` : off],
      [t("Prefix", "Awalan"), `\`${cfg.prefix}\``],
      [t("Reputation board", "Peringkat reputasi"), cfg.rep_board ? t("On", "Aktif") : off],
      [t("Release notes", "Catatan rilis"), updates ? `<#${updates.id}>` : off]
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
