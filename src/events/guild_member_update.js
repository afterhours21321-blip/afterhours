const { Events: discord_events } = require("discord.js");
const { onboard_member } = require("../services/onboarding");

module.exports = {
  name: discord_events.GuildMemberUpdate,

  async execute(old_member, member) {
    if (old_member?.pending === true && member.pending === false) await onboard_member(member);
  }
};
