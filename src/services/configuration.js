const { ConfigurationError } = require("./errors");

function read_configuration(env) {
  const token = env.discord_token?.trim();
  if (!token) throw new ConfigurationError("Set discord_token on the bot host");
  const guild = env.dev_guild_id?.trim();
  if (guild && !/^\d{17,20}$/.test(guild))
    throw new ConfigurationError("dev_guild_id must be a Discord server ID or empty");
  for (const key of ["enable_member_onboarding", "enable_music_read_ahead"]) {
    if (env[key]?.trim() && !/^(true|false)$/i.test(env[key].trim()))
      throw new ConfigurationError(`${key} must be true or false`);
  }
  if (env.music_reader?.trim() && !/^(auto|yt-dlp)$/i.test(env.music_reader.trim()))
    throw new ConfigurationError("music_reader must be auto or yt-dlp");
  if (
    env.midtrans_sandbox_server_key?.trim() &&
    env.webhook_port?.trim() &&
    !(
      /^[0-9]{1,5}$/.test(env.webhook_port.trim()) &&
      Number(env.webhook_port) >= 1 &&
      Number(env.webhook_port) <= 65535
    )
  )
    throw new ConfigurationError("webhook_port must be a port from 1 to 65535");
  return Object.freeze({ token, guild, onboarding: env.enable_member_onboarding?.trim().toLowerCase() === "true" });
}

module.exports = { read_configuration };
