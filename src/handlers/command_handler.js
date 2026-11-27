const { readdirSync: readdir_sync } = require("node:fs");
const { join } = require("node:path");

function load_commands(client) {
  const commands_path = join(__dirname, "../commands");
  const folders = readdir_sync(commands_path, { withFileTypes: true }).filter(entry => entry.isDirectory());

  for (const folder of folders) {
    const folder_path = join(commands_path, folder.name);
    const files = readdir_sync(folder_path).filter(file => file.endsWith(".js"));

    for (const file of files) {
      const command = require(join(folder_path, file));
      if (command.data && command.execute) {
        client.commands.set(command.data.name, command);
      }
    }
  }
}

module.exports = { load_commands };
