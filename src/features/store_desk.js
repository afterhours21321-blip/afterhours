const {
  text,
  integer,
  page,
  card,
  send_card,
  staff,
  staff_only,
  clean,
  stamp,
  page_of
} = require("../services/command_tools");
const { get_translator } = require("../services/i18n");
const { reply_private } = require("../services/replies");
const { format_order_status, format_amount } = require("../services/orders");

const actions = {
  inventory: ["Staff stockroom: sales, open reservations and remaining units", page],
  stock_set: [
    "Set total stock (paid + reserved + available); omit units for unlimited stock",
    text("product_id", "Existing product ID", { required: true, max: 32 }),
    integer("units", "Total stock", { min: 0, max: 1000000 })
  ],
  reward_code: [
    "Issue a single-use code for a private reward (Manage Server)",
    text("reward", "Reward text delivered to the redeemer", { required: true, max: 200 })
  ],
  redeem: ["Privately redeem a single-use reward code", text("code", "Your reward code", { required: true, max: 64 })],
  deliver: [
    "Record delivery on a paid sandbox order (Manage Server)",
    text("order_id", "Order to fulfill", { required: true, max: 35 }),
    text("delivery", "Product or delivery note for the buyer", { required: true, max: 200 })
  ],
  history: ["Privately view your purchases, delivery notes and redeemed rewards", page]
};
function execute(i, action) {
  const t = get_translator(i),
    s = i.client.store,
    g = i.guildId,
    u = i.user.id,
    o = i.options;
  const say = (en, id) => reply_private(i, t(en, id));
  if (!g || i.client.payments?.guild_id !== g)
    return say("The sandbox store is not configured for this server.", "Toko sandbox belum diatur untuk server ini.");
  if (!["history", "redeem"].includes(action) && !staff(i)) return staff_only(i);
  const desk = t("Store", "Toko");
  if (action === "inventory") {
    const p = page_of(s.inventory(g), o.getInteger("page"), 8);
    const lines = p.rows.map(
      r =>
        `**${clean(r.name)}**  ·  \`${r.product_id}\`  ·  ${format_amount(r.amount)}\n${t("Sold", "Terjual")} **${r.sales}**   /   ${t("Reserved", "Dipesan")} **${r.reserved}**   /   ${t("Available", "Tersedia")} **${r.stock_limit == null ? "∞" : Math.max(0, r.stock_limit - r.sales - r.reserved)}**`
    );
    return send_card(
      i,
      card(
        i,
        desk,
        t("Stockroom", "Gudang"),
        lines.join("\n\n") || t("No products yet.", "Belum ada produk."),
        "mint"
      ).setFooter({ text: `${p.footer}   ·   /store stock_set` }),
      true
    );
  }
  if (action === "stock_set") {
    const ok = s.stock_limit(g, o.getString("product_id", true).trim().toLowerCase(), o.getInteger("units") ?? null);
    return ok
      ? say("Stock limit saved.", "Batas stok disimpan.")
      : say(
          "Choose an existing product and a total that covers its paid and pending orders.",
          "Pilih produk yang ada dan jumlah yang mencakup pesanan lunas dan tertunda."
        );
  }
  if (action === "reward_code" || action === "deliver") {
    const value = o.getString(action === "deliver" ? "delivery" : "reward", true).trim();
    if (!value) return say("Enter the reward or delivery details.", "Masukkan informasi hadiah atau pengiriman.");
    if (action === "reward_code")
      return send_card(
        i,
        card(
          i,
          desk,
          t("Single-use reward code", "Kode hadiah sekali pakai"),
          `\`${s.issue_code(g, value)}\`\n${clean(value)}`,
          "gold"
        ),
        true
      );
    return s.deliver_order(g, o.getString("order_id", true).trim(), value)
      ? say(
          "Delivered. The buyer can find it in `/store history`.",
          "Terkirim. Pembeli dapat melihatnya di `/store history`."
        )
      : say(
          "Delivery needs a paid, undelivered order with stock. Check `/store inventory`.",
          "Pengiriman memerlukan pesanan lunas yang belum dikirim dan stok tersedia. Periksa `/store inventory`."
        );
  }
  if (action === "redeem") {
    const reward = s.redeem_code(g, u, o.getString("code", true));
    return reward
      ? send_card(i, card(i, desk, t("Reward redeemed", "Hadiah ditukarkan"), clean(reward), "gold"), true)
      : say("That code is invalid or was already used.", "Kode tidak valid atau sudah digunakan.");
  }
  const current = o.getInteger("page") || 1,
    rows = s.history(g, u, 5, (current - 1) * 5);
  const lines = rows.map(
    r =>
      `**${r.status === "redeemed" ? t("Reward", "Hadiah") : clean(r.name)}**  ·  ${stamp(r.at, "d")}\n${format_order_status(t, r.status) || t("Redeemed", "Ditukarkan")}${r.delivery ? `  ·  ${clean(r.delivery)}` : ""}${r.status === "redeemed" ? "" : `\n\`${r.id}\``}`
  );
  return send_card(
    i,
    card(
      i,
      desk,
      t("Your purchase history", "Riwayat pembelianmu"),
      lines.join("\n\n") || t("No entries on this page.", "Tidak ada entri di halaman ini."),
      "mint"
    ).setFooter({ text: `${t("Page", "Halaman")} ${current}   ·   Sandbox` }),
    true
  );
}
module.exports = { actions, execute };
