const { SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { create_themed_embed, create_progress_bar } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");
const { extend_command, text, member:member_option, bool, page, page_of, card, send_card, clean } = require("../../services/command_tools");
const { reply_private } = require("../../services/replies");

const base = {
  data: new slash_command_builder()
    .setName("profile")
    .setDescription("Show a member's Afterhours profile")
    .addSubcommand(sub=>sub.setName("view").setDescription("Show a member’s profile card")
      .addUserOption(option => option.setName("member").setDescription("Member to look up (default: you)"))),

  async execute(interaction) {
    const t = get_translator(interaction);
    const locale = t("en", "id-ID");
    const user = interaction.options.getUser("member") ?? interaction.user;
    const member = interaction.guild.members.cache.get(user.id) ?? interaction.options.getMember("member");
    const { level, reputation, xp, position, progress_xp, needed_xp } = interaction.client.store.get_member_stats(interaction.guildId, user.id);
    const joined_at = member?.joinedTimestamp ?? Date.parse(member?.joined_at);
    const profile = interaction.client.store.profile(interaction.guildId,user.id);

    const embed = create_themed_embed(interaction.client, t("Social", "Sosial"), "rose")
      .setTitle(`${member?.displayName ?? user.displayName} · ${t("Profile", "Profil")}`)
      .setDescription(profile.bio ? `<@${user.id}>\n\n${clean(profile.bio)}` : `<@${user.id}>`)
      .setThumbnail(member?.displayAvatarURL?.() ?? user.displayAvatarURL())
      .addFields(
        { name: "Level", value: String(level), inline: true },
        { name: t("Reputation", "Reputasi"), value: reputation.toLocaleString(locale), inline: true },
        { name: t("Server rank", "Peringkat server"), value: position ? `#${position} · ${xp.toLocaleString(locale)} XP` : t("Unranked", "Belum ada peringkat"), inline: true },
        { name: t("Joined this server", "Bergabung ke server"), value: joined_at ? `<t:${Math.floor(joined_at / 1000)}:D>` : "—", inline: true }
      );

    if (profile.accent) embed.setColor(profile.accent);
    const title=interaction.client.store.profile_title(interaction.guildId,user.id);
    if (title) embed.addFields({name:t("Title","Gelar"),value:title,inline:true});
    embed.addFields({ name: t(`Next: level ${level + 1}`, `Berikutnya: level ${level + 1}`), value: `${create_progress_bar(progress_xp, needed_xp)}  ${progress_xp} / ${needed_xp} XP` });
    const badges = interaction.client.store.badges(interaction.guildId,user.id);
    if (badges.length) embed.addFields({name:t("Badge shelf","Rak lencana"),value:badges.slice(0,3).join("  ·  ")});
    return interaction.reply({ embeds: [embed],allowedMentions:{parse:[]} });
  }
};

module.exports = extend_command(base,{
  actions:{
    preferences:["Set your private clock and level-up notification preferences in this server",text("zone","IANA zone, or server to use the server clock",{max:80}),bool("level_notices","Announce your chat level-ups when enabled by staff")],
    journal:["Explore personal milestones, claim stamps and unlock profile titles"],
    listening:["See your private recent YouTube requests or change history consent", bool("save", "Save up to 25 track starts; false erases your history"), page],
    quests:["See your private daily puzzle and weekly XP quest"],
    badges:["Browse a member’s earned badges",member_option("member","Member to view (default: you)"),page],
    customization:["Personalize your public profile card",text("accent","Hex color, e.g. #AD91FF",{max:7}),text("bio","Short public bio",{max:160}),bool("reset","Restore your default card")]
  },
  execute(i,action) {
    if (action === "journal") return require("../../features/member_journal").open_journal(i);
    if (action === "quests") return require("../../features/challenge").show_challenge(i);
    const s = i.client.store, t = get_translator(i), g = i.guildId, u = i.user.id, o = i.options;
    if (action === "preferences") {
      const old=s.preferences(g,u), raw=o.getString("zone")?.trim(), notices=o.getBoolean("level_notices") ?? Boolean(old.level_notices);
      const zone=raw==="server" ? null : raw ? require("../../services/clock").timezone(raw) : old.zone;
      if(raw && raw!=="server" && !zone) return reply_private(i,t("Use an IANA time zone such as Asia/Jakarta, or server.","Gunakan zona IANA seperti Asia/Jakarta, atau server."));
      if(raw || o.getBoolean("level_notices")!=null) s.set_preferences(g,u,zone,notices);
      return send_card(i,card(i,t("Preferences","Preferensi"),t("Your server preferences","Preferensimu di server"),`${t("Clock","Jam")}: **${zone ?? t("Server default","Bawaan server")}**\n${t("Chat level notices","Notifikasi level")}: **${notices?t("On","Aktif"):t("Off","Nonaktif")}**`,"blue"),true);
    }
    if (action === "listening") {
      const save = o.getBoolean("save");
      if (save != null) s.set_history(g,u,save);
      if (!s.history_enabled(g,u)) return reply_private(i,t("History is off. Use save:true to remember your last 25 YouTube requests that start playback.", "Riwayat nonaktif. Pilih save:true untuk menyimpan 25 permintaan YouTube terakhir yang mulai diputar."));
      const recent = page_of(s.recent_tracks(g,u),o.getInteger("page"),5);
      const lines = recent.rows.map(r => `[${clean(r.title)}](https://www.youtube.com/watch?v=${r.video}) · <t:${Math.floor(r.started/1000)}:R>`);
      return send_card(i,card(i,t("Record shelf","Rak rekaman"),t("Your recent track starts","Lagu terakhirmu"),lines.join("\n\n") || t("No tracks yet. Queue a YouTube recording with `/play`.", "Belum ada lagu. Tambahkan rekaman YouTube dengan `/play`."),"blue").setFooter({text:`${recent.footer} · ${t("Only you · save:false to erase", "Hanya kamu · save:false untuk menghapus")}`}),true);
    }
    if (action === "badges") {
      const who = o.getUser("member") ?? i.user, badges = page_of(s.badges(g,who.id),o.getInteger("page"));
      return send_card(i,card(i,t("Profile","Profil"),t("Badge shelf","Rak lencana"),`<@${who.id}>\n\n`+(badges.rows.map(b=>`✦  **${clean(b)}**`).join("\n") || t("No badges yet.","Belum memiliki lencana.")),"gold").setFooter({text:badges.footer}));
    }
    const old = s.profile(g,u), reset = o.getBoolean("reset"), color = reset ? null : o.getString("accent") ?? old.accent;
    if (color && !/^#?[a-f0-9]{6}$/i.test(color)) return reply_private(i,t("Enter a six-digit hex color such as #AD91FF.","Masukkan enam digit warna heksadesimal, misalnya #AD91FF."));
    const accent = color && `#${color.replace("#","")}`, bio = reset ? null : o.getString("bio")?.trim() ?? old.bio;
    s.set_profile(g,u,accent,bio);
    const embed = card(i,t("Profile studio","Studio profil"),i.user.displayName ?? i.user.username,bio ? clean(bio) : t("Your profile card","Kartu profilmu"),"rose").setThumbnail(i.user.displayAvatarURL()).setFooter({text:t("Saved   ·   /profile view","Disimpan   ·   /profile view")});
    if (accent) embed.setColor(accent);
    return send_card(i,embed,true);
  }
});
