const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { Song } = require("distube");
const { buffered_youtube_plugin: YoutubeReader, configured_reader } = require("../src/handlers/music_handler");
const { play_track } = require("../src/services/music");
const health = require("../src/services/playback_health");
const { backup_recording, search_recordings } = require("../src/services/youtube_backup");
const { execute: on_message } = require("../src/events/message_create");
const { ChannelType, Collection } = require("discord.js");

const official = "_OW30kEHcZo",
  alternate = "kzyD5yI4Rqs";
const bytes = Buffer.from("Audio sample");
const format = {
  itag: 251,
  hasAudio: true,
  hasVideo: false,
  audioBitrate: 120,
  container: "webm",
  codecs: "opus",
  contentLength: bytes.length,
  mimeType: "audio/webm",
  url: "https://media.example/sample"
};
const error = (code, msg = code) => Object.assign(new Error(msg), { code });
const solver = () => error("PLAYER_SOLVE_FAILED", `Could not play ${official}: Could not prepare player b485e332`);
function info(id, formats = [format]) {
  return {
    videoDetails: {
      id,
      url: `https://www.youtube.com/watch?v=${id}`,
      title: `Recording ${id}`,
      thumbnails: [],
      author: { name: "Artist" },
      lengthSeconds: 200
    },
    formats
  };
}
function media(f = format) {
  return { format: f, read: () => Readable.from([bytes]) };
}
function reader(ctx, candidates, get_info) {
  const p = new YoutubeReader(),
    looked_up = [];
  p.recording_reader = "auto";
  Object.defineProperty(p, "ytdl", {
    value: {
      search: async () => candidates.map(id => ({ id })),
      getInfo: async id => {
        looked_up.push(id);
        return get_info(id);
      },
      open: (_i, f) => media(f)
    }
  });
  ctx.after(() => p.source.close());
  return { p, looked_up };
}

test("the deployed S!play title path selects and serves audio without invoking the broken player, even on a repeat", async ctx => {
  const id = "vWVc-4wyH0c",
    query = "mimpi yang sempurna";
  const { p, looked_up } = reader(ctx, [], () => {
    throw solver();
  });
  p.recording_reader = configured_reader({ RAILWAY_DEPLOYMENT_ID: "deploy" });
  const calls = [],
    answers = [];
  let ready, go;
  const searching = new Promise(r => {
      ready = r;
    }),
    pending = new Promise(r => {
      go = r;
    });
  p.native_search = async (title, signal) => {
    ready();
    await pending;
    return search_recordings(title, signal, {
      execute: async (_, args, opts) => {
        assert.equal(opts.shell, false);
        assert.ok(args.includes("--flat-playlist"));
        assert.deepEqual(args.slice(-2), ["--", `ytsearch4:${query}`]);
        calls.push("search");
        return { stdout: `${id}\n${alternate}\n` };
      }
    });
  };
  p.backup = async video => {
    assert.equal(video, id);
    calls.push("resolve");
    return { title: "Mimpi Yang Sempurna", media: media() };
  };
  const user = { id: "user", bot: false },
    voice = {
      id: "vc",
      type: ChannelType.GuildVoice,
      joinable: true,
      speakable: true,
      members: new Collection([[user.id, { user }]])
    };
  const member = { voice: { channel: voice, channelId: voice.id } },
    guild = { id: "hosted-guild", members: { cache: new Map([[user.id, member]]) } };
  let queue;
  const distube = {
    plugins: [p],
    getQueue: () => queue,
    voices: { leave: () => {} },
    async play(_v, song) {
      calls.push("play");
      assert.equal(song.id, id);
      const res = await fetch(await p.getStreamURL(song));
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
      queue = { songs: [song] };
    }
  };
  const message = {
    inGuild: () => true,
    content: `S!play ${query}`,
    guild,
    guildId: guild.id,
    author: user,
    member,
    client: { distube, store: { get_settings: () => ({ prefix: "S!" }) } },
    reply: async s => answers.push(s)
  };
  const a = on_message(message);
  await searching;
  const b = on_message(message);
  go();
  await Promise.all([a, b]);
  assert.deepEqual(calls, ["search", "resolve", "play"]);
  assert.deepEqual(looked_up, []);
  assert.equal(answers.length, 2);
  for (const reply of answers) assert.match(reply, /Added.*Mimpi Yang Sempurna/);
});

test("native exact links keep the video ID, and deployment errors are not replaced with PLAYER_SOLVE_FAILED", async ctx => {
  const { p, looked_up } = reader(ctx, [], () => {
    throw solver();
  });
  p.recording_reader = "yt-dlp";
  p.native_search = () => assert.fail("An exact link must not search");
  p.backup = async id => {
    assert.equal(id, official);
    throw error("BOT_CHECK");
  };
  await assert.rejects(p.resolve(`https://youtu.be/${official}`, {}), { code: "BOT_CHECK" });
  p.native_search = async () => [official, alternate];
  await assert.rejects(p.searchPlayable("some song", {}), { code: "BOT_CHECK" });
  assert.deepEqual(looked_up, []);
});

test("a title search skips a broken player, queues the actual match once, and reuses its lookup for playback", async ctx => {
  const { p, looked_up } = reader(ctx, [official, official, alternate], id => {
    if (id === official) throw solver();
    return info(id);
  });
  p.backup = () => assert.fail("An alternative public result is already playable");
  const user = { id: "u" },
    voice = {
      id: "v",
      type: ChannelType.GuildVoice,
      joinable: true,
      speakable: true,
      members: new Collection([["u", { user }]])
    };
  const member = { voice: { channelId: "v", channel: voice } },
    guild = { id: "g", members: { cache: new Map([["u", member]]) } };
  let queue,
    plays = 0;
  const distube = {
    plugins: [p],
    getQueue: () => queue,
    voices: { leave: () => {} },
    async play(_, song, options) {
      plays++;
      assert.ok(song instanceof Song);
      assert.equal(song.id, alternate);
      assert.equal(song.metadata, options.metadata);
      queue = { songs: [song] };
      const url = await p.getStreamURL(song);
      assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes);
    }
  };
  const reply = await play_track({ client: { distube }, guild, user, member }, "mimpi yang sempurna");
  assert.match(reply, /Added/);
  assert.match(reply, new RegExp(alternate));
  assert.equal(plays, 1);
  assert.deepEqual(looked_up, [official, alternate]);
});

test("an exact link gets one same-video recovery; missing backup retains the real player error and safe diagnostic", async ctx => {
  const { p } = reader(ctx, [], () => {
    throw solver();
  });
  let recoveries = 0;
  p.backup = async id => {
    recoveries++;
    assert.equal(id, official);
    return { media: media(), title: "Official recording", duration: 200 };
  };
  const song = await p.resolve(`https://youtu.be/${official}`, {});
  assert.equal(song.id, official);
  assert.equal(song.name, "Official recording");
  await p.getStreamURL(song);
  assert.equal(recoveries, 1);
  p.backup = async () => {
    throw error("BACKUP_MISSING");
  };
  await assert.rejects(p.resolve(`https://youtu.be/${official}`, {}), err => {
    const failure = health.remember("guild-check", err);
    assert.equal(failure.kind, "extractor");
    assert.equal(failure.backup, "missing");
    const desc = health.status({}, "guild-check", en => en).embeds[0].toJSON().description;
    assert.match(desc, /PLAYER_SOLVE_FAILED/);
    assert.match(desc, /b485e332/);
    assert.doesNotMatch(desc, new RegExp(official));
    return true;
  });
});

test("searches bound distinct lookups, and rate or access errors never trigger another reader", async ctx => {
  const ids = [official, alternate, "i43WlhHGCDw", "kL_wiWUXZDY", "aqz-KE-bpKQ"];
  const { p, looked_up } = reader(ctx, ids, () => {
    throw error("NO_FORMAT");
  });
  await assert.rejects(p.searchPlayable("title", {}), { code: "NO_FORMAT" });
  assert.equal(looked_up.length, 4);
  for (const code of ["RATE_LIMITED", "PRIVATE", "REGION_BLOCKED", "AGE_RESTRICTED", "BOT_CHECK"]) {
    const { p, looked_up } = reader(ctx, ids, () => {
      throw error(code);
    });
    p.backup = () => assert.fail("restricted source retried");
    await assert.rejects(p.searchPlayable("title", {}), { code });
    assert.deepEqual(looked_up, [official]);
    await assert.rejects(p.resolve(`https://youtu.be/${official}`, {}), { code });
  }
});

test("live DASH-only audio is playable without an HLS URL; the relay does not advertise file ranges", async ctx => {
  const live = { ...format, isLive: true, isHLS: false, targetDurationSec: 5 };
  const { p } = reader(ctx, [], id => {
    const i = info(id, [live]);
    i.videoDetails.isLive = true;
    return i;
  });
  const song = await p.resolve(`https://youtu.be/${official}`, {});
  assert.equal(song.isLive, true);
  const res = await fetch(await p.getStreamURL(song), { headers: { range: "bytes=0-" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("accept-ranges"), "none");
  assert.equal(await res.text(), bytes.toString());
});

test("a player failure on the first media read can still recover the same recording before FFmpeg connects", async ctx => {
  const { p } = reader(ctx, [], id => info(id));
  p.ytdl.open = () => ({
    format,
    read: () =>
      Readable.from(
        (async function* () {
          throw solver();
        })()
      )
  });
  let recovered;
  p.backup = async id => {
    recovered = id;
    return { media: media(), title: "Official recording" };
  };
  const song = await p.resolve(`https://youtu.be/${official}`, {});
  const response = await fetch(await p.getStreamURL(song));
  assert.equal(recovered, official);
  assert.equal(await response.text(), bytes.toString());
});

test("deleting a voice queue cancels its pending backup load", async ctx => {
  const { p } = reader(ctx, [], () => {
    throw solver();
  });
  let started;
  const loading = new Promise(resolve => {
    started = resolve;
  });
  p.backup = async () => ({
    title: "Official recording",
    media: {
      materialize: signal =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          started();
        })
    }
  });
  const task = p.getStreamURL({ url: `https://youtu.be/${official}`, member: { guild: { id: "g" } }, stream: {} });
  await loading;
  p.cancel_loading("g");
  await assert.rejects(task, { code: "QUEUE_STOPPED" });
  assert.equal(p.loading.size, 0);
});

test("backup audio is only fetched at playback, supports byte seeks, and releases its bounded slots", async ctx => {
  const calls = [],
    signal = AbortSignal.timeout(5000);
  const track = {
    id: official,
    title: "Official recording",
    format_id: "251",
    availability: "public",
    age_limit: 0,
    has_drm: false,
    acodec: "opus",
    ext: "webm"
  };
  async function execute(_bin, args, opts) {
    assert.equal(opts.shell, false);
    assert.deepEqual(args.slice(-2), ["--", `https://www.youtube.com/watch?v=${official}`]);
    calls.push(args);
    if (args.includes("--skip-download")) return { stdout: JSON.stringify(track) };
    assert.ok(args.includes("--max-filesize"));
    assert.equal(opts.maxBuffer, 24 * 1024 * 1024);
    return { stdout: bytes };
  }
  const { p } = reader(ctx, [], () => {
    throw solver();
  });
  p.backup = (id, sig) => backup_recording(id, sig, { execute });
  const song = await p.resolve(`https://youtu.be/${official}`, {});
  assert.equal(calls.length, 1);
  const url = await p.getStreamURL(song);
  const partial = await fetch(url, { headers: { range: "bytes=1-3" } });
  assert.equal(partial.status, 206);
  assert.equal(await partial.text(), "udi");
  assert.equal(calls.length, 2);
  const { media: descriptor } = await backup_recording(official, signal, { execute });
  const leases = [];
  ctx.after(() => leases.forEach(m => m.dispose()));
  leases.push(await descriptor.materialize(signal), await descriptor.materialize(signal));
  await assert.rejects(descriptor.materialize(signal), { code: "BACKUP_BUSY" });
  p.source.release(song);
  leases.push(await descriptor.materialize(signal));
});

test("backup metadata rejects different videos, protected content and oversized recordings before download", async () => {
  const signal = AbortSignal.timeout(5000);
  for (const [change, code] of [
    [{ id: alternate }, "BACKUP_FAILED"],
    [{ has_drm: true }, "RESTRICTED_VIDEO"],
    [{ age_limit: 18 }, "RESTRICTED_VIDEO"],
    [{ availability: "private" }, "RESTRICTED_VIDEO"],
    [{ filesize: 30 * 1024 * 1024 }, "BACKUP_LIMIT"]
  ]) {
    const track = { id: official, title: "Title", format_id: "251", availability: "public", acodec: "opus", ...change };
    await assert.rejects(
      backup_recording(official, signal, {
        execute: async (_bin, args) => {
          assert.ok(args.includes("--skip-download"));
          return { stdout: JSON.stringify(track) };
        }
      }),
      { code }
    );
  }
  await assert.rejects(backup_recording("https://unrelated.invalid", signal, { execute: () => assert.fail() }), {
    code: "INVALID_URL"
  });
});
