const { Events: music_events } = require("distube");
const { refresh_music_panel } = require("../services/music_panel");
const { leave_if_idle } = require("../services/music");
const { get_translator } = require("../services/i18n");
const { log_error } = require("../services/errors");

function register_music_events(distube) {
  const voice_hooks = new WeakMap();

  distube.on(music_events.INIT_QUEUE, queue => {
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

  distube.on(music_events.PLAY_SONG, refresh_music_panel);
  distube.on(music_events.ADD_SONG, refresh_music_panel);
  distube.on(music_events.ADD_LIST, refresh_music_panel);

  distube.on(music_events.DELETE_QUEUE, queue => {
    voice_hooks.get(queue)?.();
    voice_hooks.delete(queue);
    void refresh_music_panel(queue);
    queueMicrotask(() => leave_if_idle(distube, queue.id));
  });

  distube.on(music_events.ERROR, async (error, queue) => {
    log_error("distube playback", error);
    if (!queue?.textChannel?.isSendable()) return;

    try {
      const t = get_translator(queue.textChannel);
      await queue.textChannel.send(t("I couldn't keep that YouTube stream running. Try a different track, or check `/music status` if the queue is still playing.",
        "Siaran YouTube terputus. Coba lagu lain, atau periksa `/music status` jika antrean masih berjalan."));
    } catch (send_error) {
      log_error("could not send playback error", send_error);
    }
  });
}

module.exports = { register_music_events };
