const { Events: discord_events } = require("discord.js");

module.exports = {
  name: discord_events.ChannelDelete,

  execute(channel) {
    if (!channel.guild) return;
    const store = channel.client.store;
    store.remove_lounge(channel.id, channel.guild.id);
    store.close_ticket(channel.id, channel.guild.id);
    store.drop_transcript(channel.guild.id,channel.id);
    store.clear_ai_chat_channel(channel.guild.id, channel.id);
  }
};
