const { ChannelType } = require("discord.js");
const { createHash } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { version } = require("../../package.json");
const { announcement_names, unique_channel, normalized_name } = require("./guild_resources");
const { create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");
const { is_quiet } = require("./clock");
const { guild_post } = require("./guild_posts");

const notes = {
  "1.1.1": [
    [
      "Music playback",
      "Pemutaran musik",
      "Song searches can skip a result the music reader cannot open. Exact links can use a host-installed backup reader for the same recording. `/music status` now identifies YouTube player compatibility errors.",
      "Pencarian lagu dapat melewati hasil yang gagal dibuka. Tautan video dapat memakai pembaca cadangan di host untuk rekaman yang sama. `/music status` kini mengenali masalah kompatibilitas pemutar YouTube."
    ]
  ],
  "1.1.0": [
    [
      "Music",
      "Musik",
      "Recorded tracks use a buffered audio reader. `/music status` explains recent failures even after playback stops.",
      "Rekaman memakai pembaca audio dengan buffer. `/music status` menjelaskan kegagalan terbaru meski pemutaran telah berhenti."
    ],
    [
      "Voice lounges",
      "Lounge suara",
      "Join the voice hub to open a room. The bot can recover waiting members after a restart; `/lounge diagnose` checks the hub.",
      "Masuk ke hub suara untuk membuat lounge. Bot memulihkan anggota yang menunggu setelah restart; cek hub dengan `/lounge diagnose`."
    ],
    [
      "Support & navigation",
      "Bantuan & navigasi",
      "Find the private ticket button at the support desk and the server directory in the guide. Staff can check `/ticket diagnose`.",
      "Temukan tombol tiket privat di meja bantuan dan direktori server di kanal panduan. Staf dapat memakai `/ticket diagnose`."
    ]
  ]
};
function runtime_build() {
  const root = join(__dirname, "../.."),
    hash = createHash("sha256");
  function files(dir) {
    return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
      const path = `${dir}/${entry.name}`;
      return entry.isDirectory() ? files(path) : entry.isFile() && entry.name.endsWith(".js") ? [path] : [];
    });
  }
  for (const path of ["index.js", "package-lock.json", ...files("src").sort()]) {
    hash
      .update(path)
      .update("\0")
      .update(readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n"))
      .update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}
const build = process.env.afterhours_release_id?.trim();
const release_version = `${version}+${build && /^[\w.-]{1,64}$/.test(build) ? build : runtime_build()}`;
const key = `release:${release_version}`;
const marker = `Afterhours release · ${release_version}`;
function update_channel(guild, cfg) {
  if (cfg.updates_disabled) return null;
  if (cfg.updates_channel_id) return guild.channels.cache.get(cfg.updates_channel_id) ?? null;
  const types = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
  const configured = guild.channels.cache.get(cfg.announcements_id);
  return types.includes(configured?.type) && announcement_names.includes(normalized_name(configured.name))
    ? configured
    : unique_channel(guild, types, announcement_names);
}
async function announce_release(guild, now = Date.now()) {
  const store = guild.client.store;
  if (store.get_post(guild.id, key)) return "delivered";
  const cfg = store.get_settings(guild.id),
    channel = update_channel(guild, cfg);
  if (!channel || !channel.isSendable()) return "unconfigured";
  if (is_quiet(cfg, now)) return "quiet";
  const t = get_translator(guild);
  const embed = create_themed_embed(guild.client, t("Release notes", "Catatan rilis"), "mint")
    .setTitle(`Afterhours ${version}`)
    .setDescription(
      t(
        "Release notes · These changes take effect when the bot host runs this version.",
        "Catatan rilis · Perubahan ini berlaku saat host bot menjalankan versi ini."
      )
    )
    .setFooter({ text: marker });
  const maintenance = [
    [
      "Maintenance update",
      "Pembaruan pemeliharaan",
      "A new bot build is ready. Open `/help` for the current commands.",
      "Build bot baru tersedia. Buka `/help` untuk perintah terbaru."
    ]
  ];
  const entries = store.get_post(guild.id, `version:${version}`) ? maintenance : (notes[version] ?? maintenance);
  for (const [en, id, body, translation] of entries) {
    embed.addFields({ name: t(en, id), value: t(body, translation) });
  }
  const post = await guild_post(
    guild,
    channel,
    key,
    { embeds: [embed] },
    m => m.embeds.some(e => e.footer?.text === marker),
    true
  );
  store.save_post(guild.id, `version:${version}`, post.channel, post.message);
  return "delivered";
}
module.exports = { update_channel, announce_release, release_version };
