const { add_columns, queries } = require("./sql");

const defaults = {
  language: "en", banner_url: null, lounge_hub_id: null, ticket_category_id: null, ticket_staff_role_id: null,
  prefix: "S!", timezone: "UTC", quiet_start: null, quiet_end: null, announcements_id: null, confessions_id: null,
  ai_member_seconds: 10, ai_global_seconds: 0, rep_board: 1, transcript_days: 30, transcript_access: "staff",
  lounge_disabled: 0, tickets_disabled: 0, updates_channel_id: null, updates_disabled: 0
};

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

  add_columns(database, "guild_settings", {
    prefix: "TEXT NOT NULL DEFAULT 'S!'", timezone: "TEXT NOT NULL DEFAULT 'UTC'", quiet_start: "TEXT", quiet_end: "TEXT",
    announcements_id: "TEXT", confessions_id: "TEXT", ai_member_seconds: "INTEGER NOT NULL DEFAULT 10",
    ai_global_seconds: "INTEGER NOT NULL DEFAULT 0", rep_board: "INTEGER NOT NULL DEFAULT 1",
    transcript_days: "INTEGER NOT NULL DEFAULT 30", transcript_access: "TEXT NOT NULL DEFAULT 'staff'",
    lounge_disabled: "INTEGER NOT NULL DEFAULT 0", tickets_disabled: "INTEGER NOT NULL DEFAULT 0",
    updates_channel_id: "TEXT", updates_disabled: "INTEGER NOT NULL DEFAULT 0"
  });
  add_columns(database, "tickets", { claimed_by: "TEXT", priority: "TEXT NOT NULL DEFAULT 'normal'" });
  database.exec(`CREATE TABLE IF NOT EXISTS ticket_transcripts (guild TEXT NOT NULL, channel TEXT PRIMARY KEY,
    expires INTEGER NOT NULL, body BLOB NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS transcript_expiry ON ticket_transcripts(expires);`);
  add_columns(database, "lounge_rooms", { started_at: "INTEGER", joins: "INTEGER NOT NULL DEFAULT 0", peak: "INTEGER NOT NULL DEFAULT 0", last_activity: "INTEGER", lock_state: "TEXT" });
  add_columns(database, "store_products", { stock_limit: "INTEGER" });
  add_columns(database, "store_orders", { delivered_at: "INTEGER", delivery: "TEXT", stock_checked_at: "INTEGER" });
  const { stmt } = queries(database);
  database.exec(`CREATE TABLE IF NOT EXISTS guild_posts (guild TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL,
    message TEXT NOT NULL, PRIMARY KEY(guild,kind)) STRICT;`);

  const statements = {
    settings: database.prepare("SELECT * FROM guild_settings WHERE guild_id = ?"),
    ai_chat_channel: database.prepare("SELECT channel_id FROM ai_chat_channels WHERE guild_id = ?"),
    set_ai_chat_channel: database.prepare(`
      INSERT INTO ai_chat_channels (guild_id, channel_id) VALUES (?, ?)
      ON CONFLICT (guild_id) DO UPDATE SET channel_id = excluded.channel_id
    `),
    clear_ai_chat_channel: database.prepare("DELETE FROM ai_chat_channels WHERE guild_id = ? AND channel_id = ?"),
    lounge: database.prepare("SELECT * FROM lounge_rooms WHERE channel_id = ?"),
    lounges: database.prepare("SELECT * FROM lounge_rooms WHERE guild_id = ?"),
    owned_lounge: database.prepare("SELECT * FROM lounge_rooms WHERE guild_id = ? AND owner_id = ?"),
    add_lounge: database.prepare("INSERT INTO lounge_rooms (channel_id, guild_id, owner_id, started_at) VALUES (?, ?, ?, ?)"),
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
    return (guild_id && statements.settings.get(guild_id)) || { ...defaults };
  }

  function set_settings(guild_id, changes) {
    const keys = Object.keys(changes).sort();
    if (!keys.length || !keys.every(key => Object.hasOwn(defaults, key))) throw new Error("Unknown guild setting");
    stmt(`INSERT INTO guild_settings (guild_id, ${keys.join(",")}) VALUES (?, ${keys.map(() => "?").join(",")})
      ON CONFLICT(guild_id) DO UPDATE SET ${keys.map(key => `${key}=excluded.${key}`).join(",")}`)
      .run(guild_id, ...keys.map(key => changes[key]));
  }

  function update_order_status(order, status, payment_ref, now = Date.now()) {
    return statements.update_order.get(status, payment_ref, status, now, order.order_id, order.guild_id, status,
      payment_ref, status, status, status) ?? null;
  }

  return {
    get_settings, set_settings,
    get_post: (g, kind) => stmt("SELECT channel,message FROM guild_posts WHERE guild=? AND kind=?").get(g, kind),
    save_post: (g, kind, ch, msg) => stmt(`INSERT INTO guild_posts VALUES(?,?,?,?) ON CONFLICT(guild,kind)
      DO UPDATE SET channel=excluded.channel,message=excluded.message`).run(g, kind, ch, msg),
    get_ai_chat_channel: guild_id => guild_id ? statements.ai_chat_channel.get(guild_id)?.channel_id ?? null : null,
    set_ai_chat_channel: (guild_id, channel_id) => channel_id ? statements.set_ai_chat_channel.run(guild_id, channel_id)
      : stmt("DELETE FROM ai_chat_channels WHERE guild_id=?").run(guild_id),
    clear_ai_chat_channel: (guild_id, channel_id) => statements.clear_ai_chat_channel.run(guild_id, channel_id),
    get_lounge: channel_id => statements.lounge.get(channel_id),
    list_lounges: guild_id => statements.lounges.all(guild_id),
    get_owned_lounge: (guild_id, owner_id) => statements.owned_lounge.get(guild_id, owner_id),
    add_lounge: (channel_id, guild_id, owner_id) => statements.add_lounge.run(channel_id, guild_id, owner_id, Date.now()),
    touch_lounge: (id, joined, count, now = Date.now()) => stmt("UPDATE lounge_rooms SET joins=joins+?, peak=MAX(peak,?), last_activity=? WHERE channel_id=?").run(joined ? 1 : 0, count, now, id),
    claim_lounge: (id, guild, previous, user) => stmt(`UPDATE OR IGNORE lounge_rooms SET owner_id=? WHERE channel_id=? AND guild_id=? AND owner_id=?`).run(user, id, guild, previous).changes,
    set_lounge_lock: (id, state) => stmt("UPDATE lounge_rooms SET lock_state=? WHERE channel_id=?").run(state, id),
    remove_lounge: (channel_id, guild_id) => statements.remove_lounge.run(channel_id, guild_id),
    get_ticket: channel_id => statements.ticket.get(channel_id),
    get_open_ticket: (guild_id, opener_id) => statements.open_ticket.get(guild_id, opener_id),
    add_ticket: (channel_id, guild_id, opener_id, staff_role_id, now = Date.now()) =>
      statements.add_ticket.run(channel_id, guild_id, opener_id, staff_role_id, now),
    close_ticket: (channel_id, guild_id, now = Date.now()) => statements.close_ticket.run(now, channel_id, guild_id),
    claim_ticket: (guild, channel, user) => stmt("UPDATE tickets SET claimed_by=? WHERE guild_id=? AND channel_id=? AND closed_at IS NULL AND claimed_by IS NULL").run(user, guild, channel).changes,
    prioritize_ticket: (guild, channel, priority) => stmt("UPDATE tickets SET priority=? WHERE guild_id=? AND channel_id=? AND closed_at IS NULL").run(priority, guild, channel),
    transcript: (g,ch,now) => stmt("SELECT body FROM ticket_transcripts WHERE guild=? AND channel=? AND expires>?").get(g,ch,now)?.body,
    save_transcript: (g,ch,expires,body) => stmt("INSERT OR REPLACE INTO ticket_transcripts VALUES(?,?,?,?)").run(g,ch,expires,body),
    purge_transcripts: now => stmt("DELETE FROM ticket_transcripts WHERE expires<=?").run(now),
    trim_transcripts: (g,days,now) => {
      stmt(`UPDATE ticket_transcripts SET expires=MIN(expires,(SELECT closed_at FROM tickets WHERE channel_id=channel)+?) WHERE guild=?`).run(days*86400000,g);
      stmt("DELETE FROM ticket_transcripts WHERE guild=? AND expires<=?").run(g,now);
    },
    drop_transcript: (g,ch) => stmt("DELETE FROM ticket_transcripts WHERE guild=? AND channel=?").run(g,ch),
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
