const { createHash, randomBytes } = require("node:crypto");
const { queries } = require("./sql");
const hash = value => createHash("sha256").update(value.trim().toUpperCase()).digest("hex");

function create_commerce_store(db) {
  const { stmt, transaction } = queries(db);
  db.exec(`CREATE TABLE IF NOT EXISTS reward_codes (guild TEXT NOT NULL, digest TEXT NOT NULL, reward TEXT NOT NULL,
    recipient TEXT, redeemed_at INTEGER, PRIMARY KEY(guild,digest)) STRICT;
    CREATE INDEX IF NOT EXISTS orders_by_product ON store_orders(guild_id,product_id,status);
    CREATE VIEW IF NOT EXISTS inventory_summary AS SELECT p.*,
      COUNT(CASE WHEN o.status='paid' THEN 1 END) AS sales, COUNT(CASE WHEN o.status='pending' THEN 1 END) AS reserved
      FROM store_products p LEFT JOIN store_orders o ON o.guild_id=p.guild_id AND o.product_id=p.product_id GROUP BY p.guild_id,p.product_id;`);
  const inventory_item = (g, id) =>
    stmt("SELECT * FROM inventory_summary WHERE guild_id=? AND product_id=?").get(g, id);

  function reserve(order) {
    const item = inventory_item(order.guild_id, order.product_id);
    if (
      !item?.active ||
      item.amount !== order.amount ||
      (item.stock_limit != null && item.sales + item.reserved >= item.stock_limit)
    )
      return false;
    stmt(`INSERT INTO store_orders(order_id,guild_id,discord_id,product_id,amount,payment_method,status,created_at)
      VALUES(?,?,?,?,?,?,'pending',?)`).run(
      order.order_id,
      order.guild_id,
      order.discord_id,
      order.product_id,
      order.amount,
      order.payment_method,
      order.created_at
    );
    return true;
  }

  return {
    inventory: g => stmt("SELECT * FROM inventory_summary WHERE guild_id=? ORDER BY product_id").all(g),
    catalog_page: (g, page) =>
      stmt("SELECT * FROM inventory_summary WHERE guild_id=? AND active=1 ORDER BY product_id LIMIT 10 OFFSET ?").all(
        g,
        (page - 1) * 10
      ),
    stock_limit(g, id, limit) {
      if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0)) return false;
      return transaction(() => {
        const item = inventory_item(g, id);
        if (!item || (limit !== null && limit < item.sales + item.reserved)) return false;
        stmt("UPDATE store_products SET stock_limit=? WHERE guild_id=? AND product_id=?").run(limit, g, id);
        return true;
      });
    },
    reserve_order: order => transaction(() => reserve(order)),
    prepare_checkout: (order, after) =>
      transaction(() => {
        const existing = stmt(
          `SELECT * FROM store_orders WHERE guild_id=? AND discord_id=? AND product_id=? AND payment_method=? AND status='pending' AND created_at>? ORDER BY created_at DESC LIMIT 1`
        ).get(order.guild_id, order.discord_id, order.product_id, order.payment_method, after);
        if (existing && existing.amount !== order.amount) return { price_changed: true };
        if (existing) return { order: existing, ...(!existing.checkout_url && { unconfirmed: true }) };
        if (
          stmt("SELECT 1 FROM store_orders WHERE guild_id=? AND discord_id=? AND created_at>? LIMIT 1").get(
            order.guild_id,
            order.discord_id,
            order.created_at - 10000
          )
        )
          return { retry: true };
        return reserve(order) ? null : { sold_out: true };
      }),
    stale_reservations: (g, before, now) =>
      stmt(`UPDATE store_orders SET stock_checked_at=? WHERE order_id IN (
      SELECT o.order_id FROM store_orders o JOIN store_products p USING(guild_id,product_id)
      WHERE o.guild_id=? AND (p.stock_limit IS NOT NULL OR o.checkout_url IS NULL) AND o.status='pending' AND o.created_at<? AND COALESCE(o.stock_checked_at,0)<?
      ORDER BY COALESCE(o.stock_checked_at,0),o.created_at LIMIT 5) RETURNING *`).all(now, g, before, now - 300000),
    deliver_order: (g, id, delivery, now = Date.now()) =>
      stmt(`UPDATE store_orders AS target SET delivery=?,delivered_at=?
      WHERE guild_id=? AND order_id=? AND status='paid' AND delivered_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM store_products p WHERE p.guild_id=target.guild_id AND p.product_id=target.product_id AND p.stock_limit IS NOT NULL
        AND p.stock_limit <= (SELECT COUNT(*) FROM store_orders o WHERE o.guild_id=p.guild_id AND o.product_id=p.product_id AND o.status='paid' AND o.delivered_at IS NOT NULL))`).run(
        delivery,
        now,
        g,
        id
      ).changes,
    issue_code(g, reward) {
      const code = randomBytes(12).toString("hex").toUpperCase();
      stmt("INSERT INTO reward_codes(guild,digest,reward) VALUES(?,?,?)").run(g, hash(code), reward);
      return code;
    },
    redeem_code: (g, u, code, now = Date.now()) =>
      stmt(
        `UPDATE reward_codes SET recipient=?,redeemed_at=? WHERE guild=? AND digest=? AND recipient IS NULL RETURNING reward`
      ).get(u, now, g, hash(code))?.reward,
    history: (g, u, limit, offset) =>
      stmt(`SELECT o.created_at AS at, o.order_id AS id, COALESCE(p.name,o.product_id) AS name, o.status, o.delivery
      FROM store_orders o LEFT JOIN store_products p USING(guild_id,product_id) WHERE o.guild_id=? AND o.discord_id=?
      UNION ALL SELECT redeemed_at,digest,'Reward','redeemed',reward FROM reward_codes WHERE guild=? AND recipient=?
      ORDER BY at DESC,id LIMIT ? OFFSET ?`).all(g, u, g, u, limit, offset)
  };
}
module.exports = { create_commerce_store };
