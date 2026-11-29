const { createHash: create_hash, timingSafeEqual: timing_safe_equal } = require("node:crypto");
const { read_text } = require("./provider_body");

const checkout_origin = "https://app.sandbox.midtrans.com";
const status_origin = "https://api.sandbox.midtrans.com";
const order_id_pattern = /^ah_[a-f0-9]{32}$/;
const checkout_minutes = 30;
const checkout_window_ms = checkout_minutes * 60_000;

function parse_amount(value) {
  if (!["string", "number"].includes(typeof value) || !/^\d{1,10}(?:\.0+)?$/.test(String(value))) return null;
  return Number(value);
}

function create_midtrans_gateway(server_key, fetch_request = fetch) {
  const authorization = `Basic ${Buffer.from(`${server_key}:`).toString("base64")}`;

  async function request(url, payload) {
    const response = await fetch_request(url, {
      method: payload ? "POST" : "GET",
      headers: { Accept: "application/json", Authorization: authorization, ...(payload && { "Content-Type": "application/json" }) },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(8_000)
    });
    if (response.status === 404 && !payload) return null;
    if (!response.ok) throw Object.assign(new Error(`Midtrans sandbox returned HTTP ${response.status}`), { status: response.status });

    try {
      return JSON.parse(await read_text(response,128000));
    } catch {
      throw new Error("Midtrans sandbox returned an invalid response");
    }
  }

  async function create_checkout(order, product) {
    const result = await request(`${checkout_origin}/snap/v1/transactions`, {
      transaction_details: { order_id: order.order_id, gross_amount: order.amount },
      item_details: [{ id: order.product_id, price: order.amount, quantity: 1, name: product.name }],
      expiry: { duration: checkout_minutes, unit: "minutes" },
      page_expiry: { duration: checkout_minutes, unit: "minutes" },
      ...(order.payment_method === "qris" && { enabled_payments: ["other_qris"] })
    });
    const url = URL.parse(result?.redirect_url ?? "");
    if (url?.origin !== checkout_origin || url.username || url.password || !url.pathname.startsWith("/snap/")) {
      throw new Error("Midtrans did not return a valid sandbox checkout link");
    }
    return url.href;
  }

  async function get_status(order_id) {
    if (!order_id_pattern.test(order_id)) throw new Error("invalid order identifier");
    const result = await request(`${status_origin}/v2/${order_id}/status`);
    return String(result?.status_code) === "404" ? null : result;
  }

  function verify_notification(body) {
    if (typeof body?.order_id !== "string" || !order_id_pattern.test(body.order_id)
      || typeof body.status_code !== "string" || !/^\d{3}$/.test(body.status_code)
      || typeof body.gross_amount !== "string" || parse_amount(body.gross_amount) === null
      || typeof body.signature_key !== "string" || !/^[a-f0-9]{128}$/i.test(body.signature_key)) return false;

    const expected = create_hash("sha512").update(`${body.order_id}${body.status_code}${body.gross_amount}${server_key}`).digest();
    return timing_safe_equal(expected, Buffer.from(body.signature_key, "hex"));
  }

  return { create_checkout, get_status, verify_notification };
}

function configure_payments(env) {
  const guild_id = env.store_guild_id?.trim();
  const key = env.midtrans_sandbox_server_key?.trim();
  if (!guild_id && !key) return null;
  if (!/^\d{17,20}$/.test(guild_id ?? "") || !/^SB-Mid-server-[^\s:]+$/.test(key ?? "")) {
    console.warn("Midtrans sandbox is disabled: set store_guild_id and a valid sandbox server key in .env");
    return null;
  }
  return { guild_id, gateway: create_midtrans_gateway(key) };
}

function get_verified_status(order, details) {
  if (details.order_id !== order.order_id || parse_amount(details.gross_amount) !== order.amount
    || (details.currency && details.currency !== "IDR")) throw new Error("Midtrans status does not match the saved order");

  const fraud_status = String(details.fraud_status ?? "").toLowerCase();
  const transaction_status = details.transaction_status;
  const approved = String(details.status_code) === "200";
  const cleared = fraud_status === "accept";
  if (approved && ((transaction_status === "settlement" && (!fraud_status || cleared))
    || (transaction_status === "capture" && cleared))) return "paid";
  if (transaction_status === "cancel") return "cancelled";
  if (transaction_status === "expire") return "expired";
  if (["deny", "failure"].includes(transaction_status)) return "failed";
  if (transaction_status === "refund") return "refunded";
  return null;
}

module.exports = {
  checkout_window_ms, order_id_pattern, parse_amount, create_midtrans_gateway, configure_payments, get_verified_status
};
