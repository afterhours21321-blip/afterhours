const { MessageFlags: message_flags, PermissionFlagsBits: permissions } = require("discord.js");
const { reply_private } = require("./replies");
const { get_translator } = require("./i18n");

function parse_choices(input, max_length = 55, t = english => english) {
  const choices = input.split("|").map(choice => choice.trim());

  if (choices.length < 2 || choices.length > 10 || choices.some(choice => !choice)) {
    return { error: t("Enter 2–10 non-empty choices separated by `|`.", "Masukkan 2–10 pilihan yang tidak kosong dan pisahkan dengan `|`.") };
  }
  if (choices.some(choice => choice.length > max_length)) {
    return { error: t(`Keep each choice to ${max_length} characters or fewer.`, `Batasi setiap pilihan hingga ${max_length} karakter.`) };
  }
  if (new Set(choices.map(choice => choice.toLowerCase())).size !== choices.length) {
    return { error: t("Each choice has to be different.", "Setiap pilihan harus berbeda.") };
  }

  return { choices };
}

function create_poll(question, choices, duration, allow_multiple = false) {
  return {
    question: { text: question },
    answers: choices.map(text => ({ text })),
    duration,
    allowMultiselect: allow_multiple
  };
}

function get_send_permission(channel) {
  return channel.isThread() ? permissions.SendMessagesInThreads : permissions.SendMessages;
}

function get_poll_permission_error(channel, bot_permissions, t = get_translator(channel)) {
  if (!channel?.isSendable()) return t("Polls need a text channel the bot can post in.", "Jajak pendapat memerlukan kanal teks tempat bot dapat mengirim pesan.");

  if (!bot_permissions?.has([permissions.ViewChannel, get_send_permission(channel), permissions.SendPolls])) {
    return t("Afterhours needs View Channel, Send Messages (or Send Messages in Threads), and Send Polls here.",
      "Afterhours memerlukan izin Lihat Kanal, Kirim Pesan (atau Kirim Pesan di Utas), dan Kirim Jajak Pendapat.");
  }

  return null;
}

async function publish_poll(interaction, poll) {
  const t = get_translator(interaction);
  const error = get_poll_permission_error(interaction.channel, interaction.appPermissions, t);
  if (error) return reply_private(interaction, error);
  if (!interaction.memberPermissions?.has(permissions.SendPolls)) {
    return reply_private(interaction, t("You need the Send Polls permission to start a poll here.", "Kamu perlu izin Kirim Jajak Pendapat untuk memulai pemungutan suara."));
  }
  if (!interaction.memberPermissions.has(get_send_permission(interaction.channel))) {
    return reply_private(interaction, t("You need permission to post messages here to start a poll.", "Kamu perlu izin mengirim pesan di sini untuk membuat jajak pendapat."));
  }

  await interaction.deferReply({ flags: message_flags.Ephemeral });
  const message = await interaction.channel.send({ poll });
  interaction.client.store?.increment_count?.(interaction.guild.id,"polls");
  return interaction.editReply(t(`Poll posted: ${message.url}`, `Jajak pendapat dikirim: ${message.url}`));
}

module.exports = { parse_choices, create_poll, get_poll_permission_error, publish_poll };
