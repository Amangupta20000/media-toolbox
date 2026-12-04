export function pastedImageExtension(mime) {
  const value = String(mime || "").toLowerCase();
  return value === "image/jpeg" ? "jpg" : value === "image/gif" ? "gif" : value === "image/webp" ? "webp" : "png";
}

export function pastedImageName(mime, timestamp = Date.now()) {
  return `pasted-image-${timestamp}.${pastedImageExtension(mime)}`;
}
