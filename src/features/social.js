const { randomInt, randomBytes } = require("node:crypto");
const { PermissionFlagsBits: P } = require("discord.js");
const {
  text,
  bool,
  member,
  channel,
  page,
  page_of,
  card,
  send_card,
  staff,
  staff_only,
  can_post,
  clean,
  stamp,
  private_flags
} = require("../services/command_tools");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");
const { create_progress_bar } = require("../services/theme");

const starters = {
  casual: [
    ["What snack would you put on the lounge menu?", "Camilan apa yang cocok untuk menu lounge?"],
    ["What’s the last song you played twice?", "Lagu apa yang terakhir kamu putar dua kali?"],
    ["What would you do with a surprise free afternoon?", "Kalau tiba-tiba punya waktu luang sore ini, mau apa?"]
  ],
  deep: [
    [
      "What’s something you understand better now than a year ago?",
      "Apa yang lebih kamu pahami sekarang dibanding setahun lalu?"
    ],
    ["When does a place start to feel like home?", "Kapan suatu tempat mulai terasa seperti rumah?"],
    ["What small decision are you grateful for?", "Keputusan kecil apa yang kamu syukuri?"]
  ],
  friendship: [
    ["What’s a small thing a friend did that stayed with you?", "Hal kecil apa dari teman yang masih kamu ingat?"],
    ["What would your ideal low-budget hangout look like?", "Seperti apa acara nongkrong hemat yang ideal?"],
    ["Which song reminds you of a friend?", "Lagu apa yang mengingatkanmu pada teman?"]
  ],
  absurd: [
    ["If your fridge started a podcast, what would it be about?", "Kalau kulkasmu bikin podcast, topiknya apa?"],
    ["What job would a cloud be terrible at?", "Pekerjaan apa yang tidak cocok untuk awan?"],
    [
      "A duck runs the server for a day. What rule does it add?",
      "Seekor bebek memimpin server sehari. Aturan apa yang ditambahkan?"
    ]
  ]
};
const names = {
  cosmic: [
    ["Lunar", "Orbit", "Nova", "Comet", "Neon"],
    ["Finch", "Pilot", "Drifter", "Moth", "Echo"]
  ],
  cozy: [
    ["Velvet", "Toffee", "Mellow", "Maple", "Cocoa"],
    ["Fox", "Bean", "Otter", "Cloud", "Clover"]
  ],
  arcade: [
    ["Pixel", "Turbo", "Bonus", "Retro", "Glitch"],
    ["Sprite", "Runner", "Panda", "Wizard", "Raven"]
  ]
};
const pick = values => values[randomInt(values.length)];
const actions = {
  confession: [
    "Submit an anonymous note for staff review before publication",
    text("message", "Anonymous note (no links, invites or mentions)", { required: true, max: 600 })
  ],
  confession_channel: [
    "Set the moderated confession destination; omit to disable (Manage Server)",
    channel("channel", "Approved notes appear here")
  ],
  confession_review: [
    "Review, approve or reject anonymous submissions privately",
    text("action", "Review operation", { choices: ["list", "approve", "reject"] }),
    text("id", "Submission reference", { max: 24 }),
    page
  ],
  icebreaker: [
    "Draw a conversation starter",
    text("category", "Mood for the conversation", { choices: Object.keys(starters) })
  ],
  ship: [
    "Draw a just-for-fun compatibility score for two members",
    member("first", "First member", { required: true }),
    member("second", "Second member", { required: true })
  ],
  ship_opt: [
    "Choose whether people may include you in compatibility games",
    bool("enabled", "Allow your name in ship games", { required: true })
  ],
  nickname: [
    "Draw a nickname from the lounge, arcade or night sky",
    text("theme", "Nickname theme", { choices: Object.keys(names) })
  ]
};
async function execute(i, action) {
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    u = i.user.id,
    o = i.options;
  const say = (en, id) => reply_private(i, t(en, id));
  if (action === "icebreaker") {
    const category = o.getString("category") || pick(Object.keys(starters));
    return send_card(
      i,
      card(
        i,
        t("Conversation cards", "Kartu obrolan"),
        t("Break the ice", "Mulai obrolan"),
        t(...pick(starters[category])),
        "rose"
      ).setFooter({ text: `☾  ${category}   ·   /social icebreaker` })
    );
  }
  if (action === "nickname") {
    const theme = o.getString("theme") || pick(Object.keys(names)),
      [first, last] = names[theme];
    return send_card(
      i,
      card(
        i,
        t("Name studio", "Studio nama"),
        `${pick(first)} ${pick(last)}`,
        t(`A **${theme}** nickname for tonight.`, `Nama panggilan bertema **${theme}** untuk malam ini.`),
        "rose"
      )
    );
  }
  if (action === "ship_opt") {
    const on = o.getBoolean("enabled", true);
    s.set_shipping(g, u, on);
    return on
      ? say("You opted in to ship games.", "Kamu mengizinkan permainan ship.")
      : say("You opted out of ship games in this server.", "Kamu tidak ikut permainan ship di server ini.");
  }
  if (action === "ship") {
    const a = o.getUser("first", true),
      b = o.getUser("second", true);
    if (a.id === b.id || a.bot || b.bot || !o.getMember("first") || !o.getMember("second"))
      return say("Pick two different members of this server.", "Pilih dua anggota server yang berbeda.");
    if (![a, b].every(person => s.profile(g, person.id).ship_enabled))
      return say("This pair isn’t available for ship games.", "Pasangan ini tidak tersedia untuk permainan ship.");
    const retry = s.take_cooldown(g, u, "ship", 60000);
    if (retry) return say(`Try another pair ${stamp(retry)}.`, `Coba pasangan lain ${stamp(retry)}.`);
    const score = randomInt(101);
    return send_card(
      i,
      card(
        i,
        t("Social arcade", "Arkade sosial"),
        t("Chemistry shuffle", "Acak kecocokan"),
        `<@${a.id}>  ×  <@${b.id}>\n\n${create_progress_bar(score, 100)}   **${score}%**`,
        "rose"
      ).setFooter({ text: t("Random, just for fun   ·   /social ship_opt", "Acak, hanya hiburan   ·   /social ship_opt") })
    );
  }
  if (action === "confession_channel") {
    if (!staff(i)) return staff_only(i);
    const ch = o.getChannel("channel");
    if (ch && !can_post(i, ch))
      return say("I need permission to post cards in the destination.", "Saya perlu izin mengirim kartu di kanal tujuan.");
    if (s.get_settings(g).confessions_id !== (ch?.id ?? null)) s.clear_confessions(g);
    s.set_settings(g, { confessions_id: ch?.id ?? null });
    return ch
      ? say(`Approved notes will be posted in <#${ch.id}>.`, `Catatan yang disetujui akan dikirim di <#${ch.id}>.`)
      : say("Confessions disabled; pending notes cleared.", "Pengakuan nonaktif; catatan tertunda dihapus.");
  }
  const destination = i.guild.channels.cache.get(s.get_settings(g).confessions_id);
  if (!destination || !destination.permissionsFor(i.member)?.has(P.ViewChannel))
    return say("No accessible confession channel is configured.", "Tidak ada kanal pengakuan yang dapat diakses.");
  if (action === "confession") {
    const body = o.getString("message", true).trim();
    if (
      i.member?.communicationDisabledUntilTimestamp > Date.now() ||
      !body ||
      /https?:|www\.|discord(?:\.gg|\.com\/invite)\/|@(?:everyone|here)|<[@#]/i.test(body)
    )
      return say(
        "Submit plain text without links, invites or mentions.",
        "Kirim teks biasa tanpa tautan, undangan, atau sebutan."
      );
    const result = s.submit_confession(g, u, destination.id, randomBytes(8).toString("hex"), body);
    if (result.retry)
      return say(`You can submit another note ${stamp(result.retry)}.`, `Kamu bisa mengirim lagi ${stamp(result.retry)}.`);
    if (result.full) return say("The review queue is full. Try later.", "Antrean tinjauan penuh. Coba lagi nanti.");
    return say("Your anonymous note is waiting for staff review.", "Catatan anonimmu sedang menunggu peninjauan staf.");
  }
  if (!staff(i) && !destination.permissionsFor(i.member)?.has(P.ManageMessages))
    return say(
      "Only moderators of the destination can review notes.",
      "Hanya moderator kanal tujuan yang bisa meninjau catatan."
    );
  const mode = o.getString("action") || "list";
  if (mode === "list") {
    const p = page_of(s.review_queue(g, destination.id), o.getInteger("page"), 3);
    return send_card(
      i,
      card(
        i,
        t("Moderation", "Moderasi"),
        t("Confession inbox", "Kotak masuk pengakuan"),
        p.rows.map(r => `\`${r.id}\`\n${clean(r.body)}`).join("\n\n") ||
          t("Nothing waiting for review.", "Tidak ada catatan untuk ditinjau."),
        "gold"
      ).setFooter({ text: `${p.footer}   ·   /social confession_review` }),
      true
    );
  }
  await i.deferReply(private_flags);
  const note = s.take_confession(g, destination.id, o.getString("id") || "");
  if (!note) return say("That note expired or was already reviewed.", "Catatan telah kedaluwarsa atau ditinjau.");
  if (mode === "reject") return say("Note rejected and erased.", "Catatan ditolak dan dihapus.");
  try {
    await destination.send({
      embeds: [
        card(i, t("Night notes", "Catatan malam"), t("Anonymous confession", "Pengakuan anonim"), clean(note.body), "violet")
      ],
      allowedMentions: { parse: [] }
    });
  } catch (error) {
    if (s.get_settings(g).confessions_id === destination.id) s.restore_confession(note);
    throw error;
  }
  return say("Approved and posted anonymously.", "Disetujui dan dikirim secara anonim.");
}
module.exports = { actions, execute };
