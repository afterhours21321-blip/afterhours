const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { Collection, ChannelType, PermissionFlagsBits: P, PermissionsBitField } = require("discord.js");
const { DiscordAudio, valid_upload } = require("../src/services/discord_audio");
const { create_store } = require("../src/services/store");
const { execute: on_message } = require("../src/events/message_create");
const { check_discord_file, soundcheck_mp3 } = require("../src/services/music_probe");
const { watch_together } = require("../src/services/watch_together");

const ffmpeg = spawnSync(process.env.ffmpeg_path || "ffmpeg", ["-version"], { windowsHide: true }).status === 0;
const file = {
  id: "222222222222222222",
  name: "demo.mp3",
  size: 10,
  url: "https://cdn.discordapp.com/attachments/111111111111111111/222222222222222222/demo.mp3"
};

test("only bounded MP3 attachments from Discord are accepted", () => {
  assert.ok(valid_upload(file));
  for (const change of [
    { id: "333333333333333333" },
    { size: 17 * 1024 * 1024 },
    { url: "https://example.com/demo.mp3" },
    { name: "notes.txt" },
    { size: 0 }
  ])
    assert.equal(valid_upload({ ...file, ...change }), false);
});

test(
  "a saved upload is scoped to the channel and really plays through the prefix without querying YouTube",
  { skip: !ffmpeg },
  async ctx => {
    const data = await soundcheck_mp3(),
      attachment = { ...file, size: data.length };
    const store = create_store(":memory:"),
      p = new DiscordAudio(),
      answers = [],
      user = { id: "user" };
    ctx.after(() => {
      p.source.close();
      store.close();
    });
    let queue,
      perms = new PermissionsBitField([P.ViewChannel, P.ReadMessageHistory]);
    const voice = {
      id: "voice",
      type: ChannelType.GuildVoice,
      joinable: true,
      speakable: true,
      members: new Collection([[user.id, { user }]])
    };
    const member = { voice: { channelId: voice.id, channel: voice } },
      guild = { id: "g", members: { me: { id: "bot" }, cache: new Collection([[user.id, member]]) } };
    const channel = {
      id: "room",
      isSendable: () => true,
      permissionsFor: () => perms,
      messages: {
        fetch: async opts => {
          assert.equal(opts.message, "original");
          assert.equal(opts.force, true);
          return { attachments: new Collection([[file.id, attachment]]) };
        }
      }
    };
    p.request = async (url, opts) => {
      assert.equal(url, file.url);
      assert.equal(opts.redirect, "error");
      return new Response(data);
    };
    const dt = {
      plugins: [{ searchPlayable: () => assert.fail("saved title went to YouTube") }, p],
      getQueue: () => queue,
      voices: { leave: () => {} },
      async play(_vc, song) {
        assert.equal(song.source, "discord");
        assert.equal(song.name, "Mimpi Yang Sempurna");
        const url = await p.getStreamURL(song);
        const res = await fetch(url, { headers: { range: "bytes=0-31" } });
        assert.equal(res.status, 206);
        assert.equal((await res.arrayBuffer()).byteLength, 32);
        queue = { songs: [song] };
      }
    };
    const msg = {
      id: "original",
      guild,
      guildId: guild.id,
      channelId: channel.id,
      channel,
      member,
      author: user,
      client: { store, distube: dt },
      inGuild: () => true,
      attachments: new Collection([[file.id, attachment]]),
      content: "S!save Mimpi Yang Sempurna",
      reply: async v => answers.push(v)
    };
    await on_message(msg);
    assert.match(answers.at(-1), /Manage Messages/);
    assert.equal(store.channel_audio("g", "room", "mimpi yang sempurna"), undefined);
    perms = new PermissionsBitField(P.Administrator);
    await on_message(msg);
    assert.equal(store.channel_audio("g", "room", "mimpi yang sempurna").attachment, file.id);
    assert.equal(store.channel_audio("g", "another-room", "mimpi yang sempurna"), undefined);
    await on_message({ ...msg, id: "play", attachments: new Collection(), content: "S!play mimpi yang sempurna" });
    assert.match(answers.at(-1), /Added Mimpi Yang Sempurna/);
    const playback = await check_discord_file(guild, channel, attachment, p);
    assert.ok(playback.peak >= 32);
    assert.equal(playback.bytes, 96000);
    await on_message({ ...msg, content: "S!unsave mimpi yang sempurna" });
    assert.equal(store.channel_audio("g", "room", "mimpi yang sempurna"), undefined);
  }
);

test("an upstream refusal gives the official player and preserves the requested YouTube video", () => {
  const view = watch_together(en => en, "mimpi yang sempurna", "vWVc-4wyH0c");
  assert.match(view.content, /No bot audio was queued/);
  assert.match(view.content, /vWVc-4wyH0c/);
  assert.deepEqual(
    view.components[0].toJSON().components.map(b => b.url),
    ["https://discord.com/activities/880218394199220334", "https://www.youtube.com/watch?v=vWVc-4wyH0c"]
  );
});
