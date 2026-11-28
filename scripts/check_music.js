require("dotenv").config();
const { parseVideoId } = require("@distube/ytdl-core");
const { check_music } = require("../src/services/music_probe");
const { configured_reader } = require("../src/handlers/music_handler");
const health = require("../src/services/playback_health");

async function main() {
  const args = process.argv.slice(2);
  const search = args[0] === "--search",
    backup = args[0] === "--backup";
  const input = args
    .slice(search || backup ? 1 : 0)
    .join(" ")
    .trim();
  if (!input || input.length > 500 || (!search && !parseVideoId(input))) {
    console.error("Usage: npm run music:check -- [--backup] VIDEO_ID_OR_YOUTUBE_URL, or --search SONG_TITLE");
    process.exitCode = 1;
    return;
  }
  console.log(
    `Node ${process.version} · music_reader=${backup ? "yt-dlp" : configured_reader()} · ${search ? "title search" : "exact video"}`
  );
  const result = await check_music(input, { search, backup });
  console.log(
    `OK: ${result.reader} selected ${result.id}; decoded ${result.bytes} bytes of stereo PCM, peak ${result.peak}.`
  );
}

main().catch(error => {
  const diagnosis = health.diagnostic(error);
  console.error(`Music check failed: ${health.diagnostic_text(diagnosis, en => en)} · ${health.advice[diagnosis.kind][0]}`);
  process.exitCode = 1;
});
