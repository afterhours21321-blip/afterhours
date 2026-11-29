const {
  ActionRowBuilder: action_row_builder, ButtonBuilder: button_builder, ButtonStyle: button_style,
  MessageFlags: message_flags, PermissionFlagsBits: permissions, SlashCommandBuilder: slash_command_builder,
  escapeMarkdown: escape_markdown
} = require("discord.js");
const { checkout_window_ms, order_id_pattern } = require("../../services/midtrans");
const { product_id_pattern, format_amount, format_order_status, open_checkout, sync_order } = require("../../services/orders");
const { create_themed_embed } = require("../../services/theme");
const { get_translator } = require("../../services/i18n");
const { reply_private } = require("../../services/replies");
const { log_error } = require("../../services/errors");

const refresh_limits = new Set();
const { confirm_action } = require("../../services/confirmation");

function product_option(option) {
  return option.setName("product_id").setDescription("Product identifier from /store catalog").setMaxLength(32).setRequired(true);
}

function create_order_view(interaction, order) {
  const t = get_translator(interaction);
  const missing = t("Not available", "Belum tersedia");
  const format_timestamp = value => value ? `<t:${Math.floor(value / 1000)}:f>` : missing;
  const embed = create_themed_embed(interaction.client, t("Store", "Toko"), order.status === "paid" ? "mint" : "gold")
    .setTitle(t("Sandbox receipt", "Resi sandbox"))
    .setDescription(`${t("Sandbox test order · no real charge", "Pesanan uji sandbox · tidak ada tagihan nyata")}${order.payment_method === "qris" ? " · QRIS" : ""}`)
    .addFields(
      { name: "order_id", value: `\`${order.order_id}\`` },
      { name: "discord_id", value: `\`${order.discord_id}\``, inline: true },
      { name: "product_id", value: `\`${order.product_id}\``, inline: true },
      { name: "amount", value: format_amount(order.amount), inline: true },
      { name: "status", value: format_order_status(t, order.status), inline: true },
      { name: "payment_ref", value: order.payment_ref ?? missing, inline: true },
      { name: "created_at", value: format_timestamp(order.created_at), inline: true },
      { name: "paid_at", value: format_timestamp(order.paid_at), inline: true }
    ).setFooter({text:t("Your copy   ·   Find deliveries in /store history","Salinanmu   ·   Lihat pengiriman di /store history")});

  const can_checkout = order.discord_id === interaction.user.id && order.status === "pending" && order.checkout_url
    && Date.now() - order.created_at < checkout_window_ms;
  const components = can_checkout ? [new action_row_builder().addComponents(new button_builder()
    .setStyle(button_style.Link).setLabel(t("Open test checkout", "Buka pembayaran uji")).setURL(order.checkout_url))] : [];
  return { embeds: [embed], components };
}

module.exports = require("../../services/command_tools").extend_command({
  data: new slash_command_builder().setName("store").setDescription("Browse products and manage sandbox orders")
    .addSubcommand(command => command.setName("catalog").setDescription("See items in the Afterhours store")
      .addIntegerOption(o => o.setName("page").setDescription("Catalog page").setMinValue(1)))
    .addSubcommand(command => command.setName("product_set").setDescription("Add or update a product (Manage Server)")
      .addStringOption(product_option)
      .addStringOption(option => option.setName("name").setDescription("Display name").setMaxLength(45).setRequired(true))
      .addIntegerOption(option => option.setName("amount").setDescription("Price in whole Indonesian rupiah (IDR)")
        .setMinValue(1000).setMaxValue(100_000_000).setRequired(true))
      .addBooleanOption(option => option.setName("active").setDescription("Show this item in the catalog (default: true)")))
    .addSubcommand(command => command.setName("checkout").setDescription("Create a private Midtrans sandbox checkout")
      .addStringOption(product_option)
      .addStringOption(option => option.setName("payment_method").setDescription("Use QRIS or show all enabled Midtrans methods")
        .addChoices({ name: "QRIS", value: "qris" }, { name: "All enabled methods", value: "all" })))
    .addSubcommand(command => command.setName("orders").setDescription("Show recent orders privately")
      .addUserOption(option => option.setName("member").setDescription("Find a member's orders (Manage Server)")))
    .addSubcommand(command => command.setName("order").setDescription("Look up an order and optionally verify its current status")
      .addStringOption(option => option.setName("order_id").setDescription("Order ID from /store orders").setMaxLength(35).setRequired(true))
      .addBooleanOption(option => option.setName("refresh").setDescription("Check the status directly with Midtrans"))),

  async execute(interaction) {
    const { client, guildId: guild_id, options, user } = interaction;
    const t = get_translator(interaction);
    if (!guild_id || client.payments?.guild_id !== guild_id) {
      return reply_private(interaction, t("The sandbox store is not configured for this server.", "Toko sandbox belum diatur untuk server ini."));
    }

    const store = client.store;
    const action = options.getSubcommand();
    const can_manage = interaction.memberPermissions?.has(permissions.ManageGuild);
    const private_flags = { flags: message_flags.Ephemeral };

    if (action === "catalog") {
      const page = options.getInteger("page") ?? 1;
      const products = store.catalog_page(guild_id,page);
      const items = products.map(p => `**${escape_markdown(p.name)}**  ·  ${format_amount(p.amount)}\n\`${p.product_id}\`${p.stock_limit == null?"":`  ·  ${Math.max(0,p.stock_limit-p.sales-p.reserved)} ${t("available","tersedia")}`}`);
      const embed = create_themed_embed(client, t("Store", "Toko"), "mint")
        .setTitle(t("Afterhours catalog", "Katalog Afterhours"))
        .setDescription(items.join("\n\n") || t("There are no products listed yet.", "Belum ada produk yang ditampilkan."))
        .setFooter({ text: t(`Page ${page} · Test payments only · /store checkout`, `Halaman ${page} · Khusus pembayaran uji · /store checkout`) });
      return interaction.reply({ embeds: [embed], ...private_flags });
    }

    if (action === "product_set") {
      if (!can_manage) return reply_private(interaction, t("You need Manage Server to edit products.", "Kamu perlu izin Kelola Server untuk mengubah produk."));
      const product_id = options.getString("product_id", true).trim().toLowerCase();
      const name = options.getString("name", true).trim();
      if (!product_id_pattern.test(product_id) || !name) {
        return reply_private(interaction, t("Use letters, numbers, underscores, or hyphens in the product ID and enter a display name.",
          "Gunakan huruf, angka, garis bawah, atau tanda hubung untuk ID produk, dan isi nama produk."));
      }
      const amount = options.getInteger("amount", true);
      store.set_product(guild_id, product_id, name, amount, options.getBoolean("active") ?? true);
      return reply_private(interaction, t(`Saved \`${product_id}\` for ${format_amount(amount)}.`, `Produk \`${product_id}\` disimpan dengan harga ${format_amount(amount)}.`));
    }

    if (action === "checkout") {
      const product_id = options.getString("product_id", true).trim().toLowerCase();
      const product = product_id_pattern.test(product_id) && store.get_product(guild_id, product_id);
      if (!product?.active) return reply_private(interaction, t("Choose an active product from `/store catalog`.", "Pilih produk aktif dari `/store catalog`."));

      const payment_method = options.getString("payment_method") ?? "all";
      return confirm_action(interaction,t("Review sandbox checkout","Tinjau pembayaran sandbox"),
        `**${escape_markdown(product.name)}** · ${format_amount(product.amount)} · ${payment_method.toUpperCase()}\n${t("One unit. Test payment only.","Satu unit. Pembayaran uji saja.")}`,t("Create checkout","Buat pembayaran"),async click => {
      const current = store.get_product(guild_id,product_id);
      if (!current?.active || current.amount !== product.amount || current.name !== product.name || click.client.payments?.guild_id !== guild_id)
        return t("This item or store configuration changed. Review the catalog again.","Produk atau pengaturan toko berubah. Tinjau katalog kembali.");
      let result;
      try {
        result = await open_checkout(client, guild_id, user.id, product, payment_method);
      } catch (error) {
        log_error("Midtrans checkout", error);
        const hint = payment_method === "qris" ? t(" If it keeps failing, check that GoPay or ShopeePay QRIS is enabled in your Midtrans sandbox.",
          " Jika terus gagal, pastikan GoPay atau ShopeePay QRIS aktif di sandbox Midtrans.") : "";
        return `${t("The sandbox couldn't open a checkout. Try again in a moment.",
          "Sandbox tidak dapat membuka halaman pembayaran. Coba lagi sebentar.")}${hint}`;
      }
      if (result.sold_out) return t("This product is out of available stock.","Stok produk ini habis.");
      if (result.retry) return t("Wait a few seconds before opening another checkout.", "Tunggu beberapa detik sebelum membuka halaman pembayaran lain.");
      if (result.unconfirmed) return t(`No checkout link is confirmed for \`${result.order.order_id}\`. Check /store order.`, `Tautan pembayaran belum terkonfirmasi untuk \`${result.order.order_id}\`. Periksa /store order.`);
      if (result.price_changed) return t("Your earlier pending order has a different price. Open /store orders to review it.","Pesanan sebelumnya memiliki harga berbeda. Tinjau /store orders.");
      return create_order_view(click, result.order);
      });
    }

    if (action === "orders") {
      const member = options.getUser("member") ?? user;
      if (member.id !== user.id && !can_manage) return reply_private(interaction, t("You can only see your own orders.", "Kamu hanya dapat melihat pesananmu sendiri."));
      const orders = store.list_orders(guild_id, member.id);
      const lines = orders.map(order => `\`${order.order_id}\` · ${order.product_id} · ${format_order_status(t, order.status)}`);
      const embed = create_themed_embed(client, t("Store", "Toko"), "mint")
        .setTitle(t("Recent orders", "Pesanan terbaru"))
        .setDescription(lines.join("\n") || t("No orders found.", "Tidak ada pesanan."));
      return interaction.reply({ embeds: [embed], ...private_flags });
    }

    const order_id = options.getString("order_id", true).trim();
    let order = order_id_pattern.test(order_id) && store.get_order(order_id);
    if (!order || order.guild_id !== guild_id || (order.discord_id !== user.id && !can_manage)) {
      return reply_private(interaction, t("No accessible order was found with that ID.", "Tidak ada pesanan yang dapat diakses dengan ID tersebut."));
    }

    if (!options.getBoolean("refresh")) return interaction.reply({ ...create_order_view(interaction, order), ...private_flags });
    if (refresh_limits.has(order_id)) return reply_private(interaction, t("Wait a few seconds before refreshing this order again.", "Tunggu beberapa detik sebelum memperbarui pesanan ini lagi."));

    refresh_limits.add(order_id);
    setTimeout(() => refresh_limits.delete(order_id), 10_000).unref();
    await interaction.deferReply(private_flags);
    try {
      order = await sync_order(client, order);
    } catch (error) {
      log_error("Midtrans order refresh", error);
      return reply_private(interaction, t("Midtrans couldn't verify the order. The saved status is unchanged.",
        "Midtrans tidak dapat memverifikasi pesanan. Status tersimpan tidak berubah."));
    }
    return interaction.editReply(create_order_view(interaction, order));
  }
}, require("../../features/store_desk"));
