const { ChannelType: channel_type, MessageFlags: message_flags, PermissionFlagsBits: permissions } = require("discord.js");
const { formatDuration: format_duration } = require("distube");
const {
  get_loop_name,
  format_track,
  create_now_playing_embed,
  create_queue_embed,
  queue_navigation,
  queue_token,
  create_status_embed,
  is_current_panel,
  refresh_music_panel,
  request_music_refresh
} = require("./music_panel");
const { get_translator } = require("./i18n");
const { log_error } = require("./errors");
const health = require("./playback_health");
const { voice_occupants } = require("./guild_resources");
const { valid_upload, key_for } = require("./discord_audio");
const { watch_together } = require("./watch_together");
const { can_control, edit_upcoming, party_view } = require("./music_session");
const { spotify_reference, spotify_error } = require("./spotify_metadata");
const { spotify_queue_batch, spotify_batch_limit } = require("./spotify_resolver");

const requests = require("./music_requests");
const queue_limit = 250;
const stopping_queues = new WeakMap();
const youtube_hosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);
const music_errors = new Map([
  ["NO_RESULT", ["No playable results found on YouTube. Try another search or a video link.", "Tidak ada hasil YouTube yang dapat diputar. Coba pencarian atau tautan lain."]],
  ["NOT_SUPPORTED_URL", ["Use a YouTube video or playlist link.", "Gunakan tautan video atau daftar putar YouTube."]],
  ["UNAVAILABLE_VIDEO", ["That video is unavailable. Try a different track.", "Video itu tidak tersedia. Coba lagu lain."]],
  ["NON_NSFW", ["That track is age-restricted and can't be played from this channel.", "Lagu ini memiliki batasan usia dan tidak dapat diputar di kanal ini."]],
  ["EMPTY_PLAYLIST", ["There are no playable tracks in that playlist.", "Tidak ada lagu yang dapat diputar dalam daftar putar tersebut."]],
  ["FFMPEG_NOT_INSTALLED", ["FFmpeg is missing on the bot host. Let a moderator know.", "FFmpeg tidak tersedia di host bot. Beri tahu moderator."]],
  ["VOICE_FULL", ["That voice channel is full.", "Kanal suara tersebut penuh."]],
  ["VOICE_CONNECT_FAILED", ["I couldn't connect to voice. Try again in a moment.", "Saya tidak dapat terhubung ke kanal suara. Coba lagi sebentar."]],
  ["VOICE_MISSING_PERMS", ["I don't have permission to join that voice channel.", "Saya tidak memiliki izin untuk masuk ke kanal suara itu."]],
  ["NO_PREVIOUS", ["There isn't a previous track in this session yet.", "Belum ada lagu sebelumnya dalam sesi ini."]],
  ["NO_UP_NEXT", ["There isn't another track queued. Use `/music stop` to end the session.", "Tidak ada lagu berikutnya. Gunakan `/music stop` untuk mengakhiri sesi."]],
  ["PAUSED", ["Playback is already paused.", "Pemutaran sudah dijeda."]],
  ["RESUMED", ["Playback is already running.", "Pemutaran sudah berjalan."]]
]);

function normalize_music_query(query) {
  const cleaned = query.trim().replace(/^<([^<>]+)>$/, "$1");
  if (!cleaned || cleaned.length > 500) return null;
  const spotify = spotify_reference(cleaned);
  if (spotify) return spotify.url ?? null;

  let input = cleaned;
  if (/^(?:(?:www\.|m\.|music\.)?youtube\.com|youtu\.be)\//i.test(input)) input = `https://${input}`;
  if (input.startsWith("//")) input = `https:${input}`;

  const url = URL.parse(input);
  if (url?.protocol !== "https:" && url?.protocol !== "http:") {
    return /^(?:https?:|file:|[a-z][a-z\d+.-]*:\/\/)/i.test(input) ? null : cleaned;
  }
  if (!youtube_hosts.has(url.hostname) || url.username || url.password || url.port) return null;

  const [, route, path_id] = url.pathname.split("/");
  const video_id = url.hostname === "youtu.be" ? route
    : route === "watch" ? url.searchParams.get("v")
      : ["shorts", "live", "embed"].includes(route) ? path_id : null;

  if (video_id && /^[\w-]{11}$/.test(video_id)) return `https://www.youtube.com/watch?v=${video_id}`;

  const playlist_id = url.searchParams.get("list");
  if (["playlist", "watch"].includes(route) && playlist_id && /^(?!RD(?!CLAK5uy_))(?!UC[\w-]{22}$)[\w-]{12,64}$/.test(playlist_id)) {
    return `https://www.youtube.com/playlist?list=${playlist_id}`;
  }
  return null;
}

function get_member(source) {
  const user = source.user ?? source.author;
  return source.guild.members.cache.get(user.id) ?? source.member;
}

function get_queue_voice_id(guild, queue) {
  return guild.members.me?.voice?.channelId ?? queue?.voice?.channelId;
}

function leave_if_idle(distube, guild_id) {
  if (requests.has_requests(distube, guild_id) || distube.getQueue(guild_id)) return;

  try {
    distube.voices.leave(guild_id);
  } catch (error) {
    log_error("could not leave an idle voice channel", error);
  }
}

function stop_music_queue(queue) {
  if (queue.stopped) return Promise.resolve();

  if (!stopping_queues.has(queue)) {
    stopping_queues.set(queue, queue.stop().finally(() => stopping_queues.delete(queue)));
  }
  return stopping_queues.get(queue);
}

function explain_music_error(error, t, fallback) {
  const message = music_errors.get(error.code);
  if (message) return t(...message);

  log_error("music request failed", error);
  return fallback;
}

function spotify_reply(batch, added, t) {
  const missed = batch.skipped + batch.songs.length - added.length;
  const line = !added.length ? t("No new Spotify matches to queue.", "Tidak ada hasil Spotify baru untuk ditambahkan.")
    : added.length === 1 ? t(`🎵 Added ${format_track(added[0], t)} from Spotify.`, `🎵 ${format_track(added[0], t)} dari Spotify ditambahkan.`)
      : t(`🎵 Added **${added.length}** tracks from Spotify.`, `🎵 **${added.length}** lagu dari Spotify ditambahkan.`);
  const details = [];
  if (added.length && batch.sources.size) details.push(`${t("Matched on", "Dicocokkan di")} ${[...batch.sources].join(" / ")}.`);
  if (missed) details.push(t(`${missed} unmatched or unavailable.`, `${missed} tidak cocok atau tidak tersedia.`));
  if (batch.duplicates) details.push(t(`${batch.duplicates} duplicates skipped.`, `${batch.duplicates} duplikat dilewati.`));
  if (batch.omitted) details.push(t(`Checked the first ${spotify_batch_limit} entries; ${batch.omitted} more were not checked.`, `Memeriksa ${spotify_batch_limit} entri pertama; ${batch.omitted} entri tidak diperiksa.`));
  if (batch.interrupted === "SPOTIFY_MATCH_RATE_LIMIT") details.push(t("YouTube rate-limited the remaining searches.", "YouTube membatasi pencarian yang tersisa."));
  else if (batch.interrupted) details.push(t("The search ended early; these are the matches found so far.", "Pencarian berakhir lebih awal; ini hasil yang sudah ditemukan."));
  return details.length ? `${line}\n${details.join(" ")}` : line;
}

async function load_track(source, track_query, station, playlist, expected_voice, signal, upload, spotify) {
  const { client, guild, channel } = source;
  const t = get_translator(source);
  const distube = client.distube;
  const cancelled = t("This music request was stopped.", "Permintaan musik ini dihentikan.");
  if (signal.aborted) return cancelled;
  const member = get_member(source);
  const voice_channel = member?.voice?.channel;

  if (!voice_channel || voice_channel.type !== channel_type.GuildVoice) {
    return t("Join a voice channel (not a Stage channel) to play music.", "Masuk ke kanal suara (bukan Stage) untuk memutar musik.");
  }
  if (voice_channel.id !== expected_voice) return t("You left the original voice room before this request started.", "Kamu sudah keluar dari kanal suara awal sebelum permintaan ini diproses.");

  const guild_id = guild.id;
  const voice_id = get_queue_voice_id(guild, distube.getQueue(guild_id));
  if (voice_id && voice_id !== voice_channel.id) return t("Join my voice channel to add a track.", "Masuk ke kanal suara saya untuk menambahkan lagu.");
  if ((!voice_id && !voice_channel.joinable) || !voice_channel.speakable) {
    return t("I can't join or speak in that voice channel. Check my Connect and Speak permissions and whether the channel is full.",
      "Saya tidak dapat masuk atau berbicara di kanal itu. Periksa izin Hubungkan dan Bicara serta kapasitas kanal.");
  }

  const metadata = { station };
  const request = {};
  let batch;
  const failed_reply = (failure, id) => failure.kind === "provider" ? watch_together(t, batch?.songs[0]?.name ?? track_query, id) : t(...health.advice[failure.kind]);
  health.pending.set(metadata, request);
  try {
    const reader = distube.plugins?.find(plugin => plugin.searchPlayable);
    const channel_id = source.channelId ?? channel?.id;
    const saved = !upload && !playlist && !station && channel_id && !track_query.startsWith("https://") && client.store?.channel_audio?.(guild_id,channel_id,key_for(track_query));
    const options = { member, metadata };
    let input;
    if (spotify) {
      if (!distube.resolveSpotify) throw spotify_error("SPOTIFY_RESOLVE_FAILED", "Spotify resolver unavailable");
      batch = await distube.resolveSpotify(spotify, options, signal);
    } else if (upload || saved) {
      input = distube.plugins.find(p => p.upload_song).upload_song(source, saved?.title ?? track_query, upload, saved, options);
    } else if (playlist) {
      input = await distube.createCustomPlaylist(playlist.urls, { ...options, name: playlist.name, parallel: false });
    } else if (!reader) input = track_query;
    else if (track_query.startsWith("https://www.youtube.com/")) input = await reader.resolve(track_query, options, signal);
    else input = await reader.searchPlayable(track_query, options, signal);
    if (signal.aborted) return cancelled;
    if ((playlist || reader || spotify) && member.voice.channelId !== voice_channel.id) return t("You left the voice channel while the music loaded.","Kamu meninggalkan kanal suara saat musik dimuat.");
    const active_queue = distube.getQueue(guild_id);
    const active_voice = get_queue_voice_id(guild, active_queue);
    if (active_voice && active_voice !== voice_channel.id) return t("Join my voice channel to add a track.", "Masuk ke kanal suara saya untuk menambahkan lagu.");
    if (batch) {
      batch = spotify_queue_batch(spotify, batch, active_queue?.songs, options);
      input = batch.input;
      if (!input) return spotify_reply(batch, [], t);
    }
    if ((active_queue?.songs.length ?? 0) + (input?.songs?.length ?? 1) > queue_limit) return t(`This request would exceed the ${queue_limit}-track session limit. Try a smaller selection.`, `Permintaan ini melebihi batas ${queue_limit} lagu per sesi. Pilih lebih sedikit lagu.`);
    await distube.play(voice_channel, input, {
      textChannel: channel?.isSendable() ? channel : undefined,
      member,
      metadata
    });
    if (signal.aborted) {
      const late = distube.getQueue(guild_id);
      if (late?.songs.length && late.songs.every(song => song.metadata === metadata)) await stop_music_queue(late);
      return cancelled;
    }

    const queue = distube.getQueue(guild_id);
    if (!queue?.songs.length) return failed_reply(request.failure ?? health.remember(guild_id, {}),request.video_id);
    if (!voice_occupants(voice_channel)) {
      await stop_music_queue(queue);
      return t("The voice channel emptied before the track could start.", "Kanal suara sudah kosong sebelum lagu mulai diputar.");
    }

    const added = queue.songs.filter(song => song.metadata === metadata);
    if (!added.length && request.failure) return failed_reply(request.failure,request.video_id);
    if (!added.length) return t("I couldn't confirm that track was queued. Check `/music queue` or try another track.",
      "Saya tidak dapat memastikan lagu itu masuk antrean. Periksa `/music queue` atau coba lagu lain.");
    if (batch) return spotify_reply(batch, added, t);
    const track = format_track(added[0], t);
    if (station) return `📻 Night Shift Radio: **${station}** · ${track}`;
    return added.length === 1 ? t(`🎵 Added ${track}.`, `🎵 ${track} ditambahkan.`)
      : t(`🎵 Added ${added.length} tracks from the playlist.`, `🎵 ${added.length} lagu dari daftar putar ditambahkan.`);
  } catch (error) {
    if (signal.aborted) return cancelled;
    const failure = request.failure ?? health.remember(guild_id, error);
    if (failure.kind.startsWith("spotify_")) return t(...health.advice[failure.kind]);
    return explain_music_error(error, t, failed_reply(failure,error.video_id ?? request.video_id));
  } finally {
    health.pending.delete(metadata);
  }
}

async function play_track(source, query, station, playlist, upload) {
  const {guild, client} = source, t = get_translator(source);
  const spotify = !upload && !playlist ? spotify_reference(query) : null;
  if (spotify?.invalid) return t(...health.advice.spotify_invalid);
  const member = get_member(source), voice = member?.voice?.channel;
  if (!voice || voice.type !== channel_type.GuildVoice) return t("Join a voice channel (not a Stage channel) to play music.", "Masuk ke kanal suara (bukan Stage) untuk memutar musik.");
  const current = get_queue_voice_id(guild, client.distube.getQueue(guild.id));
  if (current && current !== voice.id) return t("Join my voice channel to add a track.", "Masuk ke kanal suara saya untuk menambahkan lagu.");
  if (upload && !valid_upload(upload)) return t(...health.advice.upload_invalid);
  const track_query = upload ? (String(query || "").trim() || upload.name.replace(/\.mp3$/i,"") || "MP3").slice(0,120) : spotify?.url ?? normalize_music_query(query);
  if (!track_query) return t("Enter a song title, a YouTube or Spotify link, or attach an MP3.", "Masukkan judul lagu, tautan YouTube atau Spotify, atau lampirkan MP3.");

  const key = JSON.stringify([voice.id, source.channelId ?? source.channel?.id, (source.user ?? source.author).id, station, upload?.id, playlist?.urls ??
    (track_query.startsWith("https://") ? track_query : track_query.toLowerCase().replace(/\s+/g," "))]);
  return requests.enqueue(client.distube, guild.id, voice.id, key,
    signal => load_track(source, track_query, station, playlist, voice.id, signal, upload, spotify),
    () => leave_if_idle(client.distube, guild.id)) ?? t("Five different requests are already waiting for this server.", "Sudah ada lima permintaan berbeda yang menunggu di server ini.");
}

async function play_interaction(interaction, query, station, upload) {
  await interaction.deferReply({ flags: message_flags.Ephemeral });
  return interaction.editReply(await play_track(interaction, query, station, undefined,upload));
}

async function run_music_action(source, action, value, panel_id) {
  const { client, guild } = source;
  const t = get_translator(source);
  const queue = client.distube.getQueue(guild.id);
  if (panel_id && (!queue || !is_current_panel(queue, panel_id))) {
    return t("That panel belongs to a finished session. Use `/music now_playing` to see the current track.",
      "Sesi untuk panel itu sudah selesai. Gunakan `/music now_playing` untuk melihat lagu saat ini.");
  }
  if (action === "queue_page") {
    if (!queue || queue_token(queue) !== value.token) return t("That session has ended. Open `/music queue` again.", "Sesi itu sudah berakhir. Buka `/music queue` lagi.");
    action = "queue";
  }
  if (action === "stop" && !queue?.songs.length && can_control(source, get_member(source)) && requests.cancel(client.distube,guild.id,voice => voice === get_member(source)?.voice?.channelId)) {
    return t("Stopped pending requests for your voice room.","Permintaan tertunda di kanal suaramu dihentikan.");
  }
  if (!queue?.songs.length || queue.stopped) return action === "status" ? health.status(client, guild.id, t)
    : t("Nothing is playing right now. Try `/play`.", "Tidak ada lagu yang diputar. Coba `/play`.");

  const member = get_member(source);
  const voice_id = get_queue_voice_id(guild, queue);
  const in_voice = voice_id && member?.voice?.channelId === voice_id;

  if (["queue", "now_playing", "status", "refresh_panel", "favorite"].includes(action)) {
    const user = source.user ?? source.author;
    if (!in_voice && !queue.voice.channel?.permissionsFor(user)?.has(permissions.ViewChannel)) {
      return t("Join my voice channel to see what's playing.", "Masuk ke kanal suara saya untuk melihat lagu yang diputar.");
    }

    if (action === "refresh_panel") return request_music_refresh(queue, Date.now(), t);
    if (action === "favorite") {
      const song = queue.songs[0], url = normalize_music_query(song.url ?? "");
      if (!url?.startsWith("https://www.youtube.com/watch?v=")) return t("No saveable track here.","Tidak ada lagu yang bisa disimpan.");
      return client.store.save_favorite(guild.id,user.id,url,(song.name || url).slice(0,100))
        ? t("Saved to `/music favorites`.","Disimpan di `/music favorites`.") : t("Already saved or your shelf is full.","Sudah tersimpan atau rak penuh.");
    }
    if (action === "queue") {
      const page = typeof value === "number" ? value : value?.page, owner = value?.mine ? user.id : null;
      return { embeds:[create_queue_embed(queue,page,client,owner)],components:queue_navigation(queue,page,t,owner) };
    }
    if (action === "status") {
      const embed = create_status_embed(queue, client);
      const last = health.recent_failure(guild.id);
      if (last) embed.addFields({ name: t("Recent playback failure", "Kegagalan pemutaran terbaru"), value: health.diagnostic_text(last, t) });
      return { embeds: [embed] };
    }
    return { embeds: [create_now_playing_embed(queue, client)] };
  }
  if (!in_voice) return t("Join my voice channel to control playback.", "Masuk ke kanal suara saya untuk mengontrol pemutaran.");
  if (action === "party") return party_view(source, queue, t);
  if (!can_control(source, member)) return t("Playback controls are reserved for the configured DJ role or server managers.", "Kontrol pemutaran hanya untuk peran DJ atau pengelola server.");

  try {
    if(action === "vote_skip") {
      if(client.store?.get_settings?.(guild.id)?.dj_role_id) return t("Skip voting is off in DJ mode. Ask a DJ to use /skip.","Voting nonaktif dalam mode DJ. Minta DJ menjalankan /skip.");
      return await require("./skip_vote").vote_skip(queue,(source.user ?? source.author).id,t);
    }
    if (["skip", "previous", "jump"].includes(action)) {
      let song;
      if (action === "jump") {
        if (!Number.isInteger(value) || value < 1 || value >= queue.songs.length) {
          return t("Pick an upcoming track number from `/music queue`.", "Pilih nomor lagu berikutnya dari `/music queue`.");
        }
        song = await queue.jump(value);
      } else if (action === "previous") {
        if (!queue.previousSongs.length) return t("There isn't a previous track in this session yet.", "Belum ada lagu sebelumnya dalam sesi ini.");
        song = await queue.previous();
      } else {
        song = await queue.skip();
      }
      if (queue.paused && !queue.stopped) await queue.resume();
      const track = format_track(song, t);
      return action === "previous" ? t(`⏮️ Back to ${track}.`, `⏮️ Kembali ke ${track}.`) : t(`⏭️ Skipped to ${track}.`, `⏭️ Melompat ke ${track}.`);
    }
    if (action === "stop") {
      requests.cancel(client.distube,guild.id,voice => voice === voice_id);
      for (const plugin of client.distube.plugins ?? []) plugin.cancel_loading?.(guild.id);
      await stop_music_queue(queue);
      return t("⏹️ Stopped playback and cleared the queue.", "⏹️ Pemutaran dihentikan dan antrean dikosongkan.");
    }

    const playback_action = action === "toggle_pause" ? (queue.paused ? "resume" : "pause") : action;
    let response;

    if (playback_action === "queue_edit") {
      response = edit_upcoming(queue, value, t);
      if (!response.changed) return response.text;
      response = response.text;
    } else if (playback_action === "pause") {
      await queue.pause();
      response = t("⏸️ Paused playback.", "⏸️ Pemutaran dijeda.");
    } else if (playback_action === "resume") {
      await queue.resume();
      response = t("▶️ Resumed playback.", "▶️ Pemutaran dilanjutkan.");
    } else if (playback_action === "shuffle") {
      if (queue.songs.length < 3) return t("Queue at least two upcoming tracks to shuffle them.", "Tambahkan minimal dua lagu berikutnya untuk mengacak urutannya.");
      await queue.shuffle();
      response = t("🔀 Shuffled the upcoming tracks.", "🔀 Urutan lagu berikutnya diacak.");
    } else if (playback_action === "volume") {
      queue.setVolume(value);
      response = t(`🔊 Volume set to **${queue.volume}%**.`, `🔊 Volume diatur ke **${queue.volume}%**.`);
    } else if (playback_action === "loop" || playback_action === "cycle_loop") {
      if (playback_action === "cycle_loop") value = (queue.repeatMode + 1) % 3;
      if (queue.repeatMode !== value) queue.setRepeatMode(value);
      response = `🔁 ${t("Loop", "Ulangi")}: **${get_loop_name(t, queue.repeatMode)}**.`;
    } else if (playback_action === "seek") {
      const song = queue.songs[0];
      if (song.isLive || !song.duration) return t("This stream does not support seeking.", "Posisi pemutaran siaran ini tidak dapat diubah.");
      if (!Number.isInteger(value) || value < 0 || value >= song.duration) {
        return t(`Choose a time from 0 seconds to just before ${song.formattedDuration}.`, `Pilih posisi dari 0 detik hingga sebelum ${song.formattedDuration}.`);
      }
      await queue.seek(value);
      if (queue.songs[0] !== song) return t("The track ended or failed while seeking.", "Lagu berakhir atau gagal saat mengubah posisi.");
      response = t(`⏩ Moved to **${format_duration(value)}**.`, `⏩ Melompat ke **${format_duration(value)}**.`);
    } else {
      return t("Unknown music control.", "Kontrol musik tidak dikenal.");
    }

    void refresh_music_panel(queue);
    return response;
  } catch (error) {
    return explain_music_error(error, t, t("I couldn't change playback. Try again in a moment.", "Saya tidak dapat mengubah pemutaran. Coba lagi sebentar."));
  }
}

async function execute_music_interaction(interaction, action, value, panel_id) {
  await interaction.deferReply({ flags: message_flags.Ephemeral });
  return interaction.editReply(await run_music_action(interaction, action, value, panel_id));
}

module.exports = {
  normalize_music_query,
  get_queue_voice_id,
  leave_if_idle,
  stop_music_queue,
  play_track,
  play_interaction,
  run_music_action,
  execute_music_interaction
};
