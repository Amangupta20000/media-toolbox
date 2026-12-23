import assert from "node:assert/strict";
import test from "node:test";
import {
  FILE_TRANSFER_QR_PAYLOAD_LIMIT,
  assembleTransferFrames,
  buildOfferUrl,
  confirmationCode,
  createAnswerPayload,
  createOfferPayload,
  createOfferQrFrames,
  decodeAnswerPayload,
  decodeOfferPayload,
  encodeAnswerPayload,
  encodeOfferPayload,
  parseTransferFrame,
  parseTransferInput,
  splitPayloadFrame,
} from "../lib/file-transfer-protocol.js";
import { rtcConfigurationForMode, waitForBufferDrain } from "../lib/file-transfer-webrtc.js";
import { pairingCodeFromLocation, pairingUrl } from "../lib/file-transfer-signaling.js";
import { metadataForPathname, PUBLIC_ROUTES } from "../lib/site-metadata.js";

const offerSdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=Media Toolbox\r\nt=0 0\r\n";
const answerSdp = "v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\ns=Media Toolbox answer\r\nt=0 0\r\n";

function offerPayload(overrides = {}) {
  return createOfferPayload({
    sessionId: "session-123",
    nonce: "nonce-123",
    expiresAt: Date.now() + 60_000,
    mode: "internet",
    file: { name: "photo.bin", size: 1234, type: "application/octet-stream" },
    sdp: offerSdp,
    ...overrides,
  });
}

test("offer and answer payloads round-trip through compressed envelopes", () => {
  const offer = offerPayload();
  const encodedOffer = encodeOfferPayload(offer);
  assert.equal(decodeOfferPayload(encodedOffer).sessionId, offer.sessionId);
  assert.equal(decodeOfferPayload(encodedOffer).file.name, "photo.bin");

  const answer = createAnswerPayload({ ...offer, sdp: answerSdp });
  const encodedAnswer = encodeAnswerPayload(answer);
  assert.equal(decodeAnswerPayload(encodedAnswer).sdp, answerSdp);
  assert.equal(confirmationCode(offer.sessionId, offer.sdp, answer.sdp).length, 6);
});
test("offer links keep transfer data in the URL fragment", () => {
  const url = buildOfferUrl(offerPayload(), "https://example.test");
  assert.equal(new URL(url).pathname, "/file-transfer");
  assert.match(new URL(url).hash, /^#offer=/);
  assert.equal(parseTransferInput(url).payload.file.name, "photo.bin");
});

test("small pairing links carry only the six-digit code", () => {
  const url = pairingUrl("123456", "https://example.test");
  assert.equal(new URL(url).pathname, "/file-transfer");
  assert.equal(pairingCodeFromLocation(url), "123456");
  assert.ok(url.length < 120);
});

test("expired offers and malformed codes are rejected", () => {
  const expired = encodeOfferPayload(offerPayload({ expiresAt: Date.now() - 1 }));
  assert.throws(() => decodeOfferPayload(expired), /expired/);
  assert.throws(() => decodeOfferPayload("mt1o:not-a-real-code"), /could not be decoded|not valid/);
});

test("oversized payloads split and reassemble in any scan order", () => {
  const payload = "mt1a:" + "x".repeat(FILE_TRANSFER_QR_PAYLOAD_LIMIT * 2 + 41);
  const frames = splitPayloadFrame(payload);
  assert.ok(frames.length > 2);
  const parsed = frames.map(parseTransferFrame).reverse();
  const assembled = assembleTransferFrames(parsed);
  assert.equal(assembled.complete, true);
  assert.equal(assembled.value, payload);
});

test("large offer QR payloads become numbered browser-openable frame URLs", () => {
  const payload = offerPayload({ sdp: offerSdp + "a".repeat(6000) });
  const frames = createOfferQrFrames(payload, { origin: "https://example.test", maxLength: 300 });
  assert.ok(frames.frames.length > 1);
  assert.ok(frames.frames.every((value) => value.startsWith("https://example.test/file-transfer#frame=")));
});

test("mode configuration never includes TURN relays", () => {
  assert.deepEqual(rtcConfigurationForMode("wifi").iceServers.map((server) => server.urls), ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"]);
  assert.deepEqual(rtcConfigurationForMode("internet").iceServers.map((server) => server.urls), ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun.cloudflare.com:3478"]);
  assert.ok(rtcConfigurationForMode("internet").iceServers.every((server) => String(server.urls).startsWith("stun:")));
});

test("buffer drain does not wait when a channel is below the high-water mark", async () => {
  await waitForBufferDrain({ bufferedAmount: 10 });
});

test("file transfer route is explicitly private in site metadata", () => {
  const metadata = metadataForPathname("/file-transfer");
  assert.equal(metadata.noIndex, true);
  assert.equal(metadata.noFollow, true);
  assert.equal(PUBLIC_ROUTES.some((route) => route.path === "/file-transfer"), false);
});
