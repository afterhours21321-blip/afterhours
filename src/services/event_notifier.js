const { log_error } = require("./errors");
const { is_quiet } = require("./clock");

function configure_event_notifier(env, fetch_request = fetch) {
  const value = env.events_webhook_url?.trim();
  const guild_id = env.events_webhook_guild_id?.trim();
  if (!value && !guild_id) return null;

  const url = URL.parse(value ?? "");
  if (!/^\d{17,20}$/.test(guild_id ?? "") || url?.origin !== "https://discord.com" || url.username || url.password
    || url.search || url.hash || !/^\/api\/(?:v10\/)?webhooks\/\d{17,20}\/[\w-]{30,150}$/.test(url.pathname)) {
    console.warn("Event webhook is disabled: set a Discord webhook URL and events_webhook_guild_id");
    return null;
  }

  return {
    guild_id,
    async send(content) {
      const response = await fetch_request(url.href, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, username: "Afterhours Activity", allowed_mentions: { parse: [] } }),
        redirect: "error",
        signal: AbortSignal.timeout(5_000)
      });
      if (!response.ok) throw new Error(`Discord event webhook returned HTTP ${response.status}`);
    }
  };
}

async function notify_event(client, guild_id, content) {
  const notifier = client.event_notifier;
  if (!notifier || notifier.guild_id !== guild_id || is_quiet(client.store?.get_settings?.(guild_id))) return;

  try {
    await notifier.send(content);
  } catch (error) {
    log_error("Afterhours event webhook", error);
  }
}

module.exports = { configure_event_notifier, notify_event };
