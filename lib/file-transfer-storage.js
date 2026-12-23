export const FILE_TRANSFER_BUFFERED_FALLBACK_LIMIT = 128 * 1000 * 1000;
export const FILE_TRANSFER_STORAGE_SAFETY_BYTES = 8 * 1000 * 1000;

function fileTypeOptions(type) {
  const mime = String(type || "application/octet-stream");
  return [{ description: mime, accept: { [mime]: [".bin"] } }];
}
async function createDirectWriter(filename, type) {
  if (typeof globalThis.showSaveFilePicker !== "function") return null;
  const handle = await globalThis.showSaveFilePicker({ suggestedName: filename, types: fileTypeOptions(type) });
  const writable = await handle.createWritable();
  return {
    kind: "file-system",
    async write(chunk) { await writable.write(chunk); },
    async close() { await writable.close(); return { filename, saved: true, handle }; },
    async abort() { await writable.abort?.(); },
  };
}

async function createOpfsWriter(filename, type, size) {
  const storage = globalThis.navigator?.storage;
  if (!storage?.getDirectory) return null;
  const estimate = await storage.estimate?.();
  const available = Number(estimate?.quota || 0) - Number(estimate?.usage || 0);
  if (available && available < Number(size || 0) + FILE_TRANSFER_STORAGE_SAFETY_BYTES) throw new Error("This browser does not have enough private storage for the received file.");
  const root = await storage.getDirectory();
  const fileHandle = await root.getFileHandle("media-toolbox-" + Date.now() + "-" + filename, { create: true });
  const writable = await fileHandle.createWritable();
  return {
    kind: "opfs",
    async write(chunk) { await writable.write(chunk); },
    async close() {
      await writable.close();
      const file = await fileHandle.getFile();
      return { filename, saved: false, file, url: URL.createObjectURL(file), handle: fileHandle, type };
    },
    async abort() {
      await writable.abort?.();
      try { await root.removeEntry(fileHandle.name); } catch { /* best effort */ }
    },
  };
}

function createMemoryWriter(filename, type, size) {
  if (Number(size || 0) > FILE_TRANSFER_BUFFERED_FALLBACK_LIMIT) return null;
  const chunks = [];
  return {
    kind: "memory",
    async write(chunk) { chunks.push(new Uint8Array(chunk)); },
    async close() {
      const blob = new Blob(chunks, { type: type || "application/octet-stream" });
      return { filename, saved: false, blob, url: URL.createObjectURL(blob), type };
    },
    async abort() { chunks.length = 0; },
  };
}

export async function createReceiverWriter({ filename, type, size, preferDirect = true } = {}) {
  const safeName = String(filename || "received-file");
  const direct = preferDirect ? await createDirectWriter(safeName, type) : null;
  if (direct) return direct;
  const opfs = await createOpfsWriter(safeName, type, size);
  if (opfs) return opfs;
  const memory = createMemoryWriter(safeName, type, size);
  if (memory) return memory;
  throw new Error("This browser cannot save a file this large. Use Chrome or Edge on a desktop, or choose another receiving device.");
}

export function revokeTransferResult(result) {
  if (result?.url) URL.revokeObjectURL(result.url);
}

export function downloadTransferResult(result) {
  if (!result?.url) return false;
  const link = document.createElement("a");
  link.href = result.url;
  link.download = result.filename || "received-file";
  link.click();
  return true;
}

export async function storageEstimate() {
  const estimate = await globalThis.navigator?.storage?.estimate?.();
  return { usage: Number(estimate?.usage || 0), quota: Number(estimate?.quota || 0) };
}
