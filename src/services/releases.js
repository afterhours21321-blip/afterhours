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
const { check_music } = require("./music_probe");
const { diagnostic } = require("./playback_health");

const notes = {
  "1.1.2": [
    [
      "Music on Railway",
      "Musik di Railway",
      "The deployment includes FFmpeg and yt-dlp. Song titles use the packaged reader first, and repeating a pending request adds the track only once.",
      "Deployment menyertakan FFmpeg dan yt-dlp. Pencarian lagu memakai pembaca bawaan, dan permintaan yang diulang saat dimuat hanya ditambahkan sekali."
    ]
  ],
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
const probe_by_client = new WeakMap();

function start_release_probe(client, run = check_music) {
  let state = probe_by_client.get(client);
  if (!state) {
    state = { pending: true };
    probe_by_client.set(client, state);
    state.done = Promise.resolve()
      .then(() => run("mimpi yang sempurna", { search: true }))
      .then(
        result => {
          state.result = result;
          console.log(
            `Railway release audio check: ${result.reader} · ${result.id} · ${result.bytes} PCM bytes · peak ${result.peak}`
          );
        },
        error => {
          const failed = diagnostic(error);
          state.failure = failed.code ?? failed.kind;
          console.warn(`Railway release audio check failed: ${state.failure}`);
        }
      )
      .finally(() => {
        state.pending = false;
      });
  }
  return state;
}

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
  const probe =
    version === "1.1.2" && process.env.RAILWAY_DEPLOYMENT_ID && guild.client.distube
      ? start_release_probe(guild.client)
      : null;
  if (probe?.pending) return "checking_audio";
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
  if (probe) {
    const result = probe.result;
    embed.addFields({
      name: t("Railway playback check", "Pemeriksaan audio Railway"),
      value: result
        ? t(
            `Title search → ${result.reader} → FFmpeg: ${result.bytes} bytes of non-silent stereo PCM for \`${result.id}\`.`,
            `Pencarian judul → ${result.reader} → FFmpeg: ${result.bytes} byte PCM stereo dengan suara untuk \`${result.id}\`.`
          )
        : t(
            `The deployment could not decode the test track (\`${probe.failure}\`).`,
            `Deployment gagal membaca audio lagu uji (\`${probe.failure}\`).`
          )
    });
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
module.exports = { update_channel, announce_release, release_version, start_release_probe };
