const { randomInt: random_int } = require("node:crypto");
const { SlashCommandBuilder: slash_command_builder, escapeMarkdown: escape_markdown } = require("discord.js");
const { parse_choices } = require("../../services/polls");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");

const eight_ball_answers = [
  ["The night shift says yes.", "Tim jaga malam bilang iya."],
  ["The signs are looking good.", "Tanda-tandanya bagus."],
  ["Ask again after your next cup of coffee.", "Tanya lagi setelah secangkir kopi."],
  ["Hard to tell through all this fog.", "Sulit ditebak di balik kabut ini."],
  ["Not tonight.", "Bukan malam ini."],
  ["I wouldn't bet the aux cord on it.", "Saya tidak akan mempertaruhkan kabel aux untuk itu."]
];

const { extend_command, card, send_card } = require("../../services/command_tools");
module.exports = extend_command({
  data: new slash_command_builder()
    .setName("fun")
    .setDescription("Play a quick game with Afterhours")
    .addSubcommand(command => command
      .setName("eight_ball").setDescription("Ask the Afterhours eight ball a question")
      .addStringOption(option => option
        .setName("question").setDescription("What would you like to know?").setMaxLength(200).setRequired(true)))
    .addSubcommand(command => command
      .setName("choose").setDescription("Let Afterhours pick between your options")
      .addStringOption(option => option
        .setName("choices").setDescription("2–10 choices separated by |").setMaxLength(900).setRequired(true)))
    .addSubcommand(command => command
      .setName("roll").setDescription("Roll a die")
      .addIntegerOption(option => option
        .setName("sides").setDescription("Sides on the die (default: 6)").setMinValue(2).setMaxValue(1000))),

  async execute(interaction) {
    const t = get_translator(interaction);
    const action = interaction.options.getSubcommand();

    if (action === "eight_ball") {
      const question = interaction.options.getString("question", true).trim();
      if (!question) return reply_private(interaction, t("Ask the eight ball a question first.", "Ajukan pertanyaan ke bola ajaib terlebih dahulu."));

      return send_card(interaction,card(interaction,t("Arcade","Arkade"),"🎱 Eight ball",`${escape_markdown(question)}\n\n**${t(...eight_ball_answers[random_int(eight_ball_answers.length)])}**`));
    }

    if (action === "choose") {
      const { choices, error } = parse_choices(interaction.options.getString("choices", true), 80, t);
      if (error) return reply_private(interaction, error);

      const choice = escape_markdown(choices[random_int(choices.length)]);
      return send_card(interaction,card(interaction,t("Arcade","Arkade"),t("Tonight’s pick","Pilihan malam ini"),`✦  **${choice}**`,"gold"));
    }

    const sides = interaction.options.getInteger("sides") ?? 6;
    const result = random_int(1, sides + 1);
    return send_card(interaction,card(interaction,t("Arcade","Arkade"),`🎲  ${result}`,t(`Rolled a ${sides}-sided die.`,`Hasil lemparan dadu ${sides} sisi.`),"gold"));
  }
}, require("../../features/games"));
