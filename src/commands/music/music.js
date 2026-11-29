const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { RepeatMode: repeat_mode } = require("distube");
const { execute_music_interaction } = require("../../services/music");

module.exports = require("../../services/command_tools").extend_command({
  data: new slash_command_builder()
    .setName("music")
    .setDescription("See the queue and control playback")
    .addSubcommand(command => command.setName("queue").setDescription("See what is playing and what is up next")
      .addIntegerOption(option => option.setName("page").setDescription("Queue page number").setMinValue(1))
      .addBooleanOption(o => o.setName("mine").setDescription("Only show tracks you requested, with their actual positions")))
    .addSubcommand(command => command.setName("now_playing").setDescription("See details about the current track"))
    .addSubcommand(command => command.setName("party").setDescription("See the shared session and listeners or vote to skip in shared-control mode")
      .addBooleanOption(o=>o.setName("vote_skip").setDescription("Cast one majority vote for the current track")))
    .addSubcommand(command => command.setName("queue_edit").setDescription("Move an upcoming track, or remove it by leaving the destination empty")
      .addIntegerOption(o => o.setName("position").setDescription("Upcoming track number from /music queue").setMinValue(1))
      .addIntegerOption(o => o.setName("to").setDescription("New upcoming track number; omit to remove").setMinValue(1))
      .addBooleanOption(o => o.setName("clear").setDescription("Review clearing all upcoming tracks; keep playing the current track")))
    .addSubcommand(command => command.setName("status").setDescription("See voice latency and player state, or the recent failure if the queue stopped"))
    .addSubcommand(command => command.setName("pause").setDescription("Pause playback"))
    .addSubcommand(command => command.setName("resume").setDescription("Resume playback"))
    .addSubcommand(command => command.setName("previous").setDescription("Go back to the previous track"))
    .addSubcommand(command => command.setName("shuffle").setDescription("Shuffle the upcoming tracks"))
    .addSubcommand(command => command.setName("stop").setDescription("Clear the queue and disconnect from voice"))
    .addSubcommand(command => command.setName("seek").setDescription("Jump to a time in the current track")
      .addIntegerOption(option => option.setName("seconds").setDescription("Seconds from the start (0 to restart)").setMinValue(0).setRequired(true)))
    .addSubcommand(command => command.setName("jump").setDescription("Skip to a numbered track in the queue")
      .addIntegerOption(option => option.setName("position").setDescription("Upcoming track number from /music queue").setMinValue(1).setRequired(true)))
    .addSubcommand(command => command
      .setName("volume").setDescription("Set playback volume")
      .addIntegerOption(option => option
        .setName("percent").setDescription("Playback volume from 1 to 100").setMinValue(1).setMaxValue(100).setRequired(true)))
    .addSubcommand(command => command
      .setName("loop").setDescription("Repeat the current track or the whole queue")
      .addIntegerOption(option => option
        .setName("mode").setDescription("What to repeat").setRequired(true)
        .addChoices(
          { name: "Off", value: repeat_mode.DISABLED },
          { name: "Track", value: repeat_mode.SONG },
          { name: "Queue", value: repeat_mode.QUEUE }
        ))),

  async execute(interaction, action) {
    if (action==="party" && interaction.options.getBoolean("vote_skip")) return execute_music_interaction(interaction,"vote_skip");
    if (action === "queue_edit") {
      if (interaction.options.getBoolean("clear")) return require("../../features/clear_queue").review_clear(interaction);
      return execute_music_interaction(interaction, action, {position:interaction.options.getInteger("position"),to:interaction.options.getInteger("to")});
    }
    if (action === "queue") return execute_music_interaction(interaction, action, {page:interaction.options.getInteger("page"),mine:interaction.options.getBoolean("mine")});
    if (action === "jump") return execute_music_interaction(interaction, action, interaction.options.getInteger("position", true));
    if (action === "seek") return execute_music_interaction(interaction, action, interaction.options.getInteger("seconds", true));
    if (action === "volume") return execute_music_interaction(interaction, action, interaction.options.getInteger("percent", true));
    if (action === "loop") return execute_music_interaction(interaction, action, interaction.options.getInteger("mode", true));
    return execute_music_interaction(interaction, action);
  }
}, require("../../features/music_library"));
