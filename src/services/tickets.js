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

const ticket_open_button = "ticket_open";
const ticket_close_button = "ticket_close";
const active_opens = new Set();
const active_closes = new Set();
const member_access = [permissions.ViewChannel, permissions.SendMessages, permissions.ReadMessageHistory];
const bot_access = [...member_access, permissions.EmbedLinks, permissions.ManageChannels, permissions.ManageRoles];

function can_manage_category(guild, category) {
  return category?.type === channel_type.GuildCategory && category.permissionsFor(guild.members.me)?.has(bot_access);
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

async function open_ticket(interaction, subject) {
  const { client, guild, user } = interaction;
  const t = get_translator(interaction);
  const store = client.store;
  const settings = store.get_settings(guild.id);
  const category = guild.channels.cache.get(settings.ticket_category_id);
  const staff = guild.roles.cache.get(settings.ticket_staff_role_id);
  const bot_member = guild.members.me;
  if (!category || !staff || staff.id === guild.id) {
    return reply_private(interaction, t("Tickets are not set up. Ask server staff to use `/ticket setup`.",
      "Tiket belum diatur. Minta staf server menggunakan `/ticket setup`."));
  }
  if (!bot_member || !can_manage_category(guild, category)) {
    return reply_private(interaction, t("Afterhours can't manage the ticket category. Ask staff to check my permissions.",
      "Afterhours tidak dapat mengelola kategori tiket. Minta staf memeriksa izin saya."));
  }

  await interaction.deferReply({ flags: message_flags.Ephemeral });
  const key = `${guild.id}:${user.id}`;
  if (active_opens.has(key)) return reply_private(interaction, t("Your ticket is already opening.", "Tiketmu sedang dibuka."));

  active_opens.add(key);
  try {
    const existing = store.get_open_ticket(guild.id, user.id);
    if (existing) {
      let channel = guild.channels.cache.get(existing.channel_id);
      if (!channel) {
        try {
          channel = await guild.channels.fetch(existing.channel_id);
        } catch (error) {
          if (Number(get_error_code(error)) !== 10003) throw error;
        }
      }
      if (channel) return reply_private(interaction, t(`You already have a ticket: <#${channel.id}>.`, `Kamu sudah memiliki tiket: <#${channel.id}>.`));
      store.close_ticket(existing.channel_id, guild.id);
    }

    const channel = await guild.channels.create({
      name: `ticket-${user.id.slice(-8)}`,
      type: channel_type.GuildText,
      parent: category.id,
      permissionOverwrites: [
        { id: guild.id, type: overwrite_type.Role, deny: [permissions.ViewChannel] },
        { id: staff.id, type: overwrite_type.Role, allow: member_access },
        { id: user.id, type: overwrite_type.Member, allow: member_access },
        { id: bot_member.id, type: overwrite_type.Member, allow: bot_access }
      ],
      reason: "Afterhours private support ticket"
    });

    try {
      store.add_ticket(channel.id, guild.id, user.id, staff.id);
    } catch (error) {
      await channel.delete("Afterhours could not save the new ticket").catch(cleanup_error => log_error("could not clean up unsaved ticket", cleanup_error));
      throw error;
    }

    await channel.send(create_ticket_card(interaction, subject)).catch(error => log_error("could not post ticket header", error));
    void notify_event(client, guild.id, t(`**Support ticket opened** · <#${channel.id}>`, `**Tiket bantuan dibuka** · <#${channel.id}>`));
    return reply_private(interaction, t(`Your private ticket is ready: <#${channel.id}>.`, `Tiket privatmu siap: <#${channel.id}>.`));
  } catch (error) {
    log_error("could not open support ticket", error);
    return reply_private(interaction, t("I couldn't open the ticket. Ask staff to check the category and bot permissions.",
      "Saya tidak dapat membuka tiket. Minta staf memeriksa kategori dan izin bot."));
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

module.exports = { ticket_open_button, ticket_close_button, can_manage_category, create_ticket_panel, open_ticket, close_ticket };
