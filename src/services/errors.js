const connection_codes = new Set([
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
  "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"
]);

function get_error_code(error) {
  return error?.code ?? error?.cause?.code;
}

function is_connection_error(error) {
  return connection_codes.has(get_error_code(error)) || ["AbortError", "TimeoutError"].includes(error?.name);
}

function log_error(label, error) {
  const name = error?.name ?? "Error";
  const code = get_error_code(error);
  const message = String(error?.message ?? "Unexpected error").split(/\r?\n/, 1)[0]
    .replace(/https?:\/\/[^\s]+/gi, "[url hidden]")
    .replace(/(?:interactions|webhooks)\/\d+\/[^\s/?]+/gi, "[callback hidden]")
    .slice(0, 240);
  console.warn(`${label}: ${name}${code !== undefined ? ` [${code}]` : ""} ${message}`);
}

module.exports = { get_error_code, is_connection_error, log_error };
