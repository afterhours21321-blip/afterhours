const { Playlist, Song } = require("distube");
const { SearchType, parseVideoId } = require("@distube/ytdl-core");
const { create_spotify_metadata, spotify_error } = require("./spotify_metadata");

const spotify_batch_limit = 30;
const search_concurrency = 3;
const match_info = new WeakMap();
const rate_codes = new Set(["RATE_LIMITED", "SPOTIFY_MATCH_RATE_LIMIT", 429, "429"]);
const blocked_codes = new Set(["BOT_CHECK", "SOURCE_FORBIDDEN", "AUTH_FAILED", "SPOTIFY_SEARCH_BLOCKED", 403, "403"]);

function folded(value = "") {
  return String(value)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function clean_title(value = "") {
  return folded(
    String(value)
      .replace(
        /\s*[[\(](?:official\s+(?:music\s+)?(?:video|audio|visualizer)|lyric(?:s|\s+video)?|audio|music\s+video|4k|hd|hq)[\])]/gi,
        ""
      )
      .replace(/\s*[[\(](?:feat\.?|ft\.?)\s+[^\])]+[\])]/gi, "")
  );
}

function choose_match(track, hits) {
  const title = clean_title(track.title);
  const artists = track.artists.map(folded).filter(Boolean);
  if (!title || !artists.length) return null;
  let best = null;
  let best_score = 0;
  for (const hit of hits) {
    if (!/^[\w-]{11}$/.test(hit?.id ?? "") || hit.isLive || hit.isUpcoming) continue;
    const video = clean_title(hit.title);
    const artist = folded(hit.author?.name?.replace(/\s*-\s*topic$/i, "") ?? "");
    const title_with_artist = artists.some(name => video === `${name} ${title}` || video === `${title} ${name}`);
    if (video !== title && !title_with_artist) continue;
    const exact_artist = artists.some(name => artist === name || artist === `${name} vevo` || artist === `${name}vevo`);
    if (!exact_artist && /\b(?:tribute|covers?|karaoke|instrumentals?)\b/.test(artist)) continue;
    const correct_artist = exact_artist || artists.some(name => ` ${artist} `.includes(` ${name} `));
    if (!correct_artist && !title_with_artist) continue;
    const difference = track.seconds && hit.lengthSeconds > 0 ? Math.abs(hit.lengthSeconds - track.seconds) : null;
    if (difference !== null && difference > Math.min(35, Math.max(12, track.seconds * 0.12))) continue;
    const score =
      (exact_artist ? 9 : correct_artist ? 6 : 3) + (video === title ? 2 : 0) + (difference === null ? 0 : 2 / (1 + difference / 5));
    if (score > best_score) {
      best = hit;
      best_score = score;
    }
  }
  return best;
}

function create_search_pool(search, now) {
  const running = new Set();
  let paused_until = 0;
  return async (query, type, signal) => {
    while (running.size >= search_concurrency && !signal.aborted) await Promise.race(running);
    signal.throwIfAborted();
    if (paused_until > now())
      throw spotify_error("SPOTIFY_MATCH_RATE_LIMIT", "YouTube is rate limiting music searches", paused_until);
    const task = Promise.resolve()
      .then(() => search(query, type, AbortSignal.any([signal, AbortSignal.timeout(9000)])))
      .catch(error => {
        if (rate_codes.has(error.code) || error.attempts?.some(attempt => rate_codes.has(attempt.code))) {
          const retry = Number(error.retry_at);
          paused_until = Math.max(paused_until, now() + 30_000, Number.isFinite(retry) ? retry : 0);
          throw spotify_error("SPOTIFY_MATCH_RATE_LIMIT", "YouTube is rate limiting music searches", paused_until);
        }
        if (blocked_codes.has(error.code) || (error.code === "REQUEST_FAILED" && /\bHTTP 403\b/.test(error.message))) {
          throw spotify_error("SPOTIFY_SEARCH_BLOCKED", "YouTube denied music searches from the bot host");
        }
        throw error;
      });
    const slot = task.then(
      () => {},
      () => {}
    );
    running.add(slot);
    try {
      return await task;
    } finally {
      running.delete(slot);
    }
  };
}

function create_spotify_resolver(
  youtube,
  {
    read_metadata = create_spotify_metadata(),
    now = Date.now,
    timeout_ms = 65_000,
    search = (query, type, signal) => youtube.ytdl.search(query, { type, limit: 6, signal })
  } = {}
) {
  const search_limited = create_search_pool(search, now);

  async function lookup(track, signal) {
    const query = `${track.title} ${track.artists.join(" ")}`.slice(0, 500);
    let music_error;
    try {
      const hit = choose_match(track, await search_limited(query, SearchType.Song, signal));
      if (hit) return { hit, source: "YouTube Music" };
    } catch (error) {
      signal.throwIfAborted();
      if (rate_codes.has(error.code) || blocked_codes.has(error.code)) throw error;
      music_error = error;
    }
    const hit = choose_match(track, await search_limited(query, SearchType.Video, signal));
    if (hit) return { hit, source: "YouTube" };
    if (music_error) throw music_error;
    return null;
  }

  return async function resolve_spotify(ref, options, cancel = new AbortController().signal) {
    const data = await read_metadata(ref, cancel);
    const tracks = data.tracks.slice(0, spotify_batch_limit);
    if (ref.kind === "track" && !tracks[0])
      throw spotify_error("SPOTIFY_UNAVAILABLE", "No public metadata for this recording");
    const jobs = [];
    const seen = new Set();
    let duplicates = 0;
    for (const [index, track] of tracks.entries()) {
      if (!track) continue;
      if (seen.has(track.id)) {
        duplicates++;
        continue;
      }
      seen.add(track.id);
      jobs.push({ index, track });
    }
    const deadline = AbortSignal.timeout(timeout_ms);
    const signal = AbortSignal.any([cancel, deadline]);
    const matches = new Array(tracks.length);
    let cursor = 0,
      failures = 0,
      interrupted;
    async function worker() {
      while (!signal.aborted && !interrupted && cursor < jobs.length) {
        const { index, track } = jobs[cursor++];
        try {
          matches[index] = await lookup(track, signal);
        } catch (error) {
          if (signal.aborted) return;
          if (rate_codes.has(error.code) || blocked_codes.has(error.code)) {
            interrupted ??= error;
            return;
          }
          failures++;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(search_concurrency, jobs.length) }, worker));
    cancel.throwIfAborted();
    const songs = [];
    const sources = new Set();
    for (const [index, result] of matches.entries()) {
      if (!result) continue;
      const { hit, source } = result;
      const track = tracks[index];
      const song = new Song(
        {
          plugin: youtube,
          source: "youtube",
          playFromSource: true,
          id: hit.id,
          url: `https://www.youtube.com/watch?v=${hit.id}`,
          name: hit.title.slice(0, 240),
          duration: hit.lengthSeconds || track.seconds,
          thumbnail: hit.thumbnails?.at(-1)?.url,
          uploader: { name: hit.author?.name || track.artists.join(", ") }
        },
        options
      );
      match_info.set(song, { spotify_id: track.id, source });
      sources.add(source);
      songs.push(song);
    }
    if (!songs.length) {
      if (interrupted) throw interrupted;
      if (deadline.aborted || failures)
        throw spotify_error("SPOTIFY_MATCH_FAILED", "Could not finish matching Spotify tracks");
      throw spotify_error("SPOTIFY_NO_MATCH", "No matching recording found for these Spotify tracks");
    }
    return {
      songs,
      sources,
      name: data.name,
      omitted: Math.max(0, data.tracks.length - tracks.length),
      skipped: tracks.length - songs.length - duplicates,
      duplicates,
      interrupted: interrupted?.code ?? (deadline.aborted ? "TIMEOUT" : null)
    };
  };
}

function spotify_queue_batch(ref, batch, queued, options) {
  const videos = new Set(),
    tracks = new Set();
  const video_id = song => parseVideoId(song?.url ?? "");
  for (const song of queued ?? []) {
    const id = video_id(song);
    if (id) videos.add(id);
    if (match_info.has(song)) tracks.add(match_info.get(song).spotify_id);
  }
  let duplicates = batch.duplicates;
  const songs = [];
  const sources = new Set();
  for (const song of batch.songs) {
    const video = video_id(song),
      match = match_info.get(song);
    if (videos.has(video) || (match && tracks.has(match.spotify_id))) {
      duplicates++;
      continue;
    }
    videos.add(video);
    if (match) {
      tracks.add(match.spotify_id);
      sources.add(match.source);
    }
    songs.push(song);
  }
  const input = !songs.length
    ? null
    : ref.kind === "track"
      ? songs[0]
      : new Playlist({ source: "spotify", id: ref.id, name: batch.name, url: ref.url, songs }, options);
  return { ...batch, songs, duplicates, sources, input };
}

const match_source = song => match_info.get(song)?.source;
module.exports = { spotify_batch_limit, choose_match, create_spotify_resolver, spotify_queue_batch, match_source };
