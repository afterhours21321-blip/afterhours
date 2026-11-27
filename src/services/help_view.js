const { ActionRowBuilder: action_row_builder, StringSelectMenuBuilder: select_menu_builder } = require("discord.js");
const { create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");

const help_menu_id = "afterhours_help";
function create_topics(t) {
  return {
    start: {
      label: t("Start here", "Mulai di sini"), emoji: "🌙", tone: "violet", title: t("Stay a little longer", "Santai lebih lama"),
      description: t("Afterhours is a late-night place for music, conversation, and a bit of company. Pick a topic below to see what you can do.",
        "Afterhours adalah tempat bersantai untuk mendengarkan musik, mengobrol, dan mencari teman. Pilih topik di bawah."),
      fields: [{ name: t("Try something now", "Coba sekarang"), value: t("Play a track with `/play`, open a temporary voice room with `/lounge room`, or check `/rank`.",
        "Putar lagu dengan `/play`, cari lounge suara via `/lounge room`, atau cek `/rank`.") }]
    },
    music: {
      label: t("Music", "Musik"), emoji: "🎧", tone: "blue", title: t("Take the aux", "Pilih musiknya"),
      description: t("Join a voice channel and use `/play` with a YouTube link or a song name. The Night Shift panel controls the session.",
        "Masuk ke kanal suara dan gunakan `/play` dengan tautan YouTube atau nama lagu. Gunakan panel Night Shift untuk mengontrol sesi."),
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
        { name: t("For server staff", "Untuk staf server"), value: t("Use `/onboarding` for welcome and roles, `/lounge setup` for voice rooms, or `/ticket setup` and `/ticket panel` for support.",
          "Gunakan `/onboarding` untuk sambutan dan peran, `/lounge setup` untuk kanal suara, atau `/ticket setup` dan `/ticket panel` untuk bantuan.") }
      ]
    },
    social: {
      label: t("Levels & social", "Level & sosial"), emoji: "✨", tone: "gold", title: t("Get to know the room", "Kenali anggota lain"),
      description: t("Chat earns 20 XP, up to once a minute. Give someone a reputation point with `/rep`.",
        "Obrolan memberi 20 XP, maksimal sekali per menit. Berikan poin reputasi dengan `/rep`."),
      fields: [
        { name: t("Your place here", "Peringkatmu"), value: "`/rank`, `/leaderboard`, `/profile`" },
        { name: t("Say something nice", "Berikan apresiasi"), value: t("`/compliment` sends appreciation. `/avatar` shows a member's profile picture.",
          "`/compliment` mengirim pujian. `/avatar` menampilkan foto profil anggota.") }
      ]
    },
    lounge: {
      label: t("Afterhours & fun", "Afterhours & hiburan"), emoji: "☕", tone: "rose", title: t("The late-night lounge", "Ruang santai malam"),
      description: t("Start a conversation with `/afterhours prompt`, check in with `/afterhours check_in`, or queue a mix with `/afterhours radio`.",
        "Mulai obrolan dengan `/afterhours prompt`, tanyakan kabar lewat `/afterhours check_in`, atau putar musik dengan `/afterhours radio`."),
      fields: [{ name: t("Quick games", "Permainan singkat"), value: "`/fun eight_ball`, `/fun choose`, `/fun roll`" }]
    },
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
  const embed = create_themed_embed(client, t("Guide", "Panduan"), topic.tone)
    .setTitle(topic.title)
    .setDescription(topic.description)
    .addFields(topic.fields)
    .setFooter({ text: t("Menu stuck? Run /help again or pick a topic in the command.", "Menu macet? Ulangi /help atau pilih topik langsung di perintah.") });
  const menu = new select_menu_builder().setCustomId(help_menu_id).setPlaceholder(t("Explore Afterhours", "Jelajahi Afterhours"))
    .addOptions(Object.entries(topics).map(([value, entry]) => ({
      value, label: entry.label, emoji: { name: entry.emoji }, default: value === selected
    })));

  return { embeds: [embed], components: [new action_row_builder().addComponents(menu)] };
}

module.exports = { help_menu_id, create_help_view, get_help_topic_choices };
