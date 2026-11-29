const { log_error } = require("./errors");
const { stop_music_queue } = require("./music");
const requests = require("./music_requests");

function create_runtime(client, release) {
  const active = new Set();
  let closing,
    stopped = false;

  function run(work) {
    if (stopped) return;
    const task = Promise.resolve().then(work);
    active.add(task);
    return task.finally(() => active.delete(task));
  }

  async function drain() {
    stopped = true;
    client.groq_chat?.close?.();
    require("../features/games").stop_games(client);
    require("./scheduler").stop_scheduler(client);
    const http = client.webhook_server;
    const server_closed = http?.listening ? new Promise(resolve => http.close(resolve)) : Promise.resolve();
    const stops = [];
    for (const id of client.guilds.cache.keys()) {
      requests.cancel(client.distube, id, () => true);
      const queue = client.distube?.getQueue(id);
      if (queue) stops.push(stop_music_queue(queue).catch(error => log_error("shutdown playback", error)));
    }
    await Promise.all([server_closed, ...stops, Promise.allSettled([...active])]);
    try {
      for (const plugin of client.distube?.plugins ?? []) plugin.source?.close?.();
      await client.destroy();
    } finally {
      try {
        client.store?.close();
      } finally {
        release();
      }
    }
  }

  return {
    run,
    get stopping() {
      return stopped;
    },
    close() {
      return (closing ??= drain());
    }
  };
}

module.exports = { create_runtime };
