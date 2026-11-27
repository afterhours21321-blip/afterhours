function create_feature_store(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id TEXT PRIMARY KEY,
      language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'id')),
      banner_url TEXT,
      lounge_hub_id TEXT,
      ticket_category_id TEXT,
      ticket_staff_role_id TEXT
    ) STRICT;

    CREATE TABLE IF NOT EXISTS ai_chat_channels (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS lounge_rooms (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      UNIQUE (guild_id, owner_id)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS tickets (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      opener_id TEXT NOT NULL,
      staff_role_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      closed_at INTEGER
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_open_ticket ON tickets (guild_id, opener_id) WHERE closed_at IS NULL;

    CREATE TABLE IF NOT EXISTS store_products (
      guild_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      name TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      active INTEGER NOT NULL CHECK (active IN (0, 1)),
      PRIMARY KEY (guild_id, product_id)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS store_orders (
      order_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      discord_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      payment_method TEXT NOT NULL DEFAULT 'all' CHECK (payment_method IN ('all', 'qris')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'expired', 'failed', 'refunded')),
      payment_ref TEXT,
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      checkout_url TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS orders_by_buyer ON store_orders (guild_id, discord_id, created_at DESC);
  `);

  const statements = {
    settings: database.prepare("SELECT * FROM guild_settings WHERE guild_id = ?"),
    set_settings: database.prepare(`
      INSERT INTO guild_settings (guild_id, language, banner_url, lounge_hub_id, ticket_category_id, ticket_staff_role_id)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (guild_id) DO UPDATE SET language = excluded.language,
      banner_url = excluded.banner_url, lounge_hub_id = excluded.lounge_hub_id, ticket_category_id = excluded.ticket_category_id,
      ticket_staff_role_id = excluded.ticket_staff_role_id
    `),
    ai_chat_channel: database.prepare("SELECT channel_id FROM ai_chat_channels WHERE guild_id = ?"),
    set_ai_chat_channel: database.prepare(`
      INSERT INTO ai_chat_channels (guild_id, channel_id) VALUES (?, ?)
      ON CONFLICT (guild_id) DO UPDATE SET channel_id = excluded.channel_id
    `),
    clear_ai_chat_channel: database.prepare("DELETE FROM ai_chat_channels WHERE guild_id = ? AND channel_id = ?"),
    lounge: database.prepare("SELECT * FROM lounge_rooms WHERE channel_id = ?"),
    lounges: database.prepare("SELECT * FROM lounge_rooms WHERE guild_id = ?"),
    owned_lounge: database.prepare("SELECT * FROM lounge_rooms WHERE guild_id = ? AND owner_id = ?"),
    add_lounge: database.prepare("INSERT INTO lounge_rooms (channel_id, guild_id, owner_id) VALUES (?, ?, ?)"),
    remove_lounge: database.prepare("DELETE FROM lounge_rooms WHERE channel_id = ? AND guild_id = ?"),
    ticket: database.prepare("SELECT * FROM tickets WHERE channel_id = ?"),
    open_ticket: database.prepare("SELECT * FROM tickets WHERE guild_id = ? AND opener_id = ? AND closed_at IS NULL"),
    add_ticket: database.prepare("INSERT INTO tickets (channel_id, guild_id, opener_id, staff_role_id, created_at) VALUES (?, ?, ?, ?, ?)"),
    close_ticket: database.prepare("UPDATE tickets SET closed_at = ? WHERE channel_id = ? AND guild_id = ? AND closed_at IS NULL"),
    product: database.prepare("SELECT * FROM store_products WHERE guild_id = ? AND product_id = ?"),
    products: database.prepare("SELECT * FROM store_products WHERE guild_id = ? AND active = 1 ORDER BY product_id LIMIT 20"),
    set_product: database.prepare(`
      INSERT INTO store_products (guild_id, product_id, name, amount, active) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (guild_id, product_id) DO UPDATE SET name = excluded.name, amount = excluded.amount, active = excluded.active
    `),
    order: database.prepare("SELECT * FROM store_orders WHERE order_id = ?"),
    orders: database.prepare("SELECT * FROM store_orders WHERE guild_id = ? AND discord_id = ? ORDER BY created_at DESC LIMIT 10"),
    pending_checkout: database.prepare(`
      SELECT * FROM store_orders WHERE guild_id = ? AND discord_id = ? AND product_id = ? AND payment_method = ? AND status = 'pending'
      AND created_at > ? AND checkout_url IS NOT NULL ORDER BY created_at DESC LIMIT 1
    `),
    add_order: database.prepare(`
      INSERT INTO store_orders (order_id, guild_id, discord_id, product_id, amount, payment_method, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `),
    set_checkout: database.prepare("UPDATE store_orders SET checkout_url = ? WHERE order_id = ? AND status = 'pending'"),
    update_order: database.prepare(`
      UPDATE store_orders SET status = ?, payment_ref = ?, paid_at = CASE WHEN ? = 'paid' THEN COALESCE(paid_at, ?) ELSE paid_at END
      WHERE order_id = ? AND guild_id = ? AND status != ? AND (payment_ref IS NULL OR payment_ref = ?)
      AND ((status IN ('pending', 'expired', 'cancelled', 'failed') AND ? = 'paid')
        OR (status = 'pending' AND ? IN ('expired', 'cancelled', 'failed'))
        OR (status = 'paid' AND ? = 'refunded')) RETURNING *
    `)
  };

  function get_settings(guild_id) {
    if (!guild_id) return { language: "en" };
    return statements.settings.get(guild_id) ?? {
      language: "en", banner_url: null, lounge_hub_id: null, ticket_category_id: null, ticket_staff_role_id: null
    };
  }

  function set_settings(guild_id, changes) {
    const value = { ...get_settings(guild_id), ...changes };
    statements.set_settings.run(guild_id, value.language, value.banner_url, value.lounge_hub_id,
      value.ticket_category_id, value.ticket_staff_role_id);
  }

  function update_order_status(order, status, payment_ref, now = Date.now()) {
    return statements.update_order.get(status, payment_ref, status, now, order.order_id, order.guild_id, status,
      payment_ref, status, status, status) ?? null;
  }

  return {
    get_settings, set_settings,
    get_ai_chat_channel: guild_id => guild_id ? statements.ai_chat_channel.get(guild_id)?.channel_id ?? null : null,
    set_ai_chat_channel: (guild_id, channel_id) => statements.set_ai_chat_channel.run(guild_id, channel_id),
    clear_ai_chat_channel: (guild_id, channel_id) => statements.clear_ai_chat_channel.run(guild_id, channel_id),
    get_lounge: channel_id => statements.lounge.get(channel_id),
    list_lounges: guild_id => statements.lounges.all(guild_id),
    get_owned_lounge: (guild_id, owner_id) => statements.owned_lounge.get(guild_id, owner_id),
    add_lounge: (channel_id, guild_id, owner_id) => statements.add_lounge.run(channel_id, guild_id, owner_id),
    remove_lounge: (channel_id, guild_id) => statements.remove_lounge.run(channel_id, guild_id),
    get_ticket: channel_id => statements.ticket.get(channel_id),
    get_open_ticket: (guild_id, opener_id) => statements.open_ticket.get(guild_id, opener_id),
    add_ticket: (channel_id, guild_id, opener_id, staff_role_id, now = Date.now()) =>
      statements.add_ticket.run(channel_id, guild_id, opener_id, staff_role_id, now),
    close_ticket: (channel_id, guild_id, now = Date.now()) => statements.close_ticket.run(now, channel_id, guild_id),
    get_product: (guild_id, product_id) => statements.product.get(guild_id, product_id),
    list_products: guild_id => statements.products.all(guild_id),
    set_product: (guild_id, product_id, name, amount, active) => statements.set_product.run(guild_id, product_id, name, amount, active ? 1 : 0),
    get_order: order_id => statements.order.get(order_id),
    list_orders: (guild_id, discord_id) => statements.orders.all(guild_id, discord_id),
    get_pending_checkout: (guild_id, discord_id, product_id, method, after) =>
      statements.pending_checkout.get(guild_id, discord_id, product_id, method, after),
    add_order: order => statements.add_order.run(order.order_id, order.guild_id, order.discord_id, order.product_id, order.amount,
      order.payment_method ?? "all", order.created_at),
    set_checkout_url: (order_id, url) => statements.set_checkout.run(url, order_id),
    update_order_status
  };
}

module.exports = { create_feature_store };
