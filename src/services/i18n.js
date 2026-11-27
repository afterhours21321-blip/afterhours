function get_language(source) {
  const guild_id = source?.guildId ?? source?.guild?.id ?? source?.id;
  const client = source?.client ?? source?.guild?.client;
  return client?.store?.get_settings?.(guild_id)?.language === "id" ? "id" : "en";
}

function get_translator(source) {
  const is_indonesian = get_language(source) === "id";
  return (english, indonesian) => is_indonesian ? indonesian : english;
}

module.exports = { get_language, get_translator };
