const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { Readable } = require("node:stream");

const run = promisify(execFile);
const columns = "id,title,format_id,duration,is_live,age_limit,availability,has_drm,acodec,ext,filesize,uploader,thumbnail";
const max_audio_bytes = 24 * 1024 * 1024;
let buffers = 0;
const failure = (code, message) => Object.assign(new Error(message), { code });

function reader_error(error) {
  if (error.code === "ENOENT") return failure("BACKUP_MISSING", "yt-dlp is not installed on the bot host");
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    return failure("BACKUP_LIMIT", "Recording exceeds the backup audio limit");
  const text = String(error.stderr ?? "");
  if (/not a bot|HTTP Error (?:403|429)|too many requests/i.test(text))
    return failure("BOT_CHECK", "YouTube declined playback from this host");
  if (/private video|members.only|premium.only|not available in your country|confirm your age|age.restricted/i.test(text)) {
    return failure("RESTRICTED_VIDEO", "YouTube restricted this recording");
  }
  return failure("BACKUP_FAILED", "yt-dlp could not resolve a public audio stream");
}

async function backup_recording(id, signal, { execute = run } = {}) {
  if (!/^[\w-]{11}$/.test(id)) throw failure("INVALID_URL", "Invalid YouTube video ID");
  const executable = process.env.yt_dlp_path?.trim() || "yt-dlp";
  const args = [
    "--ignore-config",
    "--no-plugin-dirs",
    "--no-playlist",
    "--quiet",
    "--no-warnings",
    "--no-cache-dir",
    "--socket-timeout",
    "8",
    "--retries",
    "0",
    "--extractor-retries",
    "0",
    "--js-runtimes",
    `node:${process.execPath}`
  ];
  const target = ["--", `https://www.youtube.com/watch?v=${id}`];
  let output;
  try {
    output = await execute(
      executable,
      [...args, "--skip-download", "-f", "bestaudio/best", "--print", `%(.{${columns}})j`, ...target],
      { signal, timeout: 25000, killSignal: "SIGKILL", maxBuffer: 512 * 1024, shell: false, windowsHide: true }
    );
  } catch (error) {
    signal.throwIfAborted();
    throw reader_error(error);
  }
  let track;
  try {
    track = JSON.parse(output.stdout);
  } catch {
    throw failure("BACKUP_FAILED", "yt-dlp returned invalid track metadata");
  }
  if (
    track?.id !== id ||
    !/^[a-z\d][\w.-]{0,47}$/i.test(track.format_id ?? "") ||
    !track.acodec ||
    track.acodec === "none" ||
    track.is_live
  ) {
    throw failure("BACKUP_FAILED", "yt-dlp did not return audio for the requested recording");
  }
  if (Number(track.age_limit) >= 18 || track.has_drm || !["public", "unlisted"].includes(track.availability)) {
    throw failure("RESTRICTED_VIDEO", "The recording is not available for public playback");
  }

  if (track.filesize > max_audio_bytes) throw failure("BACKUP_LIMIT", "Recording exceeds the backup audio limit");
  const media = {
    async materialize(read_signal) {
      if (buffers >= 3) throw failure("BACKUP_BUSY", "Backup audio buffers are in use");
      buffers++;
      let data;
      try {
        const result = await execute(
          executable,
          [
            ...args,
            "-f",
            String(track.format_id),
            "--no-simulate",
            "--max-filesize",
            String(max_audio_bytes),
            "--match-filters",
            "availability=public & age_limit<?18 & !is_live",
            "--match-filters",
            "availability=unlisted & age_limit<?18 & !is_live",
            "-o",
            "-",
            ...target
          ],
          {
            signal: read_signal,
            timeout: 90000,
            killSignal: "SIGKILL",
            maxBuffer: max_audio_bytes,
            encoding: "buffer",
            shell: false,
            windowsHide: true
          }
        );
        data = result.stdout;
        if (!Buffer.isBuffer(data) || !data.length || data.length > max_audio_bytes)
          throw failure("BACKUP_FAILED", "yt-dlp returned no usable audio");
      } catch (error) {
        buffers--;
        read_signal.throwIfAborted();
        throw reader_error(error);
      }
      return {
        seekable: true,
        format: { contentLength: data.length, mimeType: track.ext === "webm" ? "audio/webm" : "application/octet-stream" },
        read({ range, signal, highWaterMark }) {
          return Readable.from([range ? data.subarray(range.start, range.end + 1) : data], {
            objectMode: false,
            signal,
            highWaterMark
          });
        },
        dispose() {
          if (data) {
            data = null;
            buffers--;
          }
        }
      };
    }
  };
  return { media, title: track.title || id, duration: track.duration, uploader: track.uploader, thumbnail: track.thumbnail };
}
module.exports = { backup_recording };
