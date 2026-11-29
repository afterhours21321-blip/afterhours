const { queries } = require("./sql");
const { clean } = require("./command_tools");
const { get_translator } = require("./i18n");
const { log_error } = require("./errors");
const { MessageFlags } = require("discord.js");

const day = 86400000;

function create_reminder_store(db) {
  const { stmt } = queries(db);
  return {
    add_reminder(id, g, u, note, due, now = Date.now()) {
      if (!note.trim() || note.length > 240 || !Number.isSafeInteger(due) || due <= now || due > now + 90 * day)
        return false;
      return !!stmt(`INSERT OR IGNORE INTO reminders(id,guild,user,note,due) SELECT ?,?,?,?,?
        WHERE (SELECT COUNT(*) FROM reminders WHERE guild=? AND user=?)<10`).run(id, g, u, note.trim(), due, g, u)
        .changes;
    },
    reminders: (g, u) =>
      stmt("SELECT id,note,due,state FROM reminders WHERE guild=? AND user=? ORDER BY due,id").all(g, u),
    cancel_reminder: (g, u, id) =>
      stmt("DELETE FROM reminders WHERE guild=? AND user=? AND id=? AND state!='sending'").run(g, u, id).changes,
    next_reminder: (g, now) =>
      stmt(`UPDATE reminders SET state='sending' WHERE id=(SELECT id FROM reminders
      WHERE guild=? AND state='pending' AND due<=? AND due>? ORDER BY due,id LIMIT 1) RETURNING *`).get(
        g,
        now,
        now - day
      ),
    finish_reminder: (id, ok) =>
      stmt(
        ok
          ? "DELETE FROM reminders WHERE id=? AND state='sending'"
          : "UPDATE reminders SET state='failed',note='' WHERE id=? AND state='sending'"
      ).run(id),
    prune_reminders: now => stmt("DELETE FROM reminders WHERE due<=?").run(now - day)
  };
}

async function deliver_reminders(guild, now) {
  const { store } = guild.client,
    t = get_translator(guild);
  for (let n = 0; n < 5 && !guild.client.runtime?.stopping; n++) {
    const row = store.next_reminder(guild.id, now);
    if (!row) break;
    let ok = false;
    try {
      const member = await guild.members.fetch(row.user);
      await member.send({
        content: `**${t("Your reminder", "Pengingatmu")} · ${clean(guild.name)}**\n${clean(row.note)}`,
        allowedMentions: { parse: [] },
        flags: MessageFlags.SuppressEmbeds,
        nonce: row.id,
        enforceNonce: true
      });
      ok = true;
    } catch (error) {
      log_error("personal reminder delivery", error);
    }
    store.finish_reminder(row.id, ok);
  }
}

module.exports = { create_reminder_store, deliver_reminders };
