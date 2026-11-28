const { PermissionFlagsBits: permissions, SlashCommandBuilder: slash_command_builder } = require("discord.js");
const { get_translator } = require("../../services/i18n");
const { reply_private } = require("../../services/replies");

module.exports = require("../../services/command_tools").extend_command({
  data: new slash_command_builder().setName("settings").setDescription("Change Afterhours settings for this server")
    .setDefaultMemberPermissions(permissions.ManageGuild)
    .addSubcommand(command => command.setName("language").setDescription("Switch Afterhours between English and Indonesian")
      .addStringOption(option => option.setName("language").setDescription("Language for bot messages").setRequired(true)
        .addChoices({ name: "English", value: "en" }, { name: "Bahasa Indonesia", value: "id" })))
    .addSubcommand(command => command.setName("banner").setDescription("Set a wide music panel image, or omit the URL to reset")
      .addStringOption(option => option.setName("url").setDescription("Public HTTPS image URL").setMaxLength(1000))),

  async execute(interaction) {
    const t = get_translator(interaction);
    if (!interaction.memberPermissions?.has(permissions.ManageGuild)) {
      return reply_private(interaction, t("You need Manage Server to change settings.", "Kamu perlu izin Kelola Server untuk mengubah pengaturan."));
    }

    const { client, guildId: guild_id, options } = interaction;
    if (options.getSubcommand() === "language") {
      const language = options.getString("language", true);
      client.store.set_settings(guild_id, { language });
      return reply_private(interaction, language === "id" ? "Bahasa Afterhours di server ini diubah ke Bahasa Indonesia."
        : "Afterhours is now using English in this server.");
    }

    const input = options.getString("url")?.trim();
    const url = input ? URL.parse(input) : null;
    if (input && (url?.protocol !== "https:" || url.username || url.password)) {
      return reply_private(interaction, t("Enter a public HTTPS image URL without credentials.", "Masukkan URL gambar publik HTTPS tanpa kredensial."));
    }
    client.store.set_settings(guild_id, { banner_url: url?.href ?? null });
    return reply_private(interaction, input ? t("Music banner saved. Use Refresh on the active panel to see it.",
      "Banner musik disimpan. Tekan Perbarui pada panel aktif untuk melihatnya.") : t("The music panel will use track artwork again.",
      "Panel musik akan kembali menampilkan sampul lagu."));
  }
}, require("../../features/settings"));
