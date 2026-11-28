const {
  ActionRowBuilder: action_row_builder,
  ButtonBuilder: button_builder,
  ButtonStyle: button_style,
  GatewayIntentBits: gateway_intents,
  PermissionFlagsBits: permissions
} = require("discord.js");
const { get_role_error } = require("./member_roles");
const { create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");
const { log_error } = require("./errors");
const { is_quiet } = require("./clock");

function onboarding_setup(t) {
  return t("Enable Server Members Intent in the Discord Developer Portal, set `enable_member_onboarding=true` in `.env`, and restart Afterhours.",
    "Aktifkan Server Members Intent di Discord Developer Portal, atur `enable_member_onboarding=true` di `.env`, lalu mulai ulang Afterhours.");
}

function is_onboarding_enabled(client) {
  return client.options?.intents?.has(gateway_intents.GuildMembers) ?? false;
}

function can_send_welcome(guild, channel) {
  return channel?.isSendable() && channel.permissionsFor(guild.members.me)?.has([
    permissions.ViewChannel, permissions.SendMessages, permissions.EmbedLinks
  ]);
}

function create_welcome_view(guild, user, settings) {
  const t = get_translator(guild);
  const message = settings.welcome_message || t("Make yourself at home. Grab a role, say hello, or drop a song you’ve had on repeat.",
    "Selamat bersantai. Pilih peran, sapa anggota lain, atau bagikan lagu yang sering kamu putar.");
  const embed = create_themed_embed(guild.client, t("Welcome", "Sambutan"), "mint")
    .setTitle(t(`Welcome to ${guild.name}!`, `Selamat datang di ${guild.name}!`))
    .setDescription(`<@${user.id}>\n\n${message}`)
    .addFields({name:t("Find your people","Temukan teman"),value:"`/roles`  ·  `/events`",inline:true},
      {name:t("Join the night shift","Mulai bersantai"),value:"`/play`  ·  `/icebreaker`",inline:true})
    .setFooter({ text: t(`${guild.memberCount.toLocaleString("en")} members · Start with /help`,
      `${guild.memberCount.toLocaleString("id-ID")} anggota · Mulai dengan /help`) });
  const avatar = user.displayAvatarURL?.({ size: 256 });
  if (avatar) embed.setThumbnail(avatar);

  const rules_channel = settings.rules_channel_id && guild.channels.cache.get(settings.rules_channel_id);
  const components = rules_channel ? [new action_row_builder().addComponents(
    new button_builder().setStyle(button_style.Link).setLabel(t("Read the rules", "Baca aturan")).setURL(
      `https://discord.com/channels/${guild.id}/${rules_channel.id}`
    )
  )] : [];

  return { embeds: [embed], components };
}

async function onboard_member(member) {
  if (member.user.bot || member.pending) return;

  const { guild, user } = member;
  const settings = member.client.store.get_onboarding(guild.id);
  const role = settings.auto_role_id && guild.roles.cache.get(settings.auto_role_id);
  if (role && !member.roles.cache.has(role.id) && !get_role_error(guild, role)) {
    try {
      await member.roles.add(role, "Afterhours role for new members");
    } catch (error) {
      log_error(`could not assign the join role in ${guild.id}`, error);
    }
  }

  const welcome_channel = settings.welcome_channel_id && guild.channels.cache.get(settings.welcome_channel_id);
  if (can_send_welcome(guild, welcome_channel) && !is_quiet(member.client.store.get_settings(guild.id))) await welcome_channel.send(create_welcome_view(guild, user, settings));
}

module.exports = { onboarding_setup, is_onboarding_enabled, can_send_welcome, create_welcome_view, onboard_member };
