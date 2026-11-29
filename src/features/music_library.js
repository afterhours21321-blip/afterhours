const { PermissionFlagsBits: P } = require("discord.js");
const { text, integer, bool, page, card, send_card, private_flags, page_of, clean } = require("../services/command_tools");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");
const { normalize_music_query, play_track, get_queue_voice_id } = require("../services/music");
const { lookup_lyrics } = require("../services/lyrics");

const name_option = text("name", "Your playlist name", { required: true, max: 40 });
const link = text("url", "YouTube video URL (default: the current track)", { max: 300 });
const actions = {
  lyrics: ["Read available licensed lyrics for the currently playing track", page],
  favorite: [
    "Save the current track or a YouTube video to your favorites",
    link,
    bool("remove", "Remove instead of saving")
  ],
  favorites: ["Browse your private collection of favorite tracks", page],
  playlist_create: ["Create a personal playlist, optionally copying a shared set in this server", name_option, text("import_code","Share code supplied by the owner",{min:24,max:24})],
  playlist_rename: ["Rename a playlist and keep its tracks", name_option, text("new_name", "New playlist name", { required: true, max: 40 })],
  playlist_move: ["Move a playlist track to another numbered position", name_option,
    integer("from", "Track number", { required: true, min: 1, max: 25 }), integer("to", "New position", { required: true, min: 1, max: 25 })],
  playlist_add: ["Add the current track or a YouTube video to your playlist", name_option, link],
  playlist_play: ["Queue the tracks in one of your playlists, in order", name_option],
  playlists: ["List your playlists, show tracks, or manage a named playlist’s share code", text("name", "Playlist to open", { max: 40 }), page, bool("share","True allows copying by code; false revokes the code")],
  playlist_remove: [
    "Remove a track from your playlist",
    name_option,
    text("url", "YouTube video to remove", { required: true, max: 300 })
  ],
  playlist_delete: ["Delete one of your personal playlists", name_option]
};
function visible_song(i) {
  const queue = i.client.distube.getQueue(i.guildId);
  if (!queue?.songs.length || queue.stopped) return null;
  const voice = get_queue_voice_id(i.guild, queue);
  if (!(voice && i.member?.voice?.channelId === voice) && !queue.voice.channel?.permissionsFor(i.user)?.has(P.ViewChannel))
    return null;
  return queue.songs[0];
}
async function execute(i, action) {
  const s = i.client.store,
    t = get_translator(i),
    g = i.guildId,
    u = i.user.id,
    o = i.options;
  const say = (en, id) => reply_private(i, t(en, id));
  const name = o.getString("name")?.trim();
  if (action.startsWith("playlist_") && !name) return say("Enter a playlist name.", "Masukkan nama daftar putar.");
  const desk = t("Record shelf", "Rak rekaman");
  if (action === "playlists" && o.getBoolean("share") != null) {
    if (!name) return say("Choose one of your playlists by name.","Pilih salah satu daftar putarmu berdasarkan nama.");
    const share = s.share_playlist(g,u,name,o.getBoolean("share"));
    if (!share) return say("Playlist not found.","Daftar putar tidak ditemukan.");
    return share.share_code ? say(`Copy code: \`${share.share_code}\`. Give it to a member of this server for /music playlist_create import_code. They receive an independent copy.`, `Kode salin: \`${share.share_code}\`. Berikan kepada anggota server untuk /music playlist_create import_code. Salinannya terpisah.`) : say("Code revoked. Existing copies belong to their owners.","Kode dicabut. Salinan yang ada tetap milik pemiliknya.");
  }
  if (action === "lyrics") {
    const song = visible_song(i);
    if (song?.source === "discord") return say("There is no indexed lyric sheet for this upload.", "Tidak ada lembar lirik terindeks untuk unggahan ini.");
    if (!song)
      return say(
        "Play a track in a voice channel you can see first.",
        "Putar lagu di kanal suara yang dapat kamu lihat dulu."
      );
    await i.deferReply(private_flags);
    let result;
    try {
      result = await lookup_lyrics(song, process.env.jamendo_client_id);
    } catch {
      return say("The lyrics source is unavailable right now.", "Sumber lirik sedang tidak tersedia.");
    }
    if (!result)
      return say("No licensed lyrics are available for this recording.", "Tidak ada lirik berlisensi untuk rekaman ini.");
    const chunks = result.lyrics.match(/[\s\S]{1,1900}/gu) || [],
      part = Math.min(o.getInteger("page") || 1, chunks.length);
    const license = result.license_url ? `[${result.license}](${result.license_url})` : result.license;
    const embed = card(i, t("Lyric sheet", "Lembar lirik"), result.title.slice(0, 200), chunks[part - 1], "blue")
      .addFields({
        name: t("Words & source", "Penulis & sumber"),
        value: `[${clean(result.artist)}](${result.source})  ·  ${license}`
      })
      .setFooter({ text: `${part} / ${chunks.length}   ·   /music lyrics` });
    return send_card(i, embed, true);
  }
  if (action === "favorites" || action === "playlists") {
    const lists = action === "playlists" && !name;
    const all = action === "favorites" ? s.favorites(g, u) : lists ? s.playlists(g, u) : s.playlist_tracks(g, u, name);
    const result = page_of(all, o.getInteger("page"), 8);
    const lines = result.rows.map((r, index) => (lists ? `**${clean(r.name)}**  ·  ${r.size} ♪` : `${name ? `${result.offset + index + 1}. ` : ""}[${clean(r.title)}](${r.url})`));
    return send_card(
      i,
      card(
        i,
        desk,
        name || (lists ? t("Your playlists", "Daftar putarmu") : t("Your favorites", "Lagu favoritmu")),
        lines.join("\n\n") || t("Your shelf is empty.", "Rakmu masih kosong."),
        "blue"
      ).setFooter({ text: `${result.footer}   ·   ${desk}` }),
      true
    );
  }
  if (action === "playlist_rename") {
    const next = o.getString("new_name", true).trim();
    return s.rename_playlist(g, u, name, next) ? say(`Renamed to **${clean(next)}**.`, `Nama diubah menjadi **${clean(next)}**.`)
      : say("Check the playlist exists and choose an unused name.", "Pastikan daftar putar ada dan pilih nama yang belum dipakai.");
  }
  if (action === "playlist_move") return s.move_track(g, u, name, o.getInteger("from", true), o.getInteger("to", true))
    ? say("Track moved. See `/music playlists` for the new order.", "Lagu dipindah. Lihat urutannya di `/music playlists`.")
    : say("Choose two track numbers from this playlist.", "Pilih dua nomor lagu dari daftar putar ini.");
  if (action === "playlist_create" && o.getString("import_code")) return s.import_playlist(g,u,name,o.getString("import_code").trim())
    ? say(`Copied to **${clean(name)}**.`, `Disalin ke **${clean(name)}**.`)
    : say("Check the code, use a new playlist name and leave room on your shelf.","Periksa kode, pilih nama baru dan pastikan rak belum penuh.");
  if (action === "playlist_create")
    return s.create_playlist(g, u, name)
      ? say(
          `Created **${clean(name)}**. Add tracks with \`/music playlist_add\`.`,
          `Daftar **${clean(name)}** dibuat. Tambahkan lagu dengan \`/music playlist_add\`.`
        )
      : say("That name is taken or you have 20 playlists.", "Nama sudah dipakai atau kamu sudah memiliki 20 daftar putar.");
  if (action === "playlist_delete")
    return s.delete_playlist(g, u, name)
      ? say("Playlist deleted.", "Daftar putar dihapus.")
      : say("Playlist not found.", "Daftar putar tidak ditemukan.");
  if (action === "playlist_play") {
    const urls = s.playlist_tracks(g, u, name).map(r => r.url);
    if (!urls.length)
      return say(
        "This playlist has no tracks. Try `/music playlists`.",
        "Daftar putar ini kosong. Coba `/music playlists`."
      );
    await i.deferReply(private_flags);
    return i.editReply(await play_track(i, urls[0], undefined, { name, urls }));
  }
  const input = o.getString("url"),
    song = !input && visible_song(i);
  const url = normalize_music_query(input || song?.url || "");
  if (!url?.startsWith("https://www.youtube.com/watch?v="))
    return say(
      "Supply a YouTube video URL or play a track in an accessible room.",
      "Masukkan URL video YouTube atau putar lagu di kanal yang bisa kamu lihat."
    );
  const title = song?.name?.slice(0, 100) || `YouTube · ${url.slice(-11)}`;
  if (action === "favorite" && o.getBoolean("remove"))
    return s.remove_favorite(g, u, url)
      ? say("Favorite removed.", "Favorit dihapus.")
      : say("That track is not in your favorites.", "Lagu itu tidak ada di favoritmu.");
  if (action === "favorite")
    return s.save_favorite(g, u, url, title)
      ? say("Saved to `/music favorites`.", "Disimpan di `/music favorites`.")
      : say("Already saved, or your shelf is full (100).", "Sudah tersimpan atau rakmu penuh (100).");
  if (action === "playlist_remove")
    return s.remove_track(g, u, name, url)
      ? say("Track removed.", "Lagu dihapus.")
      : say("Track not in this playlist.", "Lagu tidak ada di daftar ini.");
  return s.add_track(g, u, name, url, title)
    ? say(`Added to **${clean(name)}**.`, `Ditambahkan ke **${clean(name)}**.`)
    : say(
        "Check the playlist name, duplicates and the 25-track limit.",
        "Periksa nama daftar putar, duplikat, dan batas 25 lagu."
      );
}
module.exports = { actions, execute };
