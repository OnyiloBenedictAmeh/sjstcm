export function requestFailure({ method = "GET", status = null, data = {}, cause = null, unreadableSuccess = false } = {}) {
  const verb = String(method).toUpperCase();
  const mutating = !["GET", "HEAD", "OPTIONS"].includes(verb);
  let message;
  let outcome = "failed";
  if (cause) {
    outcome = mutating ? "unknown" : "failed";
    const timedOut = cause.name === "TimeoutError" || /timed out|timeout/i.test(cause.message || "");
    message = mutating
      ? `${timedOut ? "The request timed out" : "The connection was interrupted"} before a server response arrived. The operation outcome is unconfirmed; refresh the relevant records before retrying.`
      : cause.message || "Network request failed.";
  } else if (unreadableSuccess) {
    outcome = mutating ? "unknown" : "failed";
    message = mutating
      ? `The server returned HTTP ${status}; its response could not be read. Refresh the relevant records to confirm the saved state before retrying.`
      : "The server response could not be read.";
  } else {
    message = data.error || data.message || `Request failed (${status})`;
    if (mutating && status >= 500) {
      outcome = "unknown";
      message += ` The server returned HTTP ${status}; the request failed, but the saved state is unconfirmed. Refresh the relevant records before retrying.`;
    }
  }
  const error = new Error(message);
  error.outcome = outcome;
  if (status != null) error.status = status;
  if (data) error.data = data;
  if (cause) error.cause = cause;
  return error;
}
