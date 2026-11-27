const xp_per_message = 20;
const xp_cooldown_ms = 60_000;

function get_level_progress(xp) {
  const level = Math.floor(Math.sqrt(xp / 100));
  const level_start = 100 * level ** 2;
  const next_level_xp = 100 * (level + 1) ** 2;

  return {
    level,
    progress_xp: xp - level_start,
    needed_xp: next_level_xp - level_start
  };
}

module.exports = { xp_per_message, xp_cooldown_ms, get_level_progress };
