const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { execute_music_interaction } = require("../../services/music");

module.exports = {
  data: new slash_command_builder()
    .setName("skip")
    .setDescription("Skip to the next track in the queue"),

  async execute(interaction) {
    return execute_music_interaction(interaction, "skip");
  }
};
