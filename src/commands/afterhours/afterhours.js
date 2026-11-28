const { randomInt: random_int } = require("node:crypto");
const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_poll, publish_poll } = require("../../services/polls");
const { play_interaction } = require("../../services/music");
const { create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");
const { extend_command } = require("../../services/command_tools");

const nightcap_prompts = {
  cozy: [
    ["What's a small thing that made today better?", "Hal kecil apa yang membuat harimu lebih baik?"],
    ["What would your perfect quiet evening look like?", "Seperti apa malam santai yang ideal bagimu?"],
    ["What song feels like getting home after a long day?", "Lagu apa yang terasa seperti pulang setelah hari yang panjang?"],
    ["What food or drink feels like a reset button?", "Makanan atau minuman apa yang membuatmu segar kembali?"]
  ],
  icebreaker: [
    ["If this server had a late-night radio show, what would you name it?", "Jika server ini punya acara radio malam, apa namanya?"],
    ["What is an oddly specific thing you could talk about for an hour?", "Topik unik apa yang bisa kamu obrolkan selama satu jam?"],
    ["You get the aux cord for one song. What are you playing?", "Kalau boleh memilih satu lagu, apa yang akan kamu putar?"],
    ["What fictional place would you want to spend one night in?", "Di tempat fiksi mana kamu ingin bermalam?"]
  ],
  reflective: [
    ["What's something you wish you had tried sooner?", "Hal apa yang kamu harap sudah kamu coba lebih awal?"],
    ["What part of your day would you keep if you could replay it?", "Bagian mana dari hari ini yang ingin kamu ulangi?"],
    ["What's something you've changed your mind about lately?", "Tentang hal apa kamu berubah pikiran belakangan ini?"],
    ["What are you looking forward to, even if it's small?", "Hal apa yang sedang kamu nantikan, sekecil apa pun?"]
  ]
};

const radio_stations = {
  lo_fi: { name: "Lo-fi After Dark", query: "late night lofi hip hop chill instrumental one hour mix" },
  jazz: { name: "Midnight Jazz", query: "late night jazz instrumental chill jazz trio mix" },
  ambient: { name: "Soft Focus", query: "soft ambient instrumental music deep focus one hour mix" },
  rain: { name: "Rainy Window", query: "rain on window soft lofi instrumental one hour mix" }
};

module.exports = extend_command({
  data: new slash_command_builder()
    .setName("afterhours")
    .setDescription("Afterhours originals for the late-night crowd")
    .addSubcommand(command => command
      .setName("prompt").setDescription("Drop a Nightcap conversation starter in chat")
      .addStringOption(option => option
        .setName("theme").setDescription("The kind of conversation you want (default: cozy)")
        .addChoices(
          { name: "Cozy", value: "cozy" },
          { name: "Icebreaker", value: "icebreaker" },
          { name: "Reflective", value: "reflective" }
        )))
    .addSubcommand(command => command
      .setName("check_in").setDescription("Ask the room how it's feeling with a one-hour mood poll"))
    .addSubcommand(command => command
      .setName("radio").setDescription("Tune Night Shift Radio to a late-night YouTube mix")
      .addStringOption(option => option
        .setName("mood").setDescription("Pick a station (default: Lo-fi After Dark)")
        .addChoices(...Object.entries(radio_stations).map(([value, station]) => ({ name: station.name, value }))))),

  async execute(interaction) {
    const t = get_translator(interaction);
    const action = interaction.options.getSubcommand();

    if (action === "radio") {
      const mood = interaction.options.getString("mood") ?? "lo_fi";
      const { name, query } = radio_stations[mood];
      return play_interaction(interaction, query, name);
    }

    if (action === "check_in") {
      const poll = create_poll(t("🌙 Afterhours Check-In: What kind of night is it?", "🌙 Afterhours Check-In: Bagaimana malam ini?"), [
        t("🌙 Winding down", "🌙 Sedang bersantai"),
        t("🎧 Just here for the music", "🎧 Hanya ingin mendengarkan musik"),
        t("💬 Up for a chat", "💬 Ingin mengobrol"),
        t("☕ Wide awake", "☕ Masih segar"),
        t("💜 Could use some company", "💜 Ingin ditemani")
      ], 1);
      return publish_poll(interaction, poll);
    }

    const theme = interaction.options.getString("theme") ?? "cozy";
    const prompts = nightcap_prompts[theme];
    const embed = create_themed_embed(interaction.client, t("The Lounge", "Ruang santai"), "rose")
      .setTitle("🌙 Nightcap")
      .setDescription(t(...prompts[random_int(prompts.length)]))
      .setFooter({ text: t("Afterhours conversation starter", "Pembuka obrolan Afterhours") });

    return interaction.reply({ embeds: [embed] });
  }
}, require("../../features/memory"));
