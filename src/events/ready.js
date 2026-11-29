const { ActivityType, Events: discord_events, InteractionContextType: interaction_context } = require("discord.js");
const { schedule_existing_lounges } = require("../services/lounge");
const { log_error } = require("../services/errors");
const { start_scheduler } = require("../services/scheduler");

module.exports = {
  name: discord_events.ClientReady,
  once: true,

  async execute(client) {
    console.log(`logged in as ${client.user.tag}`);
    client.user.setPresence({ status: "online", activities: [{ type: ActivityType.Listening, name: "afterhours" }] });

    void client.application.fetch().catch(error => log_error("could not load the Afterhours app icon", error));
    schedule_existing_lounges(client);
    client.scheduler = start_scheduler(client);

    const commands_data = [...client.commands.values()].map(command => command.data.toJSON());
    const dev_guild_id = client.registration_guild ?? process.env.dev_guild_id?.trim();

    if (dev_guild_id) {
      const guild = client.guilds.cache.get(dev_guild_id);
      if (!guild) throw new Error(`Afterhours is not in dev_guild_id ${dev_guild_id}`);

      await guild.commands.set(commands_data);
      console.log(`registered ${commands_data.length} commands to dev guild`);
      return;
    }

    await client.application.commands.set(
      commands_data.map(command => ({
        ...command,
        contexts: [interaction_context.Guild]
      }))
    );
    console.log(`registered ${commands_data.length} commands globally (up to 1h to appear)`);
  }
};
