const { Events: discord_events } = require("discord.js");
const { enter_lounge_hub, schedule_lounge_cleanup } = require("../services/lounge");
const { hub_for, voice_occupants } = require("../services/guild_resources");

module.exports = {
  name: discord_events.VoiceStateUpdate,

  async execute(old_state, new_state) {
    if (old_state.channelId === new_state.channelId) return;
    const { client, guild } = new_state;
    if (!(new_state.member ?? old_state.member)?.user.bot) {
      for (const state of [old_state,new_state]) {
        if (state.channel && client.store.get_lounge(state.channelId)) client.store.touch_lounge(state.channelId,state === new_state,voice_occupants(state.channel));
      }
    }
    if (old_state.channelId) schedule_lounge_cleanup(guild, old_state.channelId);

    if (!new_state.channelId) return;
    const cfg = client.store.get_settings(guild.id);
    const hub = cfg.lounge_hub_id === new_state.channelId && !cfg.lounge_disabled
      ? new_state.channel ?? await guild.channels.fetch(new_state.channelId) : hub_for(guild, cfg);
    if (hub && new_state.channelId === hub.id) await enter_lounge_hub(new_state, hub);
  }
};
