const {
  ActionRowBuilder: action_row_builder,
  ButtonBuilder: button_builder,
  ButtonStyle: button_style,
  escapeMarkdown: escape_markdown
} = require("discord.js");
const { create_progress_bar, create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");
const { log_error } = require("./errors");
const { formatDuration } = require("distube");
const { match_source } = require("./spotify_resolver");

const loop_names = ["Off", "Track", "Queue"];
const localized_loop_names = ["Mati", "Lagu", "Antrean"];
const panel_states = new WeakMap();
const { randomUUID } = require("node:crypto");
const tokens = new WeakMap();
const page_size = 8;
const manual_refresh_interval = 5_000;

function get_track_url(song) {
  const url = URL.parse(song.url ?? "");
  return url?.protocol === "https:" && url.href.length <= 100 ? url.href : null;
}

function get_loop_name(t, mode) {
  return t(loop_names[mode], localized_loop_names[mode]);
}

function get_panel_translator(queue, client = queue.textChannel?.client) {
  return get_translator({ client, guildId: queue.id });
}

function format_track(song, t = english => english) {
  const name = escape_markdown((song.name || t("Unknown track", "Lagu tidak dikenal")).slice(0, 120));
  const url = get_track_url(song);
  return url ? `[${name}](<${url}>)` : name;
}

function get_playback_state(queue, t) {
  const connection = queue.voice.connection?.state?.status;
  const player = queue.voice.audioPlayer?.state?.status;
  if (queue.paused) return { title: t("⏸️ Paused", "⏸️ Dijeda"), tone: "gold" };
  if ((connection && connection !== "ready") || player === "autopaused") return { title: t("📡 Waiting for voice", "📡 Menunggu kanal suara"), tone: "gold" };
  if (["buffering", "idle"].includes(player)) return { title: t("⏳ Loading audio", "⏳ Memuat audio"), tone: "blue" };
  return { title: t("🎧 Now playing", "🎧 Sedang diputar"), tone: "violet" };
}

function create_now_playing_embed(queue, client = queue.textChannel?.client) {
  const [song, up_next] = queue.songs;
  const t = get_panel_translator(queue, client);
  const { title, tone } = get_playback_state(queue, t);
  const duration = song.formattedDuration ?? t("Unknown", "Tidak diketahui");
  const position = song.isLive ? t("🔴 Live stream", "🔴 Siaran langsung") : `${queue.formattedCurrentTime} / ${duration}`;
  const timeline = song.duration > 0 ? `${create_progress_bar(queue.currentTime, song.duration, 18)}\n` : "";
  const artist = escape_markdown((song.uploader?.name || t("Unknown artist", "Artis tidak dikenal")).slice(0, 120));
  const footer = song.metadata?.station ? `Night Shift Radio · ${song.metadata.station}`
    : t("Night Shift Player · Refresh to update position", "Pemutar Night Shift · Perbarui untuk melihat posisi");
  const embed = create_themed_embed(client, t("Night Shift Player", "Pemutar Night Shift"), tone)
    .setTitle(title)
    .setDescription(`**${format_track(song, t)}**\n${artist}  ·  ${song.source === "discord" ? "Discord MP3" : match_source(song) ? `Spotify → ${match_source(song)}` : "YouTube"}  ·  ${song.isLive ? "LIVE" : duration}`)
    .addFields(
      { name: t("Position", "Posisi"), value: `${timeline}${position}` },
      { name: t("Requested by", "Diminta oleh"), value: song.user ? `<@${song.user.id}>` : t("Unknown", "Tidak diketahui"), inline: true },
      { name: t("Mix", "Setelan"), value: `🔊 ${queue.volume}%  ·  ↻ ${get_loop_name(t, queue.repeatMode)}`, inline: true },
      { name: t("Voice", "Kanal suara"), value: queue.voice.channelId ? `<#${queue.voice.channelId}>` : t("Not connected", "Tidak terhubung"), inline: true },
      { name: t(`Up next · ${queue.songs.length - 1} queued`, `Berikutnya · ${queue.songs.length - 1} dalam antrean`),
        value: up_next ? format_track(up_next, t) : t("Nothing queued", "Tidak ada antrean") }
    )
    .setFooter({ text: footer })
    .setTimestamp();

  const artwork = URL.parse(song.thumbnail ?? "");
  const banner = URL.parse(client?.store?.get_settings?.(queue.id)?.banner_url ?? "");
  if (banner?.protocol === "https:") {
    embed.setImage(banner.href);
    if (artwork?.protocol === "https:" && artwork.href !== banner.href) embed.setThumbnail(artwork.href);
  } else if (artwork?.protocol === "https:") {
    embed.setImage(artwork.href);
  }

  return embed;
}

function upcoming_tracks(queue,user) {
  return queue.songs.slice(1).map((song,n)=>({song,position:n+1})).filter(entry=>!user || entry.song.user?.id === user);
}

function create_queue_embed(queue, requested_page, client = queue.textChannel?.client, user) {
  const t = get_panel_translator(queue, client);
  const entries = upcoming_tracks(queue,user), count = entries.length;
  const pages = Math.max(1, Math.ceil(count / page_size));
  const page = Math.max(1, Math.min(pages, requested_page ?? 1));
  const start = (page - 1) * page_size;
  const seconds = entries.reduce((total, {song}) => total + (Number.isFinite(song.duration) && !song.isLive ? song.duration : 0), 0);
  const upcoming = entries.slice(start, start + page_size).map(({song, position}) => {
    return `**${position}.** ${format_track(song, t)} · ${song.formattedDuration ?? t("Unknown", "Tidak diketahui")}${song.user?.id ? ` · <@${song.user.id}>` : ""}`;
  });

  const status = queue.paused ? t("Paused", "Dijeda") : t("Now playing", "Sedang diputar");
  return create_themed_embed(client, t("Music", "Musik"), "blue")
    .setTitle(user ? t("Your upcoming tracks","Lagu berikutnya darimu") : t("Up next", "Berikutnya"))
    .setDescription(`**${status}:** ${format_track(queue.songs[0], t)}\n\n${upcoming.join("\n") || t("Nothing queued", "Tidak ada antrean")}`)
    .setFooter({ text: t(`Page ${page} of ${pages} · ${count} upcoming · ${formatDuration(seconds)} known duration`,
      `Halaman ${page} dari ${pages} · ${count} lagu berikutnya · ${formatDuration(seconds)} durasi diketahui`) });
}

function queue_token(queue) {
  if (!tokens.has(queue)) tokens.set(queue, randomUUID());
  return tokens.get(queue);
}

function queue_navigation(queue, requested, t,user) {
  const pages = Math.max(1, Math.ceil(upcoming_tracks(queue,user).length / page_size));
  if (pages === 1) return [];
  const n = Math.min(pages, Math.max(1, requested ?? 1));
  const button = (page, label) => new button_builder().setStyle(button_style.Secondary).setLabel(label)
    .setCustomId(`musicpage:${queue_token(queue)}:${page}${user ? ":mine" : ""}`).setDisabled(page < 1 || page > pages);
  return [new action_row_builder().addComponents(button(n - 1,t("Previous page","Halaman sebelumnya")),button(n + 1,t("Next page","Halaman berikutnya")))];
}

function create_panel_rows(queue) {
  const t = get_panel_translator(queue);
  const controls = new action_row_builder().addComponents(
    new button_builder().setCustomId("music_prev").setLabel(t("Previous", "Sebelumnya")).setEmoji("⏮️").setStyle(button_style.Secondary)
      .setDisabled(!queue.previousSongs.length),
    new button_builder().setCustomId("music_pause").setLabel(queue.paused ? t("Resume", "Lanjutkan") : t("Pause", "Jeda"))
      .setEmoji(queue.paused ? "▶️" : "⏸️").setStyle(button_style.Primary),
    new button_builder().setCustomId("music_skip").setLabel(t("Next", "Berikutnya")).setEmoji("⏭️").setStyle(button_style.Secondary)
      .setDisabled(queue.songs.length < 2),
    new button_builder().setCustomId("music_stop").setLabel(t("Stop", "Berhenti")).setEmoji("⏹️").setStyle(button_style.Danger)
  );
  const tools = new action_row_builder().addComponents(
    new button_builder().setCustomId("music_queue").setLabel(t("Queue", "Antrean")).setEmoji("🎶").setStyle(button_style.Secondary),
    new button_builder().setCustomId("music_shuffle").setLabel(t("Shuffle", "Acak")).setDisabled(queue.songs.length < 3).setStyle(button_style.Secondary),
    new button_builder().setCustomId("music_loop").setLabel(`${t("Repeat", "Ulangi")}: ${get_loop_name(t, queue.repeatMode)}`).setStyle(button_style.Secondary),
    new button_builder().setCustomId("music_refresh").setLabel(t("Refresh", "Perbarui")).setEmoji("🔄").setStyle(button_style.Secondary)
  );
  const url = get_track_url(queue.songs[0]);
  if (url) {
    tools.addComponents(new button_builder().setCustomId("music_favorite").setStyle(button_style.Secondary).setLabel(t("Favorite","Favorit")).setEmoji("💜"));
    controls.addComponents(new button_builder().setStyle(button_style.Link).setLabel(t("Open on YouTube", "Buka di YouTube")).setURL(url));
  }

  return [controls, tools];
}

function create_status_embed(queue, client = queue.textChannel?.client) {
  const t = get_panel_translator(queue, client);
  const { title, tone } = get_playback_state(queue, t);
  const voice_connection = queue.voice.connection;
  const player_state = queue.voice.audioPlayer?.state;
  const latency = voice_connection?.ping;
  const format_ping = ping => Number.isFinite(ping) && ping >= 0 ? `${Math.round(ping)} ms` : t("Not measured", "Belum diukur");
  const source = queue.songs[0].isLive ? t("Live stream", "Siaran langsung") : t("On-demand track", "Rekaman");

  return create_themed_embed(client, t("Playback diagnostics", "Diagnostik pemutaran"), tone)
    .setTitle(title)
    .setDescription(t(`**Source:** ${queue.songs[0].source === "discord" ? "Discord MP3" : "YouTube"} · ${source}\nThe pings below measure Discord voice.`,
      `**Sumber:** ${queue.songs[0].source === "discord" ? "Discord MP3" : "YouTube"} · ${source}\nPing di bawah mengukur koneksi suara Discord.`))
    .addFields(
      { name: t("Voice connection", "Koneksi suara"), value: voice_connection?.state?.status ?? "—", inline: true },
      { name: t("Audio player", "Pemutar audio"), value: player_state?.status ?? "—", inline: true },
      { name: t("Consecutive missing audio frames", "Frame audio berturut-turut yang hilang"), value: String(player_state?.missedFrames ?? "—"), inline: true },
      { name: t("Voice audio (UDP)", "Audio suara (UDP)"), value: format_ping(latency?.udp), inline: true },
      { name: t("Voice signaling (WS)", "Sinyal suara (WS)"), value: format_ping(latency?.ws), inline: true }
    )
    .setTimestamp();
}

function is_current_panel(queue, message_id) {
  return panel_states.get(queue)?.message?.id === message_id;
}

function refresh_music_panel(queue) {
  let panel = panel_states.get(queue);
  if (!panel) {
    panel = { message: null, task: Promise.resolve(), last_manual_at: -Infinity };
    panel_states.set(queue, panel);
  }

  if (panel.scheduled) return panel.task;
  panel.scheduled = true;
  panel.task = panel.task.then(async () => {
    panel.scheduled = false;
    if (queue.stopped || !queue.songs.length) {
      if (!panel.message) return false;

      const message = panel.message;
      panel.message = null;
      const t = get_panel_translator(queue);
      const ended = create_themed_embed(queue.textChannel?.client,"Night Shift","blue").setTitle(t("Off air", "Siaran selesai"))
        .setDescription(t("The queue has ended. Start the next set with `/play`.","Antrean berakhir. Mulai sesi berikutnya dengan `/play`."));
      await message.edit({ embeds: [ended], components: [] });
      return false;
    }

    const payload = { embeds: [create_now_playing_embed(queue)], components: create_panel_rows(queue) };
    if (panel.message) {
      try {
        await panel.message.edit(payload);
        return true;
      } catch (error) {
        if (error.code !== 10008) throw error;
        panel.message = null;
      }
    }

    if (queue.textChannel?.isSendable()) panel.message = await queue.textChannel.send(payload);
    return Boolean(panel.message);
  }).catch(error => {
    if (error.code !== 10008) log_error("could not update music panel", error);
    return false;
  });

  return panel.task;
}

async function request_music_refresh(queue, now = Date.now(), t = get_panel_translator(queue)) {
  const panel = panel_states.get(queue);
  if (!panel?.message) return t("That panel is no longer available.", "Panel itu sudah tidak tersedia.");
  if (now - panel.last_manual_at < manual_refresh_interval) return t("Give the panel a few seconds before refreshing again.", "Tunggu beberapa detik sebelum memperbarui panel lagi.");

  panel.last_manual_at = now;
  return await refresh_music_panel(queue) ? t("Now Playing panel updated.", "Panel Sedang Diputar diperbarui.")
    : t("The panel couldn't be updated.", "Panel tidak dapat diperbarui.");
}

module.exports = {
  get_loop_name, format_track, create_now_playing_embed, create_queue_embed, create_status_embed,
  is_current_panel, refresh_music_panel, request_music_refresh, queue_token, queue_navigation
};
