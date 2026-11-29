const metrics = new WeakMap();

function record_command(guild, failed, elapsed) {
  const stats = metrics.get(guild) ?? { requests: 0, errors: 0, total_ms: 0 };
  stats.requests++;
  if (failed) stats.errors++;
  stats.total_ms += elapsed;
  metrics.set(guild, stats);
}

function command_metrics(guild) {
  const stats = metrics.get(guild);
  return {
    requests: stats?.requests ?? 0,
    errors: stats?.errors ?? 0,
    mean_ms: stats ? Math.round(stats.total_ms / stats.requests) : 0
  };
}

module.exports = { record_command, command_metrics };
