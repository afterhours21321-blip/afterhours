require("dotenv").config();
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { parseVideoId } = require("@distube/ytdl-core");
const { buffered_youtube_plugin: YoutubeReader } = require("../src/handlers/music_handler");
const health = require("../src/services/playback_health");

async function main() {
  const args = process.argv.slice(2),
    backup = args[0] === "--backup";
  const id = parseVideoId(args[backup ? 1 : 0] ?? "");
  if (!id || args.length !== (backup ? 2 : 1)) {
    console.error("Usage: npm run music:check -- [--backup] VIDEO_ID_OR_YOUTUBE_URL");
    process.exitCode = 1;
    return;
  }
  const plugin = new YoutubeReader();
  const english = en => en;
  console.log(
    `Node ${process.version} · @distube/ytdl-core ${require("@distube/ytdl-core/package.json").version} · video ${id}`
  );
  try {
    const signal = AbortSignal.timeout(45000);
    const entry = await (backup ? plugin.backup_entry(id, {}, signal) : plugin.exact(id, {}, signal));
    const song = plugin.cache(entry);
    console.log(`Reader: ${entry.reader}. Checking audio delivery and FFmpeg decoding…`);
    const input = await plugin.getStreamURL(song);
    let pcm;
    try {
      const result = await promisify(execFile)(
        process.env.ffmpeg_path?.trim() || "ffmpeg",
        [
          "-nostdin",
          "-v",
          "error",
          "-rw_timeout",
          "12000000",
          "-i",
          input,
          "-t",
          "0.25",
          "-vn",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-f",
          "s16le",
          "pipe:1"
        ],
        { encoding: "buffer", timeout: 22000, maxBuffer: 512 * 1024, windowsHide: true }
      );
      pcm = result.stdout.length;
    } catch (error) {
      throw (
        health.source_errors.get(song) ??
        Object.assign(new Error(), { code: error.code === "ENOENT" ? "FFMPEG_NOT_INSTALLED" : "FFMPEG_EXITED" })
      );
    }
    if (!pcm) throw Object.assign(new Error(), { code: "FFMPEG_EXITED" });
    console.log(`OK: decoded ${pcm} bytes of stereo PCM on this host.`);
  } catch (error) {
    const reason = health.diagnostic(error);
    if (["BACKUP_MISSING", "BACKUP_FAILED"].includes(error.code)) console.error(`${error.code}: ${error.message}`);
    else console.error(`${health.diagnostic_text(reason, english)}: ${english(...health.advice[reason.kind])}`);
    process.exitCode = 1;
  } finally {
    plugin.source.close();
  }
}
main().catch(() => {
  console.error("Music check could not start.");
  process.exitCode = 1;
});
