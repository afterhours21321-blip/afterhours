const {
  ActionRowBuilder: action_row_builder, ButtonBuilder: button_builder, ButtonStyle: button_style,
  ChannelType: channel_type, MessageFlags: message_flags, OverwriteType: overwrite_type, PermissionFlagsBits: permissions,
  escapeMarkdown: escape_markdown
} = require("discord.js");
const { get_translator } = require("./i18n");
const { create_themed_embed } = require("./theme");
const { reply_private } = require("./replies");
const { notify_event } = require("./event_notifier");
const { get_error_code, log_error } = require("./errors");
const { resolve_resource, missing_permissions, unique_channel, normalized_name, private_category_name } = require("./guild_resources");
const { guild_post } = require("./guild_posts");

const ticket_open_button = "ticket_open";
const ticket_close_button = "ticket_close";
const active_opens = new Set();
const active_closes = new Set();
const member_access = [permissions.ViewChannel, permissions.SendMessages, permissions.ReadMessageHistory];
const bot_access = [...member_access, permissions.EmbedLinks, permissions.ManageChannels, permissions.ManageRoles];

function can_manage_category(guild, category) {
  return category?.type === channel_type.GuildCategory && category.permissionsFor(guild.members.me)?.has(bot_access);
}

function dedicated_category(guild) {
  const ch = unique_channel(guild, [channel_type.GuildCategory], [normalized_name(private_category_name)]);
  return ch?.permissionOverwrites.cache.get(guild.id)?.deny.has(permissions.ViewChannel) ? ch : null;
}

async function ticket_config(guild, store) {
  const t = get_translator(guild), cfg = store.get_settings(guild.id);
  if (cfg.tickets_disabled) return { problem: t("New tickets are disabled. Staff can run `/ticket setup`.", "Tiket baru dinonaktifkan. Staf bisa menjalankan `/ticket setup`.") };
  const category = cfg.ticket_category_id ? await resolve_resource(guild.channels,cfg.ticket_category_id,10003) : dedicated_category(guild);
  if (category?.type !== channel_type.GuildCategory) return {problem:t("No ticket category is available. Staff: run `/ticket setup` to create one.","Kategori tiket belum tersedia. Staf: jalankan `/ticket setup` untuk membuatnya.")};
  const staff = await resolve_resource(guild.roles,cfg.ticket_staff_role_id,10011);
  const onboarding = store.get_onboarding(guild.id);
  if (staff && (onboarding.auto_role_id === staff.id || onboarding.self_role_ids.includes(staff.id)))
    return { problem: t("Select a support role that is not an onboarding or self-serve role.", "Pilih peran bantuan yang bukan peran otomatis atau pilihan anggota.") };
  if (cfg.ticket_staff_role_id && (!staff || staff.managed || staff.id === guild.id)) return {problem:t("The saved support role is unavailable. Select a regular role with `/ticket setup`.","Peran bantuan tidak tersedia. Pilih peran biasa dengan `/ticket setup`.")};
  const bot = guild.members.me || await guild.members.fetchMe();
  if (bot.permissions && !bot.permissions.has(permissions.ManageRoles)) return {problem:t("Grant Manage Roles on the bot’s server role so it can archive private tickets.","Berikan Kelola Peran pada peran server bot agar bot bisa mengarsipkan tiket privat.")};
  const missing = missing_permissions(category, bot, bot_access);
  if (missing.length) return {problem:`${t("Missing in the ticket category","Izin kurang di kategori tiket")}: ${missing.join(", ")}.`};
  if (category.children?.cache?.size >= 50) return {problem:t("The ticket category is full. Choose another category or move archived tickets.","Kategori tiket penuh. Pilih kategori lain atau pindahkan arsip tiket.")};
  return {category, staff, bot};
}

const provisioning = new Map();
async function ensure_ticket_category(guild) {
  if (provisioning.has(guild.id)) return provisioning.get(guild.id);
  const create = async () => {
    const existing = dedicated_category(guild);
    if (existing) return existing;
    return guild.channels.create({name:private_category_name, type:channel_type.GuildCategory,
      permissionOverwrites:[{id:guild.id,type:overwrite_type.Role,deny:[permissions.ViewChannel]},
        {id:guild.members.me.id,type:overwrite_type.Member,allow:[...member_access,permissions.EmbedLinks]}], reason:"Afterhours private ticket area"});
  };
  const task = create().finally(()=>provisioning.delete(guild.id));
  provisioning.set(guild.id,task);
  return task;
}

function post_ticket_panel(guild, channel) {
  return guild_post(guild, channel, `ticket-panel:${channel.id}`, create_ticket_panel(guild.client, guild),
    m => m.components.some(row => row.components?.some(button => button.customId === ticket_open_button)));
}

function create_ticket_panel(client, interaction) {
  const t = get_translator(interaction);
  const embed = create_themed_embed(client, t("Support", "Bantuan"), "blue")
    .setTitle(t("The support desk", "Meja bantuan"))
    .setDescription(t("Need help with Afterhours or a store order? Open a ticket below and tell us what happened.","Perlu bantuan terkait Afterhours atau pesanan toko? Buka tiket lalu ceritakan masalahmu."))
    .addFields({name:t("Who can see it?","Siapa yang bisa melihat?"),value:t("You and the support team.","Kamu dan tim bantuan."),inline:true},
      {name:t("What to bring","Yang perlu disiapkan"),value:t("For orders, include the order ID.","Untuk pesanan, sertakan ID pesanan."),inline:true});
  const button = new button_builder().setCustomId(ticket_open_button).setStyle(button_style.Primary).setEmoji("🎫")
    .setLabel(t("Open ticket", "Buka tiket"));
  return { embeds: [embed], components: [new action_row_builder().addComponents(button)] };
}

function create_ticket_card(interaction, subject) {
  const { client, user } = interaction;
  const t = get_translator(interaction);
  const embed = create_themed_embed(client, t("Support", "Bantuan"), "blue")
    .setTitle(t("Private support ticket", "Tiket bantuan privat"))
    .setDescription(t(`Welcome, <@${user.id}>. A staff member can help here. Closing the ticket archives the channel for staff.`,
      `Selamat datang, <@${user.id}>. Staf dapat membantu di sini. Menutup tiket akan mengarsipkan kanal untuk staf.`))
    .setFooter({text:t("Support desk   ·   Staff: /ticket claim or /ticket priority","Meja bantuan   ·   Staf: /ticket claim atau /ticket priority")});
  if (subject) embed.addFields({ name: t("Subject", "Topik"), value: escape_markdown(subject) });
  const button = new button_builder().setCustomId(ticket_close_button).setStyle(button_style.Danger)
    .setLabel(t("Close and archive", "Tutup dan arsipkan"));
  return { embeds: [embed], components: [new action_row_builder().addComponents(button)] };
}

async function open_ticket(interaction, subject, kind="general") {
  const { client, guild, user } = interaction;
  const t = get_translator(interaction);
  const store = client.store;
  await interaction.deferReply({ flags: message_flags.Ephemeral });
  const key = `${guild.id}:${user.id}`;
  if (active_opens.has(key)) return reply_private(interaction, t("Your ticket is already opening.", "Tiketmu sedang dibuka."));

  active_opens.add(key);
  try {
    const existing = store.get_open_ticket(guild.id, user.id);
    if (existing) {
      const channel = await resolve_resource(guild.channels, existing.channel_id, 10003);
      if (channel) return reply_private(interaction, t(`You already have a ticket: <#${channel.id}>.`, `Kamu sudah memiliki tiket: <#${channel.id}>.`));
      store.close_ticket(existing.channel_id, guild.id);
    }

    const { category, staff, bot, problem } = await ticket_config(guild, store);
    if (problem) return reply_private(interaction, problem);
    const retry = store.take_cooldown(guild.id, user.id, "open_ticket", 120000);
    if (retry) return reply_private(interaction, t(`You can start another ticket <t:${Math.ceil(retry/1000)}:R>.`, `Kamu bisa membuka tiket lagi <t:${Math.ceil(retry/1000)}:R>.`));
    const channel = await guild.channels.create({
      name: `ticket-${user.id.slice(-8)}`,
      type: channel_type.GuildText,
      parent: category.id,
      permissionOverwrites: [
        { id: guild.id, type: overwrite_type.Role, deny: [permissions.ViewChannel] },
        ...(staff ? [{ id: staff.id, type: overwrite_type.Role, allow: member_access }] : []),
        { id: user.id, type: overwrite_type.Member, allow: member_access },
        { id: bot.id, type: overwrite_type.Member, allow: [...member_access, permissions.EmbedLinks] }
      ],
      reason: "Afterhours private support ticket"
    });

    try {
      store.add_ticket(channel.id, guild.id, user.id, staff?.id ?? "");
    } catch (error) {
      await channel.delete("Afterhours could not save the new ticket").catch(cleanup_error => log_error("could not clean up unsaved ticket", cleanup_error));
      throw error;
    }

    try {
      const payload=create_ticket_card(interaction,subject);
      const intro=store.ticket_intro(guild.id,kind);
      if (intro) payload.embeds[0].addFields({name:t("Getting started","Langkah awal"),value:escape_markdown(intro).slice(0,1024)});
      await channel.send({...payload,allowedMentions:{parse:[]}});
    }
    catch (error) {
      log_error("ticket header",error);
      return reply_private(interaction,t(`Your ticket is <#${channel.id}>. I couldn’t post its controls. Staff: check Send Messages and Embed Links; /ticket close still works.`,
        `Tiketmu ada di <#${channel.id}>. Panel gagal dikirim. Staf: periksa Kirim Pesan dan Sematkan Tautan; /ticket close tetap bisa dipakai.`));
    }
    void notify_event(client, guild.id, t(`**Support ticket opened** · <#${channel.id}>`, `**Tiket bantuan dibuka** · <#${channel.id}>`));
    return reply_private(interaction, t(`Your private ticket is ready: <#${channel.id}>.`, `Tiket privatmu siap: <#${channel.id}>.`));
  } catch (error) {
    log_error("could not open support ticket", error);
    return reply_private(interaction, t("Discord couldn’t open the ticket. Ask staff to run `/ticket diagnose` and check Manage Channels and Manage Roles on the bot’s server role.",
      "Discord gagal membuka tiket. Minta staf menjalankan `/ticket diagnose` dan memeriksa Kelola Kanal serta Kelola Peran pada peran bot."));
  } finally {
    active_opens.delete(key);
  }
}

async function close_ticket(interaction) {
  const { client, guild, user, channel } = interaction;
  const t = get_translator(interaction);
  const ticket = channel && client.store.get_ticket(channel.id);
  if (!ticket || ticket.guild_id !== guild.id || ticket.closed_at !== null) {
    return reply_private(interaction, t("This is not an open Afterhours ticket.", "Ini bukan tiket Afterhours yang masih terbuka."));
  }
  const is_staff = interaction.memberPermissions?.has(permissions.ManageGuild) || interaction.member?.roles?.cache?.has(ticket.staff_role_id);
  if (ticket.opener_id !== user.id && !is_staff) {
    return reply_private(interaction, t("Only the opener or support staff can close this ticket.", "Hanya pembuka tiket atau staf bantuan yang dapat menutup tiket ini."));
  }

  await interaction.deferReply({ flags: message_flags.Ephemeral });
  if (active_closes.has(channel.id)) return reply_private(interaction, t("This ticket is already closing.", "Tiket ini sedang ditutup."));
  active_closes.add(channel.id);
  try {
    await channel.permissionOverwrites.edit(ticket.opener_id, { ViewChannel: false, SendMessages: false }, {
      type: overwrite_type.Member, reason: "Afterhours ticket archived"
    });
    const result = client.store.close_ticket(channel.id, guild.id);
    if (result.changes) {
      if (interaction.isButton?.() && interaction.message?.editable) await interaction.message.edit({components:[]}).catch(e=>log_error("archived ticket controls",e));
      const notice = t("Ticket closed. The channel was kept for staff.", "Tiket ditutup. Kanal disimpan untuk staf.");
      void notify_event(client, guild.id, t(`**Support ticket closed** · <#${channel.id}>`, `**Tiket bantuan ditutup** · <#${channel.id}>`));
      await channel.send(notice).catch(error => log_error("could not post ticket close notice", error));
      return reply_private(interaction, notice);
    }
    return reply_private(interaction, t("This ticket is already closed.", "Tiket ini sudah ditutup."));
  } catch (error) {
    log_error("could not close support ticket", error);
    return reply_private(interaction, t("I couldn't archive this ticket. Ask staff to check the bot's permissions.",
      "Saya tidak dapat mengarsipkan tiket ini. Minta staf memeriksa izin bot."));
  } finally {
    active_closes.delete(channel.id);
  }
}

module.exports = { ticket_open_button, ticket_close_button, can_manage_category, create_ticket_panel, open_ticket, close_ticket,
  dedicated_category, ticket_config, ensure_ticket_category, post_ticket_panel };
