// These are the historical words, not lyrics transcribed from modern recordings.
const traditional = {
  "twinkle twinkle little star": {
    artist: "Jane Taylor (1806)",
    title: "The Star",
    source: "https://en.wikisource.org/wiki/Rhymes_for_the_Nursery/The_Star",
    lyrics:
      "Twinkle, twinkle, little star,\nHow I wonder what you are!\nUp above the world so high,\nLike a diamond in the sky.\n\nWhen the blazing sun is gone,\nWhen he nothing shines upon,\nThen you show your little light,\nTwinkle, twinkle, all the night.\n\nThen the traveller in the dark\nThanks you for your tiny spark;\nHe could not see which way to go,\nIf you did not twinkle so.\n\nIn the dark blue sky you keep,\nAnd often through my curtains peep,\nFor you never shut your eye,\nTill the sun is in the sky.\n\nAs your bright and tiny spark\nLights the traveller in the dark,\nThough I know not what you are,\nTwinkle, twinkle, little star."
  },
  "auld lang syne": {
    artist: "Robert Burns (1788)",
    title: "Auld Lang Syne · verse & refrain",
    source: "https://www.poetryfoundation.org/poems/45085/auld-lang-syne",
    lyrics:
      "Should auld acquaintance be forgot,\nAnd never brought to mind?\nShould auld acquaintance be forgot,\nAnd auld lang syne!\n\nFor auld lang syne, my dear,\nFor auld lang syne.\nWe’ll tak a cup o’ kindness yet,\nFor auld lang syne."
  }
};
const key = s =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
async function lookup_lyrics(song, client_id, request = fetch) {
  const parts = (song.name || "")
    .replace(/\s*[[(](?:official (?:music )?video|official audio|lyrics?)[\])]\s*$/i, "")
    .split(/\s+[-–—]\s+/);
  const title = parts.at(-1).trim(),
    artist = parts.length === 2 ? parts[0].trim() : song.uploader?.name?.replace(/ - Topic$/, "").trim();
  const local = Object.hasOwn(traditional, key(title)) && traditional[key(title)];
  if (local) return { ...local, license: "Public domain · historical text" };
  if (!client_id || !title || !artist) return null;
  const url = new URL("https://api.jamendo.com/v3.0/tracks/");
  url.search = new URLSearchParams({
    client_id,
    format: "json",
    name: title,
    artist_name: artist,
    type: "single albumtrack",
    include: "lyrics licenses",
    limit: "5"
  }).toString();
  const response = await request(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("Lyrics provider unavailable");
  const payload = await response.json();
  if (payload.headers?.status !== "success") throw new Error("Lyrics lookup failed");
  for (const row of payload.results || []) {
    const match = /^https?:\/\/creativecommons\.org\/licenses\/(by(?:-sa)?)\/(\d\.\d)\/?$/i.exec(row.license_ccurl || "");
    if (
      !match ||
      !/^\d+$/.test(row.id) ||
      !row.lyrics?.trim?.() ||
      key(row.name) !== key(title) ||
      key(row.artist_name) !== key(artist)
    )
      continue;
    return {
      title: row.name,
      artist: row.artist_name,
      lyrics: row.lyrics,
      source: `https://www.jamendo.com/track/${row.id}`,
      license: `CC ${match[1].toUpperCase()} ${match[2]}`,
      license_url: `https://creativecommons.org/licenses/${match[1]}/${match[2]}/`
    };
  }
  return null;
}
module.exports = { lookup_lyrics };
