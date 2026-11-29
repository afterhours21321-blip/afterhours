const { ChannelType: channel_type, PermissionFlagsBits: permissions, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { can_manage_category, ticket_config, ensure_ticket_category, post_ticket_panel, open_ticket, close_ticket } = require("../../services/tickets");
const { resolve_resource } = require("../../services/guild_resources");
const { private_flags } = require("../../services/command_tools");
const { get_translator } = require("../../services/i18n");
const { reply_private } = require("../../services/replies");

module.exports = require("../../services/command_tools").extend_command({
  data: new slash_command_builder().setName("ticket").setDescription("Open or set up private support tickets")
    .addSubcommand(command => command.setName("setup").setDescription("Configure the ticket category and staff role (Manage Server)")
      .addChannelOption(option => option.setName("category").setDescription("Where private ticket channels are created")
        .addChannelTypes(channel_type.GuildCategory))
      .addRoleOption(option => option.setName("staff_role").setDescription("Support role (first setup defaults to administrators only)")))
    .addSubcommand(command => command.setName("diagnose").setDescription("Check ticket setup, role, permissions and category capacity (Manage Server)"))
    .addSubcommand(command => command.setName("panel").setDescription("Post the ticket button in this channel (Manage Server)"))
    .addSubcommand(command => command.setName("disable").setDescription("Stop new tickets without deleting existing ones (Manage Server)"))
    .addSubcommand(command => command.setName("open").setDescription("Open a private support ticket")
      .addStringOption(option => option.setName("subject").setDescription("Optional topic for support staff").setMaxLength(200))
      .addStringOption(o=>o.setName("kind").setDescription("Guidance for your ticket").addChoices(...["general","order","report"].map(value=>({name:value,value})))) )
    .addSubcommand(command => command.setName("follow_up").setDescription("Open a fresh private conversation about your last closed ticket"))
    .addSubcommand(command => command.setName("close").setDescription("Close this ticket and archive the channel for staff")),

  async execute(interaction) {
    const { client, guild, options } = interaction;
    const t = get_translator(interaction);
    const action = options.getSubcommand();
    if (action === "open") return open_ticket(interaction, options.getString("subject")?.trim(),options.getString("kind") || "general");
    if (action === "follow_up") {
      const last = client.store.last_closed_ticket(guild.id,interaction.user.id);
      if (!last) return reply_private(interaction,t("No previous ticket here. Use `/ticket open` to start one.", "Belum ada tiket sebelumnya. Mulai dengan `/ticket open`."));
      return open_ticket(interaction,t(`Follow-up to ticket ${last.channel_id}`, `Tindak lanjut tiket ${last.channel_id}`));
    }
    if (action === "close") return close_ticket(interaction);
    if (!interaction.memberPermissions?.has(permissions.ManageGuild)) {
      return reply_private(interaction, t("You need Manage Server to configure tickets.", "Kamu perlu izin Kelola Server untuk mengatur tiket."));
    }

    if (action === "disable") {
      client.store.set_settings(guild.id, { ticket_category_id: null, ticket_staff_role_id: null, tickets_disabled: 1 });
      return reply_private(interaction, t("New tickets are disabled. Existing channels were not changed.",
        "Tiket baru dinonaktifkan. Kanal yang sudah ada tidak diubah."));
    }
    await interaction.deferReply(private_flags);
    if (action === "panel" || action === "diagnose") {
      const {problem, category, staff} = await ticket_config(guild, client.store);
      if (problem) return reply_private(interaction, problem);
      if (action === "diagnose") return reply_private(interaction, `${t("Ready", "Siap")} · ${category.name} · ${staff ? `<@&${staff.id}>` : t("Administrators only", "Hanya administrator")}`);
      if (!interaction.channel?.isSendable() || interaction.channel.isThread() || !interaction.appPermissions.has([permissions.ViewChannel,permissions.SendMessages,permissions.EmbedLinks,permissions.ReadMessageHistory])) return reply_private(interaction,t("Choose a channel where I can post cards and read history.","Pilih kanal tempat saya dapat mengirim kartu dan membaca riwayat."));
      const post = await post_ticket_panel(guild, interaction.channel);
      return reply_private(interaction, `🎫 https://discord.com/channels/${guild.id}/${post.channel}/${post.message}`);
    }

    const settings = client.store.get_settings(guild.id);
    const role_id = options.getRole("staff_role")?.id ?? settings.ticket_staff_role_id;
    const role = await resolve_resource(guild.roles, role_id, 10011);
    const onboarding = client.store.get_onboarding(guild.id);
    if (role && (role.id === onboarding.auto_role_id || onboarding.self_role_ids.includes(role.id)))
      return reply_private(interaction, t("Choose a dedicated staff role, not a join or self-serve role.", "Pilih peran khusus staf, bukan peran otomatis atau pilihan anggota."));
    if (role_id && (!role || role.id === guild.id || role.managed)) {
      return reply_private(interaction, t("Choose a regular staff role, not @everyone or an integration role.",
        "Pilih peran staf biasa, bukan @everyone atau peran integrasi."));
    }
    const selected = options.getChannel("category");
    const category = await resolve_resource(guild.channels, selected?.id ?? settings.ticket_category_id, 10003) ?? await ensure_ticket_category(guild);
    if (!can_manage_category(guild, category)) {
      return reply_private(interaction, t("Afterhours needs Manage Channels, Manage Roles, and permission to view and post in the ticket category.",
        "Afterhours memerlukan izin Kelola Kanal, Kelola Peran, serta izin melihat dan mengirim pesan di kategori tiket."));
    }

    client.store.set_settings(guild.id, { ticket_category_id: category.id, ticket_staff_role_id: role?.id ?? null, tickets_disabled: 0 });
    return reply_private(interaction, t("Tickets are ready. Use `/ticket panel` to post the button for members.",
      "Tiket siap. Gunakan `/ticket panel` untuk menampilkan tombol bagi anggota."));
  }
}, require("../../features/ticket_desk"));
