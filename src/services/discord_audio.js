const { execFile } = require("node:child_process");
const { Readable } = require("node:stream");
const { PlayableExtractorPlugin, Song, formatDuration } = require("distube");
const { PermissionFlagsBits: P } = require("discord.js");
const { create_audio_source } = require("./audio_source");
const { get_translator } = require("./i18n");

const max_size = 16 * 1024 * 1024;
const issue = (code, text) => Object.assign(new Error(text), { code });
const key_for = title => title.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");

function valid_upload(file) {
  const url = URL.parse(file?.url ?? "");
  return Boolean(
    file &&
      /^\d{17,20}$/.test(file.id) &&
      /\.mp3$/i.test(file.name ?? "") &&
      Number.isSafeInteger(file.size) &&
      file.size > 0 &&
      file.size <= max_size &&
      url?.origin === "https://cdn.discordapp.com" &&
      !url.username &&
      !url.password &&
      new RegExp(`^/(?:ephemeral-)?attachments/\\d{17,20}/${file.id}/[^/]+$`).test(url.pathname)
  );
}

async function download_upload(file, signal, request) {
  if (!valid_upload(file)) throw issue("UPLOAD_INVALID", "Choose a Discord MP3 of at most 16 MiB");
  const res = await request(file.url, { signal, redirect: "error" });
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > max_size) {
    await res.body?.cancel();
    throw issue("UPLOAD_GONE", "The Discord attachment is unavailable");
  }
  let count = 0;
  const chunks = [];
  for await (const part of res.body) {
    count += part.length;
    if (count > file.size || count > max_size) throw issue("UPLOAD_INVALID", "Unexpected upload size");
    chunks.push(part);
  }
  if (!count || count !== file.size) throw issue("UPLOAD_INVALID", "Incomplete upload");
  return Buffer.concat(chunks, count);
}

function prepare_mp3(data, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.env.ffmpeg_path?.trim() || "ffmpeg",
      [
        "-nostdin",
        "-hide_banner",
        "-v",
        "error",
        "-xerror",
        "-protocol_whitelist",
        "pipe",
        "-f",
        "mp3",
        "-i",
        "pipe:0",
        "-map",
        "0:a:0",
        "-vn",
        "-sn",
        "-dn",
        "-map_metadata",
        "-1",
        "-c:a",
        "copy",
        "-id3v2_version",
        "0",
        "-write_id3v1",
        "0",
        "-write_xing",
        "0",
        "-progress",
        "pipe:2",
        "-f",
        "mp3",
        "pipe:1"
      ],
      { encoding: "buffer", signal, timeout: 15000, maxBuffer: max_size + 65536, windowsHide: true, shell: false },
      (error, stdout, stderr) => {
        if (signal.aborted) return reject(signal.reason);
        const micros = Number([...String(stderr ?? "").matchAll(/^out_time_us=(\d+)/gm)].at(-1)?.[1]);
        if (error || !stdout?.length || !Number.isFinite(micros) || micros <= 0)
          return reject(
            issue(error?.code === "ENOENT" ? "FFMPEG_NOT_INSTALLED" : "UPLOAD_INVALID", "FFmpeg could not read this MP3")
          );
        resolve({ bytes: stdout, seconds: Math.max(1, Math.round(micros / 1000000)) });
      }
    );
    child.stdin.on("error", () => {});
    child.stdin.end(data);
  });
}

class DiscordAudio extends PlayableExtractorPlugin {
  source = create_audio_source();
  refs = new WeakMap();
  loading = new Map();
  request = fetch;
  active = 0;

  validate() {
    return false;
  }
  getRelatedSongs() {
    return [];
  }

  upload_song(source, title, file, saved, options) {
    if (!saved && !valid_upload(file)) throw issue("UPLOAD_INVALID", "Choose a Discord MP3 of at most 16 MiB");
    const song = new Song(
      {
        plugin: this,
        source: "discord",
        playFromSource: true,
        id: file?.id ?? saved.attachment,
        name: title.slice(0, 120),
        duration: 0,
        uploader: { name: "Discord MP3" }
      },
      options
    );
    this.refs.set(song, { guild_id: source.guild.id, channel: source.channel, member: options.member, file, saved });
    return song;
  }

  async getStreamURL(song) {
    const ref = this.refs.get(song);
    if (!ref) throw issue("UPLOAD_GONE", "Missing attachment reference");
    if (this.active >= 3) throw issue("BACKUP_BUSY", "Audio buffers in use");
    const { saved } = ref,
      guild = ref.guild_id,
      stop = new AbortController();
    const jobs = this.loading.get(guild) ?? new Set();
    jobs.add(stop);
    this.loading.set(guild, jobs);
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(35000)]);
    this.active++;
    let released = false;
    const dispose = () => {
      if (!released) {
        released = true;
        this.active--;
      }
    };
    try {
      let file = ref.file;
      if (saved) {
        const ch = ref.channel;
        if (
          ch?.id !== saved.channel ||
          guild !== saved.guild ||
          !ch.permissionsFor(ref.member)?.has([P.ViewChannel, P.ReadMessageHistory])
        )
          throw issue("UPLOAD_GONE", "Source channel is unavailable");
        let message;
        try {
          message = await ch.messages.fetch({ message: saved.message, force: true, cache: false });
        } catch {
          throw issue("UPLOAD_GONE", "Original message is unavailable");
        }
        file = message.attachments.get(saved.attachment);
        if (!file) throw issue("UPLOAD_GONE", "The original attachment was removed");
      }
      const { bytes, seconds } = await prepare_mp3(await download_upload(file, signal, this.request), signal);
      signal.throwIfAborted();
      song.duration = seconds;
      song.formattedDuration = formatDuration(seconds);
      const url = await this.source.register(
        song,
        {
          seekable: true,
          format: { contentLength: bytes.length, mimeType: "audio/mpeg" },
          read: ({ range, signal }) =>
            Readable.from([range ? bytes.subarray(range.start, range.end + 1) : bytes], { objectMode: false, signal }),
          dispose
        },
        65536,
        () => {}
      );
      if (signal.aborted) {
        this.source.release(song);
        signal.throwIfAborted();
      }
      return url;
    } catch (err) {
      dispose();
      throw err;
    } finally {
      jobs.delete(stop);
      if (!jobs.size) this.loading.delete(guild);
    }
  }

  cancel_loading(guild) {
    for (const c of this.loading.get(guild) ?? []) c.abort(issue("QUEUE_STOPPED", "Stopped"));
  }
}

async function manage_channel_audio(message, title, remove) {
  const t = get_translator(message),
    ch = message.channel,
    store = message.client.store;
  if (!ch.permissionsFor(message.member)?.has(P.ManageMessages))
    return message.reply(
      t(
        "Manage Messages is required to edit this channel’s music shelf.",
        "Kelola Pesan diperlukan untuk mengatur rak musik kanal ini."
      )
    );
  const key = key_for(title);
  if (!key || title.length > 100 || /https?:\/\//i.test(title))
    return message.reply(
      t("Give the recording a title of 1–100 characters.", "Beri rekaman judul sepanjang 1–100 karakter.")
    );
  if (remove) {
    store.remove_channel_audio(message.guild.id, ch.id, key);
    return message.reply(t("Removed that title from this channel’s shelf.", "Judul dihapus dari rak kanal ini."));
  }
  const file = message.attachments?.first();
  if (message.attachments?.size !== 1 || !valid_upload(file))
    return message.reply(
      t("Attach one MP3 you can share (up to 16 MiB).", "Lampirkan satu MP3 yang boleh dibagikan (hingga 16 MiB).")
    );
  if (!store.save_channel_audio(message.guild.id, ch.id, key, title, message.id, file.id))
    return message.reply(
      t("This shelf is full (100 titles). Remove a title first.", "Rak penuh (100 judul). Hapus satu judul terlebih dahulu.")
    );
  return message.reply(
    t(
      "Saved in this channel. Use the play command with that title to play your upload.",
      "Disimpan di kanal ini. Gunakan perintah play dengan judul itu untuk memutar berkasmu."
    )
  );
}
module.exports = { DiscordAudio, valid_upload, key_for, manage_channel_audio };
