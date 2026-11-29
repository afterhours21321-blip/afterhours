const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: flush } = require("node:timers/promises");
const { ChannelType, Collection } = require("discord.js");
const { Playlist, Song } = require("distube");
const { SearchType } = require("@distube/ytdl-core");
const { spotify_reference, create_spotify_metadata } = require("../src/services/spotify_metadata");
const {
  create_spotify_resolver,
  choose_match,
  spotify_queue_batch,
  spotify_batch_limit
} = require("../src/services/spotify_resolver");
const { execute: on_message } = require("../src/events/message_create");
const { run_music_action, normalize_music_query } = require("../src/services/music");

const spotify_id = n => String(n).padStart(22, "0");
const video_id = n => String(n).padStart(11, "0");
const spotify_url = (kind, n) => `https://open.spotify.com/${kind}/${spotify_id(n)}`;
const track = (n, fields = {}) => ({ id: spotify_id(n), title: `Song ${n}`, artists: ["Artist"], seconds: 180, ...fields });
const hit = (n, fields = {}) => ({
  id: video_id(n),
  title: `Song ${n}`,
  author: { name: "Artist" },
  lengthSeconds: 180,
  ...fields
});
const error = code => Object.assign(new Error("Provider failure"), { code });
const html = page =>
  `<html><head></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: page } })}</script></body></html>`;
const embed = entity => new Response(html({ state: { data: { entity } } }));

test("normalizes track, album and playlist links without allowing arbitrary domains or Spotify short links", () => {
  for (const kind of ["track", "album", "playlist"]) {
    const id = spotify_id(7),
      url = spotify_url(kind, 7);
    for (const input of [
      `<https://open.spotify.com/intl-id/${kind}/${id}?si=tracking>`,
      `open.spotify.com/embed/${kind}/${id}`,
      `spotify:${kind}:${id}`,
      `https://play.spotify.com/${kind}/${id}`
    ]) {
      assert.deepEqual(spotify_reference(input), { kind, id, url });
      assert.equal(normalize_music_query(input), url);
    }
  }
  for (const input of [
    "spotify:episode:123",
    "https://open.spotify.com/artist/123",
    "https://spotify.link/abc",
    "https://name:pass@open.spotify.com/track/123",
    "https://open.spotify.com:3166/track/123"
  ]) {
    assert.deepEqual(spotify_reference(input), { invalid: true });
    assert.equal(normalize_music_query(input), null);
  }
  assert.equal(spotify_reference(`https://open.spotify.com.evil.invalid/track/${spotify_id(7)}`), null);
  assert.equal(
    normalize_music_query(`https://youtu.be/${video_id(7)}?si=x`),
    `https://www.youtube.com/watch?v=${video_id(7)}`
  );
  assert.equal(
    normalize_music_query("https://www.youtube.com/playlist?list=PLtestplaylist_123"),
    "https://www.youtube.com/playlist?list=PLtestplaylist_123"
  );
  assert.equal(normalize_music_query("mimpi yang sempurna"), "mimpi yang sempurna");
});

test("reads public embed metadata for all three link types without using audio or authentication", async () => {
  const reads = [];
  const read = create_spotify_metadata({
    request: async (url, options) => {
      const [, prefix, kind, id] = new URL(url).pathname.split("/");
      reads.push(kind);
      assert.equal(prefix, "embed");
      assert.equal(new URL(url).origin, "https://open.spotify.com");
      assert.equal(options.redirect, "error");
      assert.deepEqual(options.headers, { accept: "text/html" });
      const row = {
        uri: `spotify:track:${kind === "track" ? id : spotify_id(2)}`,
        title: "A Song",
        artists: [{ name: "A Singer" }],
        duration: 180000,
        audioPreview: { url: "https://example.invalid/audio" }
      };
      return embed({
        type: kind,
        uri: `spotify:${kind}:${id}`,
        name: "Public entry",
        ...(kind === "track"
          ? row
          : {
              trackList: [
                row,
                { uri: `spotify:episode:${id}`, title: "Podcast", subtitle: "Host" },
                { ...row, isPlayable: false }
              ]
            })
      });
    }
  });
  const one = await read(spotify_reference(spotify_url("track", 1)));
  assert.deepEqual(one.tracks, [{ id: spotify_id(1), title: "A Song", artists: ["A Singer"], seconds: 180 }]);
  for (const kind of ["album", "playlist"]) {
    const list = await read(spotify_reference(spotify_url(kind, 1)));
    assert.equal(list.tracks.length, 3);
    assert.equal(list.tracks[0].id, spotify_id(2));
    assert.deepEqual(list.tracks.slice(1), [null, null]);
  }
  assert.deepEqual(reads, ["track", "album", "playlist"]);
});

test("distinguishes missing links, malformed embeds and empty collections and honors Retry-After", async () => {
  const ref = spotify_reference(spotify_url("playlist", 1));
  let time = 1000,
    calls = 0,
    result;
  const read = create_spotify_metadata({
    now: () => time,
    request: async () => {
      calls++;
      return result();
    }
  });
  result = () => new Response(html({ status: 404 }));
  await assert.rejects(read(ref), { code: "SPOTIFY_UNAVAILABLE" });
  result = () => new Response("Unexpected embed");
  await assert.rejects(read(ref), { code: "SPOTIFY_RESOLVE_FAILED" });
  result = () => embed({ type: ref.kind, uri: `spotify:${ref.kind}:${ref.id}`, name: "Empty", trackList: [] });
  await assert.rejects(read(ref), { code: "SPOTIFY_EMPTY" });
  result = () => new Response(null, { status: 429, headers: { "Retry-After": "60" } });
  await assert.rejects(read(ref), { code: "SPOTIFY_RATE_LIMIT", retry_at: 61000 });
  time += 59000;
  await assert.rejects(read(ref), { code: "SPOTIFY_RATE_LIMIT" });
  assert.equal(calls, 4);
  time += 1001;
  result = () => new Response(null, { status: 404 });
  await assert.rejects(read(ref), { code: "SPOTIFY_UNAVAILABLE" });
  assert.equal(calls, 5);
});

test("matches title, artist and compatible duration rather than the first result", () => {
  const expected = track(1, { title: "La canción", artists: ["Beyoncé"] });
  const good = hit(5, {
    title: "Beyonce - La cancion (Official Music Video)",
    author: { name: "Beyoncé - Topic" },
    lengthSeconds: 183
  });
  const wrong_artist = hit(1, { title: "La cancion", author: { name: "Singer" } });
  const live = { ...good, isLive: true };
  const cover = { ...good, title: "La canción (cover)" };
  const long = { ...good, lengthSeconds: 500 };
  assert.equal(choose_match(expected, [wrong_artist, live, cover, long, good]), good);
  assert.equal(choose_match(expected, [wrong_artist, cover, long]), null);
  const tribute={...good,author:{name:'Beyoncé tribute covers'}};
  assert.equal(choose_match(expected,[tribute]),null);
  assert.equal(choose_match(expected,[{...good,author:{name:'Beyoncé fan radio'},lengthSeconds:180},good]),good);
});

test("uses YouTube Music before video search and returns regular DisTube songs for either match", async () => {
  const youtube = { ytdl: { search: async () => {} } },
    calls = [];
  const ref = spotify_reference(spotify_url("album", 1));
  const resolve = create_spotify_resolver(youtube, {
    read_metadata: async () => ({ name: "Example", tracks: [track(1), track(2), track(3)] }),
    search: async (query, type) => {
      calls.push([query, type]);
      if (query === "Song 1 Artist" && type === SearchType.Song) return [hit(1)];
      if (query === "Song 2 Artist" && type === SearchType.Video) return [hit(2)];
      return [];
    }
  });
  const options = { metadata: {} };
  const result = spotify_queue_batch(ref, await resolve(ref, options), [], options);
  assert.ok(result.input instanceof Playlist);
  assert.deepEqual(
    result.input.songs.map(s => [s.id, s.name, s.source, s.stream.playFromSource]),
    [
      [video_id(1), "Song 1", "youtube", true],
      [video_id(2), "Song 2", "youtube", true]
    ]
  );
  assert.ok(result.input.songs.every(s => s.plugin === youtube && s.metadata === options.metadata));
  assert.equal(result.skipped, 1);
  assert.deepEqual(
    calls.filter(([q]) => q === "Song 1 Artist").map(p => p[1]),
    [SearchType.Song]
  );
  assert.deepEqual(
    calls.filter(([q]) => q === "Song 2 Artist").map(p => p[1]),
    [SearchType.Song, SearchType.Video]
  );
});

test("playlist entries preserve order and share three lookup slots across concurrent imports", async () => {
  let active = 0,
    max_active = 0;
  const resolve = create_spotify_resolver(
    {},
    {
      read_metadata: async () => ({ name: "Big", tracks: Array.from({ length: 40 }, (_, i) => track(i + 1)) }),
      search: async (query, type) => {
        assert.equal(type, SearchType.Song);
        max_active = Math.max(max_active, ++active);
        const n = Number(query.split(" ")[1]);
        await flush();
        if (n % 2) await flush();
        active--;
        return [hit(n)];
      }
    }
  );
  const ref = spotify_reference(spotify_url("playlist", 1));
  const batches = await Promise.all([resolve(ref, {}), resolve(ref, {})]);
  for (const batch of batches) {
    assert.deepEqual(
      batch.songs.map(s => s.id),
      Array.from({ length: spotify_batch_limit }, (_, i) => video_id(i + 1))
    );
    assert.equal(batch.omitted, 40 - spotify_batch_limit);
  }
  assert.equal(max_active, 3);
});

test("a YouTube search rate limit stops fallback and gates subsequent imports", async () => {
  let now = 0,
    calls = 0;
  const resolve = create_spotify_resolver(
    {},
    {
      now: () => now,
      read_metadata: async () => ({ name: "Example", tracks: [track(1)] }),
      search: async (_q, type) => {
        assert.equal(type, SearchType.Song);
        calls++;
        if (now < 60000) throw Object.assign(error("RATE_LIMITED"), { retry_at: 60000 });
        return [hit(1)];
      }
    }
  );
  const ref = spotify_reference(spotify_url("track", 1));
  await assert.rejects(resolve(ref, {}), { code: "SPOTIFY_MATCH_RATE_LIMIT", retry_at: 60000 });
  now = 35000;
  await assert.rejects(resolve(ref, {}), { code: "SPOTIFY_MATCH_RATE_LIMIT" });
  assert.equal(calls, 1);
  now = 60000;
  assert.equal((await resolve(ref, {})).songs[0].id, video_id(1));
});

test("S!play appends Spotify matches once to the existing queue, counts duplicates and skips normally", async () => {
  const replies = [],
    calls = [];
  const user = { id: "u", bot: false };
  const voice = {
    id: "vc",
    type: ChannelType.GuildVoice,
    joinable: true,
    speakable: true,
    members: new Collection([[user.id, { user }]])
  };
  const member = { voice: { channel: voice, channelId: voice.id } };
  const guild = { id: "spotify-guild", members: { cache: new Collection([[user.id, member]]) } };
  const queue = {
    songs: [new Song({ source: "youtube", name: "Existing", url: `https://youtu.be/${video_id(2)}` })],
    voice: { channelId: voice.id },
    previousSongs: [],
    async skip() {
      this.previousSongs.push(this.songs.shift());
      return this.songs[0];
    }
  };
  const resolve = create_spotify_resolver(
    {},
    {
      read_metadata: async () => ({
        name: "List",
        tracks: [track(1), track(1), null, track(2), track(3, { title: "Song 1" }), track(4)]
      }),
      search: async query => [hit(Number(query.split(" ")[1]))]
    }
  );
  const client = {
    store: { get_settings: () => ({ prefix: "S!" }) },
    distube: {
      getQueue: () => queue,
      resolveSpotify: resolve,
      async play(_voice, list) {
        assert.ok(list instanceof Playlist);
        calls.push(list);
        queue.songs.push(...list.songs);
      }
    }
  };
  const message = {
    guild,
    guildId: guild.id,
    client,
    author: user,
    member,
    inGuild: () => true,
    content: `S!play ${spotify_url("playlist", 1)}`,
    reply: async reply => replies.push(reply)
  };
  await on_message(message);
  assert.equal(calls.length, 1);
  assert.match(replies[0], /Added \*\*2\*\* tracks from Spotify/);
  assert.match(replies[0], /3 duplicates skipped/);
  assert.match(replies[0], /1 unmatched or unavailable/);
  assert.deepEqual(
    queue.songs.map(s => s.name),
    ["Existing", "Song 1", "Song 4"]
  );
  assert.match(await run_music_action(message, "skip"), /Song 1/);
  await on_message({ ...message, content: "S!play https://open.spotify.com/album/bad" });
  assert.match(replies.at(-1), /Use a full open\.spotify\.com link/);
  assert.equal(calls.length, 1);
});

test("reports unavailable tracks, no match, and provider failure without queuing unrelated audio", async () => {
  const ref = spotify_reference(spotify_url("track", 1));
  const setup = (tracks, search) =>
    create_spotify_resolver({}, { read_metadata: async () => ({ name: "Track", tracks }), search });
  await assert.rejects(setup([null], async () => assert.fail())(ref, {}), { code: "SPOTIFY_UNAVAILABLE" });
  await assert.rejects(setup([track(1)], async () => [])(ref, {}), { code: "SPOTIFY_NO_MATCH" });
  await assert.rejects(
    setup([track(1)], async (_query, type) => {
      assert.equal(type, SearchType.Song);
      throw Object.assign(new Error("YouTube Music search answered HTTP 403"), { code: "REQUEST_FAILED" });
    })(ref, {}),
    { code: "SPOTIFY_SEARCH_BLOCKED" }
  );
  await assert.rejects(
    setup([track(1)], async () => {
      throw error("REQUEST_FAILED");
    })(ref, {}),
    { code: "SPOTIFY_MATCH_FAILED" }
  );
});
