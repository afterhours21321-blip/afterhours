const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { play_interaction } = require("../../services/music");

module.exports = {
  data: new slash_command_builder()
    .setName("play")
    .setDescription("Play a YouTube track or add it to the queue")
    .addStringOption(option => option
      .setName("query").setDescription("Song name, YouTube video, or playlist link").setMaxLength(500).setRequired(true)),

  async execute(interaction) {
    return play_interaction(interaction, interaction.options.getString("query", true));
  }
};
