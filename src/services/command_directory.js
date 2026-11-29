const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  PermissionsBitField
} = require("discord.js");
const { create_themed_embed } = require("./theme");
const { get_translator } = require("./i18n");

const catalogs = new WeakMap();
const size = 8;
const hints = {
  rep: ["One point per giver every 24 hours, per server.", "Satu poin per pemberi setiap 24 jam per server."],
  "social confession": [
    "One note per hour; staff review before publication.",
    "Satu catatan tiap jam; staf meninjau sebelum diterbitkan."
  ],
  play: [
    "Join a voice channel where the bot can connect and speak.",
    "Masuk ke kanal suara tempat bot bisa terhubung dan berbicara."
  ],
  "community give": ["One community badge per giver per day.", "Satu lencana komunitas per pemberi tiap hari."]
};
const examples = {
  play: "/play query:Bill Evans Peace Piece",
  "music queue_edit": "/music queue_edit position:4 to:1",
  "music playlist_move": "/music playlist_move name:Night Drive from:3 to:1",
  "fun daily": "/fun daily guess:246",
  "community time": "/community time date:2027-03-01 20:30 zone:Asia/Jakarta",
  "reminder set": "/reminder set minutes:30 note:Check the event card",
  "settings ai_cooldown": "/settings ai_cooldown scope:member seconds:30"
};

function catalog(commands) {
  if (!commands) return [];
  if (catalogs.has(commands)) return catalogs.get(commands);
  const items = [];
  const aliases = new Map();
  for (const [name, command] of commands) {
    if (command.shortcut) {
      aliases.set(command.shortcut, name);
      continue;
    }
    const schema = command.data.toJSON();
    function visit(option, path) {
      const children = option.options?.filter(o => o.type === 1 || o.type === 2);
      if (children?.length) return children.forEach(child => visit(child, `${path} ${child.name}`));
      items.push({
        path,
        description: option.description,
        options: option.options ?? [],
        category: command.category,
        permissions: schema.default_member_permissions,
        action_permission: command.action_permissions?.[option.name]
      });
    }
    visit(schema, name);
  }
  for (const item of items) item.alias = aliases.get(item.path);
  items.sort((a, b) => a.path.localeCompare(b.path));
  catalogs.set(commands, items);
  return items;
}

function search_commands(items, input) {
  const query = input
    .toLowerCase()
    .replace(/^\s*\//, "")
    .trim();
  const terms = query.split(/\s+/);
  return items
    .filter(item =>
      terms.every(term =>
        `${item.path} ${item.category} ${item.alias ?? ""} ${item.description} ${item.options.map(o => o.description).join(" ")}`
          .toLowerCase()
          .includes(term)
      )
    )
    .sort(
      (a, b) =>
        Number(b.path.startsWith(query) || b.alias === query) - Number(a.path.startsWith(query) || a.alias === query)
    );
}

function directory_view(client, guildId, page = 1, path, category) {
  const all = catalog(client.commands);
  const categories = [...new Set(all.map(item => item.category))].filter(Boolean).sort();
  const selected = categories.includes(category) ? category : null;
  const items = selected ? all.filter(item => item.category === selected) : all;
  const t = get_translator({ client, guildId });
  const query = path?.trim().toLowerCase().replace(/^\//, "");
  const item = query && items.find(r => r.path === query || r.alias === query);
  const results = query && !item ? search_commands(items, query) : items;
  const pages = Math.max(1, Math.ceil(results.length / size));
  const n = Math.min(Math.max(1, item ? 1 + Math.floor(items.indexOf(item) / size) : page), pages);
  const slice = results.slice((n - 1) * size, n * size);
  const embed = create_themed_embed(client, t("Command directory", "Direktori perintah"), "blue");
  const rows = [];
  if (item) {
    embed.setTitle(`/${item.path}`).setDescription(item.description);
    const usage = item.options.map(o => (o.required ? `<${o.name}>` : `[${o.name}]`)).join(" ");
    embed.addFields({ name: t("Usage", "Penggunaan"), value: `\`/${item.path}${usage ? ` ${usage}` : ""}\`` });
    if (examples[item.path]) embed.addFields({ name: t("Example", "Contoh"), value: `\`${examples[item.path]}\`` });
    if (["play", "skip"].includes(item.path)) {
      const prefix = client.store?.get_settings?.(guildId)?.prefix ?? "S!";
      embed.addFields({
        name: t("Text shortcut", "Pintasan teks"),
        value: `\`${prefix}${item.path}${item.path === "play" ? " Bill Evans Peace Piece" : ""}\``
      });
    }
    if (item.options.length)
      embed.addFields({
        name: t("Options", "Opsi"),
        value: item.options
          .map(o => `**${o.name}** · ${o.description}`)
          .join("\n")
          .slice(0, 1024)
      });
    if (item.alias) embed.addFields({ name: t("Shortcut", "Pintasan"), value: `\`/${item.alias}\`` });
    if (item.permissions)
      embed.addFields({
        name: t("Default permissions", "Izin bawaan"),
        value: new PermissionsBitField(BigInt(item.permissions)).toArray().join(", ") || "—"
      });
    if (item.action_permission)
      embed.addFields({
        name: t("Actor and bot permission", "Izin staf dan bot"),
        value: new PermissionsBitField(item.action_permission).toArray().join(", ")
      });
    if (item.path.startsWith("store ") && client.payments?.guild_id !== guildId)
      embed.addFields({
        name: t("Availability", "Ketersediaan"),
        value: t(
          "The sandbox store is not configured in this server.",
          "Toko sandbox belum dikonfigurasi di server ini."
        )
      });
    if (hints[item.path])
      embed.addFields({ name: t("Before you start", "Sebelum memulai"), value: t(...hints[item.path]) });
  } else {
    if (query) embed.addFields({ name: t("Search", "Pencarian"), value: query.slice(0, 80) });
    embed
      .setTitle(t("Find a command", "Cari perintah"))
      .setDescription(
        slice.map(r => `**/${r.path}**\n${r.description}`).join("\n\n") ||
          t(
            "No matching commands. Try a shorter word in `/help command`.",
            "Tidak ada hasil. Coba kata lebih pendek di `/help command`."
          )
      );
    if (slice.length)
      rows.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(selected ? `directory:open:${selected}` : "directory:open")
            .setPlaceholder(t("See usage and options", "Lihat penggunaan dan opsi"))
            .addOptions(slice.map(r => ({ label: `/${r.path}`, value: r.path })))
        )
      );
  }
  if (categories.length)
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId("directory:category")
          .setPlaceholder(t("Browse by category", "Jelajahi kategori"))
          .addOptions([
            { label: t("All categories", "Semua kategori"), value: "all", default: !selected },
            ...categories.map(value => ({ label: value, value, default: value === selected }))
          ])
      )
    );
  const nav = new ActionRowBuilder();
  const button = (id, label, disabled = false) =>
    new ButtonBuilder()
      .setCustomId(`directory:${id}`)
      .setLabel(label)
      .setDisabled(disabled)
      .setStyle(ButtonStyle.Secondary);
  const route = number => `page:${number}${selected ? `:${selected}` : ""}`;
  if (query && !item && pages > 1)
    nav.addComponents(
      button(`search:${n - 1}`, t("Previous", "Sebelumnya"), n === 1),
      button(`search:${n + 1}`, t("Next", "Berikutnya"), n === pages)
    );
  if (item || query) nav.addComponents(button(route(item ? n : 1), selected ?? t("All commands", "Semua perintah")));
  else
    nav.addComponents(
      button(route(n - 1), t("Previous", "Sebelumnya"), n === 1),
      button(route(n + 1), t("Next", "Berikutnya"), n === pages)
    );
  nav.addComponents(button("home", t("Guide home", "Beranda")));
  embed.setFooter({
    text:
      !item && query
        ? t(
            `${results.length} matches · Refine with /help command`,
            `${results.length} hasil · Cari lewat /help command`
          )
        : `${item?.category ?? t("Directory", "Direktori")} · ${n} / ${pages}`
  });
  return { embeds: [embed], components: [...rows, nav] };
}

module.exports = { catalog, search_commands, directory_view };
