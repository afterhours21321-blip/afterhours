async function read_text(response, limit) {
  if (!response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("Invalid provider response length");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new Error("Provider response exceeds the limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

module.exports = { read_text };
