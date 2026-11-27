const { MessageFlags: message_flags, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_help_view, get_help_topic_choices } = require("../../services/help_view");

module.exports = {
  data: new slash_command_builder()
    .setName("help")
    .setDescription("See what you can do with Afterhours")
    .addStringOption(option => option.setName("topic").setDescription("Go straight to a section of the guide")
      .addChoices(...get_help_topic_choices())),

  async execute(interaction) {
    await interaction.deferReply({ flags: message_flags.Ephemeral });
    const topic = interaction.options.getString("topic") ?? undefined;
    return interaction.editReply(create_help_view(interaction.client, topic, interaction.guildId));
  }
};
