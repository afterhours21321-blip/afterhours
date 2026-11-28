const { Events } = require("discord.js");
const { recover_lounges } = require("../services/lounge");
module.exports = { name: Events.GuildAvailable, execute: recover_lounges };
