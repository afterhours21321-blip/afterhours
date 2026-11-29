const sessions = new WeakMap();

function has_requests(player, guild) {
  return Boolean(sessions.get(player)?.has(guild));
}

function enqueue(player, guild, voice, key, work, drained) {
  let guilds = sessions.get(player);
  if (!guilds) {
    guilds = new Map();
    sessions.set(player, guilds);
  }
  let state = guilds.get(guild);
  if (!state) {
    state = { tail: Promise.resolve(), jobs: new Map() };
    guilds.set(guild, state);
  }
  if (state.jobs.has(key)) return state.jobs.get(key).task;
  if (state.jobs.size >= 5) return null;
  const controller = new AbortController();
  const task = state.tail
    .then(() => work(controller.signal))
    .finally(() => {
      state.jobs.delete(key);
      if (!state.jobs.size) {
        guilds.delete(guild);
        drained();
      }
    });
  state.jobs.set(key, { voice, controller, task });
  state.tail = task.catch(() => {});
  return task;
}

function cancel(player, guild, matches) {
  let count = 0;
  for (const job of sessions.get(player)?.get(guild)?.jobs.values() ?? []) {
    if (matches(job.voice) && !job.controller.signal.aborted) {
      job.controller.abort();
      count++;
    }
  }
  return count;
}

module.exports = { enqueue, cancel, has_requests };
