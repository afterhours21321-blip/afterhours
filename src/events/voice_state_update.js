const { Events: discord_events } = require("discord.js");
const { get_queue_voice_id, stop_music_queue } = require("../services/music");
const { voice_occupants } = require("../services/guild_resources");

module.exports = {
  name: discord_events.VoiceStateUpdate,

  async execute(old_state, new_state) {
    if (!old_state.channelId || old_state.channelId === new_state.channelId) return;

    const { client, guild, channel } = old_state;
    const queue = client.distube.getQueue(guild.id);
    if (!queue?.songs.length || old_state.channelId !== get_queue_voice_id(guild, queue)) return;
    if (channel && !voice_occupants(channel)) await stop_music_queue(queue);
  }
};
