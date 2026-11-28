const { ChannelType: C, PermissionFlagsBits: P } = require("discord.js");
const { matching_channels, voice_names, announcement_names, hub_for, resolve_resource } = require("./guild_resources");
const { update_channel } = require("./releases");
const { guild_post } = require("./guild_posts");
const { ensure_ticket_category, ticket_config, post_ticket_panel } = require("./tickets");
const { get_translator } = require("./i18n");
const { create_themed_embed } = require("./theme");

const setups = new Map();
const guide_marker = "Afterhours · Server directory";

async function build_layout(guild) {
  const store = guild.client.store,
    cfg = store.get_settings(guild.id),
    t = get_translator(guild);
  const created = [],
    notices = [];
  function find(types, names) {
    const matches = matching_channels(guild, types, names);
    if (matches.length > 1)
      throw new Error(
        t(
          `Multiple channels match “${names[0]}”. Select a unique name before running setup.`,
          `Ada beberapa kanal yang cocok dengan “${names[0]}”. Gunakan nama unik sebelum menyiapkan server.`
        )
      );
    return matches[0];
  }
  let home;
  async function public_channel(types, names, name, topic, selected) {
    let ch = selected || find(types, names);
    if (!ch) {
      home ??=
        find([C.GuildCategory], ["afterhours station"]) ||
        (await guild.channels.create({
          name: "Afterhours · Station",
          type: C.GuildCategory,
          reason: "Afterhours server layout"
        }));
      ch = await guild.channels.create({ name, type: types[0], parent: home.id, topic, reason: "Afterhours server layout" });
      created.push(ch.name);
    } else if (topic && !ch.topic && ch.permissionsFor(guild.members.me)?.has(P.ManageChannels)) {
      await ch.setTopic(topic, "Afterhours channel guide");
    }
    return ch;
  }
  const guide = await public_channel(
    [C.GuildText],
    ["guide", "server guide", "afterhours guide"],
    "server-guide",
    t(
      "Start here for music, voice rooms, events and private support.",
      "Mulai di sini untuk musik, lounge, acara, dan bantuan privat."
    )
  );
  const music = await public_channel(
    [C.GuildText],
    ["music", "music requests"],
    "music-requests",
    t(
      "Join voice, use /play, then control the session from the Now Playing card.",
      "Masuk ke kanal suara, gunakan /play, lalu kendalikan sesi dari kartu musik."
    )
  );
  let news = update_channel(guild, cfg);
  if (!cfg.updates_disabled && !cfg.updates_channel_id) {
    news = await public_channel(
      [C.GuildText, C.GuildAnnouncement],
      announcement_names,
      "announcements",
      t("Afterhours releases and community news.", "Rilis Afterhours dan berita komunitas."),
      news
    );
    store.set_settings(guild.id, { updates_channel_id: news.id });
  }
  let voice;
  if (!cfg.lounge_disabled) {
    voice = await public_channel([C.GuildVoice], voice_names, "Join to Create", undefined, hub_for(guild, cfg));
    if (store.get_lounge(voice.id))
      throw new Error(t("The hub must be a permanent voice channel.", "Hub harus berupa kanal suara permanen."));
    store.set_settings(guild.id, { lounge_hub_id: voice.id });
  }
  let desk, ticket_post;
  if (!cfg.tickets_disabled) {
    const existing = await resolve_resource(guild.channels, cfg.ticket_category_id, 10003);
    const category = existing || (await ensure_ticket_category(guild));
    store.set_settings(guild.id, { ticket_category_id: category.id });
    const { problem } = await ticket_config(guild, store);
    if (problem) notices.push(problem);
    else {
      desk = await public_channel(
        [C.GuildText],
        ["ticket", "tickets", "support desk", "open a ticket"],
        "support-desk",
        t(
          "Open a private ticket using the button below. Keep order details inside your ticket.",
          "Buka tiket privat dengan tombol di bawah. Simpan detail pesanan di dalam tiket."
        )
      );
      ticket_post = await post_ticket_panel(guild, desk);
    }
  }
  function link(ch, fallback) {
    return ch?.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel) ? `<#${ch.id}>  ·  ${fallback}` : fallback;
  }
  const embed = create_themed_embed(guild.client, t("Server guide", "Panduan server"), "violet")
    .setTitle(t("Find your way around Afterhours", "Jelajahi Afterhours"))
    .setDescription(
      t(
        "Come for a song, stay for the company. Here’s where to start.",
        "Datang untuk musik, menetap untuk berteman. Mulailah di sini."
      )
    )
    .addFields(
      { name: t("Listen together", "Dengarkan bersama"), value: link(music, "`/play` · `/music queue`"), inline: true },
      { name: t("Community calendar", "Kalender komunitas"), value: "`/events` · `/birthday`", inline: true }
    );
  if (voice)
    embed.addFields({ name: t("Your own voice room", "Ruang suaramu"), value: link(voice, "`/lounge room`"), inline: true });
  if (desk)
    embed.addFields({ name: t("Private support", "Bantuan privat"), value: link(desk, "`/ticket open`"), inline: true });
  if (news?.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel))
    embed.addFields({ name: t("Release notes", "Catatan rilis"), value: `<#${news.id}>`, inline: true });
  embed.setFooter({ text: guide_marker });
  const directory = await guild_post(guild, guide, "directory", { embeds: [embed] }, m =>
    m.embeds.some(e => e.footer?.text === guide_marker)
  );
  return { directory, ticket_post, created, notices };
}
function setup_layout(guild) {
  if (!setups.has(guild.id))
    setups.set(
      guild.id,
      build_layout(guild).finally(() => setups.delete(guild.id))
    );
  return setups.get(guild.id);
}
module.exports = { setup_layout };
