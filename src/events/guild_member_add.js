const { Events: discord_events } = require("discord.js");
const { onboard_member } = require("../services/onboarding");

module.exports = { name: discord_events.GuildMemberAdd, execute: onboard_member };
