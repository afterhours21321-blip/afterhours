const { Events: discord_events } = require("discord.js");
const { play_track, run_music_action } = require("../services/music");
const { get_translator } = require("../services/i18n");
const { is_groq_chat_channel } = require("../handlers/groq_chat_handler");

const { is_quiet } = require("../services/clock");
const {manage_channel_audio} = require("../services/discord_audio");

module.exports = {
  name: discord_events.MessageCreate,

  async execute(message) {
    if (!message.inGuild() || message.author.bot || message.system || message.webhookId) return;

    const settings = message.client.store.get_settings?.(message.guildId);
    const command_prefix = settings?.prefix ?? "S!";
    if (message.content.startsWith(command_prefix)) {
      const [command_name, ...args] = message.content.slice(command_prefix.length).trim().split(/\s+/);
      if (command_name.toLowerCase() === "play") {
        void message.channel?.sendTyping?.().catch(() => {});
        return message.reply(await play_track(message, args.join(" "), undefined, undefined, message.attachments?.first?.()));
      }
      if (["save","unsave"].includes(command_name.toLowerCase())) return manage_channel_audio(message,args.join(" "),command_name.toLowerCase()==="unsave");
      if (command_name.toLowerCase() === "skip") return message.reply(await run_music_action(message, "skip"));
      return;
    }

    if (is_groq_chat_channel(message)) return message.client.groq_chat?.handle_message(message);
    if (settings?.chat_xp === 0 || !message.content.trim()) return;

    const { guildId: guild_id, author, client } = message;
    const result = client.store.award_xp(guild_id, author.id, message.createdTimestamp);
    if (!result?.leveled_up || settings?.level_notices === 0 || is_quiet(settings) || client.store.preferences?.(guild_id,author.id)?.level_notices===0) return;
    const t = get_translator(message);

    return message.reply({
      content: t(`✨ <@${author.id}> reached **Level ${result.level}** in Afterhours!`, `✨ <@${author.id}> mencapai **Level ${result.level}** di Afterhours!`),
      allowedMentions: { parse: [], users: [author.id], repliedUser: false }
    });
  }
};
