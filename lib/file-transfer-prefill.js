export const FILE_TRANSFER_PREFILL_KEY = "media-toolbox-file-transfer-prefill";

export function writeFileTransferPrefill(value) {
  if (typeof window === "undefined") return false;
  try {
    window.sessionStorage.setItem(FILE_TRANSFER_PREFILL_KEY, JSON.stringify({
      downloadUrl: String(value?.downloadUrl || ""),
      filename: String(value?.filename || "received-file"),
      mime: String(value?.mime || "application/octet-stream"),
      size: Number(value?.size || 0),
    }));
    return true;
  } catch {
    return false;
  }
}

export function consumeFileTransferPrefill() {
  if (typeof window === "undefined") return null;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(FILE_TRANSFER_PREFILL_KEY) || "null");
    window.sessionStorage.removeItem(FILE_TRANSFER_PREFILL_KEY);
    return value && typeof value === "object" ? value : null;
  } catch {
    try { window.sessionStorage.removeItem(FILE_TRANSFER_PREFILL_KEY); } catch { /* storage may be unavailable */ }
    return null;
  }
}
