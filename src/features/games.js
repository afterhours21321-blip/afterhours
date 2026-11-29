const { randomInt } = require("node:crypto");
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require("discord.js");
const { text, member, card, send_card, stamp } = require("../services/command_tools");
const { reply_private } = require("../services/replies");
const { get_translator } = require("../services/i18n");
const { create_poll, publish_poll } = require("../services/polls");
const { log_error } = require("../services/errors");
const { trivia, dilemmas } = require("./game_deck");
const { boards, create_grid, place, grid_view } = require("./grid_arcade");

const actions = {
  ...Object.fromEntries(Object.entries(boards).map(([key,b])=>[key,[`Invite a member to ${b.name}: connect ${b.line} pieces in a row`,member("opponent","Member to challenge",{required:true})]])),
  daily: ["Crack your private daily combination and earn weekly quest XP", text("guess", "Three different digits from 1–6", { min: 3, max: 3 })],
  trivia: [
    "Race the room to the correct answer for a trivia point",
    text("category", "Question deck", { choices: Object.keys(trivia) })
  ],
  trivia_leaderboard: ["Show this server’s dedicated trivia top ten"],
  wordchain: [
    "Challenge a friend to a timed English word chain",
    member("opponent", "Who should take the challenge?", { required: true })
  ],
  would_you_rather: ["Vote between two random choices in a one-hour Discord poll"]
};
const games = new Map();
const turn_ms = 30000;
let dictionary;
const pick = values => values[randomInt(values.length)];
function shuffle(values) {
  for (let n = values.length - 1; n > 0; n--) {
    const j = randomInt(n + 1);
    [values[n], values[j]] = [values[j], values[n]];
  }
  return values;
}
function game_view(game) {
  if (game.board) return grid_view(game);
  const { root, t, kind } = game,
    components = [],
    row = new ActionRowBuilder();
  const button = (id, label, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setStyle(style).setLabel(label).setCustomId(`game:${game.id}:${id}`);
  let embed;
  if (kind === "trivia") {
    embed = card(
      root,
      t("Trivia club", "Klub trivia"),
      game.question,
      game.options.map((v, n) => `**${"ABCD"[n]}**   ${v}`).join("\n"),
      "gold"
    ).setFooter({ text: `${game.category}   ·   ${t("One answer per member", "Satu jawaban per anggota")}` });
    if (!game.finished)
      game.options.forEach((_, n) => row.addComponents(button(`answer:${n}`, "ABCD"[n], ButtonStyle.Primary)));
  } else {
    const [a, b] = game.players;
    embed = card(
      root,
      t("Word arcade", "Arkade kata"),
      t("Word chain", "Rantai kata"),
      `<@${a}>  ×  <@${b}>\n\n` +
        (game.turn < 0
          ? t(
              "Accept the challenge to play. Alternate English words. Each word must start with the last letter of the previous word.",
              "Terima tantangan untuk bermain. Sebutkan kata bahasa Inggris secara bergantian, dimulai dengan huruf terakhir kata sebelumnya."
            )
          : `**${game.words.slice(-6).join(" → ")}**\n${t("Next letter", "Huruf berikutnya")}: **${game.words.at(-1).at(-1).toUpperCase()}**`),
      "mint"
    ).setFooter({
      text: t(
        "English dictionary   ·   No repeats   ·   30s per turn",
        "Kamus bahasa Inggris   ·   Tanpa pengulangan   ·   30 detik per giliran"
      )
    });
    if (!game.finished) {
      if (game.turn < 0)
        row.addComponents(
          button("accept", t("Accept", "Terima"), ButtonStyle.Success),
          button("decline", t("Decline", "Tolak"))
        );
      else row.addComponents(button(`enter:${game.turn}`, t("Play a word", "Masukkan kata"), ButtonStyle.Primary));
    }
  }
  if (game.finished) embed.addFields({ name: t("Result", "Hasil"), value: game.finished });
  else {
    const who = kind === "wordchain" ? `<@${game.players[game.turn < 0 ? 1 : game.turn % 2]}>  ·  ` : "";
    embed.addFields({ name: t("On the clock", "Batas waktu"), value: `${who}${stamp(game.until)}` });
    components.push(row);
  }
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}
function refresh(game) {
  game.tail = game.tail.catch(() => {}).then(() => game.root.editReply(game_view(game)));
  return game.tail;
}
function finish(game, notice) {
  clearTimeout(game.timer);
  game.finished = notice;
  if (games.get(game.channel) === game) games.delete(game.channel);
}
function expire(game) {
  const t = game.t;
  finish(
    game,
    game.kind === "trivia"
      ? t(`Time! The answer was **${game.correct}**.`, `Waktu habis! Jawabannya **${game.correct}**.`)
      : game.turn < 0
        ? t("The challenge expired.", "Tantangan kedaluwarsa.")
        : t(
            `Time! <@${game.players[(game.turn + 1) % 2]}> wins.`,
            `Waktu habis! <@${game.players[(game.turn + 1) % 2]}> menang.`
          )
  );
  return refresh(game);
}
function arm(game) {
  clearTimeout(game.timer);
  game.until = Math.min(Date.now() + turn_ms,game.deadline);
  game.timer = setTimeout(() => {
    if (games.get(game.channel) === game) void expire(game).catch(e => log_error("game timeout", e));
  }, Math.max(0,game.until-Date.now())).unref();
}
async function execute(i, action) {
  if (action === "daily") return require("./challenge").show_challenge(i, i.options.getString("guess"));
  const t = get_translator(i),
    g = i.guildId;
  if (action === "would_you_rather")
    return publish_poll(
      i,
      create_poll(
        t("Would you rather…?", "Kamu lebih memilih…?"),
        pick(dilemmas).map(v => t(...v)),
        1
      )
    );
  if (action === "trivia_leaderboard") {
    const rows = i.client.store
      .trivia_board(g)
      .map((r, n) => `**${n + 1}.**  <@${r.user}>  ·  ${r.points} ${t("pts", "poin")}`);
    return send_card(
      i,
      card(
        i,
        t("Trivia club", "Klub trivia"),
        t("Trivia leaderboard", "Peringkat trivia"),
        rows.join("\n") || t("Win a round to take the first spot.", "Menangkan satu ronde untuk masuk peringkat."),
        "gold"
      )
    );
  }
  if (games.has(i.channelId))
    return reply_private(
      i,
      t("Finish the active game in this channel first.", "Selesaikan permainan yang sedang berlangsung di kanal ini dulu.")
    );
  const game = {
    root: i,
    t,
    kind: action,
    id: i.id,
    channel: i.channelId,
    tail: Promise.resolve(),
    deadline: Date.now()+12*60000,
    until: Date.now() + turn_ms
  };
  if (action === "trivia") {
    game.category = i.options.getString("category") || pick(Object.keys(trivia));
    const [q, ...answers] = pick(trivia[game.category]);
    game.question = t(...q);
    game.options = answers.map(a => (typeof a === "string" ? a : t(...a)));
    game.correct = game.options[0];
    shuffle(game.options);
    game.attempts = new Set();
  } else {
    const opponent = i.options.getUser("opponent", true);
    if (opponent.id === i.user.id || opponent.bot || !i.options.getMember("opponent"))
      return reply_private(i, t("Challenge another human member of this server.", "Tantang anggota lain di server ini."));
    game.players = [i.user.id, opponent.id];
    game.turn = -1;
    if (Object.hasOwn(boards,action)) game.board = create_grid(action);
    else game.words = [pick(["moon", "record", "jazz", "lounge", "radio", "night", "cloud"])];
  }
  games.set(game.channel, game);
  arm(game);
  try {
    await i.reply(game_view(game));
  } catch (error) {
    finish(game, "Closed");
    throw error;
  }
}
async function handle_game(i) {
  const [, id, verb, number] = i.customId.split(":"),
    game = games.get(i.channelId),
    t = get_translator(i);
  const say = (en, id_text) => reply_private(i, t(en, id_text));
  if (!game || game.id !== id || game.root.guildId !== i.guildId)
    return say("This round is over. Start a new game.", "Ronde ini berakhir. Mulai permainan baru.");
  if (Date.now() >= game.until) {
    void expire(game).catch(e => log_error("game expiry", e));
    return say("Time is up.", "Waktu habis.");
  }
  const u = i.user.id;
  if (game.kind === "trivia") {
    if (verb !== "answer" || !/^[0-3]$/.test(number) || game.attempts.has(u))
      return say("One answer per member this round.", "Satu jawaban per anggota tiap ronde.");
    game.attempts.add(u);
    if (game.options[Number(number)] !== game.correct)
      return say("Not quite. Others can still guess.", "Belum tepat. Anggota lain masih bisa menjawab.");
    const points = i.client.store.score_trivia(i.guildId, u);
    finish(
      game,
      t(
        `<@${u}> got **${game.correct}**! Total: **${points}**.`,
        `<@${u}> menjawab **${game.correct}**! Total: **${points}**.`
      )
    );
  } else if (game.turn < 0) {
    if (u !== game.players[1] || !["accept", "decline"].includes(verb))
      return say("This invitation is for the challenged member.", "Undangan ini untuk anggota yang ditantang.");
    if (verb === "decline") finish(game, t("Challenge declined.", "Tantangan ditolak."));
    else {
      game.turn = 0;
      arm(game);
    }
  } else if (game.board) {
    if (!i.isStringSelectMenu?.() || verb !== "move" || number !== String(game.turn) || u !== game.players[game.turn%2]) return say("Use the board on your current turn.","Gunakan papan pada giliranmu.");
    const value = i.values[0];
    const result = /^\d$/.test(value) && place(game.board,Number(value),game.turn%2 ? "O" : "X");
    if (!result) return say("That move is unavailable.","Langkah itu tidak tersedia.");
    if (result === "win") {
      finish(game,t(`<@${u}> connected ${game.board.line} and won!`,`<@${u}> menyusun ${game.board.line} segaris dan menang!`));
      i.client.store.score_board(i.guildId,u,game.kind);
    }
    else if (result === "draw") finish(game,t("Full board. It’s a draw.","Papan penuh. Hasil seri."));
    else {game.turn++;arm(game);}
  } else {
    if (String(game.turn) !== number || u !== game.players[game.turn % 2])
      return say("That isn’t your current turn.", "Ini bukan giliranmu saat ini.");
    if (verb === "enter" && i.isButton()) {
      const input = new TextInputBuilder()
        .setCustomId("word")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(2)
        .setMaxLength(32)
        .setLabel(t("Your English word", "Kata bahasa Inggrismu"));
      return i.showModal(
        new ModalBuilder()
          .setTitle(t("Continue the chain", "Lanjutkan rantai"))
          .setCustomId(`game:${id}:word:${number}`)
          .addComponents(new ActionRowBuilder().addComponents(input))
      );
    }
    if (verb !== "word" || !i.isModalSubmit?.())
      return say("Use the current game button.", "Gunakan tombol permainan saat ini.");
    const word = i.fields.getTextInputValue("word").trim().toLowerCase();
    dictionary ??= new Set(require("an-array-of-english-words"));
    if (
      !/^[a-z]{2,32}$/.test(word) ||
      !dictionary.has(word) ||
      !word.startsWith(game.words.at(-1).at(-1)) ||
      game.words.includes(word)
    )
      return say(
        "Use an unused English word starting with the required letter. The clock is still running.",
        "Pilih kata bahasa Inggris yang belum dipakai dengan huruf awal yang tepat. Waktu terus berjalan."
      );
    game.words.push(word);
    game.turn++;
    if (game.turn >= 20)
      finish(
        game,
        t("Twenty words! Both players completed the chain.", "Dua puluh kata! Kalian berdua menyelesaikan rantai.")
      );
    else arm(game);
  }
  await i.deferUpdate();
  return refresh(game);
}
function stop_games(client) {
  for (const game of games.values()) if (game.root.client===client) finish(game,"Closed");
}
module.exports = { actions, execute, handle_game, stop_games };
