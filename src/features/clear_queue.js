const { confirm_action } = require("../services/confirmation");
const { get_queue_voice_id } = require("../services/music");
const { refresh_music_panel } = require("../services/music_panel");
const { can_control } = require("../services/music_session");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");

function authorized(i, queue) {
  const member = i.guild.members.cache.get(i.user.id) ?? i.member;
  return (
    queue &&
    !queue.stopped &&
    member?.voice?.channelId &&
    member.voice.channelId === get_queue_voice_id(i.guild, queue) &&
    can_control(i, member)
  );
}

function review_clear(i) {
  const queue = i.client.distube.getQueue(i.guildId),
    t = get_translator(i);
  if (i.options.getInteger("position") != null || i.options.getInteger("to") != null)
    return reply_private(i, t("Use clear on its own, without track positions.", "Gunakan clear tanpa nomor lagu."));
  if (!authorized(i, queue))
    return reply_private(
      i,
      t("Join the active room with playback control access.", "Masuk ke kanal aktif dengan izin kontrol pemutaran.")
    );
  const tracks = queue.songs.slice();
  if (tracks.length < 2)
    return reply_private(i, t("There are no upcoming tracks to clear.", "Tidak ada lagu berikutnya untuk dihapus."));
  return confirm_action(
    i,
    t("Clear upcoming tracks?", "Hapus antrean berikutnya?"),
    t(
      `Remove **${tracks.length - 1}** upcoming tracks. The current track continues.`,
      `Hapus **${tracks.length - 1}** lagu berikutnya. Lagu saat ini tetap diputar.`
    ),
    t("Clear queue", "Kosongkan antrean"),
    click => {
      const active = click.client.distube.getQueue(click.guildId);
      if (
        active !== queue ||
        !authorized(click, active) ||
        active.songs.length !== tracks.length ||
        tracks.some((s, n) => active.songs[n] !== s)
      )
        return t(
          "The queue or your access changed. Review the queue again.",
          "Antrean atau aksesmu berubah. Tinjau antrean lagi."
        );
      active.songs.splice(1);
      void refresh_music_panel(active);
      return t("Upcoming tracks cleared. Playback continues.", "Antrean berikutnya dikosongkan. Pemutaran berlanjut.");
    }
  );
}

module.exports = { review_clear };
