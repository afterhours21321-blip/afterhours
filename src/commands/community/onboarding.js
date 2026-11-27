const {
  ChannelType: channel_type,
  MessageFlags: message_flags,
  PermissionFlagsBits: permissions,
  SlashCommandBuilder: slash_command_builder
} = require("discord.js");
const { onboarding_setup, is_onboarding_enabled, can_send_welcome, create_welcome_view } = require("../../services/onboarding");
const { get_role_error } = require("../../services/member_roles");
const { create_themed_embed } = require("../../services/theme");
const { reply_private } = require("../../services/replies");
const { get_translator } = require("../../services/i18n");

const self_role_options = ["role", "second_role", "third_role", "fourth_role", "fifth_role"];

function describe_status(interaction, settings, enabled) {
  const { client, guild } = interaction;
  const t = get_translator(interaction);
  const role = guild.roles.cache.get(settings.auto_role_id);
  const welcome_channel = guild.channels.cache.get(settings.welcome_channel_id);
  const rules_channel = guild.channels.cache.get(settings.rules_channel_id);
  const off = t("Off", "Nonaktif");
  const auto_role = role ? `${role}${get_role_error(guild, role) ? t(" · needs attention", " · perlu diperiksa") : ""}`
    : settings.auto_role_id ? t("Configured role was deleted", "Peran yang diatur telah dihapus") : off;
  const welcome = welcome_channel ? `${welcome_channel}${can_send_welcome(guild, welcome_channel) ? "" : t(" · needs permissions", " · perlu izin")}`
    : settings.welcome_channel_id ? t("Configured channel was deleted", "Kanal yang diatur telah dihapus") : off;
  const self_roles = settings.self_role_ids.map(role_id => {
    const self_role = guild.roles.cache.get(role_id);
    return self_role ? `${self_role}${get_role_error(guild, self_role) ? t(" · unavailable", " · tidak tersedia") : ""}`
      : t("Deleted role", "Peran terhapus");
  });

  return create_themed_embed(client, t("Community setup", "Pengaturan komunitas"), "mint")
    .setTitle(t("Server onboarding", "Pengaturan anggota baru"))
    .setDescription(enabled ? t("Join events are enabled.", "Sambutan anggota baru diaktifkan.")
      : `${t("Join events are off.", "Sambutan anggota baru belum aktif.")} ${onboarding_setup(t)}`)
    .addFields(
      { name: t("Auto role", "Peran otomatis"), value: auto_role, inline: true },
      { name: t("Welcome channel", "Kanal sambutan"), value: welcome, inline: true },
      { name: t("Rules channel", "Kanal aturan"), value: rules_channel?.toString() ?? t("None", "Tidak ada"), inline: true },
      { name: t("Self-serve roles", "Peran pilihan"), value: self_roles.join("\n") || off }
    );
}

const command_data = new slash_command_builder()
  .setName("onboarding")
  .setDescription("Configure welcome cards, automatic roles and self-serve roles")
  .setDefaultMemberPermissions(permissions.ManageGuild)
  .addSubcommand(command => command.setName("status").setDescription("See your server's onboarding settings"))
  .addSubcommand(command => command.setName("preview").setDescription("See the welcome card without posting it"))
  .addSubcommand(command => command.setName("auto_role").setDescription("Set a role for new members, or omit the role to turn it off")
    .addRoleOption(option => option.setName("role").setDescription("Regular member role to assign after screening")))
  .addSubcommand(command => command.setName("welcome").setDescription("Set up a welcome card, or omit the channel to turn it off")
    .addChannelOption(option => option.setName("channel").setDescription("Text channel where welcome cards are posted")
      .addChannelTypes(channel_type.GuildText))
    .addChannelOption(option => option.setName("rules_channel").setDescription("Optional rules channel linked from the card")
      .addChannelTypes(channel_type.GuildText, channel_type.GuildAnnouncement))
    .addStringOption(option => option.setName("message").setDescription("Optional custom welcome message").setMaxLength(300)))
  .addSubcommand(command => {
    command.setName("self_roles").setDescription("Set up to five roles for /roles, or omit all roles to turn it off");
    for (const name of self_role_options) {
      command.addRoleOption(option => option.setName(name).setDescription("A role members can opt in or out of"));
    }
    return command;
  });

module.exports = {
  data: command_data,

  async execute(interaction) {
    const t = get_translator(interaction);
    if (!interaction.memberPermissions?.has(permissions.ManageGuild)) {
      return reply_private(interaction, t("You need Manage Server to configure onboarding.", "Kamu perlu izin Kelola Server untuk mengatur proses bergabung."));
    }

    const { client, guild, options } = interaction;
    const store = client.store;
    const settings = store.get_onboarding(guild.id);
    const enabled = is_onboarding_enabled(client);
    const setup_note = enabled ? "" : `\n\n${onboarding_setup(t)}`;
    const action = options.getSubcommand();

    if (action === "status") {
      return interaction.reply({ embeds: [describe_status(interaction, settings, enabled)], flags: message_flags.Ephemeral });
    }
    if (action === "preview") {
      return interaction.reply({ ...create_welcome_view(guild, interaction.user, settings), flags: message_flags.Ephemeral });
    }
    if (action === "welcome") {
      const channel = options.getChannel("channel");
      const rules_channel = options.getChannel("rules_channel");
      const message = options.getString("message")?.trim();

      if (!channel) {
        if (rules_channel || message) return reply_private(interaction, t("Choose the welcome channel too, so I know where to post.", "Pilih juga kanal untuk mengirim sambutan."));
        store.set_welcome(guild.id, null);
        return reply_private(interaction, t("Welcome cards are off.", "Kartu sambutan dinonaktifkan."));
      }
      if (!can_send_welcome(guild, guild.channels.cache.get(channel.id))) {
        return reply_private(interaction, t("Afterhours needs View Channel, Send Messages, and Embed Links in the welcome channel.",
          "Afterhours memerlukan izin Lihat Kanal, Kirim Pesan, dan Sematkan Tautan di kanal sambutan."));
      }

      store.set_welcome(guild.id, channel.id, rules_channel?.id ?? null, message || null);
      return reply_private(interaction, t(`Welcome cards are set for <#${channel.id}>. See it with \`/onboarding preview\`.${setup_note}`,
        `Kartu sambutan diatur untuk <#${channel.id}>. Lihat lewat \`/onboarding preview\`.${setup_note}`));
    }

    if (!interaction.memberPermissions.has(permissions.ManageRoles)) {
      return reply_private(interaction, t("You need Manage Roles to change automatic or self-serve roles.", "Kamu perlu izin Kelola Peran untuk mengubah peran otomatis atau pilihan."));
    }

    const selected_roles = action === "auto_role" ? [options.getRole("role")].filter(Boolean)
      : self_role_options.map(name => options.getRole(name)).filter(Boolean);
    const role_ids = [...new Set(selected_roles.map(role => role.id))];
    for (const role_id of role_ids) {
      const role = guild.roles.cache.get(role_id);
      const error = get_role_error(guild, role, interaction.member);
      if (error) return reply_private(interaction, error);
    }

    if (action === "auto_role") {
      const [role_id] = role_ids;
      if (settings.self_role_ids.includes(role_id)) return reply_private(interaction, t("Pick a different role from the self-serve roles.", "Pilih peran yang tidak ada dalam daftar peran pilihan."));
      store.set_auto_role(guild.id, role_id ?? null);
      return reply_private(interaction, role_id ? t(`New members will get <@&${role_id}> after screening.${setup_note}`,
        `Anggota baru akan menerima <@&${role_id}> setelah lolos pemeriksaan.${setup_note}`) : t("The automatic join role is off.", "Peran otomatis dinonaktifkan."));
    }

    if (role_ids.includes(settings.auto_role_id)) return reply_private(interaction, t("The automatic join role can't also be a self-serve role.",
      "Peran otomatis tidak dapat digunakan sebagai peran pilihan."));
    store.set_self_roles(guild.id, role_ids);
    const role_list = role_ids.map(id => `<@&${id}>`).join(", ");
    return reply_private(interaction, role_ids.length ? t(`Members can now pick roles with \`/roles\`: ${role_list}.`,
      `Anggota dapat memilih peran lewat \`/roles\`: ${role_list}.`) : t("Self-serve roles are off. Existing members keep their roles.",
      "Peran pilihan dinonaktifkan. Peran anggota yang sudah ada tidak berubah."));
  }
};
