const { PermissionFlagsBits: P } = require("discord.js");
const { private_flags, clean } = require("../services/command_tools");
const { reply_private } = require("../services/replies");
const { confirm_action } = require("../services/confirmation");
const { get_translator } = require("../services/i18n");

const kinds = { kick: P.KickMembers, ban: P.BanMembers, unban: P.BanMembers };

function add_membership_commands(data) {
  for (const action of Object.keys(kinds))
    data.addSubcommand(sub => {
      sub.setName(action).setDescription(`Review and confirm a single member ${action}`);
      if (action === "unban")
        sub.addStringOption(o =>
          o
            .setName("user_id")
            .setDescription("Discord ID of the banned user")
            .setRequired(true)
            .setMinLength(17)
            .setMaxLength(20)
        );
      else sub.addUserOption(o => o.setName("member").setDescription("Current server member").setRequired(true));
      return sub.addStringOption(o =>
        o
          .setName("reason")
          .setDescription("Staff reason for the audit log and case")
          .setRequired(true)
          .setMaxLength(240)
      );
    });
}

async function eligibility(i, action, id) {
  const t = get_translator(i),
    bit = kinds[action];
  if (!i.memberPermissions?.has(bit))
    return {
      error: t("Your role lacks permission for this action.", "Peranmu tidak memiliki izin untuk tindakan ini.")
    };
  const [actor, bot] = await Promise.all([
    i.guild.members.fetch({ user: i.user.id, force: true }),
    i.guild.members.fetchMe({ force: true })
  ]);
  if (!actor.permissions.has(bit) || !bot.permissions.has(bit))
    return {
      error: t(
        "Both you and Afterhours need the matching server permission.",
        "Kamu dan Afterhours perlu izin server yang sesuai."
      )
    };
  if (action === "unban") {
    const ban = await i.guild.bans.fetch({ user: id, force: true }).catch(e => {
      if (Number(e.code) !== 10026) throw e;
    });
    return ban
      ? { target: ban.user }
      : { error: t("No current ban for that user.", "Tidak ada pemblokiran untuk pengguna itu.") };
  }
  const target = await i.guild.members.fetch({ user: id, force: true }).catch(e => {
    if (Number(e.code) !== 10007) throw e;
  });
  if (
    !target ||
    target.user.bot ||
    id === actor.id ||
    id === i.guild.ownerId ||
    target.permissions.has(P.Administrator) ||
    (actor.id !== i.guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) ||
    bot.roles.highest.comparePositionTo(target.roles.highest) <= 0 ||
    !(action === "kick" ? target.kickable : target.bannable)
  )
    return {
      error: t(
        "Choose a current human member below both roles. Owners and administrators are protected.",
        "Pilih anggota dengan peran di bawah kedua peran. Pemilik dan administrator dilindungi."
      )
    };
  return { target };
}

async function review_membership(i, action) {
  const t = get_translator(i);
  const id = action === "unban" ? i.options.getString("user_id", true).trim() : i.options.getUser("member", true).id;
  const reason = i.options.getString("reason", true).trim();
  if (!/^\d{17,20}$/.test(id) || !reason)
    return reply_private(
      i,
      t("Provide a valid user ID and a staff reason.", "Masukkan ID pengguna valid dan alasan staf.")
    );
  await i.deferReply(private_flags);
  const preview = await eligibility(i, action, id);
  if (preview.error) return reply_private(i, preview.error);
  const ref = i.id;
  return confirm_action(
    i,
    `${action.toUpperCase()} · ${preview.target.user?.username ?? preview.target.username}`,
    `<@${id}> · \`${id}\`\n${clean(reason)}`,
    t(`Confirm ${action}`, `Konfirmasi ${action}`),
    async click => {
      const { target, error } = await eligibility(click, action, id);
      if (error) return error;
      const audit = `Afterhours ${ref} · ${click.user.id}: ${reason}`;
      if (action === "kick") await target.kick(audit);
      else if (action === "ban") await target.ban({ reason: audit, deleteMessageSeconds: 0 });
      else await click.guild.bans.remove(id, audit);
      click.client.store.record_case(ref, click.guildId, id, click.user.id, action, reason, null);
      return t(`Completed **${action}** · case \`${ref}\`.`, `**${action}** selesai · kasus \`${ref}\`.`);
    }
  );
}

module.exports = { add_membership_commands, review_membership, membership_permissions: kinds };
