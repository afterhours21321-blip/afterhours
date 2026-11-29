const { ActionRowBuilder: action_row_builder, StringSelectMenuBuilder: select_menu_builder } = require("discord.js");
const { create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");
const { directory_view } = require("./command_directory");

const help_menu_id = "afterhours_help";
function create_topics(t) {
  return {
    directory: { label: t("Command directory", "Direktori perintah"), title: t("Browse every action", "Lihat semua tindakan"), emoji: "📖" },
    start: {
      label: t("Start here", "Mulai di sini"), emoji: "🌙", tone: "violet", title: t("Stay a little longer", "Santai lebih lama"),
      description: t("Welcome to the night shift. Pick a desk below, or start with one of these.","Selamat datang di Afterhours. Pilih bagian di bawah atau mulai dari sini."),
      fields: [
        { name: t("01   /   Listen", "01   /   Musik"), value:"`/play`\n`/favorites`",inline:true },
        { name: t("02   /   Gather", "02   /   Berkumpul"), value:"`/events`\n`/lounge room`",inline:true },
        { name: t("03   /   Play", "03   /   Bermain"), value:"`/trivia`\n`/wordchain`",inline:true }
      ]
    },
    music: {
      label: t("Music", "Musik"), emoji: "🎧", tone: "blue", title: t("Take the aux", "Pilih musiknya"),
      description: t("Join voice and use `/play` with a title, YouTube or Spotify link, or an MP3 attachment. Spotify imports public tracks, albums and playlists via YouTube Music.",
        "Masuk ke kanal suara lalu gunakan `/play` dengan judul, tautan YouTube atau Spotify, atau lampiran MP3. Spotify mengimpor lagu, album, dan playlist publik lewat YouTube Music."),
      fields: [
        { name: t("Find your place", "Atur antrean"), value: t("`/music queue` shows upcoming tracks. `/music jump` picks a queue position, and `/music seek` moves within the current track.",
          "`/music queue` menampilkan antrean. `/music jump` memilih urutan lagu, dan `/music seek` mengubah posisi pemutaran.") },
        { name: t("Playback controls", "Kontrol pemutaran"), value: "`/skip`, `/music previous`, `/music pause`, `/music resume`, `/music loop`, `/music shuffle`, `/music volume`, `/music stop`" },
        { name: t("Playback hiccups?", "Audio tersendat?"), value: t("Use `/music status` to see the voice connection and player state.", "Gunakan `/music status` untuk melihat status koneksi suara dan pemutar.") }
      ]
    },
    community: {
      label: t("Community", "Komunitas"), emoji: "💬", tone: "mint", title: t("Make yourself at home", "Selamat bersantai"),
      description: t("Pick interests with `/roles`, start a `/poll`, or use `/suggest` when you have an idea for the server.",
        "Pilih peran dengan `/roles`, buat jajak pendapat dengan `/poll`, atau sampaikan ide melalui `/suggest`."),
      fields: [
        { name: t("Hang out or ask for help", "Bersantai atau minta bantuan"), value: t("`/lounge room` shows your room or where to create one. `/ticket open` opens a private support ticket.",
          "`/lounge room` menunjukkan kanalmu atau tempat membuatnya. `/ticket open` membuka tiket bantuan privat.") },
        { name: t("For server staff", "Untuk staf server"), value: t("Use `/settings server_layout` to connect the guide, music, voice and ticket desk. `/settings update_channel` selects where release notes appear.",
          "Gunakan `/settings server_layout` untuk menata panduan, musik, suara, dan tiket. `/settings update_channel` memilih kanal catatan rilis.") }
      ]
    },
    social: {
      label: t("Levels & social", "Level & sosial"), emoji: "✨", tone: "gold", title: t("Get to know the room", "Kenali anggota lain"),
      description: t("Earn chat XP at this server’s configured rate. Give someone a reputation point with `/rep`.",
        "Dapatkan XP obrolan sesuai pengaturan server. Berikan poin reputasi dengan `/rep`."),
      fields: [
        { name: t("Your place here", "Peringkatmu"), value: "`/rank`, `/leaderboard xp`, `/leaderboard rep`, `/profile view`, `/profile customization`" },
        { name: t("Say something nice", "Berikan apresiasi"), value: t("`/compliment` sends appreciation. `/avatar` shows a member's profile picture.",
          "`/compliment` mengirim pujian. `/avatar` menampilkan foto profil anggota.") }
      ]
    },
    lounge: {
      label: t("Afterhours & fun", "Afterhours & hiburan"), emoji: "☕", tone: "rose", title: t("The late-night lounge", "Ruang santai malam"),
      description: t("Start a conversation with `/afterhours prompt`, check in with `/afterhours check_in`, or queue a mix with `/afterhours radio`.",
        "Mulai obrolan dengan `/afterhours prompt`, tanyakan kabar lewat `/afterhours check_in`, atau putar musik dengan `/afterhours radio`."),
      fields: [{ name: t("At the game table", "Meja permainan"), value: t("Race the room in `/trivia`, invite a friend to `/wordchain`, or vote in `/would_you_rather`.","Ikuti balapan `/trivia`, tantang teman lewat `/wordchain`, atau pilih di `/would_you_rather`.") }]
    },
    calendar:{ label:t("Events & birthdays","Acara & ulang tahun"),emoji:"🗓️",tone:"mint",title:t("The community calendar","Kalender komunitas"),
      description:t("Use `/events` to find a gathering and RSVP on its card. Your birthday stays private unless you turn sharing on.","Gunakan `/events` untuk melihat acara dan RSVP pada kartunya. Ulang tahunmu privat kecuali kamu memilih berbagi."),
      fields:[{name:t("Staff setup","Pengaturan staf"),value:"`/community timezone`  ·  `/community quiet_hours`  ·  `/community announcements`  ·  `/community event_create`"}] },
    desk:{ label:t("Voice & support","Suara & bantuan"),emoji:"🎫",tone:"blue",title:t("Rooms & the support desk","Kanal & meja bantuan"),
      description:t("Lounge controls work inside your temporary voice room. Ticket controls work in the private ticket channel.","Kontrol lounge digunakan dari kanal suara sementara. Kontrol tiket digunakan di kanal tiket privat."),
      fields:[{name:t("Start here","Mulai di sini"),value:"`/lounge room`  ·  `/ticket open`"},{name:t("Setup diagnostics","Diagnostik pengaturan"),value:"`/lounge diagnose`  ·  `/ticket diagnose`"}] },
    ai:{ label:t("AI & preferences","AI & preferensi"),emoji:"🌌",tone:"violet",title:t("Talk to Afterhours","Ngobrol dengan Afterhours"),
      description:t("Use `/afterhours memory` to opt in, view or erase your genre and conversation style. Only those preferences and your current AI-room message are sent to Groq.","Pakai `/afterhours memory` untuk mengaktifkan, melihat, atau menghapus genre dan gaya obrolan. Hanya preferensi itu dan pesan di kanal AI yang dikirim ke Groq."),
      fields:[{name:t("Staff setup","Pengaturan staf"),value:"`/settings ai_channel`  ·  `/settings ai_cooldown`"}] },
    store: {
      label: t("Store & settings", "Toko & pengaturan"), emoji: "🛍️", tone: "mint", title: t("Make it yours", "Sesuaikan Afterhours"),
      description: t("The store uses Midtrans sandbox. View `/store catalog` or open an IDR test checkout with `/store checkout`, including QRIS when enabled.",
        "Toko menggunakan sandbox Midtrans. Lihat `/store catalog` atau buka pembayaran uji IDR lewat `/store checkout`, termasuk QRIS jika diaktifkan."),
      fields: [
        { name: t("Your orders", "Pesananmu"), value: "`/store orders`, `/store order`" },
        { name: t("For server staff", "Untuk staf server"), value: t("`/settings language` switches English or Bahasa Indonesia. `/settings banner` customizes the music artwork.",
          "`/settings language` mengganti bahasa Inggris atau Indonesia. `/settings banner` mengatur gambar panel musik.") }
      ]
    }
  };
}

function get_help_topic_choices() {
  return Object.entries(create_topics(english => english)).map(([value, topic]) => ({ name: topic.label, value }));
}

function create_help_view(client, topic_key = "start", guild_id) {
  if (topic_key === "directory") return directory_view(client, guild_id);
  const t = get_translator({ client, guildId: guild_id });
  const topics = create_topics(t);
  const ai_channel_id = client.store?.get_ai_chat_channel?.(guild_id);
  if (ai_channel_id) {
    topics.community.fields.push({
      name: t("Talk to Afterhours", "Obrolan dengan Afterhours"),
      value: client.groq_chat ? t(`Ask in your own language in <#${ai_channel_id}>. Afterhours keeps it casual and can switch languages if you ask. Text goes to Groq, so keep private info out.`,
        `Tanya pakai bahasamu di <#${ai_channel_id}>. Jawabannya santai dan bisa ganti bahasa kalau kamu minta. Teks dikirim ke Groq, jadi jangan bagikan info pribadi.`)
        : t(`<#${ai_channel_id}> is set up, but AI replies aren’t enabled yet.`, `Kanal <#${ai_channel_id}> sudah siap, tetapi balasan AI belum aktif.`)
    });
  }
  const selected = Object.hasOwn(topics, topic_key) ? topic_key : "start";
  const topic = topics[selected];
  const groups = { music:["music"],community:["onboarding","moderation"],calendar:["community","reminder"],desk:["lounge","ticket"],ai:["afterhours"],social:["profile","social","leaderboard"],lounge:["fun"],store:["store","settings"] };
  for (const group of groups[selected] ?? []) {
    const options = client.commands?.get(group)?.data.toJSON().options.filter(o=>o.type===1);
    if (options?.length) topic.fields.push({name:`/${group}`,value:options.map(o=>`\`${o.name}\``).join("  ·  ")});
  }
  if (selected === "start" && client.commands?.size) topic.fields.push({name:t("In the command picker","Di menu perintah"),value:t(`**${client.commands.size}** slash commands. Choose a section to see its controls.`,`**${client.commands.size}** perintah slash. Pilih bagian untuk melihat kontrolnya.`)});
  const embed = create_themed_embed(client, t("Guide", "Panduan"), topic.tone)
    .setTitle(topic.title)
    .setDescription(topic.description)
    .addFields(topic.fields)
    .setFooter({ text: `☾  ${t("Field guide","Buku panduan")}   ·   ${Object.keys(topics).indexOf(selected)+1} / ${Object.keys(topics).length}   ·   /help` });
  const menu = new select_menu_builder().setCustomId(help_menu_id).setPlaceholder(t("Explore Afterhours", "Jelajahi Afterhours"))
    .addOptions(Object.entries(topics).map(([value, entry]) => ({
      value, label: entry.label, description:entry.title, emoji: { name: entry.emoji }, default: value === selected
    })));

  return { embeds: [embed], components: [new action_row_builder().addComponents(menu)] };
}

module.exports = { help_menu_id, create_help_view, get_help_topic_choices };
