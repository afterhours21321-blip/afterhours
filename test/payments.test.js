const assert = require("node:assert/strict");
const { createHash: create_hash } = require("node:crypto");
const { once } = require("node:events");
const test = require("node:test");
const { MessageFlags: message_flags, PermissionsBitField: permission_set } = require("discord.js");
const { create_store } = require("../src/services/store");
const { create_midtrans_gateway } = require("../src/services/midtrans");
const { open_checkout } = require("../src/services/orders");
const { create_webhook_server, receive_notification } = require("../src/handlers/webhook_handler");
const store_command = require("../src/commands/store/store");

const guild_id = "123456789012345670";
const buyer_id = "123456789012345671";
const test_key = "SB-Mid-server-test_only";
const sample_order = {
  order_id: `ah_${"a".repeat(32)}`, guild_id, discord_id: buyer_id, product_id: "pass", amount: 10_000, created_at: 20_000
};

function create_test_store(context) {
  const store = create_store(":memory:");
  context.after(() => store.close());
  return store;
}

function sign_notification(amount = "10000.00", status_code = "200") {
  const order_id = sample_order.order_id;
  const signature_key = create_hash("sha512").update(`${order_id}${status_code}${amount}${test_key}`).digest("hex");
  return { order_id, status_code, gross_amount: amount, signature_key, transaction_status: "settlement" };
}

test("QRIS checkout opts into Midtrans Other QRIS and doesn't reuse an all-method link", async context => {
  const store = create_test_store(context);
  const requests = [];
  const gateway = create_midtrans_gateway(test_key, async (url, request) => {
    requests.push({ url, payload: JSON.parse(request.body), request });
    return Response.json({ redirect_url: `https://app.sandbox.midtrans.com/snap/v2/vtweb/test-${requests.length}` });
  });
  const client = { store, payments: { guild_id, gateway } };
  const product = { product_id: "pass", name: "Lounge pass", amount: 10_000 };
  store.set_product(guild_id, product.product_id, product.name, product.amount, true);
  const all = await open_checkout(client, guild_id, buyer_id, product, "all", 10_000);
  const qr = await open_checkout(client, guild_id, buyer_id, product, "qris", 22_000);
  const again = await open_checkout(client, guild_id, buyer_id, product, "qris", 23_000);

  assert.equal(requests[0].payload.enabled_payments, undefined);
  assert.deepEqual(requests[1].payload.enabled_payments, ["other_qris"]);
  assert.equal(requests[1].url, "https://app.sandbox.midtrans.com/snap/v1/transactions");
  assert.equal(requests[1].payload.transaction_details.gross_amount, 10_000);
  assert.equal(requests[1].payload.customer_details, undefined);
  assert.equal(requests[1].request.redirect, "error");
  assert.equal(qr.order.status, "pending");
  assert.notEqual(qr.order.order_id, all.order.order_id);
  assert.equal(again.order.order_id, qr.order.order_id);
  assert.equal(requests.length, 2);
});

test("webhook events are checked against verified status, amount, and the paid state is idempotent", async context => {
  const store = create_test_store(context);
  store.add_order(sample_order);
  const notifications = [];
  let status_reads = 0;
  let verified = { order_id: sample_order.order_id, gross_amount: "10000.00", status_code: "200",
    transaction_status: "pending", transaction_id: "test-attempt-id", currency: "IDR" };
  const gateway = create_midtrans_gateway(test_key, async url => {
    assert.equal(url, `https://api.sandbox.midtrans.com/v2/${sample_order.order_id}/status`);
    status_reads++;
    return Response.json(verified);
  });
  const client = { store, payments: { guild_id, gateway }, event_notifier: { guild_id, async send(content) { notifications.push(content); } } };
  const body = sign_notification();

  assert.equal(await receive_notification(client, { ...body, signature_key: "0".repeat(128) }), 401);
  assert.equal(await receive_notification(client, sign_notification("9000.00")), 400);
  assert.equal(status_reads, 0);
  assert.equal(await receive_notification(client, body), 200);
  assert.equal(store.get_order(sample_order.order_id).status, "pending");

  const log = context.mock.method(console, "warn", () => {});
  verified = { ...verified, transaction_status: "settlement", gross_amount: "9000.00" };
  assert.equal(await receive_notification(client, body), 502);
  assert.equal(store.get_order(sample_order.order_id).status, "pending");
  assert.equal(log.mock.calls.length, 1);

  verified = { ...verified, transaction_status: "deny", gross_amount: "10000.00" };
  assert.equal(await receive_notification(client, body), 200);
  assert.equal(store.get_order(sample_order.order_id).status, "failed");
  assert.equal(store.get_order(sample_order.order_id).payment_ref, null);

  verified = { ...verified, transaction_status: "settlement", transaction_id: "test-settled-id" };
  assert.equal(await receive_notification(client, body), 200);
  const paid = store.get_order(sample_order.order_id);
  assert.equal(paid.status, "paid");
  assert.equal(paid.payment_ref, "test-settled-id");
  assert.ok(paid.paid_at >= sample_order.created_at);
  assert.equal(await receive_notification(client, body), 200);

  verified = { ...verified, transaction_status: "expire" };
  assert.equal(await receive_notification(client, body), 200);
  assert.deepEqual(store.get_order(sample_order.order_id), paid);
  assert.equal(notifications.filter(content => content.includes("→ `paid`")).length, 1);
  assert.equal(notifications.some(content => content.includes(paid.payment_ref)), false);
});

test("the local webhook endpoint accepts only bounded signed JSON notifications", async context => {
  const store = create_test_store(context);
  store.add_order(sample_order);
  const gateway = create_midtrans_gateway(test_key, async () => Response.json({
    order_id: sample_order.order_id, gross_amount: "10000.00", transaction_status: "capture", status_code: "200",
    fraud_status: "challenge", transaction_id: "test-review-id"
  }));
  const server = create_webhook_server({ store, payments: { guild_id, gateway } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const endpoint = `http://127.0.0.1:${server.address().port}/webhooks/midtrans`;
  const post = body => fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  assert.equal((await fetch(endpoint)).status, 405);
  assert.equal((await post("{")).status, 400);
  assert.equal((await post("{}")).status, 401);
  assert.equal((await post("x".repeat(33_000))).status, 413);
  assert.equal((await post(JSON.stringify(sign_notification()))).status, 200);
  assert.equal(store.get_order(sample_order.order_id).status, "pending");
});

test("order details are private and include the requested fields", async context => {
  const store = create_test_store(context);
  store.add_order(sample_order);
  const replies = [];
  const interaction = {
    guildId: guild_id, client: { store, payments: { guild_id } }, user: { id: "different_member" },
    memberPermissions: new permission_set(0n),
    options: { getSubcommand: () => "order", getString: () => sample_order.order_id, getBoolean: () => false },
    async reply(payload) { replies.push(payload); }
  };

  await store_command.execute(interaction);
  assert.match(replies[0].content, /No accessible order/);
  interaction.user.id = buyer_id;
  await store_command.execute(interaction);
  assert.equal(replies[1].flags, message_flags.Ephemeral);
  assert.deepEqual(replies[1].embeds[0].toJSON().fields.map(field => field.name), [
    "order_id", "discord_id", "product_id", "amount", "status", "payment_ref", "created_at", "paid_at"
  ]);
});
