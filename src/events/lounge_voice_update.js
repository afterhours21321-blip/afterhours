const { Events: discord_events } = require("discord.js");
const { enter_lounge_hub, schedule_lounge_cleanup } = require("../services/lounge");

module.exports = {
  name: discord_events.VoiceStateUpdate,

  async execute(old_state, new_state) {
    if (old_state.channelId === new_state.channelId) return;
    const { client, guild } = new_state;
    if (old_state.channelId) schedule_lounge_cleanup(guild, old_state.channelId);

    const hub_id = client.store.get_settings(guild.id).lounge_hub_id;
    if (hub_id && new_state.channelId === hub_id && new_state.channel) await enter_lounge_hub(new_state, new_state.channel);
  }
};
