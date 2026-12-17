import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from "pdf-lib";

// This is deliberately a private catalog entry instead of ordinary document
// metadata. It survives downloads and history retention without changing what
// normal PDF readers display, while giving the editor a small project layer to
// restore when an exported PDF is opened again.
export const PDF_EDITOR_PROJECT_KEY = "NativeMediaEditorProject";
export const PDF_EDITOR_PROJECT_VERSION = 1;
export const PDF_EDITOR_OBJECT_MARKER = "NativeMediaEditorObject";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesFor(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(value || 0);
}

function textBytes(value) {
  return encoder.encode(String(value || ""));
}

function indexOfBytes(haystack, needle, from = 0) {
  if (!needle.length || needle.length > haystack.length) return -1;
  outer: for (let index = Math.max(0, from); index <= haystack.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) continue outer;
    }
    return index;
  }
  return -1;
}

function stripMarkedObjects(contents) {
  const bytes = bytesFor(contents);
  const begin = textBytes(`/${PDF_EDITOR_OBJECT_MARKER} BMC`);
  const end = textBytes("EMC");
  const chunks = [];
  let cursor = 0;
  let changed = false;
  while (cursor < bytes.length) {
    const start = indexOfBytes(bytes, begin, cursor);
    if (start === -1) break;
    const finish = indexOfBytes(bytes, end, start + begin.length);
    // A malformed/incomplete marker is safer to preserve than to remove
    // unrelated source-page content.
    if (finish === -1) return bytes;
    chunks.push(bytes.slice(cursor, start));
    cursor = finish + end.length;
    changed = true;
  }
  if (!changed) return bytes;
  chunks.push(bytes.slice(cursor));
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function sameBytes(left, right) {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

function decodePdfString(value) {
  if (value instanceof PDFString && typeof value.decodeText === "function") return value.decodeText();
  return String(value || "").replace(/^\(|\)$/g, "");
}

function lookup(context, value) {
  if (value === undefined || value === null) return null;
  try { return context.lookup(value); } catch { return value; }
}

function streamBytes(context, value) {
  const stream = lookup(context, value);
  if (!(stream instanceof PDFRawStream)) return null;
  try { return bytesFor(decodePDFRawStream(stream).decode()); } catch { return null; }
}

function normalizedPlacement(value) {
  const placement = value?.placement || value || {};
  return {
    x: Number(placement.x),
    y: Number(placement.y),
    width: Number(placement.width),
    height: Number(placement.height),
    rotation: Number(placement.rotation || 0),
  };
}

function hasEditableObjects(project) {
  return Boolean(project?.pages?.some((page) => (page.images?.length || 0) > 0 || (page.textBoxes?.length || 0) > 0));
}

/**
 * Convert the editor's page state into the portable portion of the project
 * manifest. Binary image data is passed separately to attachEditablePdfProject.
 */
export function createEditableProject(pages, assets = []) {
  const assetMetadata = assets.map((asset) => ({ id: String(asset.id), name: String(asset.name || "inserted-image"), mime: String(asset.mime || "application/octet-stream") }));
  const project = {
    version: PDF_EDITOR_PROJECT_VERSION,
    pages: (pages || []).map((page, pageIndex) => ({
      width: Number(page.width) || undefined,
      height: Number(page.height) || undefined,
      rotation: Number(page.rotation || 0),
      images: (page.images || []).map((image, imageIndex) => {
        const placement = normalizedPlacement(image);
        return {
          id: String(image.id || `image-${pageIndex + 1}-${imageIndex + 1}`),
          assetId: String(image.assetId || ""),
          ...placement,
        };
      }).filter((image) => image.assetId && [image.x, image.y, image.width, image.height, image.rotation].every(Number.isFinite)),
      textBoxes: Array.isArray(page.textBoxes) ? page.textBoxes.map((textBox) => ({ ...textBox })) : [],
    })),
    assets: assetMetadata,
  };
  return hasEditableObjects(project) ? project : null;
}

/** Embed the editable project and its inserted image bytes in a private PDF catalog entry. */
export function attachEditablePdfProject(pdf, project, assets = []) {
  if (!pdf || !project || !hasEditableObjects(project)) return;
  const context = pdf.context;
  const manifest = { ...project, version: PDF_EDITOR_PROJECT_VERSION };
  const manifestRef = context.register(context.flateStream(encoder.encode(JSON.stringify(manifest))));
  const assetEntries = assets.map((asset) => {
    const dataRef = context.register(context.flateStream(bytesFor(asset.bytes)));
    return context.obj({
      Id: PDFString.of(String(asset.id)),
      Name: PDFString.of(String(asset.name || "inserted-image")),
      Mime: PDFString.of(String(asset.mime || "application/octet-stream")),
      Data: dataRef,
    });
  });
  const projectDict = context.obj({
    Version: PDF_EDITOR_PROJECT_VERSION,
    Manifest: manifestRef,
    Assets: context.obj(assetEntries),
  });
  pdf.catalog.set(PDFName.of(PDF_EDITOR_PROJECT_KEY), context.register(projectDict));
}

/**
 * Remove only content regions written by the PDF editor. The source PDF page,
 * including its original text and images, remains untouched.
 */
export function stripEditablePdfObjects(pdf) {
  if (!pdf) return false;
  const context = pdf.context;
  let changed = false;
  for (const page of pdf.getPages()) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const contentItems = contents instanceof PDFArray ? contents.asArray() : [contents];
    const nextItems = [];
    let pageChanged = false;
    for (const item of contentItems) {
      const stream = lookup(context, item);
      if (!(stream instanceof PDFRawStream)) {
        nextItems.push(item);
        continue;
      }
      const decoded = streamBytes(context, stream);
      if (!decoded) {
        nextItems.push(item);
        continue;
      }
      const filtered = stripMarkedObjects(decoded);
      if (sameBytes(decoded, filtered)) {
        nextItems.push(item);
      } else {
        pageChanged = true;
        nextItems.push(context.register(context.flateStream(filtered)));
      }
    }
    if (!pageChanged) continue;
    changed = true;
    if (contents instanceof PDFArray) {
      for (let index = 0; index < nextItems.length; index += 1) contents.set(index, nextItems[index]);
    } else {
      page.node.set(PDFName.of("Contents"), nextItems[0]);
    }
  }
  return changed;
}

/**
 * Read an exported editor PDF. `bytes` is returned with the tagged overlay
 * content removed so PDF.js can render the base page while React restores the
 * objects as interactive overlays.
 */
export async function readEditablePdfProject(bytes) {
  try {
    const sourceBytes = bytesFor(bytes);
    const pdf = await PDFDocument.load(sourceBytes, { updateMetadata: false, throwOnInvalidObject: false });
    const projectRef = pdf.catalog.get(PDFName.of(PDF_EDITOR_PROJECT_KEY));
    if (!projectRef) return null;
    const projectDict = lookup(pdf.context, projectRef);
    if (!projectDict || typeof projectDict.get !== "function") return null;
    const manifestBytes = streamBytes(pdf.context, projectDict.get(PDFName.of("Manifest")));
    if (!manifestBytes) return null;
    const project = JSON.parse(decoder.decode(manifestBytes));
    if (!project || Number(project.version) !== PDF_EDITOR_PROJECT_VERSION || !Array.isArray(project.pages) || !Array.isArray(project.assets)) return null;

    const assets = [];
    const assetArray = lookup(pdf.context, projectDict.get(PDFName.of("Assets")));
    for (const entryRef of assetArray instanceof PDFArray ? assetArray.asArray() : []) {
      const entry = lookup(pdf.context, entryRef);
      if (!entry || typeof entry.get !== "function") continue;
      const assetBytes = streamBytes(pdf.context, entry.get(PDFName.of("Data")));
      const id = decodePdfString(entry.get(PDFName.of("Id")));
      if (!id || !assetBytes) continue;
      assets.push({ id, name: decodePdfString(entry.get(PDFName.of("Name"))) || "inserted-image", mime: decodePdfString(entry.get(PDFName.of("Mime"))) || "application/octet-stream", bytes: assetBytes });
    }
    stripEditablePdfObjects(pdf);
    return { project, assets, bytes: await pdf.save({ useObjectStreams: true, addDefaultPage: false }) };
  } catch {
    return null;
  }
}

