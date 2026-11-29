const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits: P } = require("discord.js");
const {
  text,
  integer,
  bool,
  channel,
  member,
  page,
  card,
  send_card,
  staff,
  staff_only,
  can_post,
  clean,
  stamp,
  page_of,
  private_flags
} = require("../services/command_tools");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");
const { event_time, birthday_day, timezone, time_pattern } = require("../services/clock");

const badge_name = text("badge", "Badge name from /community badge_types", { required: true, max: 32 });
const actions = {
  event_capacity: ["Set seats for an event in this channel; 0 removes the limit (Manage Server)",text("id","Event reference",{required:true,max:20}),integer("seats","Maximum confirmed guests",{required:true,min:0,max:1000})],
  time: ["Convert a local date to a Discord timestamp everyone can read", text("date", "YYYY-MM-DD HH:mm", {required:true,max:16}), text("zone", "IANA time zone (defaults to the server clock)", {max:80})],
  event_edit: ["Edit an upcoming event in its original channel (Manage Server)", text("id", "Event reference from the event card", {required:true,max:20}),
    text("title", "New title", {max:80}), text("description", "New event details", {max:800}), text("date", "New local date as YYYY-MM-DD HH:mm", {max:16})],
  event_cancel: ["Cancel an upcoming event and close RSVPs (Manage Server)", text("id", "Event reference from the event card", {required:true,max:20})],
  event_create: [
    "Post an event with RSVP buttons in this channel (Manage Server)",
    text("title", "Event name", { required: true, max: 80 }),
    text("date", "YYYY-MM-DD HH:mm in the server timezone", { required: true, max: 16 }),
    text("description", "What is planned?", { required: true, max: 800 }),integer("seats","Optional capacity; additional guests join the waitlist",{min:1,max:1000})
  ],
  event_list: ["Browse upcoming events you can access", page],
  birthday: [
    "Privately set, view or delete your month and day; sharing is opt-in",
    text("date", "MM-DD (no year)", { max: 5 }),
    bool("share", "Allow a birthday announcement in this server"),
    bool("delete", "Delete your birthday")
  ],
  announcements: [
    "Set the birthday announcement channel, or omit it to disable (Manage Server)",
    channel("channel", "Birthday announcements")
  ],
  timezone: [
    "Set the server clock for events, reminders and birthdays (Manage Server)",
    text("zone", "IANA timezone, e.g. Asia/Jakarta or America/New_York", { required: true, max: 80 })
  ],
  quiet_hours: [
    "Silence non-urgent automated posts between local times; omit both to disable",
    text("start", "Start HH:mm, inclusive", { max: 5 }),
    text("end", "End HH:mm, exclusive", { max: 5 })
  ],
  badge_types: [
    "List badges, or enable/remove a type to give (Manage Server to edit)",
    text("action", "Operation", { choices: ["list", "enable", "remove"] }),
    text("badge", "Badge name", { max: 32 })
  ],
  give: [
    "Award a community badge to another member (once per day)",
    member("member", "Badge recipient", { required: true }),
    badge_name
  ],
  milestones: ["See the server’s aggregate hangout, event and participation milestones"]
};

function event_view(i, event, count) {
  const t = get_translator(i);
  const embed = card(i, t("Calendar", "Kalender"), event.title, clean(event.description), "mint").addFields(
    { name: t("When", "Waktu"), value: `${stamp(event.starts, "F")}\n${stamp(event.starts)}`, inline: true },
    { name: t("Going", "Akan hadir"), value: event.capacity ? `${count} / ${event.capacity}` : String(count), inline: true }
  );
  embed.setFooter({ text: `${t("Event reference", "Referensi acara")} · ${event.id}` });
  if (event.capacity && !event.cancelled && event.starts>Date.now()) embed.addFields({name:t("Waitlist","Daftar tunggu"),value:String(i.client.store.waiting_count(event.id)),inline:true});
  if (event.starts<=Date.now()) embed.addFields({name:t("Checked in","Sudah check-in"),value:String(i.client.store.checkin_count(event.id)),inline:true});
  if (event.cancelled) return { embeds: [embed.setTitle(`${t("Cancelled", "Dibatalkan")} · ${event.title}`).setColor(0xffc477)], components: [], allowedMentions: { parse: [] } };
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`rsvp:${event.id}:yes`)
      .setLabel(t("Count me in", "Saya ikut"))
      .setEmoji("🗓️")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`rsvp:${event.id}:no`)
      .setLabel(t("Withdraw", "Batal ikut"))
      .setStyle(ButtonStyle.Secondary)
  );
  row.addComponents(new ButtonBuilder().setCustomId(`rsvp:${event.id}:status`).setLabel(t("My RSVP","RSVP saya")).setStyle(ButtonStyle.Secondary));
  row.addComponents(new ButtonBuilder().setCustomId(`rsvp:${event.id}:checkin`).setLabel(t("Check in","Check-in")).setStyle(ButtonStyle.Primary));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}
const refreshing = new Map();
async function refresh_event(i, id, load_message) {
  const task = (refreshing.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const message = await load_message();
    const store = i.client.store;
    return message.edit(event_view(i, store.event(i.guildId, id), store.rsvp_count(id)));
  });
  refreshing.set(id, task);
  try { await task; } finally { if (refreshing.get(id) === task) refreshing.delete(id); }
}
async function handle_rsvp(i) {
  const [, id, choice] = i.customId.split(":"),
    s = i.client.store,
    t = get_translator(i);
  const event = s.event(i.guildId, id);
  if (
    !event || event.cancelled ||
    event.channel !== i.channelId ||
    event.message !== i.message.id ||
    (choice!=="checkin" && event.starts <= Date.now()) ||
    !["yes", "no", "status","checkin"].includes(choice)
  ) {
    return reply_private(i, t("This RSVP is closed.", "RSVP ini sudah ditutup."));
  }
  await i.deferReply(private_flags);
  if(choice==="checkin") {
    const changed=s.check_in(i.guildId,i.channelId,i.message.id,id,i.user.id);
    if(changed) await refresh_event(i,id,()=>i.message);
    return i.editReply(changed?t("Checked in. Enjoy the event!","Check-in berhasil. Selamat menikmati acara!"):t("Check-in is once per confirmed guest, during the first two hours after the event starts.","Check-in sekali per peserta terkonfirmasi, dalam dua jam pertama setelah acara dimulai."));
  }
  const result = s.register_event(i.guildId,i.channelId,i.message.id,id,i.user.id,choice);
  if (result.changed) await refresh_event(i, id, () => i.message);
  const replies = {going:t("You’re on the list.","Kamu masuk daftar."),waiting:t(`Waitlist position: **${result.position}**. Seats fill in joining order.`,`Posisi daftar tunggu: **${result.position}**. Kursi diisi sesuai urutan.`),closed:t("This RSVP is closed.","RSVP ini sudah ditutup."),none:choice === "no" ? t("Your RSVP is withdrawn.","RSVP-mu dibatalkan.") : t("You have not registered.","Kamu belum terdaftar.")};
  return i.editReply(replies[result.state]);
}

async function execute(i, action) {
  const t = get_translator(i),
    s = i.client.store,
    g = i.guild.id,
    u = i.user.id,
    o = i.options,
    settings = s.get_settings(g);
  const say = (en, id) => reply_private(i, t(en, id));
  if (action === "time") {
    const zone = timezone(o.getString("zone")?.trim() || s.preferences(g,u).zone || settings.timezone), date = o.getString("date", true);
    const instant = zone && event_time(date, zone);
    if (instant == null || !zone) return say("Choose a valid timezone and an unambiguous local date as YYYY-MM-DD HH:mm.", "Pilih zona waktu valid dan waktu lokal yang tidak ambigu dalam format YYYY-MM-DD HH:mm.");
    return send_card(i, card(i,t("Clock", "Jam"),`${date} · ${zone}`,`${stamp(instant, "F")} · ${stamp(instant)}\n\n\`${stamp(instant,"F")}\``, "blue"),true);
  }
  if (["timezone", "quiet_hours", "announcements", "event_create", "event_edit", "event_cancel", "event_capacity"].includes(action) && !staff(i)) return staff_only(i);
  if (action === "event_capacity") {
    await i.deferReply(private_flags);
    const id = o.getString("id",true).trim(), seats = o.getInteger("seats",true);
    const event = s.event(g,id);
    if (!event?.message || !s.event_capacity(g,i.channelId,id,seats || null)) return say("Choose an upcoming event here and enough seats for all confirmed guests.","Pilih acara mendatang di sini dengan kursi cukup untuk seluruh peserta terkonfirmasi.");
    await refresh_event(i,id,()=>i.channel.messages.fetch(event.message));
    return say("Capacity updated. Available seats have been offered to the waitlist in order.","Kapasitas diperbarui. Kursi tersedia diisi sesuai urutan daftar tunggu.");
  }
  if (action === "event_edit" || action === "event_cancel") {
    await i.deferReply(private_flags);
    const id = o.getString("id", true).trim(), event = s.event(g, id);
    if (!event || event.channel !== i.channelId || !event.message || event.cancelled || event.starts <= Date.now())
      return say("Use the reference of an upcoming event in this channel.", "Gunakan referensi acara mendatang di kanal ini.");
    const cancel = action === "event_cancel";
    const title = o.getString("title")?.trim() ?? event.title, desc = o.getString("description")?.trim() ?? event.description;
    const date = o.getString("date"), starts = date ? event_time(date, settings.timezone) : event.starts;
    if (!title || !desc || !starts || starts <= Date.now()) return say("Supply a valid future local time and nonempty event details.", "Masukkan waktu lokal mendatang yang valid dan detail acara.");
    const changed = cancel ? s.cancel_event(g, i.channelId, id, Date.now()) : s.edit_event(g, i.channelId, id, title, desc, starts, Date.now());
    if (!changed) return say("This event is closed.", "Acara sudah ditutup.");
    try { await refresh_event(i, id, () => i.channel.messages.fetch(event.message)); }
    catch { return say("Calendar saved, but I could not update the original card. Check channel history and my permissions.", "Kalender disimpan, tetapi kartu asli tidak dapat diperbarui. Periksa izin kanal."); }
    return cancel ? say("Event cancelled. RSVPs and reminders are closed.", "Acara dibatalkan. RSVP dan pengingat ditutup.") : say("Event updated. Existing RSVPs were kept.", "Acara diperbarui. RSVP yang ada dipertahankan.");
  }
  if (action === "timezone") {
    const zone = timezone(o.getString("zone", true).trim());
    if (!zone) return say("Use an IANA timezone such as `Asia/Jakarta`.", "Gunakan zona waktu IANA seperti `Asia/Jakarta`.");
    s.set_settings(g, { timezone: zone });
    return say(`Server timezone: **${zone}**.`, `Zona waktu server: **${zone}**.`);
  }
  if (action === "quiet_hours") {
    const start = o.getString("start"),
      end = o.getString("end");
    if ((start || end) && (!time_pattern.test(start) || !time_pattern.test(end) || start === end))
      return say("Enter two different 24-hour times as HH:mm.", "Masukkan dua waktu berbeda dalam format HH:mm.");
    s.set_settings(g, { quiet_start: start ?? null, quiet_end: end ?? null });
    return start
      ? say(
          `Quiet hours: **${start}–${end}** (${settings.timezone}).`,
          `Jam tenang: **${start}–${end}** (${settings.timezone}).`
        )
      : say("Quiet hours are off.", "Jam tenang dinonaktifkan.");
  }
  if (action === "announcements") {
    const ch = o.getChannel("channel");
    if (ch && !can_post(i, ch))
      return say("I need permission to post cards there.", "Saya perlu izin untuk mengirim kartu di sana.");
    s.set_settings(g, { announcements_id: ch?.id ?? null });
    return ch
      ? say(`Shared birthdays will appear in <#${ch.id}>.`, `Ulang tahun akan diumumkan di <#${ch.id}>.`)
      : say("Birthday announcements are off.", "Pengumuman ulang tahun nonaktif.");
  }
  if (action === "birthday") {
    if (o.getBoolean("delete")) {
      s.delete_birthday(g, u);
      return say("Your birthday was deleted.", "Tanggal ulang tahunmu dihapus.");
    }
    const old = s.birthday(g, u),
      input = o.getString("date"),
      day = input ?? old?.day,
      share = o.getBoolean("share") ?? !!old?.shared;
    if (!day || !birthday_day(day))
      return say(
        "Set a valid month and day as `MM-DD`. It is private unless you choose to share.",
        "Atur bulan dan tanggal yang valid dalam format `MM-DD`. Data privat kecuali kamu memilih untuk berbagi."
      );
    if (input || o.getBoolean("share") != null) s.set_birthday(g, u, day, share);
    const visibility = !share
      ? t("Private", "Privat")
      : settings.announcements_id
        ? t(`Shared in <#${settings.announcements_id}>`, `Dibagikan di <#${settings.announcements_id}>`)
        : t(
            "Sharing on. Staff haven’t selected an announcement channel yet.",
            "Berbagi aktif. Staf belum memilih kanal pengumuman."
          );
    return send_card(
      i,
      card(i, t("Calendar", "Kalender"), t("Your birthday", "Ulang tahunmu"), `**${day}**  ·  ${visibility}`, "rose"),
      true
    );
  }
  if (action === "event_create") {
    const title = o.getString("title", true).trim(),
      desc = o.getString("description", true).trim(),
      starts = event_time(o.getString("date", true), settings.timezone);
    if (!starts || starts <= Date.now() || !title || !desc)
      return say(
        `Enter a future, unambiguous date as YYYY-MM-DD HH:mm (${settings.timezone}), a title and a description.`,
        `Masukkan tanggal mendatang yang tidak ambigu dalam format YYYY-MM-DD HH:mm (${settings.timezone}), judul, dan deskripsi.`
      );
    if (
      !i.channel?.isSendable() ||
      !i.appPermissions?.has([P.ViewChannel, P.EmbedLinks, i.channel.isThread() ? P.SendMessagesInThreads : P.SendMessages])
    )
      return say("I need permission to post an event card here.", "Saya perlu izin untuk mengirim kartu acara di sini.");
    await i.deferReply(private_flags);
    s.add_event(i.id, g, i.channelId, title, desc, starts);
    const seats = o.getInteger("seats");
    if (seats) s.event_capacity(g,i.channelId,i.id,seats);
    let message;
    try {
      message = await i.channel.send(event_view(i, s.event(g, i.id), 0));
    } catch (error) {
      s.discard_event(i.id);
      throw error;
    }
    s.publish_event(i.id, message.id);
    return i.editReply(t(`Event posted: ${message.url}`, `Acara dikirim: ${message.url}`));
  }
  if (action === "event_list") {
    const events = s.upcoming(g, Date.now()).filter(e => {
      const ch = i.guild.channels.cache.get(e.channel),
        access = ch?.permissionsFor(i.member);
      return (
        access?.has([P.ViewChannel, P.ReadMessageHistory]) &&
        (ch.type !== ChannelType.PrivateThread || access.has(P.ManageThreads) || ch.members.cache.has(u))
      );
    });
    const result = page_of(events, o.getInteger("page"), 8);
    const lines = result.rows.map(
      e => `${stamp(e.starts, "f")}  ·  [${clean(e.title)}](https://discord.com/channels/${g}/${e.channel}/${e.message})\n\`${e.id}\``
    );
    return send_card(
      i,
      card(
        i,
        t("Calendar", "Kalender"),
        t("Coming up", "Acara mendatang"),
        lines.join("\n\n") || t("No upcoming events.", "Belum ada acara mendatang."),
        "mint"
      ).setFooter({ text: `${settings.timezone}   ·   ${result.footer}` }),
      true
    );
  }
  if (action === "badge_types") {
    const mode = o.getString("action") || "list",
      name = o.getString("badge")?.trim();
    if (mode !== "list") {
      if (!staff(i)) return staff_only(i);
      if (
        !name ||
        !/^[\p{L}\p{N}][\p{L}\p{N} -]{0,31}$/u.test(name) ||
        /^(trivia champion|event participant|community contributor|puzzle regular)$/i.test(name)
      )
        return say(
          "Choose a distinct badge name using letters, numbers, spaces or hyphens.",
          "Pilih nama lencana berbeda dengan huruf, angka, spasi, atau tanda hubung."
        );
      if (mode === "enable" && s.badge_types(g).length >= 25)
        return say("Remove a type first (25 maximum).", "Hapus satu jenis dulu (maksimal 25).");
      s.badge_type(g, name, mode === "enable");
    }
    return send_card(
      i,
      card(
        i,
        t("Badges", "Lencana"),
        t("Community badge shelf", "Rak lencana komunitas"),
        s.badge_types(g).join("  ·  ") ||
          t("Staff can add a badge with `action:enable`.", "Staf bisa menambah lencana dengan `action:enable`."),
        "gold"
      ),
      true
    );
  }
  if (action === "give") {
    const target = o.getUser("member", true);
    if (target.bot || target.id === u || !o.getMember("member"))
      return say("Choose another member of this server.", "Pilih anggota lain di server ini.");
    const r = s.give_badge(g, u, target.id, o.getString("badge", true).trim());
    if (!r.name)
      return r.retry
        ? say(`You can give again ${stamp(r.retry)}.`, `Kamu bisa memberi lagi ${stamp(r.retry)}.`)
        : say(
            "Choose an available badge they haven’t earned. See `/community badge_types`.",
            "Pilih lencana yang tersedia dan belum dimiliki. Lihat `/community badge_types`."
          );
    return send_card(
      i,
      card(
        i,
        t("Badges", "Lencana"),
        r.name,
        t(`<@${u}> awarded this badge to <@${target.id}>.`, `<@${u}> memberikan lencana ini kepada <@${target.id}>.`),
        "gold"
      )
    );
  }
  const m = s.milestones(g);
  const fields = [
    [t("Lounge sessions", "Sesi lounge"), m.sessions],
    [t("Polls posted", "Polling"), m.polls],
    [t("Events posted", "Acara"), m.events],
    ["RSVP", m.rsvps],
    [t("Trivia scorers", "Pencetak skor trivia"), m.players]
  ];
  return send_card(
    i,
    card(
      i,
      t("Community", "Komunitas"),
      t("The hangout in numbers", "Komunitas dalam angka"),
      t("All-time activity recorded by Afterhours in this server.", "Aktivitas yang dicatat Afterhours di server ini."),
      "mint"
    ).addFields(fields.map(([name, n]) => ({ name, value: String(n || 0), inline: true })))
  );
}
module.exports = { actions, execute, handle_rsvp };
