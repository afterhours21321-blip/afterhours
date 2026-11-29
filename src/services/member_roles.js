const {
  ActionRowBuilder: action_row_builder,
  MessageFlags: message_flags,
  StringSelectMenuBuilder: select_menu_builder
} = require("discord.js");
const { reply_private } = require("./replies");
const { create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");
const { log_error } = require("./errors");

const self_roles_menu_id = "afterhours_self_roles";
const elevated_permissions = new Set([
  "Administrator", "KickMembers", "BanMembers", "ModerateMembers", "ViewAuditLog", "ViewGuildInsights",
  "ViewCreatorMonetizationAnalytics", "MentionEveryone", "MuteMembers", "DeafenMembers", "MoveMembers",
  "PrioritySpeaker", "PinMessages", "BypassSlowmode", "SetVoiceChannelStatus"
]);

function has_elevated_permissions(permissions) {
  return permissions?.toArray().some(name => name.startsWith("Manage") || elevated_permissions.has(name));
}

function get_role_error(guild, role, actor) {
  const t = get_translator(guild);
  if (!role || role.id === guild.id || role.managed) return t("Choose a regular server role, not @everyone or an integration role.",
    "Pilih peran server biasa, bukan @everyone atau peran integrasi.");
  if (actor && actor.id !== guild.ownerId && !(actor.roles?.highest?.comparePositionTo(role) > 0)) {
    return t("Choose a role below your highest role.", "Pilih peran yang berada di bawah peran tertinggimu.");
  }
  if (!role.editable) return t("Give Afterhours Manage Roles and move its highest role above the role you want to assign.",
     "Beri Afterhours izin Kelola Peran dan pindahkan peran tertingginya ke atas peran yang ingin diberikan.");
  const store = guild.client?.store, settings = store?.get_settings?.(guild.id);
  if (role.id === settings?.ticket_staff_role_id || role.id === settings?.dj_role_id || store?.is_ticket_staff_role?.(guild.id, role.id))
    return t("This role controls an Afterhours desk and cannot be self-assigned.", "Peran ini mengelola layanan Afterhours dan tidak dapat dipilih sendiri.");
  if (has_elevated_permissions(role.permissions) || guild.channels.cache.some(channel => {
    return has_elevated_permissions(channel.permissionOverwrites?.cache.get(role.id)?.allow);
  })) {
    return t("Choose a role without staff permissions, including any channel overrides.", "Pilih peran tanpa izin staf, termasuk pengaturan izin khusus kanal.");
  }
  return null;
}

function get_self_roles(guild, store) {
  const { self_role_ids, auto_role_id } = store.get_onboarding(guild.id);
  return self_role_ids.filter(role_id => role_id !== auto_role_id)
    .map(role_id => guild.roles.cache.get(role_id))
    .filter(role => !get_role_error(guild, role));
}

function create_roles_view(client, member, roles, notice, guild = member?.guild) {
  const t = get_translator({ client, guild });
  const description = roles.length ? t("Pick a role to add or remove it from your profile.", "Pilih peran untuk menambah atau menghapusnya dari profilmu.")
    : t("There are no self-serve roles available right now.", "Tidak ada peran yang dapat dipilih saat ini.");
  const embed = create_themed_embed(client, t("Community", "Komunitas"), "mint")
    .setTitle(t("Pick your roles", "Pilih peranmu"))
    .setDescription(notice ? `${notice}\n\n${description}` : description);

  if (!roles.length) return { embeds: [embed], components: [] };

  const selected = roles.filter(role=>member.roles.cache.has(role.id));
  embed.addFields({name:t("On your profile","Di profilmu"),value:selected.map(role=>`<@&${role.id}>`).join("  ·  ") || t("No interests selected yet.","Belum ada minat yang dipilih.")})
    .setFooter({text:t(`${selected.length} of ${roles.length} selected   ·   Pick again to remove`,`${selected.length} dari ${roles.length} dipilih   ·   Pilih lagi untuk menghapus`)});

  const options = roles.map(role => {
    const has_role = member.roles.cache.has(role.id);
    const action = has_role ? "remove" : "add";
    return { label: `${has_role ? t("Remove", "Hapus") : t("Add", "Tambah")} ${role.name}`.slice(0, 100), value: `${action}:${role.id}` };
  });
  const menu = new select_menu_builder().setCustomId(self_roles_menu_id)
    .setPlaceholder(t("Choose a role", "Pilih peran")).addOptions(options);

  return { embeds: [embed], components: [new action_row_builder().addComponents(menu)] };
}

async function handle_role_menu(interaction) {
  const t = get_translator(interaction);
  if (!interaction.member?.roles?.cache || interaction.member.pending) {
    return reply_private(interaction, t("Finish joining the server before picking roles.", "Selesaikan proses bergabung sebelum memilih peran."));
  }

  const [action, role_id] = (interaction.values[0] ?? "").split(":");
  if (!role_id || !["add", "remove"].includes(action)) return reply_private(interaction, t("That role selection is no longer valid.", "Pilihan peran itu tidak lagi valid."));

  await interaction.deferUpdate();
  const { client, guild } = interaction;
  const member = interaction.member;
  const roles = get_self_roles(guild, client.store);
  const role = roles.find(entry => entry.id === role_id);
  if (!role || !member?.roles?.cache || member.pending) {
    return interaction.editReply(create_roles_view(client, member, [], t("That role is no longer available to you. Try `/roles` again.",
      "Peran tersebut tidak lagi tersedia. Coba `/roles` lagi."), guild));
  }

  try {
    const updated_member = action === "add" ? await member.roles.add(role, "Afterhours self-serve roles")
      : await member.roles.remove(role, "Afterhours self-serve roles");
    const notice = action === "add" ? t(`You now have <@&${role.id}>.`, `Kamu sekarang memiliki <@&${role.id}>.`)
      : t(`Removed <@&${role.id}>.`, `Peran <@&${role.id}> dihapus.`);
    return interaction.editReply(create_roles_view(client, updated_member, roles, notice));
  } catch (error) {
    log_error(`could not update a self-serve role in ${guild.id}`, error);
    return interaction.followUp({
      content: t("I couldn't change that role. Check that Afterhours can still manage it.", "Peran tidak dapat diubah. Pastikan Afterhours masih dapat mengelolanya."),
      flags: message_flags.Ephemeral
    });
  }
}

module.exports = { self_roles_menu_id, get_role_error, get_self_roles, create_roles_view, handle_role_menu };
