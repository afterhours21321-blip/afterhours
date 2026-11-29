const { Events } = require("discord.js");
const { component_handler } = require("../handlers/component_handler");
const { first_delivery } = require("../services/interaction_receipts");
const { record_command } = require("../services/command_metrics");
const { handle_interaction_error } = require("../services/interaction_errors");
const { reply_private } = require("../services/replies");
const { log_error } = require("../services/errors");

module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    if (!first_delivery(i.client, i.id)) return;
    if (i.isAutocomplete?.()) {
      try {
        const handler = i.client.commands.get(i.commandName)?.autocomplete;
        return handler && i.guildId ? await handler(i) : await i.respond([]);
      } catch (error) {
        log_error("command autocomplete", error);
        return;
      }
    }
    const command = i.isChatInputCommand() ? i.client.commands.get(i.commandName) : null;
    const component = command ? null : component_handler(i);
    if (!component && !command) return;
    try {
      if (!i.guild) return await reply_private(i, "Afterhours commands are available inside a server.");
      if (component) return await component(i);
      const start = performance.now();
      let failed = true;
      try {
        const response = await command.execute(i);
        failed = false;
        return response;
      } finally {
        record_command(i.guild, failed, performance.now() - start);
      }
    } catch (error) {
      return handle_interaction_error(
        i,
        i.commandName ?? i.customId.split(":")[0],
        error,
        Date.now(),
        Boolean(component)
      );
    }
  }
};
