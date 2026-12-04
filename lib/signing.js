import { degrees, PDFDocument } from "pdf-lib";
import { normalizeImageRotation, rotatedImageDrawPlacement } from "./pdf-image-placement.js";

export const SIGNATURE_TOOL = "sign-images-pdfs";
export const SIGNATURE_BROWSER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const SIGNATURE_BROWSER_PDF_MAX_BYTES = 50 * 1024 * 1024;
export const SIGNATURE_MAX_ASSET_BYTES = 5 * 1024 * 1024;

export function makeSignatureId(prefix = "signature") {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
}
export function safeSignatureName(value, fallback = "Signature") {
  const name = String(value || "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim();
  return name.slice(0, 80) || fallback;
}

export function normalizeSignatureAsset(value = {}) {
  const mime = String(value.mime || value.type || "image/png").toLowerCase();
  return {
    id: String(value.id || makeSignatureId()),
    name: safeSignatureName(value.name),
    mime: mime === "image/jpeg" || mime === "image/jpg" ? "image/jpeg" : "image/png",
    dataUrl: String(value.dataUrl || value.data || ""),
    width: Math.max(1, Number(value.width) || 1),
    height: Math.max(1, Number(value.height) || 1),
    source: ["draw", "type", "upload", "history"].includes(value.source) ? value.source : "upload",
    createdAt: Number(value.createdAt) || Date.now(),
  };
}

export function normalizeSignaturePlacement(value = {}) {
  const numeric = (candidate, fallback) => {
    const parsed = Number(candidate);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  return {
    id: String(value.id || makeSignatureId("placement")),
    signatureId: String(value.signatureId || ""),
    x: Math.max(0, Math.min(1, numeric(value.x, 0.1))),
    y: Math.max(0, Math.min(1, numeric(value.y, 0.1))),
    width: Math.max(0.02, Math.min(1, numeric(value.width, 0.25))),
    height: Math.max(0.02, Math.min(1, numeric(value.height, 0.12))),
    rotation: normalizeImageRotation(numeric(value.rotation, 0)),
  };
}

export function dataUrlBytes(dataUrl) {
  const value = String(dataUrl || "");
  const encoded = value.split(",", 2)[1] || "";
  return Math.max(0, Math.floor(encoded.length * 0.75));
}

export function validateSignatureAsset(asset) {
  const normalized = normalizeSignatureAsset(asset);
  if (!/^data:image\/(?:png|jpeg);base64,/i.test(normalized.dataUrl)) throw new Error("Signature images must be PNG or JPG files.");
  if (dataUrlBytes(normalized.dataUrl) > SIGNATURE_MAX_ASSET_BYTES) throw new Error("A signature image must be smaller than 5 MB.");
  return normalized;
}

function bytesFromDataUrl(dataUrl) {
  const [, encoded = ""] = String(dataUrl || "").split(",", 2);
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      value ? resolve(value) : reject(new Error("The browser could not read the source image."));
    };
    reader.onerror = () => reject(new Error("The browser could not read the source image."));
    reader.readAsDataURL(blob);
  });
}

async function imageFromDataUrl(dataUrl) {
  if (!String(dataUrl || "")) throw new Error("The browser could not read an image for signing.");
  return new Promise((resolve, reject) => {
    const image = new Image();
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    image.decoding = "async";
    image.onload = () => finish(resolve, image);
    image.onerror = () => finish(reject, new Error("The browser could not read an image for signing."));
    image.src = dataUrl;
    if (image.complete && image.naturalWidth > 0) finish(resolve, image);
  });
}

function canvasBlob(canvas, mime, quality = undefined) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("The browser could not create the signed image.")), mime, quality));
}

export async function signedImageBlob(file, placements = [], signatures = []) {
  if (!file || file.size > SIGNATURE_BROWSER_IMAGE_MAX_BYTES) throw new Error("Browser mode supports images up to 5 MB each. Use the Local agent for larger images.");
  if (!/^image\/(png|jpeg|jpg)$/i.test(file.type || "") && !/\.(png|jpe?g)$/i.test(file.name || "")) throw new Error("Browser mode supports PNG, JPG, and JPEG images. Use the Local agent for another format.");
  let sourceUrl = "";
  try {
    sourceUrl = await blobToDataUrl(file).catch(() => URL.createObjectURL(file));
    const source = await imageFromDataUrl(sourceUrl);
    const canvas = document.createElement("canvas");
    canvas.width = source.naturalWidth;
    canvas.height = source.naturalHeight;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("The browser could not create an image canvas.");
    if (/jpe?g$/i.test(file.name || "") || file.type === "image/jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(source, 0, 0);
    const signatureMap = new Map(signatures.map((signature) => [signature.id, signature]));
    for (const rawPlacement of placements) {
      const placement = normalizeSignaturePlacement(rawPlacement);
      const signature = signatureMap.get(placement.signatureId);
      if (!signature?.dataUrl) continue;
      const image = await imageFromDataUrl(signature.dataUrl);
      const width = placement.width * canvas.width;
      const height = placement.height * canvas.height;
      const x = placement.x * canvas.width;
      const y = placement.y * canvas.height;
      context.save();
      context.translate(x + width / 2, y + height / 2);
      context.rotate(placement.rotation * Math.PI / 180);
      context.drawImage(image, -width / 2, -height / 2, width, height);
      context.restore();
    }
    const mime = file.type === "image/png" || /\.png$/i.test(file.name || "") ? "image/png" : "image/jpeg";
    const blob = await canvasBlob(canvas, mime, mime === "image/jpeg" ? 0.92 : undefined);
    return { blob, mime, width: canvas.width, height: canvas.height };
  } finally {
    if (sourceUrl.startsWith("blob:")) URL.revokeObjectURL(sourceUrl);
  }
}

export async function signedPdfBlob(file, pages = [], signatures = [], { onProgress } = {}) {
  if (!file || file.size > SIGNATURE_BROWSER_PDF_MAX_BYTES) throw new Error("Browser mode supports PDFs up to 50 MB. Use the Local agent for larger PDFs.");
  const source = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false, throwOnInvalidObject: false });
  const output = await PDFDocument.create();
  const signatureMap = new Map();
  for (const signature of signatures) {
    const normalized = validateSignatureAsset(signature);
    signatureMap.set(normalized.id, normalized.mime === "image/png" ? await output.embedPng(bytesFromDataUrl(normalized.dataUrl)) : await output.embedJpg(bytesFromDataUrl(normalized.dataUrl)));
  }
  const sourcePages = source.getPages();
  const pagePlans = new Map(pages.map((page) => [Number(page.pageIndex), page]));
  for (let index = 0; index < sourcePages.length; index += 1) {
    const [copied] = await output.copyPages(source, [index]);
    const page = output.addPage(copied);
    const pageWidth = page.getWidth();
    const pageHeight = page.getHeight();
    const plan = pagePlans.get(index);
    for (const rawPlacement of plan?.placements || []) {
      const placement = normalizeSignaturePlacement(rawPlacement);
      const image = signatureMap.get(placement.signatureId);
      if (!image) continue;
      const pdfPlacement = {
        x: placement.x * pageWidth,
        y: placement.y * pageHeight,
        width: placement.width * pageWidth,
        height: placement.height * pageHeight,
        rotation: placement.rotation,
      };
      const draw = rotatedImageDrawPlacement(pdfPlacement, pageHeight);
      page.drawImage(image, { x: draw.x, y: draw.y, width: draw.width, height: draw.height, rotate: degrees(draw.rotation) });
    }
    onProgress?.(10 + Math.round(((index + 1) / Math.max(1, sourcePages.length)) * 85), `Signing page ${index + 1} of ${sourcePages.length}`);
  }
  const bytes = await output.save({ useObjectStreams: true, addDefaultPage: false, objectsPerTick: 50 });
  return { blob: new Blob([bytes], { type: "application/pdf" }), bytes, pageCount: sourcePages.length };
}
