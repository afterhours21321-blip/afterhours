const { readdirSync: readdir_sync } = require("node:fs");
const { join } = require("node:path");
const { log_error } = require("../services/errors");

function load_events(client) {
  const events_path = join(__dirname, "../events");
  const files = readdir_sync(events_path).filter(file => file.endsWith(".js"));

  for (const file of files) {
    const event = require(join(events_path, file));

    if (!event.name || !event.execute) continue;

    const handle_event = async (...args) => {
      try {
        if (client.runtime) await client.runtime.run(() => event.execute(...args));
        else await event.execute(...args);
      } catch (error) {
        log_error(`event ${event.name}`, error);
      }
    };

    if (event.once) client.once(event.name, handle_event);
    else client.on(event.name, handle_event);
  }
}

module.exports = { load_events };
