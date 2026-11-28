const { ChannelType: channel_type, MessageFlags: message_flags, PermissionFlagsBits: permissions, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { can_use_hub, create_lounge_view } = require("../../services/lounge");
const { manage_access } = require("../../services/lounge_lock");
const { get_translator } = require("../../services/i18n");
const { reply_private } = require("../../services/replies");

module.exports = {
  data: new slash_command_builder().setName("lounge").setDescription("Open temporary voice rooms and manage your lounge")
    .addSubcommand(command => command.setName("setup").setDescription("Set the join-to-create voice hub or omit it to disable (Manage Server)")
      .addChannelOption(option => option.setName("hub").setDescription("Voice channel members join to open a lounge")
        .addChannelTypes(channel_type.GuildVoice)))
    .addSubcommand(command => command.setName("room").setDescription("See the lounge you're in or where to open one"))
    .addSubcommand(command => command.setName("stats").setDescription("See session duration, arrivals, peak listeners and activity"))
    .addSubcommand(command => command.setName("claim").setDescription("Take over your current lounge after its host leaves"))
    .addSubcommand(command => command.setName("lock").setDescription("Lock your temporary voice lounge"))
    .addSubcommand(command => command.setName("unlock").setDescription("Restore the room's original voice access"))
    .addSubcommand(command => command.setName("rename").setDescription("Rename the lounge you're hosting")
      .addStringOption(option => option.setName("name").setDescription("New lounge name").setMaxLength(80).setRequired(true)))
    .addSubcommand(command => command.setName("limit").setDescription("Set how many people can enter your lounge")
      .addIntegerOption(option => option.setName("members").setDescription("Capacity (0 means no limit)").setMinValue(0).setMaxValue(99).setRequired(true))),

  async execute(interaction, action = interaction.options.getSubcommand()) {
    const { client, guild, options, user } = interaction;
    const t = get_translator(interaction);
    const store = client.store;
    const hub_id = store.get_settings(guild.id).lounge_hub_id;

    if (action === "setup") {
      if (!interaction.memberPermissions?.has(permissions.ManageGuild)) {
        return reply_private(interaction, t("You need Manage Server to set up the lounge.", "Kamu perlu izin Kelola Server untuk mengatur lounge."));
      }
      const selected = options.getChannel("hub");
      if (!selected) {
        store.set_settings(guild.id, { lounge_hub_id: null });
        return reply_private(interaction, t("No new lounges will open. Existing rooms close when empty.", "Lounge baru tidak akan dibuka. Kanal yang ada akan ditutup saat kosong."));
      }

      const hub = guild.channels.cache.get(selected.id);
      if (store.get_lounge(selected.id) || !can_use_hub(guild, hub)) {
        return reply_private(interaction, t("Choose a permanent voice channel where Afterhours can connect, manage channels, and move members.",
          "Pilih kanal suara permanen tempat Afterhours dapat terhubung, mengelola kanal, dan memindahkan anggota."));
      }
      store.set_settings(guild.id, { lounge_hub_id: hub.id });
      return reply_private(interaction, t(`Join <#${hub.id}> to create a temporary voice lounge.`, `Masuk ke <#${hub.id}> untuk membuat lounge suara sementara.`));
    }

    const channel = guild.voiceStates.cache.get(user.id)?.channel;
    const room = channel && store.get_lounge(channel.id);
    if (!room || room.guild_id !== guild.id) {
      return reply_private(interaction, hub_id ? t(`Join <#${hub_id}> to open a lounge, then run the command from there.`,
        `Masuk ke <#${hub_id}> untuk membuka lounge, lalu jalankan perintah dari sana.`) : t("The lounge hub hasn't been set up.", "Hub lounge belum diatur."));
    }

    if (action === "room" || action === "stats") return interaction.reply({ ...create_lounge_view(interaction, room, channel), flags: message_flags.Ephemeral });
    if (["claim", "lock", "unlock"].includes(action)) return manage_access(interaction, action, channel, room);
    if (room.owner_id !== user.id && !interaction.memberPermissions?.has(permissions.ManageChannels)) {
      return reply_private(interaction, t("Only the lounge host or staff can change this room.", "Hanya tuan rumah lounge atau staf yang dapat mengubah kanal ini."));
    }

    await interaction.deferReply({ flags: message_flags.Ephemeral });
    if (action === "rename") {
      const name = options.getString("name", true).trim();
      if (!name) return reply_private(interaction, t("Enter a name for the lounge.", "Masukkan nama lounge."));
      await channel.setName(name, "Afterhours lounge host renamed room");
    } else {
      await channel.setUserLimit(options.getInteger("members", true), "Afterhours lounge host changed capacity");
    }
    return interaction.editReply(create_lounge_view(interaction, room, channel));
  }
};
