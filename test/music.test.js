const assert = require("node:assert/strict");
const { EventEmitter: event_emitter } = require("node:events");
const test = require("node:test");
const { setImmediate: flush_tasks } = require("node:timers/promises");
const { ChannelType: channel_type, Collection: collection, MessageFlags: message_flags } = require("discord.js");
const { DisTubeError: music_error, Events: music_events, formatDuration: format_duration } = require("distube");
const { register_music_events } = require("../src/events/music_events");
const { execute: on_interaction } = require("../src/events/interaction_create");
const { execute: on_voice_state_update } = require("../src/events/voice_state_update");
const { normalize_music_query, play_track, run_music_action } = require("../src/services/music");
const { request_music_refresh } = require("../src/services/music_panel");
const { Readable } = require("node:stream");
const { create_audio_source } = require("../src/services/audio_source");

function create_music_fixture() {
  const leaves = [];
  const panel_updates = [];
  const voice_channel = { id: "voice", type: channel_type.GuildVoice, joinable: true, speakable: true };
  const user = { id: "listener", bot: false };
  const member = { user, voice: { channelId: voice_channel.id, channel: voice_channel } };
  voice_channel.members = new collection([[user.id, member]]);
  const guild = { id: "guild", members: { cache: new Map([[user.id, member]]) } };
  const channel = {
    isSendable: () => true,
    async send(payload) {
      panel_updates.push({ type: "send", payload });
      return {
        id: "panel",
        async edit(next_payload) { panel_updates.push({ type: "edit", payload: next_payload }); }
      };
    }
  };

  let active_queue = null;
  const distube = new event_emitter();
  const audio_player = new event_emitter();
  audio_player.state = { status: "playing", missedFrames: 0 };
  const connection = new event_emitter();
  connection.state = { status: "ready" };
  connection.ping = { udp: 42, ws: 29 };
  const queue = {
    id: guild.id,
    voice: { channelId: voice_channel.id, channel: voice_channel, audioPlayer: audio_player, connection },
    textChannel: channel,
    songs: [],
    previousSongs: [],
    repeatMode: 0,
    volume: 50,
    paused: false,
    currentTime: 5,
    formattedCurrentTime: "00:05",
    setRepeatMode(mode) { this.repeatMode = this.repeatMode === mode ? 0 : mode; },
    async pause() { this.paused = true; },
    async resume() { this.paused = false; },
    async skip() {
      if (this.songs.length < 2) throw new music_error("NO_UP_NEXT");
      this.previousSongs.push(this.songs.shift());
      distube.emit(music_events.PLAY_SONG, this);
      return this.songs[0];
    },
    async previous() {
      this.songs.unshift(this.previousSongs.pop());
      distube.emit(music_events.PLAY_SONG, this);
      return this.songs[0];
    },
    async jump(position) {
      this.previousSongs.push(...this.songs.splice(0, position));
      distube.emit(music_events.PLAY_SONG, this);
      return this.songs[0];
    },
    async seek(seconds) {
      this.currentTime = seconds;
      this.formattedCurrentTime = format_duration(seconds);
    },
    async stop() {
      active_queue = null;
      this.stopped = true;
      this.songs = [];
      distube.emit(music_events.DELETE_QUEUE, this);
    }
  };
  distube.getQueue = () => active_queue;
  distube.voices = { leave: guild_id => leaves.push(guild_id) };
  distube.play = async (voice, query, { metadata }) => {
    assert.equal(voice, voice_channel);
    const event = active_queue ? music_events.ADD_SONG : music_events.PLAY_SONG;
    if (!active_queue) distube.emit(music_events.INIT_QUEUE, queue);
    active_queue = queue;
    queue.songs.push({ name: query, duration: 180, formattedDuration: "03:00", metadata, user });
    distube.emit(event, queue);
  };
  register_music_events(distube);

  const source = { guild, channel, user, client: { distube } };
  return { source, member, voice_channel, queue, leaves, panel_updates };
}

test("queue filter keeps true jump positions and clear confirmation protects later additions",async()=>{
  const {source,queue}=create_music_fixture();const {review_clear}=require('../src/features/clear_queue');const {handle_confirmation}=require('../src/services/confirmation');
  for(const name of ['Current','Other','Mine'])await play_track(source,name);
  queue.songs[1].user={id:'elsewhere'};const filtered=await run_music_action(source,'queue',{mine:true});
  assert.match(filtered.embeds[0].data.description,/\*\*2\.\*\* Mine/);assert.doesNotMatch(filtered.embeds[0].data.description,/Other/);
  const edits=[];const i={...source,guildId:source.guild.id,channelId:'ch',options:{getInteger:()=>null},deferReply:async()=>{},editReply:async p=>{edits.push(p);return {id:'panel'};}};
  const click=()=>({...i,message:{id:'panel'},customId:edits.at(-1).components[0].toJSON().components[0].custom_id,deferUpdate:async()=>{}});
  await review_clear(i);const first=click();await play_track(source,'New');await handle_confirmation(first);assert.equal(queue.songs.length,4);
  await review_clear(i);await handle_confirmation(click());assert.deepEqual(queue.songs.map(s=>s.name),['Current']);assert.ok(!queue.stopped);
});

test("skip ballots count current humans once, discard departed voters and respect DJ mode",async()=>{
  const {source,voice_channel,member,queue}=create_music_fixture();await play_track(source,'First');await play_track(source,'Next');
  const listener=id=>({user:{id,bot:false},voice:member.voice});
  for(const id of ['b','c']){const m=listener(id);voice_channel.members.set(id,m);source.guild.members.cache.set(id,m);}
  voice_channel.members.set('bot',{user:{id:'bot',bot:true}});
  const vote=id=>run_music_action({...source,user:{id}},'vote_skip');
  assert.match(await vote('listener'),/1\/2/);assert.match(await vote('listener'),/1\/2/);voice_channel.members.delete('listener');
  assert.match(await vote('b'),/1\/2/);source.client.store={get_settings:()=>({dj_role_id:'staff'})};assert.match(await vote('c'),/DJ/);
  source.client.store=null;assert.match(await vote('c'),/Majority/);assert.equal(queue.songs[0].name,'Next');
});

test("play normalizes YouTube video and playlist links without accepting other URLs", () => {
  assert.equal(normalize_music_query("  Bill Evans: Peace Piece  "), "Bill Evans: Peace Piece");
  assert.equal(normalize_music_query("<https://youtu.be/jfKfPfyJRdk?si=sample>"), "https://www.youtube.com/watch?v=jfKfPfyJRdk");
  assert.equal(normalize_music_query("music.youtube.com/playlist?list=PLtestplaylist_123"), "https://www.youtube.com/playlist?list=PLtestplaylist_123");
  assert.equal(normalize_music_query("https://youtube.com.evil.invalid/watch?v=jfKfPfyJRdk"), null);
  assert.equal(normalize_music_query("https://www.youtube.com/redirect?q=https://example.com"), null);
  assert.equal(normalize_music_query("file:///audio.wav"), null);
  assert.equal(normalize_music_query("  "), null);
});

test("skip and previous use the same queue, and repeated loop settings don't turn loop off", async () => {
  const { source, queue } = create_music_fixture();
  assert.match(await play_track(source, "First Track"), /Added First Track/);
  assert.match(await run_music_action(source, "skip"), /isn't another track/);
  assert.match(await run_music_action(source, "previous"), /isn't a previous track/);
  await play_track(source, "Second Track");

  await run_music_action(source, "pause");
  assert.equal(queue.paused, true);
  assert.match(await run_music_action(source, "skip"), /Second Track/);
  assert.equal(queue.songs[0].name, "Second Track");
  assert.equal(queue.paused, false);

  assert.match(await run_music_action(source, "previous"), /First Track/);
  assert.equal(queue.songs[0].name, "First Track");

  await run_music_action(source, "loop", 1);
  await run_music_action(source, "loop", 1);
  assert.equal(queue.repeatMode, 1);
  const now_playing = await run_music_action(source, "now_playing");
  assert.match(now_playing.embeds[0].toJSON().fields.find(field => field.name === "Position").value, /00:05 \/ 03:00$/);
});

test("music requests cannot move an existing session and stale buttons cannot control it", async () => {
  const { source, queue, member } = create_music_fixture();
  await play_track(source, "First Track");
  await flush_tasks();

  const replies = [];
  const interaction = {
    ...source,
    customId: "music_pause",
    message: { id: "stale_panel" },
    isButton: () => true,
    isChatInputCommand: () => false,
    async deferReply(payload) { assert.equal(payload.flags, message_flags.Ephemeral); },
    async editReply(payload) { replies.push(payload); }
  };
  await on_interaction(interaction);
  assert.match(replies[0], /finished session/);
  assert.equal(queue.paused, false);

  const original_voice = member.voice;
  member.voice = { channelId: "other_voice", channel: { id: "other_voice", type: channel_type.GuildVoice } };
  interaction.message.id = "panel";
  await on_interaction(interaction);
  assert.match(replies[1], /Join my voice channel/);
  assert.match(await play_track(source, "Track from another room"), /Join my voice channel/);
  assert.equal(queue.paused, false);

  member.voice = original_voice;
  await on_interaction(interaction);
  assert.match(replies[2], /Paused/);
  assert.equal(queue.paused, true);
});

test("pending tracks run in arrival order after a failed load, with a fresh voice check for each requester",async ctx=>{
  ctx.mock.method(console,"warn",()=>{});
  const {source,member,voice_channel}=create_music_fixture();
  const calls=[];let finish,started;
  const loading=new Promise(resolve=>{started=resolve;}), gate=new Promise(resolve=>{finish=resolve;});
  const dt=source.client.distube, play=dt.play;
  dt.play=async(vc,track,options)=>{
    calls.push(track);
    if (track === "broken") {started();await gate;throw Object.assign(new Error(),{code:"NO_FORMAT"});}
    return play(vc,track,options);
  };
  const first=play_track(source,"broken");await loading;
  const next=play_track(source,"next track");
  const other={user:{id:"other"},voice:{channelId:voice_channel.id,channel:voice_channel}};source.guild.members.cache.set("other",other);
  const departed=play_track({...source,user:other.user,member:other},"departed");other.voice={channel:null,channelId:null};
  assert.equal(member.voice.channel,voice_channel);finish();
  const [bad,ok,left]=await Promise.all([first,next,departed]);
  assert.match(bad,/no playable audio/i);assert.match(ok,/Added next track/);assert.match(left,/voice channel/);
  assert.deepEqual(calls,["broken","next track"]);
});

test("stop during title lookup cancels current and waiting requests without starting playback",async()=>{
  const {source}=create_music_fixture();let begin;
  const started=new Promise(r=>{begin=r;});
  source.client.distube.plugins=[{searchPlayable:(_q,_o,signal)=>new Promise((_,reject)=>{
    signal.addEventListener("abort",()=>reject(signal.reason),{once:true});begin();
  })}];
  source.client.distube.play=()=>assert.fail("Stopped request restarted playback");
  const first=play_track(source,"current");await started;const second=play_track(source,"next");
  assert.match(await run_music_action(source,"stop"),/Stopped pending/);
  for(const reply of await Promise.all([first,second])) assert.match(reply,/stopped/);
});

test("the panel is edited in place, shows the station, and closes when stopped", async () => {
  const { source, leaves, panel_updates } = create_music_fixture();
  assert.match(await play_track(source, "Jazz Mix", "Midnight Jazz"), /Night Shift Radio/);
  await flush_tasks();

  const initial = panel_updates[0].payload;
  assert.equal(initial.embeds[0].toJSON().footer.text, "Night Shift Radio · Midnight Jazz");
  assert.equal(initial.components[0].toJSON().components.find(button => button.custom_id === "music_skip").disabled, true);
  assert.deepEqual(initial.components[1].toJSON().components.map(button => button.label), ["Queue", "Shuffle", "Repeat: Off", "Refresh"]);

  await play_track(source, "Second Track");
  await run_music_action(source, "pause");
  await flush_tasks();

  const updated = panel_updates.at(-1).payload;
  assert.match(updated.embeds[0].toJSON().title, /Paused/);
  assert.equal(updated.components[0].toJSON().components.find(button => button.custom_id === "music_pause").label, "Resume");
  assert.equal(panel_updates.filter(update => update.type === "send").length, 1);

  await run_music_action(source, "stop");
  await flush_tasks();
  assert.deepEqual(panel_updates.at(-1).payload.components, []);
  assert.deepEqual(leaves, [source.guild.id]);
});

test("queue pages use stable numbers for jump, and seek rejects live or out-of-range times", async () => {
  const { source, queue } = create_music_fixture();
  for (let index = 0; index <= 10; index++) await play_track(source, `Track ${index}`);

  const { embeds } = await run_music_action(source, "queue", 2);
  assert.match(embeds[0].toJSON().footer.text, /Page 2 of 2/);
  assert.match(embeds[0].toJSON().description, /\*\*9\.\*\* Track 9/);
  assert.match(await run_music_action(source, "jump", 11), /Pick an upcoming track number/);
  assert.match(await run_music_action(source, "jump", 9), /Track 9/);
  assert.equal(queue.songs[0].name, "Track 9");

  assert.match(await run_music_action(source, "seek", 180), /before 03:00/);
  assert.match(await run_music_action(source, "seek", 90), /01:30/);
  const position = (await run_music_action(source, "now_playing")).embeds[0].toJSON().fields[0].value;
  assert.equal(position, `${"▰".repeat(9)}${"▱".repeat(9)}\n01:30 / 03:00`);
  queue.songs[0].isLive = true;
  assert.match(await run_music_action(source, "seek", 0), /does not support seeking/);
});

test("the panel refreshes from voice state events, throttles manual updates, and removes listeners", async () => {
  const { source, queue, panel_updates } = create_music_fixture();
  const { audioPlayer: audio_player, connection } = queue.voice;
  audio_player.state = { status: "buffering" };
  await play_track(source, "First Track");
  await flush_tasks();
  assert.match(panel_updates[0].payload.embeds[0].toJSON().title, /Loading audio/);

  const previous_state = audio_player.state;
  audio_player.state = { status: "playing", missedFrames: 1 };
  audio_player.emit("stateChange", previous_state, audio_player.state);
  await flush_tasks();
  assert.match(panel_updates.at(-1).payload.embeds[0].toJSON().title, /Now playing/);
  assert.match(await request_music_refresh(queue, 5000), /updated/);
  assert.match(await request_music_refresh(queue, 6000), /few seconds/);
  const { embeds } = await run_music_action(source, "status");
  assert.equal(embeds[0].toJSON().fields.find(field => field.name === "Voice audio (UDP)").value, "42 ms");

  await run_music_action(source, "stop");
  assert.equal(audio_player.listenerCount("stateChange"), 0);
  assert.equal(connection.listenerCount("stateChange"), 0);
});

test("FFmpeg can seek registered recordings; URL-less audio streams normally and finished handles expire", async ctx => {
  const relay = create_audio_source(), song = { stream: {} }, data = Buffer.from("saved sample audio");
  ctx.after(() => relay.close());
  const format = {contentLength:data.length,mimeType:"audio/webm",url:"https://example.org/media"};
  const media = {format, read:({range}) => Readable.from([range ? data.subarray(range.start, range.end+1) : data])};
  const url = song.stream.url = await relay.register(song,media,65536,()=>{});
  const res = await fetch(url,{headers:{range:"bytes=2-6"}});
  assert.equal(res.status,206); assert.equal(await res.text(),"ved s");
  assert.equal((await fetch(url,{headers:{range:"bytes=1000-"}})).status,416);
  delete format.url;
  const streamed = await fetch(url,{headers:{range:"bytes=0-"}});
  assert.equal(streamed.status,200); assert.equal(await streamed.text(),data.toString());
  relay.release(song);
  assert.equal(song.stream.url,undefined); assert.equal((await fetch(url)).status,404);
});

test("a startup error emitted by DisTube returns one useful reply and an idle diagnostic", async ctx => {
  const { source, queue, panel_updates } = create_music_fixture();
  ctx.mock.method(console,"warn",()=>{});
  source.client.distube.play = async (_voice,_query,{metadata}) => {
    source.client.distube.emit(music_events.ERROR, Object.assign(new Error("provider refused"),{code:"BOT_CHECK"}),queue,{metadata});
  };
  const refused = await play_track(source,"A recording");
  assert.match(refused.content,/YouTube declined playback/);
  assert.match(refused.components[0].toJSON().components[1].url,/search_query=A\+recording/);
  assert.equal(panel_updates.length,0);
  const idle = await run_music_action(source,"status");
  assert.match(idle.embeds[0].toJSON().description,/YouTube is declining playback/);
  source.client.distube.emit(music_events.ERROR,new Error("separate failure"),queue,{metadata:{}});
  await flush_tasks(); assert.equal(panel_updates.length,1);
});

test("voice playback stops when the last human leaves", async () => {
  const { source, voice_channel, queue, leaves } = create_music_fixture();
  await play_track(source, "First Track");
  voice_channel.members.clear();
  await on_voice_state_update({ ...source, channel: voice_channel, channelId: voice_channel.id }, { channelId: null });

  assert.equal(queue.stopped, true);
  assert.deepEqual(leaves, [source.guild.id]);
});

test("queue pages recheck session identity and DJ controls do not block requests or party views", async () => {
  const {source,queue,member} = create_music_fixture();
  source.client.store = {get_settings:() => ({dj_role_id:"dj"})};
  member.roles = {cache:new Map()};
  for (let n=0;n<11;n++) await play_track(source,`Track ${n}`);
  const page = await run_music_action(source,"queue");
  const [,token] = page.components[0].toJSON().components[1].custom_id.split(":");
  assert.match((await run_music_action(source,"queue_page",{token,page:2})).embeds[0].data.description,/Track 10/);
  assert.match(await run_music_action(source,"queue_page",{token:"old",page:2}),/ended/);
  assert.match(await run_music_action(source,"queue_edit",{position:2,to:1}),/DJ role/);
  assert.match((await run_music_action(source,"party")).embeds[0].data.fields[0].value,/listener/);
  member.roles.cache.set("dj",true);
  await run_music_action(source,"queue_edit",{position:2,to:1});
  assert.deepEqual(queue.songs.slice(0,3).map(s=>s.name),["Track 0","Track 2","Track 1"]);
  await run_music_action(source,"queue_edit",{position:1});
  assert.equal(queue.songs[1].name,"Track 1");
  await run_music_action(source,"queue_edit",{position:0});
  assert.equal(queue.songs[0].name,"Track 0");
  await run_music_action(source,"cycle_loop");
  assert.equal(queue.repeatMode,1);
});

test("stopping a request during the final voice join also stops its late-created queue", async () => {
  const { source,queue } = create_music_fixture(), dt = source.client.distube;
  const play = dt.play;
  let start, finish;
  const entered = new Promise(resolve=>{start=resolve;});
  dt.play = async (...args) => {
    start();
    await new Promise(resolve=>{finish=resolve;});
    await play(...args);
  };
  const request = play_track(source,"Late track");
  await entered;
  assert.match(await run_music_action(source,"stop"),/Stopped pending/);
  finish();
  assert.match(await request,/stopped/);
  assert.equal(queue.stopped,true);
  assert.equal(dt.getQueue(),null);
});

test("a burst of connection events does not enqueue one Discord edit per transition", async () => {
  const {source,queue,panel_updates} = create_music_fixture();
  await play_track(source,"Track");
  await flush_tasks();
  const before = panel_updates.length;
  for (let n=0;n<40;n++) queue.voice.connection.emit("stateChange",{status:"connecting"},{status:"ready"});
  await flush_tasks();
  assert.equal(panel_updates.length-before,1);
});
