const { PermissionFlagsBits: P } = require("discord.js");
const { create_themed_embed } = require("./theme");
const { format_track } = require("./music_panel");

function can_control(source, member) {
  const dj = source.client.store?.get_settings?.(source.guild.id)?.dj_role_id;
  return !dj || member?.roles?.cache.has(dj) || member?.permissions?.has(P.ManageGuild);
}

function edit_upcoming(queue, { position, to }, t) {
  const valid = n => Number.isInteger(n) && n > 0 && n < queue.songs.length;
  if (!valid(position) || (to != null && !valid(to)))
    return {
      changed: false,
      text: t("Choose upcoming track numbers from `/music queue`.", "Pilih nomor lagu dari `/music queue`.")
    };
  const [song] = queue.songs.splice(position, 1);
  const track = format_track(song, t);
  if (to == null)
    return { changed: true, text: t(`Removed ${track} from the queue.`, `${track} dihapus dari antrean.`) };
  queue.songs.splice(to, 0, song);
  return { changed: true, text: t(`Moved ${track} to #${to}.`, `${track} dipindah ke #${to}.`) };
}

function party_view(source, queue, t) {
  const room = queue.voice.channel;
  const listeners = [...(room?.members.values() ?? [])].filter(member => !member.user.bot);
  const names = listeners.slice(0, 12).map(member => `<@${member.user.id}>`);
  if (listeners.length > 12) names.push(`+${listeners.length - 12}`);
  const embed = create_themed_embed(source.client, t("Listening party", "Pesta musik"), "mint")
    .setTitle(t("In the listening room", "Di ruang musik"))
    .setDescription(`<#${room?.id ?? queue.voice.channelId}> · ${format_track(queue.songs[0], t)}`)
    .addFields(
      { name: t("Listeners here", "Pendengar di sini"), value: names.join(" · ") || "—" },
      { name: t("Shared queue", "Antrean bersama"), value: `${queue.songs.length - 1} · /music queue` }
    );
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

module.exports = { can_control, edit_upcoming, party_view };
