const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");
const { card, staff, staff_only, private_flags } = require("../services/command_tools");
const { get_translator } = require("../services/i18n");
const { update_channel } = require("../services/releases");
const { reply_private } = require("../services/replies");
const { confirm_action } = require("../services/confirmation");

function view(i, section) {
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    cfg = s.get_settings(g);
  const sections = {
    community: t("Community & clock", "Komunitas & jam"),
    desks: t("Music & support", "Musik & bantuan"),
    privacy: t("AI & privacy", "AI & privasi")
  };
  const off = t("Off", "Nonaktif"),
    on = t("On", "Aktif"),
    ch = id => (id ? `<#${id}>` : off);
  const embed = card(i, t("Server settings", "Pengaturan server"), sections[section], null, "blue");
  let fields;
  if (section === "privacy")
    fields = [
      [t("AI room", "Kanal AI"), ch(s.get_ai_chat_channel(g))],
      [t("Member / server cooldown", "Jeda anggota / server"), `${cfg.ai_member_seconds}s / ${cfg.ai_global_seconds}s`],
      [t("Transcript exports", "Ekspor transkrip"), `${cfg.transcript_days}d · ${cfg.transcript_access}`],
      [
        t("Change these", "Ubah pengaturan"),
        "`/settings ai_channel` · `/settings ai_cooldown` · `/ticket transcript_policy`"
      ]
    ];
  else if (section === "desks")
    fields = [
      [t("DJ controls", "Kontrol DJ"), cfg.dj_role_id ? `<@&${cfg.dj_role_id}>` : t("Shared", "Bersama")],
      [
        t("Voice hub", "Hub suara"),
        cfg.lounge_disabled ? off : cfg.lounge_hub_id ? ch(cfg.lounge_hub_id) : t("Auto-discovery", "Deteksi otomatis")
      ],
      [t("Support category", "Kategori bantuan"), ch(cfg.ticket_category_id)],
      [t("Suggestions", "Saran"), ch(s.get_suggestions_channel(g))],
      [
        t("Change these", "Ubah pengaturan"),
        "`/settings dj` · `/lounge setup` · `/ticket setup` · `/community set_suggestions`"
      ]
    ];
  else
    fields = [
      [t("Chat XP", "XP obrolan"), cfg.chat_xp ? `${cfg.xp_points} XP / ${cfg.xp_minutes} min` : off],
      [
        t("Level notices / rep board", "Notifikasi level / papan reputasi"),
        `${cfg.level_notices ? on : off} / ${cfg.rep_board ? on : off}`
      ],
      [
        t("Clock / quiet hours", "Jam / waktu tenang"),
        `${cfg.timezone} · ${cfg.quiet_start ? `${cfg.quiet_start}–${cfg.quiet_end}` : off}`
      ],
      [t("Weekly goal setting", "Target mingguan"), String(cfg.quest_target || off)],
      [t("Text prefix", "Awalan teks"), `\`${cfg.prefix}\``],
      [t("Release notes", "Catatan rilis"), ch(update_channel(i.guild, cfg)?.id)],
      [
        t("Change these", "Ubah pengaturan"),
        "`/settings xp` · `/settings weekly_goal` · `/community timezone` · `/community quiet_hours`"
      ]
    ];
  embed.addFields(fields.map(([name, value], n) => ({ name, value, inline: n < fields.length - 1 })));
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`control:${i.user.id}:section`)
    .setPlaceholder(t("Select a desk", "Pilih bagian"))
    .addOptions(Object.entries(sections).map(([value, label]) => ({ value, label, default: value === section })));
  const components = [new ActionRowBuilder().addComponents(menu)];
  if (section === "community")
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`control:${i.user.id}:xp_defaults`)
          .setLabel(t("Restore chat XP defaults", "Pulihkan XP bawaan"))
          .setStyle(ButtonStyle.Secondary)
      )
    );
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

async function settings_dashboard(i, click = false) {
  if (!staff(i)) return staff_only(i);
  const t = get_translator(i);
  if (!click) return i.reply({ ...view(i, "community"), ...private_flags });
  const [, owner, action] = i.customId.split(":");
  if (owner !== i.user.id)
    return reply_private(i, t("Open your own /settings overview.", "Buka /settings overview milikmu."));
  if (action === "xp_defaults") {
    const snapshot = i.client.store.get_settings(i.guildId);
    return confirm_action(
      i,
      t("Restore chat XP defaults?", "Pulihkan pengaturan XP?"),
      t(
        "Enable chat XP and notices, at 20 XP per minute. Member XP totals are kept.",
        "Aktifkan XP dan notifikasi: 20 XP per menit. Total XP anggota tetap."
      ),
      t("Restore defaults", "Pulihkan"),
      confirm => {
        if (!staff(confirm)) return t("Manage Server is required.", "Izin Kelola Server diperlukan.");
        const current = confirm.client.store.get_settings(confirm.guildId);
        if (["chat_xp", "level_notices", "xp_points", "xp_minutes"].some(k => current[k] !== snapshot[k]))
          return t(
            "Chat settings changed. Review the current settings first.",
            "Pengaturan XP berubah. Tinjau kembali pengaturannya."
          );
        confirm.client.store.set_settings(confirm.guildId, {
          chat_xp: 1,
          level_notices: 1,
          xp_points: 20,
          xp_minutes: 1
        });
        return t("Chat XP defaults restored.", "Pengaturan XP dipulihkan.");
      }
    );
  }
  await i.deferUpdate();
  return i.editReply(view(i, ["privacy", "desks"].includes(i.values?.[0]) ? i.values[0] : "community"));
}

module.exports = { settings_dashboard };
