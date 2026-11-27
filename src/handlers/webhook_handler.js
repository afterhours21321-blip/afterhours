const { createServer: create_server } = require("node:http");
const { log_error } = require("../services/errors");
const { parse_amount } = require("../services/midtrans");
const { sync_order } = require("../services/orders");

const notification_path = "/webhooks/midtrans";
const max_payload_size = 32_768;

function respond(response, status) {
  response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  response.end(status === 200 ? "OK" : "Notification not accepted");
}

async function receive_notification(client, body) {
  if (!client.payments?.gateway.verify_notification(body)) return 401;

  const order = client.store.get_order(body.order_id);
  if (!order || order.guild_id !== client.payments.guild_id) return 200;
  if (parse_amount(body.gross_amount) !== order.amount) return 400;

  try {
    await sync_order(client, order, true);
    return 200;
  } catch (error) {
    log_error("Midtrans status verification", error);
    return 502;
  }
}

function create_webhook_server(client) {
  return create_server({ headersTimeout: 8_000, requestTimeout: 12_000 }, async (request, response) => {
    if (request.url !== notification_path) return respond(response, 404);
    if (request.method !== "POST") return respond(response, 405);
    if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") return respond(response, 415);
    if (Number(request.headers["content-length"]) > max_payload_size) {
      response.setHeader("Connection", "close");
      return respond(response, 413);
    }

    const parts = [];
    let size = 0;
    let body;
    try {
      for await (const part of request.iterator({ destroyOnReturn: false })) {
        size += part.length;
        if (size > max_payload_size) {
          response.setHeader("Connection", "close");
          return respond(response, 413);
        }
        parts.push(part);
      }
      body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    } catch {
      return respond(response, 400);
    }

    try {
      return respond(response, await receive_notification(client, body));
    } catch (error) {
      log_error("Midtrans webhook", error);
      return respond(response, 500);
    }
  });
}

function start_webhook_server(client, env) {
  if (!client.payments) return;

  const port = Number(env.webhook_port?.trim() || "8787");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    console.warn("Midtrans webhook not started: set a valid webhook_port in .env");
    return;
  }

  const server = create_webhook_server(client);
  server.on("error", error => log_error("could not start the local Midtrans webhook", error));
  server.listen(port, "127.0.0.1", () => console.log(`Midtrans sandbox webhook listening on 127.0.0.1:${port}${notification_path}`));
  return server;
}

module.exports = { create_webhook_server, start_webhook_server, receive_notification };
