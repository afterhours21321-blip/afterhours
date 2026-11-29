const { randomUUID: random_uuid } = require("node:crypto");
const { checkout_window_ms, get_verified_status } = require("./midtrans");
const { notify_event } = require("./event_notifier");
const { get_translator } = require("./i18n");

const order_money = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const product_id_pattern = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function format_amount(amount) {
  return order_money.format(amount);
}

function format_order_status(t, status) {
  return ({
    pending: t("Awaiting payment", "Menunggu pembayaran"), paid: t("Paid", "Lunas"),
    expired: t("Expired", "Kedaluwarsa"), cancelled: t("Cancelled", "Dibatalkan"),
    failed: t("Failed", "Gagal"), refunded: t("Refunded", "Dana dikembalikan")
  })[status];
}

async function sync_order(client, order, require_status = false, expire_missing = false) {
  const details = await client.payments.gateway.get_status(order.order_id);
  if (!details && require_status) throw new Error("Midtrans has not made the transaction status available yet");
  if (!details) {
    if (expire_missing && Date.now() - order.created_at > checkout_window_ms + 600000) client.store.update_order_status(order, "expired", null);
    return client.store.get_order(order.order_id);
  }

  const status = get_verified_status(order, details);
  if (!status) return client.store.get_order(order.order_id);
  if (typeof details.transaction_id !== "string" || !/^[\w-]{1,100}$/.test(details.transaction_id)) {
    throw new Error("Midtrans returned a missing or invalid transaction ID");
  }

  const reference = ["paid", "refunded"].includes(status) ? details.transaction_id : null;
  const updated = client.store.update_order_status(order, status, reference);
  if (updated) {
    const t = get_translator({ client, guildId: order.guild_id });
    void notify_event(client, order.guild_id, t(`**Sandbox order update** · \`${order.order_id}\` → \`${status}\``,
      `**Pembaruan pesanan sandbox** · \`${order.order_id}\` → \`${status}\``));
  }
  return updated ?? client.store.get_order(order.order_id);
}

async function open_checkout(client, guild_id, discord_id, product, payment_method = "all", now = Date.now()) {
  const store = client.store;
  const existing = store.get_pending_checkout(guild_id, discord_id, product.product_id, payment_method, now - checkout_window_ms);
  if (existing) return { order: existing, ...(!existing.checkout_url && { unconfirmed: true }) };
  const [latest] = store.list_orders(guild_id, discord_id);
  if (latest && now - latest.created_at < 10_000) return { retry: true };

  const order = {
    order_id: `ah_${random_uuid().replaceAll("-", "")}`, guild_id, discord_id,
    product_id: product.product_id, amount: product.amount, payment_method, created_at: now
  };
  if (!store.reserve_order(order)) return { sold_out: true };
  let url;
  try { url = await client.payments.gateway.create_checkout(order, product); }
  catch (error) {
    if ([400,401,403,422].includes(error.status)) {
      store.update_order_status(order,"failed",null);
      throw error;
    }
    return { order: store.get_order(order.order_id), unconfirmed: true };
  }
  store.set_checkout_url(order.order_id, url);
  return { order: store.get_order(order.order_id) };
}

module.exports = { product_id_pattern, format_amount, format_order_status, open_checkout, sync_order };
