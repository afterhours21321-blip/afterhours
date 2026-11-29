require("dotenv").config();
const { join } = require("node:path");
const { Client, ClientUser, Routes } = require("discord.js");
const { create_store } = require("../src/services/store");
const { create_preview_store } = require("../src/services/release_store");
const { setup_layout } = require("../src/services/server_layout");
const { announce_release, release_version } = require("../src/services/releases");
const { log_error, ConfigurationError } = require("../src/services/errors");

async function main() {
  const args = process.argv.slice(2);
  const preview = args[0] === "--announce-only";
  const id = args[preview ? 1 : 0] || process.env.dev_guild_id?.trim();
  if (!/^\d{17,20}$/.test(id ?? "")) throw new ConfigurationError(`Use npm run ${preview ? "announce:update" : "server:setup"} -- GUILD_ID or set dev_guild_id`);
  if (!process.env.discord_token) throw new ConfigurationError("Set discord_token on the bot host");
  const client = new Client({ intents: [], allowedMentions: { parse: [] } });
  client.rest.setToken(process.env.discord_token);
  try {
    client.user = new ClientUser(client, await client.rest.get(Routes.user("@me")));
    const guild = await client.guilds.fetch(id);
    await Promise.all([guild.channels.fetch(), guild.roles.fetch(), guild.members.fetchMe()]);
    const open_store = preview ? create_preview_store : create_store;
    client.store = open_store(join(__dirname, "..", "data", "afterhours.sqlite"));
    if (preview) {
      const result = await announce_release(guild, Date.now(), { preview: true });
      console.log(`Release ${release_version}: ${result}`);
      const post = client.store.get_post(id, `${result === "announced" ? "preview" : "release"}:${release_version}`);
      if (post) console.log(`Announcement: https://discord.com/channels/${id}/${post.channel}/${post.message}`);
      else process.exitCode = 1;
      return;
    }
    const { directory, ticket_post, created, notices } = await setup_layout(guild);
    console.log(`Directory: https://discord.com/channels/${id}/${directory.channel}/${directory.message}`);
    if (ticket_post)
      console.log(`Ticket desk: https://discord.com/channels/${id}/${ticket_post.channel}/${ticket_post.message}`);
    console.log(`New public channels: ${created.length}`);
    for (const notice of notices) console.log(notice);
    console.log(`Release ${release_version}: ${await announce_release(guild)}`);
  } finally {
    client.store?.close();
    await client.destroy();
  }
}
main().catch(error => {
  log_error("server setup", error);
  process.exitCode = 1;
});
