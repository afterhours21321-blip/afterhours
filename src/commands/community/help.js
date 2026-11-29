const { MessageFlags: message_flags, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_help_view, get_help_topic_choices } = require("../../services/help_view");
const { catalog, search_commands, directory_view } = require("../../services/command_directory");

module.exports = {
  data: new slash_command_builder()
    .setName("help")
    .setDescription("See what you can do with Afterhours")
    .addStringOption(option => option.setName("topic").setDescription("Go straight to a section of the guide")
      .addChoices(...get_help_topic_choices()))
    .addStringOption(option => option.setName("command").setDescription("Search for an action, shortcut or keyword").setMaxLength(80).setAutocomplete(true)),

  autocomplete(i) {
    const matches = search_commands(catalog(i.client.commands), i.options.getFocused());
    return i.respond(matches.slice(0, 25).map(item => ({ name: `/${item.path} · ${item.description}`.slice(0, 100), value: item.path })));
  },

  async execute(interaction) {
    await interaction.deferReply({ flags: message_flags.Ephemeral });
    const query = interaction.options.getString("command");
    if (query) return interaction.editReply(directory_view(interaction.client, interaction.guildId, 1, query));
    const topic = interaction.options.getString("topic") ?? undefined;
    return interaction.editReply(create_help_view(interaction.client, topic, interaction.guildId));
  }
};
