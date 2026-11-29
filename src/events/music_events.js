const { Events: music_events } = require("distube");
const { refresh_music_panel } = require("../services/music_panel");
const { leave_if_idle } = require("../services/music");
const { get_translator } = require("../services/i18n");
const { log_error } = require("../services/errors");
const health = require("../services/playback_health");
const {watch_together}=require("../services/watch_together");

function register_music_events(distube) {
  const voice_hooks = new WeakMap();
  const public_notices = new WeakMap();

  distube.on(music_events.INIT_QUEUE, queue => {
    voice_hooks.get(queue)?.();
    const { audioPlayer: audio_player, connection } = queue.voice;
    const refresh_if_active = () => {
      if (!queue.stopped && queue.songs.length) void refresh_music_panel(queue);
    };
    const on_player_state = (before, after) => {
      if (before.status === after.status) return;
      if (after.status === "autopaused" || (after.status === "playing" && ["buffering", "autopaused"].includes(before.status))) {
        refresh_if_active();
      }
    };
    const on_voice_state = (before, after) => {
      if (before.status !== after.status) refresh_if_active();
    };
    audio_player?.on("stateChange", on_player_state);
    connection?.on("stateChange", on_voice_state);
    voice_hooks.set(queue, () => {
      audio_player?.off("stateChange", on_player_state);
      connection?.off("stateChange", on_voice_state);
    });
  });

  distube.on(music_events.PLAY_SONG, queue => {
    require("../services/skip_vote").reset_vote(queue);
    if (queue.previousSongs.length > 100) queue.previousSongs.splice(0, queue.previousSongs.length - 100);
    const song = queue.songs[0];
    if (song?.source === "youtube" && song.user?.id) {
      try { distube.client?.store?.track_started(queue.id,song.user.id,song.id,song.name); }
      catch (error) { log_error("music history", error); }
    }
    for (const plugin of distube.plugins ?? []) plugin.source?.release_guild?.(queue.id, queue.songs[0]);
    return refresh_music_panel(queue);
  });
  distube.on(music_events.ADD_SONG, refresh_music_panel);
  distube.on(music_events.ADD_LIST, refresh_music_panel);
  distube.on(music_events.FINISH_SONG, (_queue, song) => song?.plugin?.source?.release?.(song));

  distube.on(music_events.DELETE_QUEUE, queue => {
    for (const plugin of distube.plugins ?? []) {
      plugin.cancel_loading?.(queue.id);
      plugin.source?.release_guild?.(queue.id);
    }
    voice_hooks.get(queue)?.();
    voice_hooks.delete(queue);
    void refresh_music_panel(queue);
    queueMicrotask(() => leave_if_idle(distube, queue.id));
  });

  distube.on(music_events.ERROR, async (error, queue, song) => {
    if (!queue) return log_error("distube playback", error);
    if (queue.stopped && error.code === "QUEUE_STOPPED") return;
    const { failure, handled, underlying } = health.event_failure(queue, song, error);
    song?.plugin?.source?.release?.(song);
    log_error(`distube playback [${failure.kind}]`, underlying);
    if (handled || !queue.textChannel?.isSendable() || Date.now()-(public_notices.get(queue) ?? 0) < 15000) return;
    public_notices.set(queue, Date.now());

    try {
      const t = get_translator(queue.textChannel);
      await queue.textChannel.send(failure.kind === "provider" ? watch_together(t,song?.name,song?.id) : `${t(...health.advice[failure.kind])}  ·  \`/music status\``);
    } catch (send_error) {
      log_error("could not send playback error", send_error);
    }
  });
}
module.exports = { register_music_events };
