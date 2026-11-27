const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_poll, parse_choices, publish_poll } = require("../../services/polls");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder()
    .setName("poll")
    .setDescription("Start a Discord poll")
    .addStringOption(option => option
      .setName("question").setDescription("What are we voting on?").setMaxLength(300).setRequired(true))
    .addStringOption(option => option
      .setName("choices").setDescription("2–10 choices separated by |, like Tea | Coffee | Water")
      .setMaxLength(600).setRequired(true))
    .addIntegerOption(option => option
      .setName("hours").setDescription("Hours until voting closes (default: 24)").setMinValue(1).setMaxValue(768))
    .addBooleanOption(option => option
      .setName("allow_multiple").setDescription("Let members pick more than one answer")),

  async execute(interaction) {
    const t = get_translator(interaction);
    const question = interaction.options.getString("question", true).trim();
    if (!question) return reply_private(interaction, t("Enter a question for the poll.", "Masukkan pertanyaan untuk jajak pendapat."));

    const { choices, error } = parse_choices(interaction.options.getString("choices", true), 55, t);
    if (error) return reply_private(interaction, error);

    const hours = interaction.options.getInteger("hours") ?? 24;
    const allow_multiple = interaction.options.getBoolean("allow_multiple") ?? false;
    return publish_poll(interaction, create_poll(question, choices, hours, allow_multiple));
  }
};
