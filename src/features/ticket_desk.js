const { PermissionFlagsBits: P } = require("discord.js");
const { text, integer, staff, staff_only, card, send_card, private_flags } = require("../services/command_tools");
const { reply_private } = require("../services/replies");
const { get_translator } = require("../services/i18n");

const actions = {
  template:["Set or clear the guidance shown in new tickets of one kind (Manage Server)",text("kind","Ticket kind",{required:true,choices:["general","order","report"]}),text("intro","Member-facing guidance; omit to clear",{max:500})],
  history:["See references and status of your own tickets in this server",integer("page","History page",{min:1,max:100000})],
  claim: ["Claim this open ticket as its support contact"],
  status: ["See this ticket’s support contact, priority and archive status"],
  priority: [
    "Set this open ticket’s priority",
    text("level", "Priority", { required: true, choices: ["low", "normal", "high"] })
  ],
  transcript: ["Export this closed ticket privately within the server’s retention window"],
  transcript_policy: [
    "Set who may export archived tickets and for how long (Manage Server)",
    integer("days", "Days after closing; 0 disables exports", { required: true, min: 0, max: 365 }),
    text("access", "Who may export?", { required: true, choices: ["staff", "managers"] })
  ]
};
const snowflake_before = time => ((BigInt(time + 1) - 1420070400000n) << 22n).toString();
const exports_in_progress = new WeakMap();
function pending_export(client,channel,ticket) {
  let pending=exports_in_progress.get(client);
  if (!pending) exports_in_progress.set(client,pending=new Map());
  if(pending.has(ticket.channel_id)) return pending.get(ticket.channel_id);
  if(pending.size>=4) return null;
  const task=transcript(channel,ticket).finally(()=>pending.delete(ticket.channel_id));
  pending.set(ticket.channel_id,task);
  return task;
}
function export_access(i, ticket, policy, member=i.guild.members?.cache?.get(i.user.id) ?? i.member) {
  const permissions = i.channel.permissionsFor ? i.channel.permissionsFor(member) : i.memberPermissions;
  if (!permissions?.has([P.ViewChannel,P.ReadMessageHistory])) return false;
  return permissions.has(P.ManageGuild) || (policy.transcript_access === "staff" && member?.roles?.cache?.has(ticket.staff_role_id));
}
async function transcript(channel, ticket) {
  let before = snowflake_before(ticket.closed_at),
    bytes = 0,
    clipped = false;
  const lines = [];
  for (;;) {
    const batch = await channel.messages.fetch({ limit: 100, before, cache: false });
    const messages = [...batch.values()].sort((a, b) => (a.id === b.id ? 0 : BigInt(a.id) > BigInt(b.id) ? -1 : 1));
    for (const m of messages) {
      if (m.createdTimestamp > ticket.closed_at) continue;
      const attachments = [...m.attachments.values()].map(a => `[file: ${a.name}]`).join(" ");
      const cards = (m.embeds || [])
        .flatMap(e => [e.title, e.description, ...(e.fields || []).map(f => `${f.name}: ${f.value}`)])
        .filter(Boolean);
      const line = `[${new Date(m.createdTimestamp).toISOString()}] ${m.author.username} (${m.author.id}): ${[m.content, ...cards, attachments].filter(Boolean).join("\n")}`;
      bytes += Buffer.byteLength(line) + 1;
      if (bytes > 2000000 || lines.length >= 2000) {
        clipped = true;
        break;
      }
      lines.push(line);
    }
    if (clipped || messages.length < 100) break;
    before = messages.at(-1).id;
  }
  return Buffer.from(
    [
      `Afterhours ticket ${ticket.channel_id}`,
      `Priority: ${ticket.priority} | Claimed by: ${ticket.claimed_by ?? "—"}`,
      clipped ? "Excerpt: newest 2,000 messages / 2 MB maximum." : "Chronological transcript through closure.",
      "",
      ...lines.reverse()
    ].join("\n")
  );
}
async function execute(i, action) {
  const s = i.client.store,
    g = i.guild.id,
    t = get_translator(i),
    o = i.options;
  if (action === "template") {
    if (!staff(i)) return staff_only(i);
    s.set_ticket_intro(g,o.getString("kind",true),o.getString("intro")?.trim());
    return reply_private(i,t("Ticket guidance saved for future tickets.","Panduan disimpan untuk tiket berikutnya."));
  }
  if (action === "history") {
    const page=o.getInteger("page") ?? 1;
    const rows=s.ticket_history(g,i.user.id,page);
    return send_card(i,card(i,t("Support desk","Meja bantuan"),t("Your tickets","Tiketmu"),rows.map(r=>`${r.closed_at ? `\`${r.channel_id}\`` : `<#${r.channel_id}>`} · ${r.closed_at?t("Archived","Diarsipkan"):t("Open","Terbuka")} · <t:${Math.floor(r.created_at/1000)}:d>`).join("\n") || t("No tickets on this page.","Tidak ada tiket di halaman ini."),"blue").setFooter({text:`${t("Page","Halaman")} ${page}`}),true);
  }
  if (action === "transcript_policy") {
    if (!staff(i)) return staff_only(i);
    const days = o.getInteger("days", true);
    s.set_settings(g, { transcript_days: days, transcript_access: o.getString("access", true) });
    s.trim_transcripts(g, days, Date.now());
    return reply_private(i, t("Transcript policy saved.", "Kebijakan transkrip disimpan."));
  }
  const ticket = s.get_ticket(i.channelId);
  const support = ticket && (staff(i) || i.member?.roles?.cache?.has(ticket.staff_role_id));
  if (
    !ticket ||
    ticket.guild_id !== g ||
    (!support && !(action === "status" && ticket.opener_id === i.user.id && !ticket.closed_at))
  )
    return reply_private(
      i,
      t("Use this inside a ticket where you are support staff.", "Gunakan di dalam tiket tempat kamu menjadi staf bantuan.")
    );
  if (action === "status")
    return send_card(
      i,
      card(
        i,
        t("Support desk", "Meja bantuan"),
        ticket.closed_at ? t("Archived ticket", "Tiket arsip") : t("Open ticket", "Tiket terbuka"),
        `${t("Contact", "Kontak")}  ·  ${ticket.claimed_by ? `<@${ticket.claimed_by}>` : t("Unclaimed", "Belum ditangani")}\n${t("Priority", "Prioritas")}  ·  **${ticket.priority}**`,
        "blue"
      ),
      true
    );
  if (action === "transcript") {
    const settings = s.get_settings(g);
    if (
      !export_access(i,ticket,settings)
    )
      return reply_private(
        i,
        t(
          "You don’t have export access under this server’s policy.",
          "Kamu tidak memiliki akses ekspor sesuai kebijakan server ini."
        )
      );
    if (
      ticket.closed_at == null ||
      !settings.transcript_days ||
      Date.now() >= ticket.closed_at + settings.transcript_days * 86400000
    )
      return reply_private(
        i,
        t(
          "Exports require a closed ticket within the configured retention window.",
          "Ekspor memerlukan tiket tertutup yang masih dalam masa retensi."
        )
      );
    await i.deferReply(private_flags);
    let file = s.transcript(g, i.channelId, Date.now());
    const cached = Boolean(file);
    if (!cached) {
      const task=pending_export(i.client,i.channel,ticket);
      if(!task)return reply_private(i,t("Other exports are in progress. Try again shortly.","Ekspor lain sedang berlangsung. Coba lagi sebentar."));
      file=await task;
    }
    const current_member=i.guild.members?.fetch ? await i.guild.members.fetch({user:i.user.id,force:true}) : i.member;
    const policy = s.get_settings(g), expires = ticket.closed_at + policy.transcript_days * 86400000;
    if (!policy.transcript_days || expires <= Date.now() || !export_access(i,ticket,policy,current_member))
        return reply_private(
          i,
          t("The export policy changed or the transcript expired.", "Kebijakan ekspor berubah atau transkrip kedaluwarsa.")
        );
    if (!cached) s.save_transcript(g, i.channelId, expires, file);
    return i.editReply({ files: [{ attachment: Buffer.from(file), name: `ticket-${ticket.channel_id}.txt` }] });
  }
  if (ticket.closed_at != null) return reply_private(i, t("This ticket is archived.", "Tiket ini sudah diarsipkan."));
  if (action === "claim") {
    if (!s.claim_ticket(g, i.channelId, i.user.id))
      return reply_private(i, t(`Already claimed by <@${ticket.claimed_by}>.`, `Sudah ditangani <@${ticket.claimed_by}>.`));
  } else s.prioritize_ticket(g, i.channelId, o.getString("level", true));
  const updated = s.get_ticket(i.channelId);
  return send_card(
    i,
    card(
      i,
      t("Support desk", "Meja bantuan"),
      t("Ticket assignment", "Penugasan tiket"),
      `${t("Contact", "Kontak")}  ·  ${updated.claimed_by ? `<@${updated.claimed_by}>` : "—"}\n${t("Priority", "Prioritas")}  ·  **${updated.priority}**`,
      updated.priority === "high" ? "rose" : "blue"
    )
  );
}
module.exports = { actions, execute, transcript };
