const connection_codes = new Set([
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
  "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"
]);

class ConfigurationError extends Error {}

function get_error_code(error) {
  return error?.code ?? error?.cause?.code;
}

function is_connection_error(error) {
  return connection_codes.has(get_error_code(error)) || ["AbortError", "TimeoutError"].includes(error?.name);
}

function log_error(label, error) {
  const code = String(get_error_code(error) ?? "");
  const type = ["TypeError","RangeError","AbortError","TimeoutError","SyntaxError"].includes(error?.name) ? error.name : "Error";
  console.warn(JSON.stringify({ level: "warn", operation: label, type,
    ...(error instanceof ConfigurationError && { message: error.message }),
    ...(/^(?:[A-Z][A-Z0-9_]{1,48}|\d{1,8})$/.test(code) && { code }),
    ...(Number.isInteger(error?.status) && { status: error.status }) }));
}

module.exports = { get_error_code, is_connection_error, log_error, ConfigurationError };
