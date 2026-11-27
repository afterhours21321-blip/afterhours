const { MessageFlags: message_flags, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_roles_view, get_self_roles } = require("../../services/member_roles");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");

module.exports = {
  data: new slash_command_builder().setName("roles").setDescription("Pick your own server roles"),

  async execute(interaction) {
    const { client, guild, member } = interaction;
    const t = get_translator(interaction);
    if (!member?.roles?.cache || member.pending) return reply_private(interaction, t("Finish joining the server before picking roles.",
      "Selesaikan proses bergabung sebelum memilih peran."));

    const view = create_roles_view(client, member, get_self_roles(guild, client.store));
    return interaction.reply({ ...view, flags: message_flags.Ephemeral });
  }
};
