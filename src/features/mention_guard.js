const {
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  AutoModerationActionType,
  PermissionFlagsBits: P
} = require("discord.js");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");
const { private_flags } = require("../services/command_tools");

const name = "Afterhours · Mention guard";
const updating = new Set();

async function mention_guard(i) {
  const t = get_translator(i),
    say = (en, id) => reply_private(i, t(en, id));
  if (!i.memberPermissions?.has(P.ManageGuild) || !i.guild.members.me?.permissions.has(P.ManageGuild))
    return say(
      "You and Afterhours both need Manage Server for Discord AutoMod.",
      "Kamu dan Afterhours perlu Kelola Server untuk AutoMod Discord."
    );
  const spam = i.options.getSubcommand?.() === "spam_guard";
  const limit = spam ? Number(i.options.getBoolean("enabled",true)) : i.options.getInteger("limit", true);
  const rule_name = spam ? "Afterhours · Spam guard" : name;
  const trigger = spam ? AutoModerationRuleTriggerType.Spam : AutoModerationRuleTriggerType.MentionSpam;
  if (updating.has(i.guildId)) return say("A rule update is in progress.", "Pembaruan aturan sedang berlangsung.");
  updating.add(i.guildId);
  try {
    await i.deferReply(private_flags);
    const manager = i.guild.autoModerationRules;
    const rules = await manager.fetch({ cache: false });
    const mention = [...rules.values()].find(rule => rule.triggerType === trigger);
    if (mention && (mention.creatorId !== i.client.user.id || mention.name !== rule_name))
      return say(
        "This server already has a rule of that type. Manage it in Discord’s AutoMod settings.",
        "Server ini sudah memiliki aturan jenis itu. Kelola di pengaturan AutoMod Discord."
      );
    const reason = `${rule_name} · ${i.user.id}`;
    if (!limit) {
      if (mention?.enabled) await manager.edit(mention.id, { enabled: false, reason });
      return say(`${rule_name} is off.`, `${rule_name} nonaktif.`);
    }
    const triggerMetadata = spam ? undefined : {
      mentionTotalLimit: limit,
      mentionRaidProtectionEnabled: i.options.getBoolean?.("raid_protection") ?? mention?.triggerMetadata.mentionRaidProtectionEnabled ?? false
    };
    if (mention) await manager.edit(mention.id, { enabled: true, triggerMetadata, reason });
    else
      await manager.create({
        name:rule_name,
        enabled: true,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: trigger,
        triggerMetadata,
        actions: [{ type: AutoModerationActionType.BlockMessage }],
        reason
      });
    if (spam) return say("Discord’s native spam filter is enabled. Manage exemptions in server AutoMod settings.","Filter spam Discord aktif. Kelola pengecualian di pengaturan AutoMod server.");
    return say(
      `Discord AutoMod mention limit: **${limit}**. Manage exemptions in server AutoMod settings.`,
      `Batas sebutan AutoMod Discord: **${limit}**. Kelola pengecualian di pengaturan AutoMod server.`
    );
  } finally {
    updating.delete(i.guildId);
  }
}

module.exports = { mention_guard };
