const { execute_music_interaction, run_music_action } = require("../services/music");
const { help_menu_id, create_help_view } = require("../services/help_view");
const { directory_view } = require("../services/command_directory");
const { self_roles_menu_id, handle_role_menu } = require("../services/member_roles");
const { ticket_open_button, ticket_close_button, open_ticket, close_ticket } = require("../services/tickets");
const { handle_confirmation } = require("../services/confirmation");
const { handle_rsvp } = require("../features/community");
const { handle_game } = require("../features/games");
const { journal_click } = require("../features/member_journal");
const { case_desk } = require("../features/case_desk");
const { room_click } = require("../features/room_panel");
const idea_board = require("../features/idea_board");

const music_buttons = new Map(
  Object.entries({
    music_prev: "previous",
    music_pause: "toggle_pause",
    music_skip: "skip",
    music_stop: "stop",
    music_shuffle: "shuffle",
    music_loop: "cycle_loop",
    music_queue: "queue",
    music_favorite: "favorite",
    music_refresh: "refresh_panel"
  })
);
const buttons = new Map([
  [ticket_open_button, open_ticket],
  [ticket_close_button, close_ticket],
  ["confirm", handle_confirmation],
  ["rsvp", handle_rsvp],
  ["room", room_click],
  ["cases", i => case_desk(i, true)],
  ["ideas", i => idea_board.execute(i, "page")]
]);

async function navigate_help(i) {
  await i.deferUpdate();
  const [ns, action, arg, category] = i.customId.split(":"),
    option = i.values?.[0];
  if (ns === help_menu_id || action === "home")
    return i.editReply(create_help_view(i.client, option ?? "start", i.guildId));
  const search = action === "search" ? i.message.embeds?.[0]?.fields?.[0]?.value : undefined;
  return i.editReply(
    directory_view(
      i.client,
      i.guildId,
      Number(arg) || 1,
      action === "open" ? option : search,
      action === "category" ? option : action === "open" ? arg : category
    )
  );
}

function component_handler(i) {
  const id = i.customId;
  if (!id) return null;
  const ns = id.split(":", 1)[0],
    button = i.isButton?.(),
    menu = i.isStringSelectMenu?.();
  if (ns === "game" && (button || menu || i.isModalSubmit?.())) return handle_game;
  if (ns === "journal" && (menu || button)) return journal_click;
  if (ns === "control" && (menu || button))
    return interaction => require("../features/settings_dashboard").settings_dashboard(interaction, true);
  if (
    (menu && (id === help_menu_id || /^directory:(category|open(?::[a-z]+)?)$/.test(id))) ||
    (button && /^directory:(home|(?:search|page):\d+(?::[a-z]+)?)$/.test(id))
  )
    return navigate_help;
  if (menu && id === self_roles_menu_id) return handle_role_menu;
  if (!button) return null;
  if (music_buttons.has(id))
    return interaction =>
      execute_music_interaction(interaction, music_buttons.get(id), undefined, interaction.message.id);
  const page = /^musicpage:([a-f0-9-]{36}):(\d{1,3})(:mine)?$/.exec(id);
  if (page)
    return async interaction => {
      await interaction.deferUpdate();
      const view = await run_music_action(interaction, "queue_page", {
        token: page[1],
        page: Number(page[2]),
        mine: Boolean(page[3])
      });
      return interaction.editReply(typeof view === "string" ? { content: view, embeds: [], components: [] } : view);
    };
  return buttons.get(ns);
}

module.exports = { component_handler };
