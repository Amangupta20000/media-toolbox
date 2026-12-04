import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { paths } from "./config.js";
import { safeSignatureName } from "./signing.js";

const INDEX_FILE = "index.json";
const MAX_BYTES = 5 * 1024 * 1024;

function indexPath() { return path.join(paths.signatures, INDEX_FILE); }
function assetPath(id) { return path.join(paths.signatures, `${id}.bin`); }

async function readIndex() {
  await fsp.mkdir(paths.signatures, { recursive: true });
  try {
    const parsed = JSON.parse(await fsp.readFile(indexPath(), "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}
async function writeIndex(items) {
  await fsp.mkdir(paths.signatures, { recursive: true });
  const temporary = `${indexPath()}.tmp-${process.pid}`;
  await fsp.writeFile(temporary, JSON.stringify(items, null, 2), "utf8");
  await fsp.rename(temporary, indexPath());
}

function decodeDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) throw new Error("Saved signatures must be PNG or JPG images.");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error("A saved signature must be smaller than 5 MB.");
  return { mime: match[1].toLowerCase() === "image/jpeg" ? "image/jpeg" : "image/png", bytes };
}

export async function listSignatures() {
  const items = await readIndex();
  return items.sort((left, right) => Number(right.updatedAt || right.createdAt || 0) - Number(left.updatedAt || left.createdAt || 0));
}

export async function saveSignature(input = {}) {
  const decoded = decodeDataUrl(input.dataUrl);
  const id = /^[a-zA-Z0-9_-]{8,120}$/.test(String(input.id || "")) ? String(input.id) : `signature-${randomUUID()}`;
  const now = Date.now();
  const items = await readIndex();
  const existing = items.find((item) => item.id === id);
  const metadata = {
    id,
    name: safeSignatureName(input.name),
    mime: decoded.mime,
    width: Math.max(1, Number(input.width) || 1),
    height: Math.max(1, Number(input.height) || 1),
    source: ["draw", "type", "upload", "history"].includes(input.source) ? input.source : "upload",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  await fsp.mkdir(paths.signatures, { recursive: true });
  await fsp.writeFile(assetPath(id), decoded.bytes, { flag: "w" });
  await writeIndex([metadata, ...items.filter((item) => item.id !== id)]);
  return metadata;
}

export async function getSignature(id) {
  const item = (await readIndex()).find((candidate) => candidate.id === String(id || ""));
  if (!item) return null;
  const bytes = await fsp.readFile(assetPath(item.id));
  return { ...item, dataUrl: `data:${item.mime};base64,${bytes.toString("base64")}` };
}

export async function deleteSignature(id) {
  const items = await readIndex();
  const target = items.find((item) => item.id === String(id || ""));
  if (!target) return false;
  await fsp.rm(assetPath(target.id), { force: true });
  await writeIndex(items.filter((item) => item.id !== target.id));
  return true;
}
