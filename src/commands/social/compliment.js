const { randomInt: random_int } = require("node:crypto");
const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { get_translator } = require("../../services/i18n");
const { card, send_card } = require("../../services/command_tools");

const compliments = [
  ["The chat feels more welcoming when you're here.", "Obrolan terasa lebih hangat saat kamu hadir."],
  ["You make it easy for people to be themselves.", "Kamu membuat orang lain nyaman menjadi diri sendiri."],
  ["Your taste in music deserves its own late-night show.", "Selera musikmu pantas punya acara radio malam sendiri."],
  ["You're the kind of person people hope will join the call.", "Orang-orang senang kalau kamu ikut masuk ke kanal suara."],
  ["You make the quiet moments feel comfortable.", "Kehadiranmu membuat suasana hening terasa nyaman."]
];

module.exports = {
  data: new slash_command_builder()
    .setName("compliment")
    .setDescription("Send a little Afterhours appreciation")
    .addUserOption(option => option.setName("member").setDescription("Member to compliment").setRequired(true)),

  async execute(interaction) {
    const recipient = interaction.options.getUser("member", true);
    const t = get_translator(interaction);
    return send_card(interaction,card(interaction,t("Postcards","Kartu pos"),t("A note for you","Pesan untukmu"),`<@${recipient.id}>\n\n${t(...compliments[random_int(compliments.length)])}`,"rose"));
  }
};
