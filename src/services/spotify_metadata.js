const { parseData } = require("spotify-url-info");

const origin = "https://open.spotify.com";
const public_hosts = new Set(["open.spotify.com", "play.spotify.com"]);
const spotify_hosts = new Set([
  ...public_hosts,
  "spotify.com",
  "www.spotify.com",
  "spotify.link",
  "spotify.app.link",
  "spoti.fi"
]);
const id_pattern = /^[A-Za-z0-9]{22}$/;

function spotify_error(code, message, retry_at) {
  return Object.assign(new Error(message), { code, retry_at });
}

function spotify_reference(query) {
  const text = String(query ?? "")
    .trim()
    .replace(/^<([^<>]+)>$/, "$1");
  let kind, id;
  if (/^spotify:/i.test(text)) {
    [, kind, id] = /^spotify:(track|album|playlist):([A-Za-z0-9]{22})$/i.exec(text) ?? [];
  } else {
    const url = URL.parse(text) ?? URL.parse(`https://${text.replace(/^\/\//, "")}`);
    if (!spotify_hosts.has(url?.hostname)) return null;
    if (
      text.length <= 500 &&
      public_hosts.has(url.hostname) &&
      ["https:", "http:"].includes(url.protocol) &&
      !url.port &&
      !url.username &&
      !url.password
    ) {
      [, kind, id] =
        /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:embed\/)?(track|album|playlist)\/([A-Za-z0-9]{22})\/?$/i.exec(
          url.pathname
        ) ?? [];
    }
  }
  if (!kind) return { invalid: true };
  kind = kind.toLowerCase();
  return { kind, id, url: `${origin}/${kind}/${id}` };
}

const clean = value => (typeof value === "string" ? value.trim().slice(0, 240) : "");

function track_metadata(row) {
  const id = /^spotify:track:([A-Za-z0-9]{22})$/.exec(row?.uri ?? "")?.[1];
  const title = clean(row?.title) || clean(row?.name);
  const artist_names = Array.isArray(row?.artists) ? row.artists.map(artist => clean(artist?.name)).filter(Boolean) : [];
  const subtitle = clean(row?.subtitle);
  const artists = (artist_names.length ? artist_names : subtitle.split(/,\s+/).filter(Boolean)).slice(0, 8);
  const seconds = Number(row?.duration ?? row?.duration_ms) / 1000;
  if (!id || !title || !artists.length || row.isPlayable === false || (row.entityType && row.entityType !== "track"))
    return null;
  return { id, title, artists, seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined };
}

function retry_after(value, now) {
  const parsed = /^\d+$/.test(value ?? "") ? now + Number(value) * 1000 : Date.parse(value ?? "");
  return Number.isSafeInteger(parsed) && parsed > now ? parsed : now + 30_000;
}

async function read_embed(response) {
  const limit = 1_000_000;
  if (!response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("Invalid Spotify embed body");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new Error("Spotify embed exceeds the metadata limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

function create_spotify_metadata({ request = fetch, now = Date.now } = {}) {
  let blocked_until = 0;
  return async function read_metadata(ref, signal) {
    const { kind, id } = ref;
    if (!["track", "album", "playlist"].includes(kind) || !id_pattern.test(id ?? "")) {
      throw spotify_error("SPOTIFY_INVALID", "Invalid Spotify link");
    }
    let entity;
    try {
      signal?.throwIfAborted();
      if (blocked_until > now())
        throw spotify_error("SPOTIFY_RATE_LIMIT", "Spotify is rate limiting metadata requests", blocked_until);
      const timeout = AbortSignal.timeout(12_000);
      const response = await request(`${origin}/embed/${kind}/${id}`, {
        headers: { accept: "text/html" },
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 429) {
          blocked_until = Math.max(blocked_until, retry_after(response.headers.get("retry-after"), now()));
          throw spotify_error("SPOTIFY_RATE_LIMIT", "Spotify is rate limiting metadata requests", blocked_until);
        }
        if ([401, 403, 404, 410].includes(response.status))
          throw spotify_error("SPOTIFY_UNAVAILABLE", "Spotify link is private or unavailable");
        throw new Error("Spotify embed request failed");
      }
      const html = await read_embed(response);
      try {
        entity = parseData(html);
      } catch {
        const json = /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script\s*>/i.exec(html)?.[1];
        const page = json && JSON.parse(json)?.props?.pageProps;
        if ([401, 403, 404, 410].includes(Number(page?.error?.statusCode ?? page?.statusCode ?? page?.status))) {
          throw spotify_error("SPOTIFY_UNAVAILABLE", "Spotify link is private or unavailable");
        }
        throw new Error("Spotify embed metadata could not be read");
      }
      if (entity.uri !== `spotify:${kind}:${id}` || (kind !== "track" && !Array.isArray(entity.trackList))) {
        throw new Error("Spotify embed returned unexpected metadata");
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (["SPOTIFY_RATE_LIMIT", "SPOTIFY_UNAVAILABLE"].includes(error.code)) throw error;
      throw spotify_error("SPOTIFY_RESOLVE_FAILED", "Could not read public Spotify metadata");
    }
    const rows = kind === "track" ? [entity] : entity.trackList;
    if (!rows.length) throw spotify_error("SPOTIFY_EMPTY", "Spotify collection is empty");
    return { name: clean(entity.name) || clean(entity.title), tracks: rows.map(track_metadata) };
  };
}

module.exports = { spotify_reference, spotify_error, create_spotify_metadata };
