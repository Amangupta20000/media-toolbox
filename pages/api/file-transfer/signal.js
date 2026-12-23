import { createHash, randomBytes, randomInt } from "node:crypto";
import { Redis } from "@upstash/redis";

const DEFAULT_TTL_SECONDS = 10 * 60;
const MAX_SDP_LENGTH = 100_000;
const MAX_BODY_BYTES = 140_000;
const MAX_RATE_WINDOW_SECONDS = 60;
const MAX_REQUESTS_PER_WINDOW = 60;

const memory = globalThis.__mediaToolboxFileTransferSignalMemory || {
  values: new Map(),
  counters: new Map(),
};
globalThis.__mediaToolboxFileTransferSignalMemory = memory;

function now() {
  return Date.now();
}

function ttlSeconds() {
  const configured = Number(process.env.FILE_TRANSFER_SESSION_TTL_SECONDS || DEFAULT_TTL_SECONDS);
  return Number.isFinite(configured) ? Math.min(15 * 60, Math.max(60, Math.floor(configured))) : DEFAULT_TTL_SECONDS;
}

function hash(value) {
  return createHash("sha256").update(String(value || "")).digest("hex");
}

function token() {
  return randomBytes(24).toString("base64url");
}

function pairingCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function sessionKey(sessionId) {
  return "file-transfer:session:" + sessionId;
}

function codeKey(code) {
  return "file-transfer:code:" + hash(code);
}

function rateKey(request) {
  const forwarded = String(request.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return "file-transfer:rate:" + (forwarded || request.socket?.remoteAddress || "unknown");
}

function redisConfigured() {
  return Boolean(redisCredentials().url && redisCredentials().token);
}

function redisCredentials() {
  return {
    url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "",
    token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "",
  };
}

function getStore() {
  if (redisConfigured()) {
    const credentials = redisCredentials();
    return {
      kind: "redis",
      client: new Redis(credentials),
      async get(key) { return this.client.get(key); },
      async set(key, value, options = {}) { return this.client.set(key, value, options); },
      async del(key) { return this.client.del(key); },
      async incr(key) { return this.client.incr(key); },
    };
  }
  if (process.env.NODE_ENV === "production" && process.env.FILE_TRANSFER_SIGNALING_STORE !== "memory") return null;
  return {
    kind: "memory",
    async get(key) {
      const entry = memory.values.get(key);
      if (!entry || entry.expiresAt <= now()) {
        memory.values.delete(key);
        return null;
      }
      return entry.value;
    },
    async set(key, value, options = {}) {
      if (options.nx && memory.values.has(key) && (await this.get(key)) !== null) return null;
      memory.values.set(key, { value, expiresAt: now() + Number(options.ex || 60) * 1000 });
      return "OK";
    },
    async del(key) { return memory.values.delete(key) ? 1 : 0; },
    async incr(key) {
      const entry = memory.counters.get(key);
      if (!entry || entry.expiresAt <= now()) {
        memory.counters.set(key, { value: 1, expiresAt: now() + MAX_RATE_WINDOW_SECONDS * 1000 });
        return 1;
      }
      entry.value += 1;
      return entry.value;
    },
  };
}

async function enforceRateLimit(store, request) {
  const count = await store.incr(rateKey(request));
  if (store.kind === "redis" && count === 1) await store.set(rateKey(request), count, { ex: MAX_RATE_WINDOW_SECONDS });
  if (count > MAX_REQUESTS_PER_WINDOW) {
    const error = new Error("Too many pairing requests. Try again in a minute.");
    error.statusCode = 429;
    throw error;
  }
}

function setRobotsHeaders(response) {
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("Cache-Control", "no-store, max-age=0");
}

function allowedOrigin(request) {
  const origin = String(request.headers.origin || "").trim();
  if (!origin) return true;
  const configured = String(process.env.FILE_TRANSFER_ALLOWED_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean);
  if (configured.includes(origin)) return true;
  const protocol = String(request.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  return origin === protocol + "://" + request.headers.host;
}

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
}

function validateToken(value, label) {
  if (typeof value !== "string" || value.length < 20 || value.length > 200) fail("The " + label + " is invalid.");
}

function validateOffer(offer) {
  if (!offer || typeof offer !== "object") fail("The transfer offer is missing.");
  if (typeof offer.sessionId !== "string" || offer.sessionId.length < 8 || offer.sessionId.length > 120) fail("The transfer session is invalid.");
  if (typeof offer.nonce !== "string" || offer.nonce.length < 8 || offer.nonce.length > 200) fail("The transfer nonce is invalid.");
  if (!(["internet", "wifi"].includes(offer.mode))) fail("The transfer mode is invalid.");
  if (typeof offer.sdp !== "string" || !/v=0/i.test(offer.sdp) || offer.sdp.length > MAX_SDP_LENGTH) fail("The transfer offer is invalid.");
  if (!offer.file || typeof offer.file !== "object") fail("The file metadata is missing.");
  if (typeof offer.file.name !== "string" || !offer.file.name || offer.file.name.length > 180) fail("The file name is invalid.");
  if (!Number.isSafeInteger(Number(offer.file.size)) || Number(offer.file.size) < 0) fail("The file size is invalid.");
  if (typeof offer.file.type !== "string" || offer.file.type.length > 120) fail("The file type is invalid.");
  return {
    sessionId: offer.sessionId,
    nonce: offer.nonce,
    mode: offer.mode,
    sdp: offer.sdp,
    file: {
      name: offer.file.name,
      size: Number(offer.file.size),
      type: offer.file.type,
      lastModified: Number.isFinite(Number(offer.file.lastModified)) ? Number(offer.file.lastModified) : 0,
    },
  };
}

function normalizeAnswer(answer) {
  if (!answer || typeof answer !== "object" || typeof answer.sdp !== "string" || !/v=0/i.test(answer.sdp) || answer.sdp.length > MAX_SDP_LENGTH) fail("The transfer answer is invalid.");
  return { sdp: answer.sdp, mode: answer.mode === "wifi" ? "wifi" : "internet" };
}

async function loadSession(store, sessionId) {
  const session = await store.get(sessionKey(sessionId));
  if (!session) fail("The pairing session expired or was not found.", 410);
  if (typeof session === "string") return JSON.parse(session);
  return session;
}

async function saveSession(store, session, expiresAt) {
  const seconds = Math.max(1, Math.ceil((expiresAt - now()) / 1000));
  await store.set(sessionKey(session.sessionId), session, { ex: seconds });
}

async function createSession(store, offer) {
  const normalizedOffer = validateOffer(offer);
  const expiresAt = Math.min(Number(offer.expiresAt) || now() + ttlSeconds() * 1000, now() + ttlSeconds() * 1000);
  const sessionId = normalizedOffer.sessionId;
  const senderToken = token();
  let code = "";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = pairingCode();
    const reserved = await store.set(codeKey(candidate), sessionId, { ex: Math.ceil((expiresAt - now()) / 1000), nx: true });
    if (reserved) {
      code = candidate;
      break;
    }
  }
  if (!code) fail("Could not create a pairing code. Try again.", 503);
  const session = {
    version: 1,
    sessionId,
    offer: { ...normalizedOffer, expiresAt },
    senderTokenHash: hash(senderToken),
    receiverTokenHash: "",
    answer: null,
    state: "waiting",
    expiresAt,
  };
  await saveSession(store, session, expiresAt);
  return { sessionId, pairingCode: code, senderToken, expiresAt };
}

async function claimSession(store, code) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) fail("Enter the six-digit pairing code.");
  const sessionId = await store.get(codeKey(code));
  if (!sessionId) fail("That pairing code expired or does not exist.", 404);
  const claimedCode = await store.del(codeKey(code));
  if (!claimedCode) fail("That pairing code has already been claimed.", 409);
  const session = await loadSession(store, sessionId);
  if (session.state !== "waiting" || session.receiverTokenHash) fail("That pairing code has already been claimed.", 409);
  const receiverToken = token();
  session.receiverTokenHash = hash(receiverToken);
  session.state = "claimed";
  session.claimedAt = now();
  await saveSession(store, session, session.expiresAt);
  return { sessionId, receiverToken, offer: session.offer, expiresAt: session.expiresAt };
}

async function submitAnswer(store, body) {
  validateToken(body.receiverToken, "receiver token");
  const session = await loadSession(store, body.sessionId);
  if (session.receiverTokenHash !== hash(body.receiverToken)) fail("The receiver token is invalid.", 403);
  if (session.state !== "claimed" || session.answer) fail("This pairing session is no longer accepting an answer.", 409);
  const answer = normalizeAnswer(body.answer);
  if (answer.mode !== session.offer.mode) fail("The transfer modes do not match.");
  session.answer = answer;
  session.state = "answered";
  session.answeredAt = now();
  await saveSession(store, session, session.expiresAt);
  return { status: "accepted" };
}

async function pollAnswer(store, query) {
  validateToken(query.senderToken, "sender token");
  const session = await loadSession(store, query.sessionId);
  if (session.senderTokenHash !== hash(query.senderToken)) fail("The sender token is invalid.", 403);
  if (session.state === "cancelled") return { status: "cancelled", message: "The sender canceled this transfer." };
  if (session.answer) {
    const answer = session.answer;
    session.state = "connected";
    session.answer = null;
    await saveSession(store, session, Math.min(session.expiresAt, now() + 60_000));
    return { status: "answer", answer, expiresAt: session.expiresAt };
  }
  return { status: "pending", expiresAt: session.expiresAt };
}

async function cancelSession(store, body) {
  validateToken(body.senderToken, "sender token");
  const session = await loadSession(store, body.sessionId);
  if (session.senderTokenHash !== hash(body.senderToken)) fail("The sender token is invalid.", 403);
  await store.del(sessionKey(session.sessionId));
  return { status: "cancelled" };
}

export default async function handler(request, response) {
  setRobotsHeaders(response);
  if (!allowedOrigin(request)) return response.status(403).json({ error: "This signaling endpoint only accepts requests from the website origin." });
  if (request.method === "OPTIONS") return response.status(204).end();
  if (process.env.FILE_TRANSFER_SIGNALING_ENABLED === "false") return response.status(404).json({ error: "File transfer signaling is disabled on this deployment." });
  const store = getStore();
  if (!store) return response.status(503).json({ error: "File transfer signaling is not configured on this deployment." });
  try {
    await enforceRateLimit(store, request);
    if (request.method === "GET") return response.status(200).json(await pollAnswer(store, request.query || {}));
    if (request.method !== "POST") return response.status(405).json({ error: "Method not allowed." });
    if (Buffer.byteLength(JSON.stringify(request.body || {}), "utf8") > MAX_BODY_BYTES) return response.status(413).json({ error: "The signaling payload is too large." });
    const body = request.body && typeof request.body === "object" ? request.body : {};
    if (body.action === "create") return response.status(201).json(await createSession(store, body.offer));
    if (body.action === "claim") return response.status(200).json(await claimSession(store, body.pairingCode));
    if (body.action === "answer") return response.status(200).json(await submitAnswer(store, body));
    if (body.action === "cancel") return response.status(200).json(await cancelSession(store, body));
    return response.status(400).json({ error: "Unknown signaling action." });
  } catch (error) {
    const status = Number(error?.statusCode || error?.status || 500);
    return response.status(status >= 400 && status < 600 ? status : 500).json({ error: status === 500 ? "The signaling service could not complete the request." : error.message });
  }
}

export const config = {
  api: { bodyParser: { sizeLimit: "140kb" } },
};
