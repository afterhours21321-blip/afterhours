const { ChannelType: channel_type, MessageFlags: message_flags, PermissionFlagsBits: permissions, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { hub_problem, create_lounge_view, recover_lounges, last_failures } = require("../../services/lounge");
const { hub_for, unique_channel, voice_names, resolve_resource } = require("../../services/guild_resources");
const { log_error } = require("../../services/errors");
const { manage_access } = require("../../services/lounge_lock");
const { get_translator } = require("../../services/i18n");
const { reply_private } = require("../../services/replies");

module.exports = {
  data: new slash_command_builder().setName("lounge").setDescription("Open temporary voice rooms and manage your lounge")
    .addSubcommand(command => command.setName("setup").setDescription("Set or reconnect the existing join-to-create voice hub (Manage Server)")
      .addChannelOption(option => option.setName("hub").setDescription("Voice channel members join to open a lounge")
        .addChannelTypes(channel_type.GuildVoice)))
    .addSubcommand(command => command.setName("room").setDescription("See the lounge you're in or where to open one"))
    .addSubcommand(command => command.setName("disable").setDescription("Disable join-to-create for this server (Manage Server)"))
    .addSubcommand(command => command.setName("diagnose").setDescription("Check the live hub, permissions and last room creation error"))
    .addSubcommand(command => command.setName("stats").setDescription("See session duration, arrivals, peak listeners and activity"))
    .addSubcommand(command => command.setName("claim").setDescription("Take over your current lounge after its host leaves"))
    .addSubcommand(command => command.setName("transfer").setDescription("Hand your current lounge to another listener and restore its normal access")
      .addUserOption(o => o.setName("member").setDescription("New host in this lounge").setRequired(true)))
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
    const config = store.get_settings(guild.id);
    const current_hub = hub_for(guild, config);
    const hub_id = current_hub?.id;
    if (action === "diagnose") {
      const last = last_failures.get(guild.id);
      const detail = config.lounge_disabled ? t("Disabled by staff.","Dinonaktifkan oleh staf.") : hub_problem(guild, current_hub, t) || t("Hub permissions are ready.","Izin hub sudah siap.");
      return reply_private(interaction, `${hub_id ? `<#${hub_id}> · ` : ""}${detail}${last ? `\n<t:${Math.floor(last.at/1000)}:R> · ${last.problem}` : ""}`);
    }

    if (action === "setup" || action === "disable") {
      if (!interaction.memberPermissions?.has(permissions.ManageGuild)) {
        return reply_private(interaction, t("You need Manage Server to set up the lounge.", "Kamu perlu izin Kelola Server untuk mengatur lounge."));
      }
      if (action === "disable") {
        store.set_settings(guild.id, { lounge_hub_id: null, lounge_disabled: 1 });
        return reply_private(interaction, t("No new lounges will open. Existing rooms close when empty.", "Lounge baru tidak akan dibuka. Kanal yang ada akan ditutup saat kosong."));
      }

      await interaction.deferReply({ flags: message_flags.Ephemeral });
      const selected = options.getChannel("hub");
      const hub = selected ? await resolve_resource(guild.channels, selected.id, 10003) : current_hub || unique_channel(guild,[channel_type.GuildVoice],voice_names);
      const reason = hub_problem(guild, hub, t);
      if (reason) return reply_private(interaction, reason);
      if (store.get_lounge(hub.id)) return reply_private(interaction,t("Choose a permanent voice channel.","Pilih kanal suara permanen."));
      store.set_settings(guild.id, { lounge_hub_id: hub.id, lounge_disabled: 0 });
      void recover_lounges(guild).catch(e => log_error("lounge setup recovery", e));
      return reply_private(interaction, t(`Join <#${hub.id}> to create a temporary voice lounge.`, `Masuk ke <#${hub.id}> untuk membuat lounge suara sementara.`));
    }

    const channel = guild.voiceStates.cache.get(user.id)?.channel;
    const room = channel && store.get_lounge(channel.id);
    if (!room || room.guild_id !== guild.id) {
      return reply_private(interaction, hub_id ? t(`Join <#${hub_id}> to open a lounge, then run the command from there.`,
        `Masuk ke <#${hub_id}> untuk membuka lounge, lalu jalankan perintah dari sana.`) : t("The lounge hub hasn't been set up.", "Hub lounge belum diatur."));
    }

    if (action === "room" || action === "stats") return interaction.reply({ ...create_lounge_view(interaction, room, channel), flags: message_flags.Ephemeral });
    if (["claim", "transfer", "lock", "unlock"].includes(action)) return manage_access(interaction, action, channel, room);
    if (room.owner_id !== user.id && !channel.permissionsFor(interaction.member)?.has(permissions.ManageChannels)) {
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
