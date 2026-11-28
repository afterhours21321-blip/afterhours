const { SlashCommandBuilder } = require("discord.js");
const { extend_command } = require("../../services/command_tools");
module.exports = extend_command(
  {
    data: new SlashCommandBuilder().setName("social").setDescription("Conversation cards, anonymous notes and social games")
  },
  require("../../features/social")
);
