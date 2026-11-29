require("dotenv").config();

const { join } = require("node:path");
const { Client: discord_client, GatewayIntentBits: gateway_intents, Collection: collection } = require("discord.js");
const { load_commands } = require("./src/handlers/command_handler");
const { load_events } = require("./src/handlers/event_handler");
const { create_music_handler } = require("./src/handlers/music_handler");
const { register_music_events } = require("./src/events/music_events");
const { create_store } = require("./src/services/store");
const { configure_payments } = require("./src/services/midtrans");
const { configure_event_notifier } = require("./src/services/event_notifier");
const { configure_groq_chat } = require("./src/handlers/groq_chat_handler");
const { start_webhook_server } = require("./src/handlers/webhook_handler");
const { log_error, ConfigurationError } = require("./src/services/errors");
const { acquire_instance_lock } = require("./src/services/instance_lock");
const { create_runtime } = require("./src/services/runtime");

async function start() {
  if (!process.env.discord_token) throw new ConfigurationError("Set discord_token in .env before starting Afterhours");
  const data_directory = join(__dirname, "data");
  const release_instance_lock = acquire_instance_lock(join(data_directory, "instance_lock.sqlite"));
  process.once("exit", release_instance_lock);

  const intents = [
    gateway_intents.Guilds,
    gateway_intents.GuildVoiceStates,
    gateway_intents.GuildMessages,
    gateway_intents.MessageContent
  ];
  if (process.env.enable_member_onboarding?.trim().toLowerCase() === "true") {
    intents.push(gateway_intents.GuildMembers);
  }

  const client = new discord_client({
    intents,
    allowedMentions: { parse: [], repliedUser: false }
  });

  client.runtime = create_runtime(client, release_instance_lock);
  const shutdown = () => {
    setTimeout(() => process.exit(1), 20000).unref();
    client.runtime.close().then(() => process.exit(0), error => {
      log_error("shutdown", error);
      process.exit(1);
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  try {
    await connect(client, data_directory);
  } catch (error) {
    await client.runtime.close();
    throw error;
  }
}

async function connect(client, data_directory) {
  client.commands = new collection();
  client.store = create_store(join(data_directory, "afterhours.sqlite"));
  client.payments = configure_payments(process.env);
  client.event_notifier = configure_event_notifier(process.env);
  client.groq_chat = configure_groq_chat(process.env);
  client.distube = create_music_handler(client);
  load_commands(client);
  load_events(client);
  register_music_events(client.distube);

  await client.login(process.env.discord_token);
  if (!client.runtime.stopping) client.webhook_server = start_webhook_server(client, process.env);
}

start().catch(error => {
  log_error("could not start Afterhours", error);
  process.exitCode = 1;
});
