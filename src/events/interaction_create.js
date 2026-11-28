const { Events: discord_events } = require("discord.js");
const { execute_music_interaction } = require("../services/music");
const { reply_private } = require("../services/replies");
const { help_menu_id, create_help_view } = require("../services/help_view");
const { self_roles_menu_id, handle_role_menu } = require("../services/member_roles");
const { handle_interaction_error } = require("../services/interaction_errors");
const { handle_game } = require("../features/games");
const { handle_rsvp } = require("../features/community");
const { ticket_open_button, ticket_close_button, open_ticket, close_ticket } = require("../services/tickets");

const music_buttons = new Map([
  ["music_prev", "previous"],
  ["music_pause", "toggle_pause"],
  ["music_skip", "skip"],
  ["music_stop", "stop"],
  ["music_queue", "queue"],
  ["music_favorite", "favorite"],
  ["music_refresh", "refresh_panel"]
]);

module.exports = {
  name: discord_events.InteractionCreate,

  async execute(interaction) {
    const button_id = interaction.isButton() ? interaction.customId : null;
    const button_action = music_buttons.get(button_id);
    const is_game = (button_id || interaction.isModalSubmit?.()) && interaction.customId.startsWith("game:");
    const is_rsvp = button_id?.startsWith("rsvp:");
    const ticket_action = button_id === ticket_open_button ? open_ticket : button_id === ticket_close_button ? close_ticket : null;
    const command = interaction.isChatInputCommand() ? interaction.client.commands.get(interaction.commandName) : null;
    const menu_id = interaction.isStringSelectMenu?.() ? interaction.customId : null;
    const is_help_menu = menu_id === help_menu_id;
    const is_role_menu = menu_id === self_roles_menu_id;
    if (!command && !button_action && !ticket_action && !is_help_menu && !is_role_menu && !is_game && !is_rsvp) return;

    try {
      if (!interaction.guild) return await reply_private(interaction, "Afterhours commands are available inside a server.");
      if (is_game) return await handle_game(interaction);
      if (is_rsvp) return await handle_rsvp(interaction);
      if (button_action) return await execute_music_interaction(interaction, button_action, undefined, interaction.message.id);
      if (ticket_action) return await ticket_action(interaction);
      if (is_help_menu) {
        await interaction.deferUpdate();
        return await interaction.editReply(create_help_view(interaction.client, interaction.values[0], interaction.guildId));
      }
      if (is_role_menu) return await handle_role_menu(interaction);
      return await command.execute(interaction);
    } catch (error) {
      return handle_interaction_error(interaction, interaction.commandName ?? interaction.customId, error, Date.now(), is_help_menu || is_game);
    }
  }
};
