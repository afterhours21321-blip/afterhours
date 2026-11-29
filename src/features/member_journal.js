const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");
const { card, stamp, private_flags } = require("../services/command_tools");
const { create_progress_bar } = require("../services/theme");
const { titles } = require("../services/journal");
const { confirm_action } = require("../services/confirmation");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");

function journal_view(i, tab = "progress", notice) {
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    u = i.user.id,
    data = s.journal(g, u);
  const tabs = {
    progress: t("Milestones", "Pencapaian"),
    titles: t("Title shop", "Toko gelar"),
    wallet: t("Wallet", "Dompet")
  };
  const embed = card(
    i,
    t("Member journal", "Jurnal anggota"),
    tabs[tab],
    notice || t("Your activity and stamps in this server.", "Aktivitas dan stempelmu di server ini."),
    "gold"
  ).setFooter({ text: t(`${data.balance} stamps · Private journal`, `${data.balance} stempel · Jurnal pribadi`) });
  const button = (action, label, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`journal:${u}:${action}`).setLabel(label).setStyle(style);
  const components = [
    new ActionRowBuilder().addComponents(
      Object.entries(tabs).map(([id, name]) => button(id, name).setDisabled(tab === id))
    )
  ];
  if (tab === "progress") {
    for (const m of data.cards)
      embed.addFields({
        name: m.name,
        value:
          m.awarded != null
            ? `✓ ${stamp(m.awarded, "d")}`
            : `${create_progress_bar(m.value, m.goal, 5)} ${Math.min(m.value, m.goal)}/${m.goal} ${m.unit} · +${m.reward}`,
        inline: true
      });
    if (data.goal)
      embed.addFields({
        name: t("Weekly community puzzle", "Teka-teki komunitas mingguan"),
        value: t(
          `${data.count}/${data.goal} different solvers · ${data.joined ? "You contributed" : "Solve /fun daily to contribute"} · +3 stamps · resets ${stamp(data.resets)}`,
          `${data.count}/${data.goal} pemecah · ${data.joined ? "Kamu sudah ikut" : "Pecahkan /fun daily untuk ikut"} · +3 stempel · reset ${stamp(data.resets)}`
        )
      });
    const eligible =
      data.cards.some(m => m.awarded == null && m.value >= m.goal) ||
      (data.joined && !data.claimed && data.count >= data.goal);
    components.push(
      new ActionRowBuilder().addComponents(
        button("claim", t("Claim earned stamps", "Klaim stempel"), ButtonStyle.Success).setDisabled(!eligible),
        button("refresh", t("Refresh", "Perbarui"))
      )
    );
  } else if (tab === "titles") {
    const owned = s.owned_titles(g, u),
      equipped = s.profile_title(g, u);
    embed.setDescription(
      t(
        `Equipped: **${equipped ?? "none"}**. Titles appear on your public profile.`,
        `Digunakan: **${equipped ?? "—"}**. Gelar muncul di profil publikmu.`
      )
    );
    const options = titles.map(item => ({
      label: item.name,
      value: item.id,
      description: owned.includes(item.id)
        ? t("Owned · equip", "Dimiliki · gunakan")
        : t(`${item.price} stamps`, `${item.price} stempel`)
    }));
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`journal:${u}:equip`)
          .setPlaceholder(t("Choose a title", "Pilih gelar"))
          .addOptions(...options, { label: t("Hide title", "Sembunyikan gelar"), value: "off" })
      )
    );
  } else {
    const rows = s.stamp_history(g, u);
    embed.addFields({
      name: t("Recent transactions", "Transaksi terakhir"),
      value:
        rows.map(r => `${r.amount > 0 ? "+" : ""}${r.amount} · ${r.reference} · ${stamp(r.created, "d")}`).join("\n") ||
        t("Claim a milestone to earn your first stamps.", "Klaim pencapaian untuk mendapatkan stempel pertama.")
    });
  }
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

async function journal_click(i) {
  const [, owner, action] = i.customId.split(":"),
    t = get_translator(i);
  if (owner !== i.user.id)
    return reply_private(i, t("Open your own /profile journal.", "Buka /profile journal milikmu."));
  const s = i.client.store,
    g = i.guildId;
  if (action === "equip") {
    const id = i.values[0],
      item = titles.find(title => title.id === id);
    if (id !== "off" && !item) return reply_private(i, t("Unknown title.", "Gelar tidak dikenal."));
    if (item && !s.owned_titles(g, owner).includes(id))
      return confirm_action(
        i,
        item.name,
        t(
          `Spend ${item.price} stamps to unlock and equip this title?`,
          `Gunakan ${item.price} stempel untuk membuka dan memakai gelar ini?`
        ),
        t("Unlock title", "Buka gelar"),
        click =>
          click.client.store.equip_title(click.guildId, click.user.id, id)
            ? t(
                "Title equipped. Open the wallet to see the transaction.",
                "Gelar digunakan. Lihat transaksi di dompet."
              )
            : t("Not enough stamps. Claim milestones first.", "Stempel tidak cukup. Klaim pencapaian dahulu.")
      );
    await i.deferUpdate();
    s.equip_title(g, owner, id);
    return i.editReply(journal_view(i, "titles"));
  }
  await i.deferUpdate();
  let notice;
  if (action === "claim") {
    const earned = s.claim_stamps(g, owner);
    notice = earned
      ? t(`Added **${earned} stamps** to your wallet.`, `**${earned} stempel** ditambahkan ke dompet.`)
      : t("All earned stamps already claimed.", "Semua stempel yang diperoleh sudah diklaim.");
  }
  return i.editReply(journal_view(i, ["wallet", "titles"].includes(action) ? action : "progress", notice));
}

const open_journal = i => i.reply({ ...journal_view(i), ...private_flags });
module.exports = { open_journal, journal_click };
