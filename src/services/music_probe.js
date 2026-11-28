const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { parseVideoId } = require("@distube/ytdl-core");
const { buffered_youtube_plugin: YoutubeReader } = require("../handlers/music_handler");
const health = require("./playback_health");

async function check_music(input, { search = false, backup = false, reader = new YoutubeReader() } = {}) {
  try {
    const signal = AbortSignal.timeout(50000);
    const id = search ? null : parseVideoId(input);
    if (!search && !id) throw Object.assign(new Error("Invalid YouTube ID"), { code: "INVALID_URL" });
    const song = search
      ? await reader.searchPlayable(input, {})
      : reader.cache(await (backup ? reader.backup_entry(id, {}, signal) : reader.exact(id, {}, signal)));
    const selected = reader.prepared.get(song)?.reader ?? reader.recording_reader;
    const url = await reader.getStreamURL(song);
    let samples;
    try {
      const { stdout } = await promisify(execFile)(
        process.env.ffmpeg_path?.trim() || "ffmpeg",
        [
          "-nostdin",
          "-v",
          "error",
          "-rw_timeout",
          "12000000",
          ...(song.duration > 12 && !song.isLive ? ["-ss", "10"] : []),
          "-i",
          url,
          "-map",
          "0:a:0",
          "-t",
          "0.5",
          "-vn",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-f",
          "s16le",
          "pipe:1"
        ],
        { encoding: "buffer", timeout: 25000, maxBuffer: 512 * 1024, windowsHide: true }
      );
      samples = stdout;
    } catch (error) {
      throw (
        health.source_errors.get(song) ??
        Object.assign(new Error("Audio decode failed"), {
          code: error.code === "ENOENT" ? "FFMPEG_NOT_INSTALLED" : "FFMPEG_EXITED"
        })
      );
    }
    let peak = 0;
    for (let i = 0; i + 1 < samples.length; i += 2) peak = Math.max(peak, Math.abs(samples.readInt16LE(i)));
    if (samples.length < 3840 || peak < 32) throw Object.assign(new Error("No audible sample"), { code: "SILENT_SAMPLE" });
    return { id: song.id, reader: selected, bytes: samples.length, peak };
  } finally {
    reader.source.close();
  }
}

module.exports = { check_music };
