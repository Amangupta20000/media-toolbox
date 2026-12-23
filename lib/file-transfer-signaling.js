export const FILE_TRANSFER_SIGNAL_PATH = "/api/file-transfer/signal";
export const FILE_TRANSFER_SIGNALING_TTL_SECONDS = 10 * 60;
export const FILE_TRANSFER_SIGNAL_POLL_MS = 1200;
export const FILE_TRANSFER_SIGNAL_POLL_TIMEOUT_MS = 10 * 60 * 1000;

function signalingError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function request(action, body, { signal } = {}) {
  const response = await fetch(FILE_TRANSFER_SIGNAL_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...body }),
    signal,
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) throw signalingError(payload?.error || "The transfer pairing service is unavailable.", response.status);
  return payload || {};
}

export function pairingUrl(code, origin = globalThis.location?.origin || "") {
  const url = new URL("/file-transfer", origin || "http://localhost");
  url.hash = "pair=" + encodeURIComponent(String(code || ""));
  return url.toString();
}

export function pairingCodeFromLocation(value = globalThis.location?.href || "") {
  try {
    const url = new URL(value, "http://localhost");
    const params = new URLSearchParams(url.hash.replace(/^#/, ""));
    const code = params.get("pair") || "";
    return /^\d{6}$/.test(code) ? code : "";
  } catch {
    return "";
  }
}

export async function createSignalingSession(offer, options = {}) {
  return request("create", { offer }, options);
}

export async function claimSignalingSession(pairingCode, options = {}) {
  return request("claim", { pairingCode }, options);
}

export async function submitSignalingAnswer({ sessionId, receiverToken, answer }, options = {}) {
  return request("answer", { sessionId, receiverToken, answer }, options);
}

export async function cancelSignalingSession({ sessionId, senderToken }, options = {}) {
  return request("cancel", { sessionId, senderToken }, options);
}

export async function pollSignalingAnswer({ sessionId, senderToken }, { signal } = {}) {
  const params = new URLSearchParams({ sessionId, senderToken });
  const response = await fetch(FILE_TRANSFER_SIGNAL_PATH + "?" + params.toString(), { signal, cache: "no-store" });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) throw signalingError(payload?.error || "The transfer pairing service is unavailable.", response.status);
  return payload || {};
}

export async function waitForSignalingAnswer(credentials, { signal, pollMs = FILE_TRANSFER_SIGNAL_POLL_MS, timeoutMs = FILE_TRANSFER_SIGNAL_POLL_TIMEOUT_MS, onPending } = {}) {
  const startedAt = Date.now();
  while (Date.now() - startedAt <= timeoutMs) {
    if (signal?.aborted) throw new DOMException("The pairing request was canceled.", "AbortError");
    const result = await pollSignalingAnswer(credentials, { signal });
    if (result.status === "answer") return result;
    if (["expired", "cancelled"].includes(result.status)) throw signalingError(result.message || "The pairing session expired.", 410);
    onPending?.(result);
    await new Promise((resolve, reject) => {
      const timer = globalThis.setTimeout(resolve, pollMs);
      signal?.addEventListener?.("abort", () => {
        globalThis.clearTimeout(timer);
        reject(new DOMException("The pairing request was canceled.", "AbortError"));
      }, { once: true });
    });
  }
  throw signalingError("The pairing session expired. Create a new pairing code.", 410);
}
