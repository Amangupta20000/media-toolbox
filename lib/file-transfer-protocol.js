import { sha256 } from "@noble/hashes/sha2.js";
import { compressSync, decompressSync, strFromU8, strToU8 } from "fflate";

export const FILE_TRANSFER_PATH = "/file-transfer";
export const FILE_TRANSFER_PROTOCOL_VERSION = 1;
export const FILE_TRANSFER_SESSION_TTL_MS = 10 * 60 * 1000;
export const FILE_TRANSFER_QR_PAYLOAD_LIMIT = 1800;
export const FILE_TRANSFER_MODES = Object.freeze(["internet", "wifi"]);
export const FILE_TRANSFER_FRAME_PREFIX = "mt1f:";
export const FILE_TRANSFER_OFFER_PREFIX = "mt1o:";
export const FILE_TRANSFER_ANSWER_PREFIX = "mt1a:";

function randomBytes(length = 16) {
  const bytes = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  return bytes;
}
function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("This transfer code is not valid.");
  }
}

function encodeEnvelope(prefix, kind, payload) {
  const body = JSON.stringify({ v: FILE_TRANSFER_PROTOCOL_VERSION, kind, payload });
  return prefix + bytesToBase64Url(compressSync(strToU8(body)));
}

function decodeEnvelope(value, expectedPrefix, expectedKind) {
  const text = String(value || "");
  if (!text.startsWith(expectedPrefix)) throw new Error("This transfer code is not recognized.");
  let decoded;
  try {
    decoded = safeJsonParse(strFromU8(decompressSync(base64UrlToBytes(text.slice(expectedPrefix.length)))));
  } catch (error) {
    if (error instanceof Error && error.message.includes("not valid")) throw error;
    throw new Error("This transfer code could not be decoded.");
  }
  if (decoded?.v !== FILE_TRANSFER_PROTOCOL_VERSION || decoded?.kind !== expectedKind || !decoded.payload || typeof decoded.payload !== "object") {
    throw new Error("This transfer code uses an unsupported version.");
  }
  return decoded.payload;
}

export function createTransferSessionId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return bytesToBase64Url(randomBytes(16)).slice(0, 22) + "-" + Date.now().toString(36);
}

export function createTransferNonce() {
  return bytesToBase64Url(randomBytes(18));
}

export function sanitizeTransferFilename(filename) {
  const value = String(filename || "received-file").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim();
  return value.slice(0, 180) || "received-file";
}

export function normalizeTransferFileMetadata(file) {
  return {
    name: sanitizeTransferFilename(file?.name),
    size: Number(file?.size || 0),
    type: String(file?.type || "application/octet-stream").slice(0, 120),
    lastModified: Number(file?.lastModified || 0),
  };
}

export function createOfferPayload({ sessionId, nonce, expiresAt, mode, file, sdp }) {
  return {
    sessionId: String(sessionId || ""),
    nonce: String(nonce || ""),
    expiresAt: Number(expiresAt || 0),
    mode: FILE_TRANSFER_MODES.includes(mode) ? mode : "internet",
    file: normalizeTransferFileMetadata(file),
    sdp: String(sdp || ""),
  };
}

export function encodeOfferPayload(payload) {
  return encodeEnvelope(FILE_TRANSFER_OFFER_PREFIX, "offer", createOfferPayload(payload));
}

export function decodeOfferPayload(value, { now = Date.now(), allowExpired = false } = {}) {
  const payload = decodeEnvelope(value, FILE_TRANSFER_OFFER_PREFIX, "offer");
  validateSessionPayload(payload, { now, allowExpired, requireSdp: true });
  if (!payload.file || !Number.isFinite(payload.file.size) || payload.file.size < 0 || !payload.file.name) throw new Error("This transfer does not contain valid file information.");
  return payload;
}

export function createAnswerPayload({ sessionId, nonce, expiresAt, mode, sdp }) {
  return {
    sessionId: String(sessionId || ""),
    nonce: String(nonce || ""),
    expiresAt: Number(expiresAt || 0),
    mode: FILE_TRANSFER_MODES.includes(mode) ? mode : "internet",
    sdp: String(sdp || ""),
  };
}

export function encodeAnswerPayload(payload) {
  return encodeEnvelope(FILE_TRANSFER_ANSWER_PREFIX, "answer", createAnswerPayload(payload));
}

export function decodeAnswerPayload(value, { now = Date.now(), allowExpired = false } = {}) {
  const payload = decodeEnvelope(value, FILE_TRANSFER_ANSWER_PREFIX, "answer");
  validateSessionPayload(payload, { now, allowExpired, requireSdp: true });
  return payload;
}

function validateSessionPayload(payload, { now, allowExpired, requireSdp }) {
  if (!payload.sessionId || !payload.nonce || !payload.expiresAt || !payload.mode || !FILE_TRANSFER_MODES.includes(payload.mode)) throw new Error("This transfer code is incomplete.");
  if (requireSdp && (!payload.sdp || !/v=0/i.test(payload.sdp))) throw new Error("This transfer code has no usable connection offer.");
  if (!allowExpired && Number(payload.expiresAt) <= now) throw new Error("This transfer code has expired. Create a new one.");
}

export function buildOfferUrl(payload, origin = globalThis.location?.origin || "") {
  const url = new URL(FILE_TRANSFER_PATH, origin || "http://localhost");
  url.hash = "offer=" + encodeURIComponent(encodeOfferPayload(payload));
  return url.toString();
}

export function buildFrameUrl(frame, origin = globalThis.location?.origin || "") {
  const url = new URL(FILE_TRANSFER_PATH, origin || "http://localhost");
  url.hash = "frame=" + encodeURIComponent(frame);
  return url.toString();
}

export function createQrFrames(payload, { origin = globalThis.location?.origin || "", maxLength = FILE_TRANSFER_QR_PAYLOAD_LIMIT } = {}) {
  const value = String(payload || "");
  if (value.length <= maxLength) return { frames: [value], isUrl: false, frameId: "" };
  const frameId = createTransferSessionId().replace(/-/g, "").slice(0, 16);
  const frameLength = Math.max(240, maxLength - frameId.length - 40);
  const total = Math.ceil(value.length / frameLength);
  const frames = Array.from({ length: total }, (_, index) => {
    const part = value.slice(index * frameLength, (index + 1) * frameLength);
    const frame = FILE_TRANSFER_FRAME_PREFIX + frameId + ":" + (index + 1) + ":" + total + ":" + part;
    return buildFrameUrl(frame, origin);
  });
  return { frames, isUrl: true, frameId };
}

export function createOfferQrFrames(payload, options = {}) {
  const offerCode = encodeOfferPayload(payload);
  if (offerCode.length <= (options.maxLength || FILE_TRANSFER_QR_PAYLOAD_LIMIT)) return { frames: [buildOfferUrl(payload, options.origin)], isUrl: true, frameId: "" };
  return createQrFrames(offerCode, options);
}

export function splitPayloadFrame(value, { maxLength = FILE_TRANSFER_QR_PAYLOAD_LIMIT } = {}) {
  const text = String(value || "");
  if (text.length <= maxLength) return [text];
  const frameId = createTransferSessionId().replace(/-/g, "").slice(0, 16);
  const frameLength = Math.max(240, maxLength - frameId.length - 40);
  const total = Math.ceil(text.length / frameLength);
  return Array.from({ length: total }, (_, index) => FILE_TRANSFER_FRAME_PREFIX + frameId + ":" + (index + 1) + ":" + total + ":" + text.slice(index * frameLength, (index + 1) * frameLength));
}

export function parseTransferFrame(value) {
  const text = String(value || "");
  if (!text.startsWith(FILE_TRANSFER_FRAME_PREFIX)) return null;
  const match = text.match(/^mt1f:([^:]+):(\d+):(\d+):(.*)$/s);
  if (!match) throw new Error("This QR frame is not valid.");
  const [, frameId, indexText, totalText, chunk] = match;
  const index = Number(indexText);
  const total = Number(totalText);
  if (!frameId || !Number.isInteger(index) || !Number.isInteger(total) || index < 1 || total < 1 || index > total || !chunk) throw new Error("This QR frame is incomplete.");
  return { frameId, index, total, chunk };
}

export function assembleTransferFrames(frames) {
  const normalized = Array.isArray(frames) ? frames.map((value) => typeof value === "string" ? parseTransferFrame(value) : value).filter(Boolean) : [];
  if (!normalized.length) return null;
  const first = normalized[0];
  const sameSet = normalized.filter((frame) => frame.frameId === first.frameId && frame.total === first.total);
  const unique = new Map(sameSet.map((frame) => [frame.index, frame]));
  if (unique.size !== first.total) return { complete: false, frameId: first.frameId, total: first.total, received: unique.size };
  return { complete: true, frameId: first.frameId, total: first.total, received: unique.size, value: Array.from(unique.values()).sort((a, b) => a.index - b.index).map((frame) => frame.chunk).join("") };
}

export function parseTransferInput(value, { now = Date.now() } = {}) {
  const text = String(value || "");
  let raw = text;
  try {
    const url = new URL(text, globalThis.location?.origin || "http://localhost");
    const params = new URLSearchParams(url.hash.replace(/^#/, ""));
    raw = params.get("offer") || params.get("frame") || text;
  } catch {
    raw = text;
  }
  raw = decodeURIComponent(raw);
  if (raw.startsWith(FILE_TRANSFER_FRAME_PREFIX)) return { kind: "frame", frame: parseTransferFrame(raw) };
  if (raw.startsWith(FILE_TRANSFER_OFFER_PREFIX)) return { kind: "offer", payload: decodeOfferPayload(raw, { now }) };
  if (raw.startsWith(FILE_TRANSFER_ANSWER_PREFIX)) return { kind: "answer", payload: decodeAnswerPayload(raw, { now }) };
  throw new Error("This QR code is not a file-transfer code.");
}

export function confirmationCode(sessionId, offerSdp, answerSdp) {
  const digest = sha256(strToU8(String(sessionId) + "|" + String(offerSdp) + "|" + String(answerSdp)));
  return Array.from(digest.slice(0, 4)).map((value) => String(value).padStart(3, "0")).join("").slice(0, 6);
}

export function bytesToHuman(value) {
  const bytes = Number(value || 0);
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1);
  return (bytes / (1000 ** index)).toFixed(index === 0 ? 0 : 1) + " " + units[index];
}

export function transferProgressLabel(bytes, total) {
  const current = Number(bytes || 0);
  const size = Number(total || 0);
  if (!size) return "0%";
  return Math.min(100, Math.round((current / size) * 100)) + "%";
}

export function isTransferSecureContext() {
  return Boolean(globalThis.isSecureContext || globalThis.location?.hostname === "localhost" || globalThis.location?.hostname === "127.0.0.1");
}

export function browserSupportsFileTransfer() {
  return typeof globalThis.RTCPeerConnection === "function" && typeof globalThis.File !== "undefined" && typeof globalThis.crypto !== "undefined";
}
