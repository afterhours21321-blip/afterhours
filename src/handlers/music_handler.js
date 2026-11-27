const { DisTube: music_player } = require("distube");
const { YouTubePlugin: youtube_plugin } = require("@distube/youtube");

function with_read_ahead(url, is_live) {
  const source = URL.parse(url);
  if (is_live || source?.protocol !== "https:" || /\/manifest\/|\.m3u8$/i.test(source.pathname)) return url;
  return `async:${url}`;
}

class buffered_youtube_plugin extends youtube_plugin {
  async getStreamURL(song) {
    const url = await super.getStreamURL(song);
    return with_read_ahead(url, song.isLive);
  }
}

function create_music_handler(client) {
  const read_ahead = process.env.enable_music_read_ahead?.trim().toLowerCase() !== "false";
  return new music_player(client, {
    plugins: [read_ahead ? new buffered_youtube_plugin() : new youtube_plugin()],
    savePreviousSongs: true,
    joinNewVoiceChannel: false,
    emitAddSongWhenCreatingQueue: false,
    emitAddListWhenCreatingQueue: false,
    ffmpeg: {
      args: {
        input: {
          rw_timeout: 12_000_000,
          reconnect_on_network_error: 1,
          reconnect_on_http_error: "5xx",
          multiple_requests: 1,
          ss: null
        },
        output: { vn: true }
      }
    }
  });
}

module.exports = { create_music_handler, with_read_ahead };
