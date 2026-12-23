import test from "node:test";
import assert from "node:assert/strict";
import handler from "../pages/api/file-transfer/signal.js";

const previous = {
  nodeEnv: process.env.NODE_ENV,
  redisUrl: process.env.UPSTASH_REDIS_REST_URL,
  redisToken: process.env.UPSTASH_REDIS_REST_TOKEN,
  kvUrl: process.env.KV_REST_API_URL,
  kvToken: process.env.KV_REST_API_TOKEN,
  enabled: process.env.FILE_TRANSFER_SIGNALING_ENABLED,
};

process.env.NODE_ENV = "test";
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
process.env.FILE_TRANSFER_SIGNALING_ENABLED = "true";

function request({ method = "POST", body = {}, query = {}, ip = "198.51.100.10" } = {}) {
  const result = { statusCode: 200, headers: {}, payload: null, ended: false };
  const response = {
    setHeader(name, value) { result.headers[name] = value; },
    status(code) { result.statusCode = code; return this; },
    json(payload) { result.payload = payload; return this; },
    end() { result.ended = true; return this; },
  };
  return handler({ method, body, query, headers: { origin: "http://localhost:3000", host: "localhost:3000", "x-forwarded-proto": "http", "x-forwarded-for": ip }, socket: { remoteAddress: ip } }, response).then(() => result);
}

function offer(sessionId = "session-test-123456") {
  return {
    sessionId,
    nonce: "nonce-test-123456",
    mode: "internet",
    expiresAt: Date.now() + 600_000,
    sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n",
    file: { name: "backup.zip", size: 3_000_000_000, type: "application/zip", lastModified: Date.now() },
  };
}

test.after(() => {
  if (previous.nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous.nodeEnv;
  if (previous.redisUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL; else process.env.UPSTASH_REDIS_REST_URL = previous.redisUrl;
  if (previous.redisToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN; else process.env.UPSTASH_REDIS_REST_TOKEN = previous.redisToken;
  if (previous.kvUrl === undefined) delete process.env.KV_REST_API_URL; else process.env.KV_REST_API_URL = previous.kvUrl;
  if (previous.kvToken === undefined) delete process.env.KV_REST_API_TOKEN; else process.env.KV_REST_API_TOKEN = previous.kvToken;
  if (previous.enabled === undefined) delete process.env.FILE_TRANSFER_SIGNALING_ENABLED; else process.env.FILE_TRANSFER_SIGNALING_ENABLED = previous.enabled;
});

test("signaling creates, claims, answers, and polls a 3 GB offer without file bytes", async () => {
  const created = await request({ body: { action: "create", offer: offer() } });
  assert.equal(created.statusCode, 201);
  assert.match(created.payload.pairingCode, /^\d{6}$/);
  assert.ok(created.payload.senderToken);
  assert.equal(created.headers["X-Robots-Tag"], "noindex, nofollow");

  const claimed = await request({ body: { action: "claim", pairingCode: created.payload.pairingCode }, ip: "198.51.100.11" });
  assert.equal(claimed.statusCode, 200);
  assert.equal(claimed.payload.offer.file.size, 3_000_000_000);
  assert.equal(Object.prototype.hasOwnProperty.call(claimed.payload.offer, "bytes"), false);
  assert.ok(claimed.payload.receiverToken);

  const answer = { sdp: "v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\n", mode: "internet" };
  const accepted = await request({ body: { action: "answer", sessionId: claimed.payload.sessionId, receiverToken: claimed.payload.receiverToken, answer }, ip: "198.51.100.11" });
  assert.equal(accepted.statusCode, 200);

  const polled = await request({ method: "GET", query: { sessionId: created.payload.sessionId, senderToken: created.payload.senderToken }, ip: "198.51.100.10" });
  assert.equal(polled.statusCode, 200);
  assert.equal(polled.payload.status, "answer");
  assert.equal(polled.payload.answer.sdp, answer.sdp);
});

test("signaling only allows one receiver and rejects invalid tokens", async () => {
  const created = await request({ body: { action: "create", offer: offer("session-single-receiver") }, ip: "198.51.100.12" });
  const claimed = await request({ body: { action: "claim", pairingCode: created.payload.pairingCode }, ip: "198.51.100.13" });
  const duplicate = await request({ body: { action: "claim", pairingCode: created.payload.pairingCode }, ip: "198.51.100.14" });
  assert.ok([404, 409].includes(duplicate.statusCode));

  const invalid = await request({ body: { action: "answer", sessionId: claimed.payload.sessionId, receiverToken: "wrong-token", answer: { sdp: "v=0", mode: "internet" } }, ip: "198.51.100.13" });
  assert.equal(invalid.statusCode, 400);
});

test("signaling rejects bodies that look like file uploads", async () => {
  const invalid = await request({ body: { action: "create", offer: { ...offer("session-invalid-body"), fileBytes: "x".repeat(140_001) } }, ip: "198.51.100.15" });
  assert.equal(invalid.statusCode, 413);
});
