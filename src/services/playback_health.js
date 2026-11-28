const { get_error_code, is_connection_error } = require("./errors");
const { create_themed_embed } = require("./theme");

const failures = new Map(),
  pending = new WeakMap(),
  source_errors = new WeakMap();
const advice = {
  upload_invalid: ["Attach one valid MP3, up to 16 MiB.", "Lampirkan satu berkas MP3 yang valid, hingga 16 MiB."],
  upload_gone: [
    "The original Discord file is no longer accessible. Attach it again or update this channel’s saved title.",
    "Berkas Discord asli tidak lagi tersedia. Lampirkan lagi atau perbarui judul tersimpan di kanal ini."
  ],
  restricted: [
    "YouTube restricts this recording. Try a public, unrestricted video.",
    "Rekaman ini dibatasi YouTube. Coba video publik tanpa batasan."
  ],
  provider: [
    "YouTube is declining playback from this bot host. Discord MP3 playback and Watch Together are available separately.",
    "YouTube menolak pemutaran dari host bot ini. Pemutaran MP3 Discord dan Watch Together tersedia terpisah."
  ],
  extractor: [
    "The YouTube reader could not open this track. `/music status` shows which reader failed.",
    "Pembaca YouTube gagal membuka lagu ini. `/music status` menampilkan pembaca yang bermasalah."
  ],
  backup_limit: [
    "This recording is too large for the backup reader. Try a shorter version or search by title.",
    "Rekaman ini terlalu besar untuk pembaca cadangan. Coba versi yang lebih pendek atau cari judulnya."
  ],
  backup_busy: [
    "The backup reader is busy with other tracks. Try again when one finishes.",
    "Pembaca cadangan sedang dipakai untuk lagu lain. Coba lagi setelah salah satunya selesai."
  ],
  backup_failed: [
    "yt-dlp could not load the recording on this host. `/music status` has the diagnostic.",
    "yt-dlp gagal memuat rekaman di host ini. Lihat diagnostik di `/music status`."
  ],
  format: [
    "YouTube returned no playable audio for this recording. Try another version.",
    "YouTube tidak menyediakan audio yang bisa diputar untuk rekaman ini. Coba versi lain."
  ],
  network: [
    "The audio source didn’t respond. Check the host’s connection and try again.",
    "Sumber audio tidak merespons. Periksa koneksi host dan coba lagi."
  ],
  ffmpeg: [
    "FFmpeg couldn’t decode the audio. Check the host’s FFmpeg installation or try another recording.",
    "FFmpeg gagal membaca audio. Periksa instalasi FFmpeg atau coba rekaman lain."
  ],
  voice: [
    "The Discord voice connection failed. Check Connect, Speak and outbound UDP on the bot host.",
    "Koneksi suara Discord gagal. Periksa izin Hubungkan, Bicara, dan UDP keluar pada host."
  ],
  codec: [
    "The voice codec or encryption library is unavailable. Run npm ci on the bot host.",
    "Codec suara atau pustaka enkripsi tidak tersedia. Jalankan npm ci pada host bot."
  ],
  unavailable: [
    "This video is unavailable or hasn’t started yet. Try a different track.",
    "Video ini tidak tersedia atau belum dimulai. Coba lagu lain."
  ],
  search: [
    "No playable search result. Try a YouTube video link.",
    "Tidak ada hasil yang bisa diputar. Coba tautan video YouTube."
  ],
  other: [
    "Playback stopped unexpectedly. Staff can check the bot log for this request.",
    "Pemutaran tiba-tiba berhenti. Staf dapat memeriksa log bot."
  ]
};
function classify(error) {
  const code = String(get_error_code(error) ?? "");
  if (code === "UPLOAD_INVALID") return "upload_invalid";
  if (code === "UPLOAD_GONE") return "upload_gone";
  if (["BOT_CHECK", "SOURCE_FORBIDDEN", "RATE_LIMITED", "AUTH_FAILED", "403", "429"].includes(code)) return "provider";
  if (
    ["REGION_BLOCKED", "AGE_RESTRICTED", "NON_NSFW", "MEMBERS_ONLY", "PREMIUM_ONLY", "PRIVATE", "RESTRICTED_VIDEO"].includes(
      code
    )
  )
    return "restricted";
  if (code === "PLAYER_SOLVE_FAILED") return "extractor";
  if (code === "BACKUP_LIMIT") return "backup_limit";
  if (code === "BACKUP_BUSY") return "backup_busy";
  if (["BACKUP_FAILED", "BACKUP_MISSING"].includes(code)) return "backup_failed";
  if (["NO_FORMAT", "NO_STREAM_URL", "UNPLAYABLE_FORMATS", "CANNOT_GET_STREAM_URL"].includes(code)) return "format";
  if (["NOT_FOUND", "NOT_STARTED", "UNAVAILABLE_VIDEO"].includes(code)) return "unavailable";
  if (code === "NO_RESULT") return "search";
  if (code.startsWith("FFMPEG_") || code === "SILENT_SAMPLE") return "ffmpeg";
  if (code.startsWith("VOICE_")) return "voice";
  if (code === "ENCRYPTION_LIBRARIES_MISSING" || /(?:opus|dave protocol|encryption package)/i.test(error?.message || ""))
    return "codec";
  return code === "REQUEST_FAILED" || code === "SOURCE_TIMEOUT" || is_connection_error(error) ? "network" : "other";
}
function diagnostic(error) {
  const kind = classify(error);
  if (kind !== "extractor")
    return {
      kind,
      ...([
        "BACKUP_MISSING",
        "BACKUP_FAILED",
        "BOT_CHECK",
        "SOURCE_FORBIDDEN",
        "RATE_LIMITED",
        "UPLOAD_INVALID",
        "UPLOAD_GONE",
        "SOURCE_TIMEOUT",
        "NO_FORMAT",
        "UNAVAILABLE_VIDEO",
        "RESTRICTED_VIDEO",
        "SILENT_SAMPLE"
      ].includes(error?.code) && { code: error.code })
    };
  const text = error.message ?? "";
  const player = /\bplayer\s+([a-f\d]{8})\b/i.exec(text)?.[1];
  const backup = ["missing", "failed"].includes(error.backup_state) ? error.backup_state : null;
  return { kind, code: "PLAYER_SOLVE_FAILED", player, backup };
}
function diagnostic_text(last, t) {
  const details = [`\`${last.code ?? last.kind}\``];
  if (last.player) details.push(`YouTube player: \`${last.player}\``);
  if (last.backup)
    details.push(
      last.backup === "missing"
        ? t("yt-dlp: not installed on this host", "yt-dlp: tidak terpasang di host ini")
        : t("yt-dlp: lookup failed", "yt-dlp: pencarian gagal")
    );
  return details.join(" · ");
}
function remember(id, error) {
  const failure = { ...diagnostic(error), at: Date.now() };
  failures.delete(id);
  if (failures.size >= 500) failures.delete(failures.keys().next().value);
  failures.set(id, failure);
  return failure;
}
function event_failure(queue, song, error) {
  const underlying = source_errors.get(song) || error;
  const failure = remember(queue.id, underlying);
  const request = pending.get(song?.metadata);
  if (request) {
    request.failure ??= failure;
    if (song?.source === "youtube") request.video_id ??= song.id;
  }
  return { failure, handled: Boolean(request), underlying };
}
function recent_failure(guild_id) {
  const last = failures.get(guild_id);
  return last && Date.now() - last.at < 3600000 ? last : null;
}
function status(client, guild_id, t) {
  const last = recent_failure(guild_id);
  const description = last
    ? `${t(...advice[last.kind])}\n\n<t:${Math.floor(last.at / 1000)}:R> · ${diagnostic_text(last, t)}`
    : t(
        "No recent playback failure. Join a voice channel and use `/play`.",
        "Tidak ada kegagalan pemutaran terbaru. Masuk ke kanal suara lalu gunakan `/play`."
      );
  return {
    embeds: [
      create_themed_embed(client, t("Playback diagnostics", "Diagnostik pemutaran"), "blue")
        .setTitle(t("Player idle", "Pemutar tidak aktif"))
        .setDescription(description)
    ]
  };
}
module.exports = {
  advice,
  classify,
  diagnostic,
  diagnostic_text,
  recent_failure,
  remember,
  event_failure,
  status,
  pending,
  source_errors
};
