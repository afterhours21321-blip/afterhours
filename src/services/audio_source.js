const { createServer } = require("node:http");
const { randomUUID } = require("node:crypto");
const { pipeline } = require("node:stream/promises");

function create_audio_source() {
  const handles = new Map();
  let server, listening;

  async function serve(req, res) {
    const item = handles.get(req.url);
    if (!item || !["GET", "HEAD"].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    const size = item.media.format.contentLength;
    const { isLive, isHLS, targetDurationSec } = item.media.format;
    const seekable = Boolean(
      !isLive &&
        !isHLS &&
        targetDurationSec == null &&
        (item.media.seekable ?? item.media.format.url) &&
        Number.isSafeInteger(size) &&
        size > 0
    );
    let range;
    const headers = {
      "Content-Type": item.media.format.mimeType.split(";")[0],
      "Accept-Ranges": seekable ? "bytes" : "none"
    };
    if (seekable) {
      headers["Content-Length"] = size;
      if (req.headers.range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
        const start = Number(match?.[1]),
          end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
        if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
          res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
          return;
        }
        range = { start, end };
        headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
        headers["Content-Length"] = end - start + 1;
      }
    }
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const abort = new AbortController();
    item.active.add(abort);
    res.once("close", () => abort.abort());
    try {
      const stream = item.media.read({ range, signal: abort.signal, highWaterMark: item.buffer });
      stream.once("error", error => {
        if (!abort.signal.aborted) item.on_error(error);
      });
      await pipeline(stream, res, { signal: abort.signal });
    } catch {
      res.destroy();
    } finally {
      item.active.delete(abort);
    }
  }

  function start() {
    if (!listening) {
      server = createServer((req, res) => {
        void serve(req, res).catch(() => res.destroy());
      });
      listening = new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.unref();
          resolve(server.address().port);
        });
      }).catch(error => {
        listening = null;
        throw error;
      });
    }
    return listening;
  }
  function release(song) {
    for (const [path, item] of handles) {
      if (item.song !== song) continue;
      handles.delete(path);
      if (song.stream?.url === item.url) delete song.stream.url;
      for (const controller of item.active) controller.abort();
      item.media.dispose?.();
    }
  }
  return {
    async register(song, media, buffer, on_error) {
      const port = await start(),
        path = `/audio/${randomUUID()}`;
      release(song);
      const url = `http://127.0.0.1:${port}${path}`;
      handles.set(path, { song, media, buffer, url, active: new Set(), on_error });
      return url;
    },
    release,
    release_guild(id, current_song) {
      for (const { song } of handles.values()) if (song !== current_song && song.member?.guild?.id === id) release(song);
    },
    close() {
      for (const { song } of handles.values()) release(song);
      server?.closeAllConnections();
      server?.close();
      listening = null;
    }
  };
}
module.exports = { create_audio_source };
