const { ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { card, stamp } = require("../services/command_tools");

const boards = {
  connect_four: { rows: 6, cols: 7, line: 4, gravity: true, name: "Connect Four" },
  tic_tac_toe: { rows: 3, cols: 3, line: 3, gravity: false, name: "Tic-tac-toe" }
};

function create_grid(kind) {
  const spec = boards[kind];
  return { ...spec, cells: Array(spec.rows * spec.cols).fill(null) };
}

function available(board) {
  const slots = board.gravity ? board.cells.slice(0, board.cols) : board.cells;
  return slots.flatMap((cell, index) => (cell == null ? [index] : []));
}

function place(board, slot, mark) {
  if (!available(board).includes(slot)) return null;
  let index = slot;
  if (board.gravity)
    while (index + board.cols < board.cells.length && board.cells[index + board.cols] == null) index += board.cols;
  board.cells[index] = mark;
  const x = index % board.cols,
    y = Math.floor(index / board.cols);
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1]
  ]) {
    let count = 1;
    for (const sign of [-1, 1]) {
      let cx = x + dx * sign,
        cy = y + dy * sign;
      while (cx >= 0 && cx < board.cols && cy >= 0 && cy < board.rows && board.cells[cy * board.cols + cx] === mark) {
        count++;
        cx += dx * sign;
        cy += dy * sign;
      }
    }
    if (count >= board.line) return "win";
  }
  return board.cells.includes(null) ? "next" : "draw";
}

function grid_view(game) {
  const { root, t, board, players, turn, id } = game;
  const diagram = Array.from({ length: board.rows }, (_, r) =>
    board.cells
      .slice(r * board.cols, (r + 1) * board.cols)
      .map((cell, c) => cell ?? (board.gravity ? "·" : String(r * board.cols + c + 1)))
      .join(" ")
  );
  if (board.gravity) diagram.push("1 2 3 4 5 6 7");
  const embed = card(
    root,
    t("Table games", "Permainan meja"),
    board.name,
    `X · <@${players[0]}>   O · <@${players[1]}>\n\n\`\`\`\n${diagram.join("\n")}\n\`\`\``,
    "blue"
  );
  const row = new ActionRowBuilder();
  if (game.finished) embed.addFields({ name: t("Result", "Hasil"), value: game.finished });
  else if (turn < 0) {
    embed.addFields({
      name: t("Invitation", "Undangan"),
      value: t(
        `Connect ${board.line} in a row. <@${players[1]}>, accept ${stamp(game.until)} or sooner.`,
        `Susun ${board.line} segaris. <@${players[1]}>, terima sebelum ${stamp(game.until)}.`
      )
    });
    for (const [verb, label, style] of [
      ["accept", t("Accept", "Terima"), ButtonStyle.Success],
      ["decline", t("Decline", "Tolak"), ButtonStyle.Secondary]
    ])
      row.addComponents(new ButtonBuilder().setCustomId(`game:${id}:${verb}`).setLabel(label).setStyle(style));
  } else {
    embed.addFields({
      name: t("Whose turn?", "Giliran siapa?"),
      value: `<@${players[turn % 2]}> · ${stamp(game.until)}`
    });
    row.addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`game:${id}:move:${turn}`)
        .setPlaceholder(board.gravity ? t("Drop into a column", "Pilih kolom") : t("Choose a square", "Pilih petak"))
        .addOptions(
          available(board).map(n => ({
            label: `${board.gravity ? t("Column", "Kolom") : t("Square", "Petak")} ${n + 1}`,
            value: String(n)
          }))
        )
    );
  }
  return { embeds: [embed], components: game.finished ? [] : [row], allowedMentions: { parse: [] } };
}

module.exports = { boards, create_grid, place, grid_view };
