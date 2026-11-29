const { ChannelType, PermissionFlagsBits: P } = require("discord.js");
const { createHash } = require("node:crypto");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { version } = require("../../package.json");
const { announcement_names, unique_channel, normalized_name } = require("./guild_resources");
const { create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");
const { is_quiet } = require("./clock");
const { guild_post } = require("./guild_posts");
const { soundcheck_mp3, check_discord_file } = require("./music_probe");
const { diagnostic } = require("./playback_health");

const notes = {
  "2.1.0": [
    ["At the station", "Di stasiun", "Share playlist copies by code, browse your own queued tracks, vote on the next track, or review clearing the queue without stopping playback.", "Bagikan salinan daftar putar dengan kode, telusuri antreanmu, pilih untuk melewati lagu, atau tinjau pengosongan antrean tanpa menghentikan musik."],
    ["Around the table", "Di meja permainan", "Invite a friend to Connect Four or tic-tac-toe. Open /profile journal for milestones, community puzzle goals, stamps and profile titles. Events now support capacity and ordered waitlists.", "Tantang teman di Connect Four atau tic-tac-toe. Buka /profile journal untuk pencapaian, misi komunitas, stempel dan gelar. Acara mendukung kapasitas serta daftar tunggu berurutan."],
    ["For staff", "Untuk staf", "Use the case desk for recent moderation history, review membership actions before confirming, configure native spam protection, and set guidance for private tickets. AI requests can now be cancelled.", "Gunakan meja moderasi untuk riwayat kasus, tinjau tindakan keanggotaan, atur perlindungan spam dan panduan tiket privat. Permintaan AI kini dapat dibatalkan."]
  ],
  "2.0.0": [
    ["Player & record shelf", "Pemutar & rak rekaman", "Browse queue pages, move tracks, rename playlists or open /music party. Staff can choose a DJ role. Personal track history is opt-in.", "Jelajahi halaman antrean, pindahkan lagu, ubah nama daftar putar atau buka /music party. Staf dapat memilih peran DJ. Riwayat lagu bersifat opsional."],
    ["Around the server", "Di server", "Search /help, crack /fun daily for daily and weekly XP, set private reminders, review suggestions and edit or cancel events.", "Cari lewat /help, pecahkan /fun daily untuk XP harian dan mingguan, atur pengingat privat, tinjau saran, serta ubah atau batalkan acara."],
    ["Staff & privacy", "Staf & privasi", "New warning history, timeouts, native mention guard and session diagnostics. AI forwarding has a personal off switch. Ticket access, stock checks, voice cleanup and upgrades have been tightened.", "Riwayat teguran, timeout, AutoMod sebutan dan diagnostik sesi tersedia. Penerusan AI dapat dinonaktifkan per anggota. Pemeriksaan akses tiket, stok, pembersihan kanal suara dan migrasi ditingkatkan."]
  ],
  "1.2.0": [
    [
      "Spotify links",
      "Tautan Spotify",
      "Paste a public Spotify track, album, or playlist link into S!play or /play. Afterhours matches the title and artist on YouTube Music first and adds the matches to the same queue. No Spotify developer credentials are needed; YouTube playback still depends on the bot host.",
      "Tempel tautan lagu, album, atau playlist Spotify publik ke S!play atau /play. Afterhours mencari judul dan artis di YouTube Music terlebih dahulu, lalu menambah hasil ke antrean yang sama. Kredensial pengembang Spotify tidak diperlukan; pemutaran YouTube tetap bergantung pada host bot."
    ]
  ],
  "1.1.3": [
    [
      "Play an MP3 in voice",
      "Putar MP3 di kanal suara",
      "Railway’s YouTube playback check was declined by the source. Attach a shareable MP3 to `/play` or the prefix play command for bot audio. Staff can attach a file to the prefix save command to make it playable by title in this text channel. Blocked YouTube requests also offer Discord’s Watch Together activity.",
      "YouTube menolak pemeriksaan pemutaran dari Railway. Lampirkan MP3 yang boleh dibagikan ke `/play` atau perintah play agar bot memutarnya. Staf dapat menyimpan judul dengan melampirkan berkas pada perintah save di kanal ini. Permintaan YouTube yang ditolak juga menawarkan Watch Together."
    ]
  ],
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
const preview_key = `preview:${release_version}`;
const marker = `Afterhours release · ${release_version}`;
const preview_marker = `Afterhours preview · ${release_version}`;
const probe_by_client = new WeakMap();

function start_release_probe(client, run) {
  let state = probe_by_client.get(client);
  if (!state) {
    state = { pending: true };
    probe_by_client.set(client, state);
    state.done = Promise.resolve()
      .then(run)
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
async function announce_release(guild, now = Date.now(), { preview = false } = {}) {
  const store = guild.client.store;
  if (store.get_post(guild.id, key)) return "delivered";
  if (preview && store.get_post(guild.id, preview_key)) return "announced";
  const cfg = store.get_settings(guild.id),
    channel = update_channel(guild, cfg);
  if (!channel || !channel.isSendable()) return "unconfigured";
  if (is_quiet(cfg, now)) return "quiet";
  const t = get_translator(guild);
  const embed = create_themed_embed(guild.client, t("Release notes", "Catatan rilis"), "mint")
    .setTitle(`Afterhours ${version}`)
    .setDescription(
      preview
        ? t(
            "Update ready locally · Not deployed yet.",
            "Pembaruan siap secara lokal · Belum diterapkan di host bot."
          )
        : t(
            "Release notes · These changes take effect when the bot host runs this version.",
            "Catatan rilis · Perubahan ini berlaku saat host bot menjalankan versi ini."
          )
    )
    .setFooter({ text: preview ? preview_marker : marker });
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
  const check_upload =
    !preview &&
    version === "1.1.3" &&
    process.env.RAILWAY_DEPLOYMENT_ID &&
    guild.client.distube &&
    channel.permissionsFor(guild.members.me)?.has(P.AttachFiles);
  const sample = check_upload ? await soundcheck_mp3().catch(() => null) : null;
  const is_preview = m => m.embeds.some(e => e.footer?.text === preview_marker);
  const post = await guild_post(
    guild,
    channel,
    preview ? preview_key : key,
    { embeds: [embed], ...(sample && { files: [{ attachment: sample, name: "afterhours-soundcheck.mp3" }] }) },
    m => is_preview(m) || m.embeds.some(e => e.footer?.text === marker),
    true,
    preview ? undefined : is_preview
  );
  if (preview) return "announced";
  store.save_post(guild.id, `version:${version}`, post.channel, post.message);
  if (sample) {
    const message = await channel.messages.fetch(post.message);
    const file = message.attachments.find(a => a.name === "afterhours-soundcheck.mp3");
    const probe = start_release_probe(guild, () => check_discord_file(guild, channel, file));
    await probe.done;
    embed.addFields({
      name: t("Railway MP3 playback check", "Pemeriksaan MP3 Railway"),
      value: probe.result
        ? t(
            `Discord attachment → FFmpeg: ${probe.result.bytes} bytes of stereo PCM, peak ${probe.result.peak}. The attachment is an original test tone.`,
            `Lampiran Discord → FFmpeg: ${probe.result.bytes} byte PCM stereo, puncak ${probe.result.peak}. Lampiran merupakan nada uji asli.`
          )
        : t(`The upload check failed: \`${probe.failure}\`.`, `Pemeriksaan lampiran gagal: \`${probe.failure}\`.`)
    });
    await message.edit({ embeds: [embed], allowedMentions: { parse: [] } });
  }
  return "delivered";
}
module.exports = { update_channel, announce_release, release_version, start_release_probe };
