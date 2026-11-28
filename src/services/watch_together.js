const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { parseVideoId } = require("@distube/ytdl-core");

function watch_together(t, query, candidate) {
  const id =
    (/^[\w-]{11}$/.test(candidate ?? "") && candidate) || (/^https?:\/\//i.test(query ?? "") && parseVideoId(query));
  const video = id
    ? `https://www.youtube.com/watch?v=${id}`
    : `https://www.youtube.com/results?${new URLSearchParams({ search_query: String(query || "").slice(0, 100) })}`;
  return {
    content:
      t(
        "YouTube declined playback from the bot host. No bot audio was queued. Open Watch Together in your voice channel and add the video there, or attach an MP3 to `play` for bot audio.",
        "YouTube menolak pemutaran dari host bot. Tidak ada audio yang ditambahkan. Buka Watch Together di kanal suara dan tambahkan video di sana, atau lampirkan MP3 ke perintah `play` agar bot memutarnya."
      ) + (id ? `\n\`${video}\`` : ""),
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel("Watch Together")
          .setURL("https://discord.com/activities/880218394199220334"),
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel(id ? t("Open video", "Buka video") : t("Find video", "Cari video"))
          .setURL(video)
      )
    ],
    allowedMentions: { parse: [], repliedUser: false }
  };
}
module.exports = { watch_together };
