const { DisTube: music_player, DisTubeError, Song } = require("distube");
const { YouTubePlugin: youtube_plugin, YouTubeSong } = require("@distube/youtube");
const { chooseFormat, Quality, parseVideoId, parsePlaylistId } = require("@distube/ytdl-core");
const { create_audio_source } = require("../services/audio_source");
const { diagnostic, source_errors } = require("../services/playback_health");
const { backup_recording, search_recordings } = require("../services/youtube_backup");
const { setTimeout: wait } = require("node:timers/promises");
const { DiscordAudio } = require("../services/discord_audio");
const { create_spotify_resolver } = require("../services/spotify_resolver");

const search_limit = 4;
const candidate_failures = new Set([
  "PLAYER_SOLVE_FAILED",
  "NO_FORMAT",
  "UNPLAYABLE_FORMATS",
  "NOT_FOUND",
  "NOT_STARTED",
  "UNAVAILABLE_VIDEO"
]);
const access_failures = new Set([
  "BOT_CHECK",
  "SOURCE_FORBIDDEN",
  "RATE_LIMITED",
  "AUTH_FAILED",
  "AGE_RESTRICTED",
  "REGION_BLOCKED",
  "PRIVATE",
  "PREMIUM_ONLY",
  "MEMBERS_ONLY",
  "RESTRICTED_VIDEO"
]);
function denied(error) {
  return access_failures.has(error?.code) || error?.attempts?.some(attempt => access_failures.has(attempt.code));
}

function configured_reader(env = process.env) {
  const mode = env.music_reader?.trim().toLowerCase();
  if (mode === "auto" || mode === "yt-dlp") return mode;
  return env.RAILWAY_PROJECT_ID || env.RAILWAY_DEPLOYMENT_ID ? "yt-dlp" : "auto";
}

async function prime_recording(media, signal) {
  const delay = media.info?.playableAt - Date.now();
  if (delay > 0) await wait(delay, undefined, { signal });
  if (media.format.isLive || media.format.isHLS || media.format.targetDurationSec != null) return;
  const length = Math.min(media.format.contentLength ?? 2048, 2048);
  if (!length) throw new DisTubeError("UNPLAYABLE_FORMATS");
  const stream = media.read({
    range: { start: 0, end: length - 1 },
    chunkSize: 2048,
    highWaterMark: 2048,
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
  });
  try {
    for await (const chunk of stream) if (chunk.length) return;
    throw new DisTubeError("UNPLAYABLE_FORMATS");
  } finally {
    stream.destroy();
  }
}

class buffered_youtube_plugin extends youtube_plugin {
  source = create_audio_source();
  prepared = new Map();
  loading = new Map();
  backup = backup_recording;
  native_search = search_recordings;
  recording_reader = configured_reader();

  async primary(id, options, signal) {
    const info = await this.ytdl.getInfo(id, { signal });
    if (info.videoDetails.isAgeRestricted) throw new DisTubeError("NON_NSFW");
    const formats = info.formats.filter(
      f => f.hasAudio && (f.url ? URL.parse(f.url)?.protocol === "https:" : info.sabr && !info.videoDetails.isLive)
    );
    const filter = [f => !f.hasVideo && Boolean(f.url), { hasAudio: true, hasVideo: false }, { hasAudio: true }];
    if (info.videoDetails.isLive)
      filter.unshift(
        f => f.isHLS && !f.hasVideo,
        f => f.isHLS
      );
    const format = chooseFormat(formats, { quality: Quality.HighestAudio, filter });
    return {
      song: new YouTubeSong(this, info, options),
      media: this.ytdl.open(info, format),
      expires: info.expiresAt,
      reader: "ytdl-core"
    };
  }

  async backup_entry(id, options, signal) {
    const { media, title, duration, uploader, thumbnail } = await this.backup(id, signal);
    const song = new Song(
      {
        plugin: this,
        source: "youtube",
        playFromSource: true,
        id,
        name: title,
        duration,
        url: `https://www.youtube.com/watch?v=${id}`,
        uploader: { name: uploader },
        thumbnail
      },
      options
    );
    return { song, media, reader: "yt-dlp" };
  }

  async secondary(id, options, signal, original) {
    try {
      const entry = await this.backup_entry(id, options, signal);
      entry.recovery = diagnostic(original);
      return entry;
    } catch (error) {
      signal.throwIfAborted();
      if (denied(error) || error.code === "BACKUP_LIMIT") throw error;
      original.backup_state = error.code === "BACKUP_MISSING" ? "missing" : "failed";
      throw original;
    }
  }

  async exact(id, options, signal) {
    if (this.recording_reader === "yt-dlp") {
      try {
        return await this.backup_entry(id, options, signal);
      } catch (error) {
        if (error.code !== "LIVE_SOURCE" && error.code !== "BACKUP_LIMIT") throw error;
        return this.primary(id, options, signal);
      }
    }
    try {
      return await this.primary(id, options, signal);
    } catch (error) {
      if (error.code !== "PLAYER_SOLVE_FAILED" || denied(error)) throw error;
      return this.secondary(id, options, signal, error);
    }
  }

  cache(entry) {
    const now = Date.now();
    for (const [song, cached] of this.prepared) if (cached.until <= now) this.prepared.delete(song);
    if (this.prepared.size >= 24) this.prepared.delete(this.prepared.keys().next().value);
    const until = Math.min(now + 60000, (entry.expires ?? Infinity) - 5000);
    if (until > now)
      this.prepared.set(entry.song, { media: entry.media, until, reader: entry.reader, recovery: entry.recovery });
    return entry.song;
  }

  async resolve(url, options, cancel) {
    const id = parseVideoId(url);
    if (!id || parsePlaylistId(url)) return super.resolve(url, options);
    const deadline = AbortSignal.timeout(45000);
    return this.cache(await this.exact(id, options, cancel ? AbortSignal.any([cancel, deadline]) : deadline));
  }

  async searchPlayable(query, options, cancel = new AbortController().signal) {
    if (this.recording_reader === "yt-dlp") {
      const signal = AbortSignal.any([cancel, AbortSignal.timeout(75000)]);
      const ids = await this.native_search(query, signal);
      let last_error;
      for (const id of ids) {
        signal.throwIfAborted();
        try {
          return this.cache(await this.exact(id, options, signal));
        } catch (error) {
          if (!candidate_failures.has(error.code) || denied(error)) {
            error.video_id = id;
            throw error;
          }
          last_error = error;
        }
      }
      throw last_error ?? new DisTubeError("NO_RESULT", query);
    }
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(60000)]),
      search_signal = AbortSignal.any([signal, AbortSignal.timeout(35000)]);
    const hits = await this.ytdl.search(query, { limit: search_limit, signal: search_signal });
    const ids = [...new Set(hits.map(hit => hit.id).filter(id => /^[\w-]{11}$/.test(id)))].slice(0, search_limit);
    let first_solver_failure, last_error;
    for (const id of ids) {
      if (search_signal.aborted && first_solver_failure) break;
      search_signal.throwIfAborted();
      try {
        return this.cache(await this.primary(id, options, search_signal));
      } catch (error) {
        if (search_signal.aborted && first_solver_failure) break;
        if (!candidate_failures.has(error.code) || error.attempts?.some(a => a.code === "RATE_LIMITED")) throw error;
        if (error.code === "PLAYER_SOLVE_FAILED" && !denied(error)) first_solver_failure ??= { id, error };
        last_error = error;
      }
    }
    if (first_solver_failure) {
      const { id, error } = first_solver_failure;
      return this.cache(await this.secondary(id, options, signal, error));
    }
    throw last_error ?? new DisTubeError("NO_RESULT", query);
  }

  async getStreamURL(song) {
    const saved = this.prepared.get(song);
    this.prepared.delete(song);
    const id = parseVideoId(song.url ?? "");
    if (!id) throw new DisTubeError("CANNOT_RESOLVE_SONG", song.url);
    const stop = new AbortController(),
      guild = song.member?.guild?.id;
    const jobs = this.loading.get(guild) ?? new Set();
    if (guild) {
      this.loading.set(guild, jobs);
      jobs.add(stop);
    }
    let media;
    try {
      let entry =
        saved?.until > Date.now()
          ? saved
          : await this.exact(id, {}, AbortSignal.any([stop.signal, AbortSignal.timeout(45000)]));
      if (entry.song) song.isLive = entry.song.isLive;
      source_errors.delete(song);
      if (entry.reader === "ytdl-core") {
        try {
          await prime_recording(entry.media, AbortSignal.any([stop.signal, AbortSignal.timeout(95000)]));
        } catch (error) {
          if (error.code !== "PLAYER_SOLVE_FAILED" || denied(error)) throw error;
          entry = await this.secondary(id, {}, AbortSignal.any([stop.signal, AbortSignal.timeout(25000)]), error);
        }
      }
      try {
        media = entry.media.materialize
          ? await entry.media.materialize(AbortSignal.any([stop.signal, AbortSignal.timeout(95000)]))
          : entry.media;
      } catch (error) {
        if (entry.recovery && ["BACKUP_MISSING", "BACKUP_FAILED"].includes(error.code)) {
          throw Object.assign(new Error(`Could not prepare player ${entry.recovery.player ?? ""}`), {
            code: "PLAYER_SOLVE_FAILED",
            backup_state: error.code === "BACKUP_MISSING" ? "missing" : "failed"
          });
        }
        throw error;
      }
      stop.signal.throwIfAborted();
      const url = await this.source.register(song, media, this.read_ahead ? 1024 * 1024 : 64 * 1024, e =>
        source_errors.set(song, e)
      );
      if (stop.signal.aborted) {
        this.source.release(song);
        stop.signal.throwIfAborted();
      }
      return url;
    } catch (error) {
      media?.dispose?.();
      stop.signal.throwIfAborted();
      throw error;
    } finally {
      jobs.delete(stop);
      if (!jobs.size && guild && this.loading.get(guild) === jobs) this.loading.delete(guild);
    }
  }

  cancel_loading(guild) {
    for (const controller of this.loading.get(guild) ?? []) controller.abort(new DisTubeError("QUEUE_STOPPED"));
  }
}

function create_music_handler(client) {
  const plugin = new buffered_youtube_plugin();
  plugin.read_ahead = process.env.enable_music_read_ahead?.trim().toLowerCase() !== "false";
  console.log(`Music recording reader: ${plugin.recording_reader}`);
  const player = new music_player(client, {
    plugins: [plugin, new DiscordAudio()],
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
  player.resolveSpotify = create_spotify_resolver(plugin);
  return player;
}

module.exports = { create_music_handler, buffered_youtube_plugin, configured_reader };
