const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { play_interaction } = require("../../services/music");

module.exports = {
  data: new slash_command_builder()
    .setName("play")
    .setDescription("Play a song, YouTube or Spotify link, or an attached MP3")
    .addStringOption(option =>
      option
        .setName("query")
        .setDescription("Song title, YouTube link, or Spotify track, album, or playlist link")
        .setMaxLength(500)
    )
    .addAttachmentOption(option => option.setName("file").setDescription("An MP3 you can share, up to 16 MiB")),

  async execute(interaction) {
    return play_interaction(
      interaction,
      interaction.options.getString("query") ?? "",
      undefined,
      interaction.options.getAttachment("file")
    );
  }
};
