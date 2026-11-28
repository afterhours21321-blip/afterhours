const { DisTube: music_player, DisTubeError } = require("distube");
const { YouTubePlugin: youtube_plugin } = require("@distube/youtube");
const { chooseFormat, Quality } = require("@distube/ytdl-core");
const { create_audio_source } = require("../services/audio_source");
const { source_errors } = require("../services/playback_health");

class buffered_youtube_plugin extends youtube_plugin {
  source = create_audio_source();

  async getStreamURL(song) {
    const info = await this.ytdl.getInfo(song.url, { signal: AbortSignal.timeout(45000) });
    if (info.videoDetails.isAgeRestricted) throw new DisTubeError("NON_NSFW");
    song.isLive = info.videoDetails.isLive;
    if (song.isLive) {
      const live = chooseFormat(info.formats, { quality: Quality.HighestAudio, filter: f => f.hasAudio && f.isHLS });
      if (URL.parse(live.url ?? "")?.protocol !== "https:") throw new DisTubeError("UNPLAYABLE_FORMATS");
      return live.url;
    }
    const format = chooseFormat(info.formats, { quality: Quality.HighestAudio, filter: [{ hasAudio: true, hasVideo: false }, { hasAudio: true }] });
    source_errors.delete(song);
    return this.source.register(song, this.ytdl.open(info, format), this.read_ahead ? 1024*1024 : 64*1024, e => source_errors.set(song, e));
  }
}

function create_music_handler(client) {
  const plugin = new buffered_youtube_plugin();
  plugin.read_ahead = process.env.enable_music_read_ahead?.trim().toLowerCase() !== "false";
  const player = new music_player(client, {
    plugins: [plugin],
    savePreviousSongs: true,
    joinNewVoiceChannel: false,
    emitAddSongWhenCreatingQueue: false,
    emitAddListWhenCreatingQueue: false,
    ffmpeg: {
      path: process.env.ffmpeg_path?.trim() || "ffmpeg",
      args: {
        input: {
          rw_timeout: 12_000_000,
          ss: null
        },
        output: { vn: true }
      }
    }
  });
  return player;
}

module.exports = { create_music_handler, buffered_youtube_plugin };
