const { readdirSync: readdir_sync } = require("node:fs");
const { join } = require("node:path");

const shortcuts = {
  memory: "afterhours memory",
  birthday: "community birthday",
  events: "community event_list",
  milestones: "community milestones",
  give: "community give",
  badges: "profile badges",
  lyrics: "music lyrics",
  favorite: "music favorite",
  favorites: "music favorites",
  playlists: "music playlists",
  now_playing: "music now_playing",
  queue: "music queue",
  lounge_stats: "lounge stats",
  trivia: "fun trivia",
  trivia_leaderboard: "fun trivia_leaderboard",
  wordchain: "fun wordchain",
  would_you_rather: "fun would_you_rather",
  confess: "social confession",
  icebreaker: "social icebreaker",
  ship: "social ship",
  nickname: "social nickname",
  redeem: "store redeem",
  history: "store history"
};

function load_commands(client) {
  const commands_path = join(__dirname, "../commands");
  const folders = readdir_sync(commands_path, { withFileTypes: true }).filter(entry => entry.isDirectory());

  for (const folder of folders) {
    const folder_path = join(commands_path, folder.name);
    const files = readdir_sync(folder_path).filter(file => file.endsWith(".js"));

    for (const file of files) {
      const command = require(join(folder_path, file));
      const schema = command.data?.toJSON?.();
      if (!schema?.name || typeof command.execute !== "function" || client.commands.has(schema.name)) {
        throw new Error(`Invalid or duplicate command in ${folder.name}/${file}`);
      }
      const names = (schema.options ?? []).map(option => option.name);
      if (names.length > 25 || new Set(names).size !== names.length) throw new Error(`Invalid options on /${schema.name}`);
      client.commands.set(schema.name, { ...command, category: folder.name });
    }
  }
  for (const [name, path] of Object.entries(shortcuts)) {
    const [group, action] = path.split(" ");
    const parent = client.commands.get(group),
      schema = parent.data.toJSON();
    const sub = schema.options.find(option => option.name === action && option.type === 1);
    if (!sub || client.commands.has(name)) throw new Error(`Invalid command shortcut: ${name}`);
    const data = { ...schema, name, description: sub.description, options: sub.options ?? [] };
    client.commands.set(name, {
      data: { name, toJSON: () => data },
      execute: i => parent.execute(i, action),
      shortcut: path
    });
  }
}

module.exports = { load_commands, shortcuts };
