const { Events: discord_events } = require("discord.js");
const { execute_music_interaction, run_music_action } = require("../services/music");
const { reply_private } = require("../services/replies");
const { help_menu_id, create_help_view } = require("../services/help_view");
const { self_roles_menu_id, handle_role_menu } = require("../services/member_roles");
const { handle_interaction_error } = require("../services/interaction_errors");
const { handle_game } = require("../features/games");
const { handle_rsvp } = require("../features/community");
const { directory_view } = require("../services/command_directory");
const { record_command } = require("../services/command_metrics");
const { ticket_open_button, ticket_close_button, open_ticket, close_ticket } = require("../services/tickets");

const music_buttons = new Map([
  ["music_prev", "previous"],
  ["music_pause", "toggle_pause"],
  ["music_skip", "skip"],
  ["music_stop", "stop"],
  ["music_shuffle", "shuffle"],
  ["music_loop", "cycle_loop"],
  ["music_queue", "queue"],
  ["music_favorite", "favorite"],
  ["music_refresh", "refresh_panel"]
]);

module.exports = {
  name: discord_events.InteractionCreate,

  async execute(interaction) {
    if (interaction.isAutocomplete?.()) {
      const handler = interaction.client.commands.get(interaction.commandName)?.autocomplete;
      return handler && interaction.guildId ? handler(interaction) : interaction.respond([]);
    }
    const button_id = interaction.isButton() ? interaction.customId : null;
    const button_action = music_buttons.get(button_id);
    const queue_page = /^musicpage:([a-f0-9-]{36}):(\d{1,3})$/.exec(button_id);
    const is_game = (button_id || interaction.isModalSubmit?.()) && interaction.customId.startsWith("game:");
    const is_rsvp = button_id?.startsWith("rsvp:");
    const ticket_action = button_id === ticket_open_button ? open_ticket : button_id === ticket_close_button ? close_ticket : null;
    const command = interaction.isChatInputCommand() ? interaction.client.commands.get(interaction.commandName) : null;
    const menu_id = interaction.isStringSelectMenu?.() ? interaction.customId : null;
    const directory = menu_id === "directory:open" || /^directory:(?:home|page:\d+)$/.test(button_id);
    const is_help_menu = menu_id === help_menu_id || directory;
    const is_role_menu = menu_id === self_roles_menu_id;
    if (!command && !queue_page && !button_action && !ticket_action && !is_help_menu && !is_role_menu && !is_game && !is_rsvp) return;

    try {
      if (!interaction.guild) return await reply_private(interaction, "Afterhours commands are available inside a server.");
      if (is_game) return await handle_game(interaction);
      if (is_rsvp) return await handle_rsvp(interaction);
      if (queue_page) {
        await interaction.deferUpdate();
        const view = await run_music_action(interaction,"queue_page",{token:queue_page[1],page:Number(queue_page[2])});
        return await interaction.editReply(typeof view === "string" ? {content:view,embeds:[],components:[]} : view);
      }
      if (button_action) return await execute_music_interaction(interaction, button_action, undefined, interaction.message.id);
      if (ticket_action) return await ticket_action(interaction);
      if (is_help_menu) {
        await interaction.deferUpdate();
        if (directory && button_id !== "directory:home") return await interaction.editReply(directory_view(interaction.client, interaction.guildId,
          Number(button_id?.split(":")[2]) || 1, menu_id ? interaction.values[0] : undefined));
        if (button_id === "directory:home") return await interaction.editReply(create_help_view(interaction.client, "start", interaction.guildId));
        return await interaction.editReply(create_help_view(interaction.client, interaction.values[0], interaction.guildId));
      }
      if (is_role_menu) return await handle_role_menu(interaction);
      const start = performance.now();
      try {
        const response = await command.execute(interaction);
        record_command(interaction.guild, false, performance.now() - start);
        return response;
      } catch (error) {
        record_command(interaction.guild, true, performance.now() - start);
        throw error;
      }
    } catch (error) {
      return handle_interaction_error(interaction, interaction.commandName ?? interaction.customId.split(":")[0], error, Date.now(), is_help_menu || is_game);
    }
  }
};
