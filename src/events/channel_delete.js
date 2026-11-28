const { Events: discord_events } = require("discord.js");

module.exports = {
  name: discord_events.ChannelDelete,

  execute(channel) {
    if (!channel.guild) return;
    const store = channel.client.store;
    const cfg = store.get_settings(channel.guild.id);
    if (cfg.lounge_hub_id === channel.id) store.set_settings(channel.guild.id,{lounge_hub_id:null});
    if (cfg.updates_channel_id === channel.id) store.set_settings(channel.guild.id,{updates_channel_id:null});
    store.remove_lounge(channel.id, channel.guild.id);
    store.close_ticket(channel.id, channel.guild.id);
    store.drop_transcript(channel.guild.id,channel.id);
    store.clear_ai_chat_channel(channel.guild.id, channel.id);
    store.clear_channel_audio(channel.guild.id,channel.id);
  }
};
