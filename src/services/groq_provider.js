const { read_text } = require("./provider_body");

function retry_delay_ms(header, time) {
  if (!header?.trim()) return 60000;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - time;
  return Number.isFinite(delay) && delay >= 0 ? Math.min(86400000, Math.max(delay, 1000)) : 60000;
}

function create_groq_provider(env, request, now) {
  const key = env.groq_api_key?.trim();
  if (!key) return null;
  const model = env.groq_model?.trim() || "openai/gpt-oss-20b";
  return async (messages, signal) => {
    const response = await request("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        max_completion_tokens: 600,
        ...(model.startsWith("openai/gpt-oss-") && { reasoning_effort: "low" })
      }),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const error = Object.assign(new Error("AI provider rejected request"), { status: response.status });
      if (response.status === 429) error.retry_delay_ms = retry_delay_ms(response.headers.get("retry-after"), now());
      throw error;
    }
    const result = JSON.parse(await read_text(response, 128000))?.choices?.[0]?.message?.content;
    if (typeof result !== "string" || !result.trim()) throw new Error("No usable provider reply");
    return result;
  };
}

module.exports = { create_groq_provider };
