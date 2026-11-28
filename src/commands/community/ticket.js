const { ChannelType: channel_type, PermissionFlagsBits: permissions, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { can_manage_category, create_ticket_panel, open_ticket, close_ticket } = require("../../services/tickets");
const { get_translator } = require("../../services/i18n");
const { reply_private } = require("../../services/replies");

module.exports = require("../../services/command_tools").extend_command({
  data: new slash_command_builder().setName("ticket").setDescription("Open or set up private support tickets")
    .addSubcommand(command => command.setName("setup").setDescription("Configure the ticket category and staff role (Manage Server)")
      .addChannelOption(option => option.setName("category").setDescription("Where private ticket channels are created")
        .addChannelTypes(channel_type.GuildCategory).setRequired(true))
      .addRoleOption(option => option.setName("staff_role").setDescription("Role allowed to read and close support tickets").setRequired(true)))
    .addSubcommand(command => command.setName("panel").setDescription("Post the ticket button in this channel (Manage Server)"))
    .addSubcommand(command => command.setName("disable").setDescription("Stop new tickets without deleting existing ones (Manage Server)"))
    .addSubcommand(command => command.setName("open").setDescription("Open a private support ticket")
      .addStringOption(option => option.setName("subject").setDescription("Optional topic for support staff").setMaxLength(200)))
    .addSubcommand(command => command.setName("close").setDescription("Close this ticket and archive the channel for staff")),

  async execute(interaction) {
    const { client, guild, options } = interaction;
    const t = get_translator(interaction);
    const action = options.getSubcommand();
    if (action === "open") return open_ticket(interaction, options.getString("subject")?.trim());
    if (action === "close") return close_ticket(interaction);
    if (!interaction.memberPermissions?.has(permissions.ManageGuild)) {
      return reply_private(interaction, t("You need Manage Server to configure tickets.", "Kamu perlu izin Kelola Server untuk mengatur tiket."));
    }

    if (action === "disable") {
      client.store.set_settings(guild.id, { ticket_category_id: null, ticket_staff_role_id: null });
      return reply_private(interaction, t("New tickets are disabled. Existing channels were not changed.",
        "Tiket baru dinonaktifkan. Kanal yang sudah ada tidak diubah."));
    }
    if (action === "panel") {
      const settings = client.store.get_settings(guild.id);
      if (!settings.ticket_category_id || !settings.ticket_staff_role_id) {
        return reply_private(interaction, t("Use `/ticket setup` first.", "Gunakan `/ticket setup` terlebih dahulu."));
      }
      return interaction.reply(create_ticket_panel(client, interaction));
    }

    const category = guild.channels.cache.get(options.getChannel("category", true).id);
    const role = guild.roles.cache.get(options.getRole("staff_role", true).id);
    if (!role || role.id === guild.id || role.managed) {
      return reply_private(interaction, t("Choose a regular staff role, not @everyone or an integration role.",
        "Pilih peran staf biasa, bukan @everyone atau peran integrasi."));
    }
    if (!can_manage_category(guild, category)) {
      return reply_private(interaction, t("Afterhours needs Manage Channels, Manage Roles, and permission to view and post in the ticket category.",
        "Afterhours memerlukan izin Kelola Kanal, Kelola Peran, serta izin melihat dan mengirim pesan di kategori tiket."));
    }

    client.store.set_settings(guild.id, { ticket_category_id: category.id, ticket_staff_role_id: role.id });
    return reply_private(interaction, t("Tickets are ready. Use `/ticket panel` to post the button for members.",
      "Tiket siap. Gunakan `/ticket panel` untuk menampilkan tombol bagi anggota."));
  }
}, require("../../features/ticket_desk"));
