import crypto from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from "pdf-lib";
import { Encodings } from "@pdf-lib/standard-fonts";
import * as fontkit from "fontkit";
import { graphemeCount } from "./text-metrics.js";
import { textBoxFontAsset } from "./pdf-text-box.js";
import { readBundledPdfFont } from "./pdf-font-assets.js";
import { bundledFontFallbackFamilies, fontFamilyFromPdfName, hasTextFormat, normalizeTextFormat, pdfFontStyle, textFormatColor, textFormatFontName } from "./pdf-text-format.js";
import { collectTextStreams, rectangularClipBoundsAt } from "./pdf-text-content.js";

const TEXT_OPERATORS = new Set(["Tj", "TJ", "'", "\""]);
const PDF_WHITESPACE = new Set([0, 9, 10, 12, 13, 32]);
const PDF_DELIMITERS = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

function bytesFor(value) {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(Buffer.from(bytesFor(value))).digest("hex");
}

function hexFor(value) {
  return Array.from(bytesFor(value), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function bytesFromHex(value) {
  const clean = String(value || "").replace(/\s+/g, "");
  const padded = clean.length % 2 ? `${clean}0` : clean;
  const result = new Uint8Array(padded.length / 2);
  for (let index = 0; index < result.length; index += 1) result[index] = Number.parseInt(padded.slice(index * 2, index * 2 + 2), 16) || 0;
  return result;
}

function literalPdfStringFromHex(value) {
  const bytes = bytesFromHex(value);
  let result = "(";
  for (const byte of bytes) {
    if (byte === 0x28) result += "\\(";
    else if (byte === 0x29) result += "\\)";
    else if (byte === 0x5c) result += "\\\\";
    else if (byte < 0x20 || byte === 0x7f) result += `\\${byte.toString(8).padStart(3, "0")}`;
    else result += String.fromCharCode(byte);
  }
  return `${result})`;
}

function isWhitespace(byte) {
  return PDF_WHITESPACE.has(byte);
}

function isDelimiter(byte) {
  return PDF_DELIMITERS.has(byte) || isWhitespace(byte);
}

function stringFromBytes(value) {
  return Buffer.from(bytesFor(value)).toString("latin1");
}

function parseLiteral(bytes, start) {
  const output = [];
  let index = start + 1;
  let depth = 1;
  while (index < bytes.length) {
    const byte = bytes[index++];
    if (byte === 40) {
      depth += 1;
      output.push(byte);
      continue;
    }
    if (byte === 41) {
      depth -= 1;
      if (depth === 0) break;
      output.push(byte);
      continue;
    }
    if (byte !== 92) {
      output.push(byte);
      continue;
    }
    if (index >= bytes.length) break;
    const escaped = bytes[index++];
    const simple = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12, 40: 40, 41: 41, 92: 92 };
    if (simple[escaped] !== undefined) {
      output.push(simple[escaped]);
      continue;
    }
    if (escaped === 10) continue;
    if (escaped === 13) {
      if (bytes[index] === 10) index += 1;
      continue;
    }
    if (escaped >= 48 && escaped <= 55) {
      let octal = String.fromCharCode(escaped);
      for (let count = 0; count < 2 && index < bytes.length && bytes[index] >= 48 && bytes[index] <= 55; count += 1) octal += String.fromCharCode(bytes[index++]);
      output.push(Number.parseInt(octal, 8));
      continue;
    }
    output.push(escaped);
  }
  return { token: { type: "string", bytes: Uint8Array.from(output), start, end: index }, index };
}

function parseName(bytes, start) {
  let index = start + 1;
  const raw = [];
  while (index < bytes.length && !isDelimiter(bytes[index])) raw.push(bytes[index++]);
  const rawText = stringFromBytes(raw);
  const value = rawText.replace(/#([0-9a-fA-F]{2})/g, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
  return { token: { type: "name", value, raw: rawText, start, end: index }, index };
}

function parseHexString(bytes, start) {
  let index = start + 1;
  const raw = [];
  while (index < bytes.length && bytes[index] !== 62) raw.push(bytes[index++]);
  if (bytes[index] === 62) index += 1;
  return { token: { type: "string", bytes: bytesFromHex(stringFromBytes(raw)), start, end: index }, index };
}

function parseArray(bytes, start) {
  const items = [];
  let index = start + 1;
  while (index < bytes.length) {
    while (index < bytes.length && isWhitespace(bytes[index])) index += 1;
    if (bytes[index] === 93) return { token: { type: "array", items, start, end: index + 1 }, index: index + 1 };
    const parsed = parseToken(bytes, index);
    if (!parsed || parsed.index <= index) break;
    items.push(parsed.token);
    index = parsed.index;
  }
  return { token: { type: "array", items, start, end: index }, index };
}

function parseToken(bytes, start) {
  const byte = bytes[start];
  if (byte === 40) return parseLiteral(bytes, start);
  if (byte === 91) return parseArray(bytes, start);
  if (byte === 60 && bytes[start + 1] !== 60) return parseHexString(bytes, start);
  if (byte === 47) return parseName(bytes, start);
  let index = start;
  while (index < bytes.length && !isDelimiter(bytes[index])) index += 1;
  if (index === start) return { token: { type: "word", value: String.fromCharCode(byte), start, end: start + 1 }, index: start + 1 };
  const value = stringFromBytes(bytes.slice(start, index));
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value)) return { token: { type: "number", value: Number(value), raw: value, start, end: index }, index };
  return { token: { type: "word", value, raw: value, start, end: index }, index };
}

function tokenize(bytes) {
  const tokens = [];
  let index = 0;
  while (index < bytes.length) {
    while (index < bytes.length && (isWhitespace(bytes[index]) || bytes[index] === 37)) {
      if (bytes[index] !== 37) {
        index += 1;
        continue;
      }
      while (index < bytes.length && bytes[index] !== 10 && bytes[index] !== 13) index += 1;
      break;
    }
    if (index >= bytes.length) break;
    const parsed = parseToken(bytes, index);
    if (!parsed || parsed.index <= index) break;
    tokens.push(parsed.token);
    index = parsed.index;
  }
  return tokens;
}

function operatorList(bytes) {
  const tokens = tokenize(bytes);
  const rebuilt = [];
  let operands = [];
  for (const token of tokens) {
    if (token.type !== "word") {
      operands.push(token);
      continue;
    }
    rebuilt.push({ name: token.value, operands, start: operands.length ? operands[0].start : token.start, end: token.end, token });
    operands = [];
  }
  return rebuilt;
}

function pdfName(value) {
  return `/${String(value || "").replace(/[^!#$&*+\-./0-9:;=?@A-Z\\^_`a-z|~]/g, (character) => `#${character.charCodeAt(0).toString(16).padStart(2, "0")}`)}`;
}

function pdfObjectText(object) {
  if (!object) return "";
  if (typeof object.asString === "function") return object.asString();
  if (typeof object.toString === "function") return object.toString();
  return String(object);
}

function decodeUnicodeHex(value) {
  const bytes = bytesFromHex(value);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let text = "";
    for (let index = 2; index + 1 < bytes.length; index += 2) text += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
    return text;
  }
  if (bytes.length >= 2 && bytes.length % 2 === 0) {
    let text = "";
    for (let index = 0; index + 1 < bytes.length; index += 2) text += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
    return text;
  }
  return stringFromBytes(bytes);
}

function cmapHex(value) {
  return String(value || "").replace(/[<>\s]/g, "").toUpperCase();
}

function parseToUnicodeCMap(value) {
  const source = Buffer.from(bytesFor(value)).toString("latin1");
  const mappings = new Map();
  let codeWidth = 0;
  // Do not infer the source-code width from every adjacent pair of hex
  // strings in the CMap. A bfrange line such as
  // `<07> <08> <03A5>` is followed by another hex token, and a global pair
  // matcher can accidentally treat the destination token as the next source
  // token. That makes a valid one-byte map look like a two-byte map and
  // produces replacement characters for otherwise selectable text.
  for (const section of source.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    for (const pair of section[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) codeWidth = Math.max(codeWidth, pair[1].length / 2);
  }
  const charSections = source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const section of charSections) {
    if (!codeWidth) for (const pair of section[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) codeWidth = Math.max(codeWidth, pair[1].length / 2);
    for (const pair of section[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) mappings.set(cmapHex(pair[1]), decodeUnicodeHex(pair[2]));
  }
  const rangeSections = source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const section of rangeSections) {
    for (const line of section[1].split(/\r?\n/)) {
      const range = line.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(.*)$/);
      if (!range) continue;
      if (!codeWidth) codeWidth = range[1].length / 2;
      const start = Number.parseInt(range[1], 16);
      const end = Number.parseInt(range[2], 16);
      const destination = range[3].trim();
      if (destination.startsWith("[")) {
        const values = [...destination.matchAll(/<([0-9A-Fa-f]+)>/g)];
        for (let offset = 0; offset <= end - start && offset < values.length; offset += 1) mappings.set((start + offset).toString(16).padStart(range[1].length, "0").toUpperCase(), decodeUnicodeHex(values[offset][1]));
      } else {
        const first = destination.match(/<([0-9A-Fa-f]+)>/);
        if (!first) continue;
        const base = Number.parseInt(first[1], 16);
        for (let offset = 0; offset <= end - start; offset += 1) mappings.set((start + offset).toString(16).padStart(range[1].length, "0").toUpperCase(), String.fromCharCode(base + offset));
      }
    }
  }
  return { mappings, codeWidth: codeWidth || 1 };
}

function streamBytes(context, reference) {
  const stream = context.lookup(reference);
  if (!stream) return new Uint8Array();
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  if (typeof stream.getUnencodedContents === "function") return stream.getUnencodedContents();
  if (typeof stream.getContents === "function") return stream.getContents();
  return new Uint8Array();
}

function pageContentBytes(page, context) {
  const contents = page.node.Contents();
  if (!contents) return new Uint8Array();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, index) => contents.get(index)) : [contents];
  const parts = streams.map((reference) => streamBytes(context, reference));
  const length = parts.reduce((total, part) => total + part.length + 1, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
    result[offset++] = 10;
  }
  return result;
}

function dictionaryValue(context, dictionary, name) {
  if (!dictionary) return undefined;
  const value = dictionary.get(PDFName.of(name));
  return value ? context.lookup(value) : undefined;
}

function fontDetails(page, context, resourceName, resourceStack) {
  const resourcesToSearch = Array.isArray(resourceStack) && resourceStack.length ? resourceStack : [page.node.Resources()];
  let font;
  for (const resources of resourcesToSearch) {
    const fonts = resources?.lookupMaybe(PDFName.Font, PDFDict);
    font = fonts?.lookupMaybe(PDFName.of(resourceName), PDFDict);
    if (font) break;
  }
  if (!font) return { key: resourceName, type: "unknown", supported: false, reason: "The PDF font resource could not be resolved." };
  const subtype = pdfObjectText(dictionaryValue(context, font, "Subtype"));
  const baseFont = pdfObjectText(dictionaryValue(context, font, "BaseFont")).replace(/^\//, "");
  const toUnicodeObject = font.get(PDFName.of("ToUnicode"));
  const toUnicode = toUnicodeObject ? parseToUnicodeCMap(streamBytes(context, toUnicodeObject)) : { mappings: new Map(), codeWidth: 0 };
  const encodingObject = dictionaryValue(context, font, "Encoding");
  const encoding = pdfObjectText(encodingObject).replace(/^\//, "");
  const isStandard = Object.values(StandardFonts).some((value) => String(value) === baseFont || String(value).replace(/-/g, "") === baseFont.replace(/-/g, ""));
  const isWinAnsi = encoding === "WinAnsiEncoding" || isStandard || (!encoding && subtype !== "Type0");
  return {
    key: resourceName,
    type: subtype.replace(/^\//, "") || "unknown",
    baseFont,
    toUnicode,
    encoding: isWinAnsi ? Encodings.WinAnsi : null,
    codeWidth: toUnicode.codeWidth || (subtype.replace(/^\//, "") === "Type0" ? 2 : 1),
    supported: Boolean(toUnicode.mappings.size || isWinAnsi),
  };
}

function decodeEncodedText(token, font) {
  const bytes = token?.bytes || new Uint8Array();
  if (font.toUnicode?.mappings?.size) {
    const width = Math.max(1, font.codeWidth || 1);
    let text = "";
    for (let index = 0; index < bytes.length; index += width) {
      const code = hexFor(bytes.slice(index, Math.min(index + width, bytes.length)));
      text += font.toUnicode.mappings.get(code) || "\ufffd";
    }
    return text;
  }
  if (font.encoding) {
    const inverse = new Map(Object.entries(font.encoding.unicodeMappings).map(([unicode, mapped]) => [mapped[0], String.fromCodePoint(Number(unicode))]));
    return Array.from(bytes, (byte) => {
      const decoded = inverse.get(byte);
      if (decoded) return decoded;
      // ReportLab writes a bullet as octal 177 (0x7f) while declaring the
      // standard WinAnsi encoding. PDF.js resolves that glyph from the font,
      // but the standard WinAnsi table correctly marks 0x7f as undefined.
      if (font.encoding.name === "WinAnsi" && byte === 0x7f) return "•";
      return "\ufffd";
    }).join("");
  }
  return "\ufffd".repeat(bytes.length);
}

function encodedTextFor(text, font) {
  if (font.toUnicode?.mappings?.size) {
    const reverse = new Map();
    for (const [code, unicode] of font.toUnicode.mappings) if (!reverse.has(unicode)) reverse.set(unicode, code);
    const codes = [];
    for (const character of Array.from(text)) {
      const code = reverse.get(character);
      if (!code) return null;
      codes.push(code);
    }
    return codes.join("");
  }
  if (font.encoding) {
    const codes = [];
    for (const character of Array.from(text)) {
      const mapped = font.encoding.unicodeMappings[character.codePointAt(0)];
      if (!mapped) return null;
      codes.push(mapped[0].toString(16).padStart(2, "0"));
    }
    return codes.join("").toUpperCase();
  }
  return null;
}

function fallbackStandardFont(baseFont = "") {
  const family = fontFamilyFromPdfName(baseFont);
  const { bold, italic } = pdfFontStyle(baseFont);
  if (family === "Times-Roman") {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (family === "Courier") {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

function textOperand(operator) {
  if (operator.name === "Tj" || operator.name === "'") return operator.operands.length === 1 && operator.operands[0].type === "string" ? operator.operands[0] : null;
  if (operator.name === "\"") return operator.operands.length === 3 && operator.operands[2].type === "string" ? operator.operands[2] : null;
  if (operator.name === "TJ") {
    const array = operator.operands.length === 1 && operator.operands[0].type === "array" ? operator.operands[0] : null;
    if (!array || !array.items.every((item) => item.type === "string" || item.type === "number")) return null;
    return array;
  }
  return null;
}

function textForOperand(operand, font) {
  if (operand?.type === "array") return operand.items.filter((item) => item.type === "string").map((item) => decodeEncodedText(item, font)).join("");
  return decodeEncodedText(operand, font);
}

function runIdFor(pageIndex, ordinal, text, sourceHash) {
  return `p${pageIndex}-o${ordinal}-t${sha256Hex(Buffer.from(text, "utf8")).slice(0, 16)}-f${sourceHash.slice(0, 16)}`;
}

function collectPageRuns(page, pageIndex, context, sourceHash) {
  const contentData = collectTextStreams(page, context);
  const { content, streams, textOperators } = contentData;
  let ordinal = 0;
  const runs = [];
  for (const operator of textOperators) {
    const operand = textOperand(operator);
    const font = operator.fontKey ? fontDetails(page, context, operator.fontKey, operator.resourceStack) : { key: "", supported: false, reason: "The text run has no active font resource." };
    const text = operand ? textForOperand(operand, font) : "";
    const currentOrdinal = ordinal;
    ordinal += 1;
    const editable = Boolean(operand && text && !text.includes("\ufffd") && font.supported && operator.fontSize > 0);
    runs.push({
      pageIndex,
      ordinal: currentOrdinal,
      runId: runIdFor(pageIndex, currentOrdinal, text, sourceHash),
      text,
      originalText: text,
      originalTextHash: sha256Hex(Buffer.from(text, "utf8")),
      operator: operator.name,
      operatorStart: operator.start,
      operatorEnd: operator.end,
      tokenStart: operand?.start ?? operator.start,
      tokenEnd: operand?.end ?? operator.end,
      streamKey: operator.streamKey,
      resourceStack: operator.resourceStack,
      fontKey: operator.fontKey,
      fontSize: operator.fontSize,
      baseFont: font.baseFont || "",
      fontType: font.type,
      editable,
      reason: editable ? "" : operand ? (text.includes("\ufffd") ? "This font encoding cannot be safely decoded." : font.reason || "This text run is not safely editable.") : "This text-show operator is unsupported.",
    });
  }
  return { content, streams, runs };
}

export async function extractPdfTextRuns(input, options = {}) {
  const bytes = bytesFor(input);
  const sourceHash = sha256Hex(bytes);
  let document;
  try {
    document = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  } catch (error) {
    throw new Error(options.password ? "Password-protected PDFs cannot be safely modified by this editor. Save an unlocked copy and try again." : "This PDF is encrypted, corrupt, or unsupported for text editing.");
  }
  const pages = document.getPages().map((page, pageIndex) => {
    const value = collectPageRuns(page, pageIndex, document.context, sourceHash);
    return { pageIndex, runs: value.runs, editableCount: value.runs.filter((run) => run.editable).length };
  });
  return { sourceHash, pageCount: pages.length, pages };
}

function ensureFallbackFontResource(document, page, fallbackFont, sequence, resourceStack, targetStream) {
  const context = document.context;
  const originalResources = resourceStack?.[0] || page.node.Resources();
  const resources = originalResources ? originalResources.clone(context) : context.obj({});
  const originalFonts = originalResources?.lookupMaybe(PDFName.Font, PDFDict);
  const fonts = originalFonts ? originalFonts.clone(context) : context.obj({});
  let key = `MTFallback${sequence}`;
  const resourceScopes = [page.node.Resources(), ...(resourceStack || [])].filter(Boolean);
  while (resourceScopes.some((scope) => scope.lookupMaybe(PDFName.Font, PDFDict)?.has(PDFName.of(key)))) key = `MTFallback${sequence += 1}`;
  fonts.set(PDFName.of(key), fallbackFont.ref);
  resources.set(PDFName.Font, fonts);
  if (!targetStream || targetStream.isPage) page.node.set(PDFName.Resources, resources);
  else {
    targetStream.object.dict.set(PDFName.Resources, resources);

    // Text inside a Form XObject normally resolves resources from the form,
    // but some PDF viewers do not reliably resolve a newly-added font from a
    // cloned nested resource dictionary. Keep the same font visible from the
    // page as well so formatted replacements cannot render as blank space.
    const pageResources = page.node.Resources()?.clone(context) || context.obj({});
    const pageFonts = page.node.Resources()?.lookupMaybe(PDFName.Font, PDFDict)?.clone(context) || context.obj({});
    pageFonts.set(PDFName.of(key), fallbackFont.ref);
    pageResources.set(PDFName.Font, pageFonts);
    page.node.set(PDFName.Resources, pageResources);
  }
  return key;
}

const bundledFallbackFontCache = new Map();
const bundledFallbackFontkitDocuments = new WeakSet();

async function embedBundledFallbackFont(document, family, baseFontOrFormat) {
  const format = typeof baseFontOrFormat === "object" ? baseFontOrFormat : null;
  const bold = format ? Boolean(format.bold) : /bold|black|heavy/i.test(String(baseFontOrFormat || ""));
  const italic = format ? Boolean(format.italic) : /italic|oblique|slanted/i.test(String(baseFontOrFormat || ""));
  const asset = textBoxFontAsset({ fontFamily: family, bold, italic });
  if (!asset) return null;
  if (!bundledFallbackFontkitDocuments.has(document)) {
    document.registerFontkit(fontkit);
    bundledFallbackFontkitDocuments.add(document);
  }
  let bytes = bundledFallbackFontCache.get(asset);
  if (!bytes) {
    bytes = await readBundledPdfFont(asset);
    bundledFallbackFontCache.set(asset, bytes);
  }
  return document.embedFont(bytes);
}

function bundledFontSupportsText(font, text) {
  const sourceFont = font?.embedder?.font;
  if (sourceFont && typeof sourceFont.glyphForCodePoint === "function") {
    return Array.from(String(text || "")).every((character) => Number(sourceFont.glyphForCodePoint(character.codePointAt(0))?.id) > 0);
  }
  return true;
}

function replacementTextArray(operand, encoded) {
  const items = [];
  let inserted = false;
  for (const item of operand?.items || []) {
    if (item.type === "string") {
      if (!inserted) {
        items.push(encoded);
        inserted = true;
      }
      continue;
    }
    if (item.type === "number") items.push(item.raw ?? String(item.value));
  }
  if (!inserted) items.unshift(encoded);
  return `[${items.join(" ")}] TJ`;
}

function pdfNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) < 0.0001) return "0";
  return String(Math.round(number * 1000) / 1000);
}

function textFormatOperators(format, fontKey) {
  const color = textFormatColor(format?.color);
  const size = Number(format?.fontSize) || 18;
  const characterSpacing = Number(format?.characterSpacing) || 0;
  const lineSpacing = (Number(format?.lineSpacing) || 1.2) * size;
  return `${pdfName(fontKey)} ${pdfNumber(size)} Tf ${pdfNumber(characterSpacing)} Tc ${pdfNumber(lineSpacing)} TL ${pdfNumber(color.r)} ${pdfNumber(color.g)} ${pdfNumber(color.b)} rg`;
}

function formattedTextBody(operator, encoded, format, fontKey, alignmentShift = 0) {
  const value = encoded ? (String(encoded).startsWith("<") ? String(encoded) : `<${encoded}>`) : "<>", empty = !encoded;
  const text = empty ? (operator.name === "TJ" ? "[]" : "()") : value;
  const prefix = `${textFormatOperators(format, fontKey)} `;
  const shift = Math.abs(Number(alignmentShift)) > 0.0001 ? `${pdfNumber(alignmentShift)} 0 Td ` : "";
  if (operator.name === "TJ") return `${prefix}${shift}${text} TJ`;
  if (operator.name === "'") return `${prefix}T* ${shift}${text} Tj`;
  if (operator.name === "\"") {
    const wordSpacing = operator.operands[0]?.raw ?? "0";
    const characterSpacing = operator.operands[1]?.raw ?? "0";
    return `${prefix}${wordSpacing} Tw ${characterSpacing} Tc T* ${shift}${text} Tj`;
  }
  return `${prefix}${shift}${text} Tj`;
}

function hasMovement(movement) {
  const a = Number(movement?.a);
  const b = Number(movement?.b);
  const c = Number(movement?.c);
  const d = Number(movement?.d);
  const e = Number(movement?.e ?? movement?.pdfX ?? movement?.x);
  const f = Number(movement?.f ?? movement?.pdfY ?? movement?.y);
  if (![a, b, c, d, e, f].every(Number.isFinite)) return false;
  return Math.abs(a - 1) > 0.0001 || Math.abs(b) > 0.0001 || Math.abs(c) > 0.0001 || Math.abs(d - 1) > 0.0001 || Math.abs(e) > 0.0001 || Math.abs(f) > 0.0001;
}

function movedOperator(operator, replacement, movement) {
  if (!hasMovement(movement)) return null;
  // The UI stores offsets in displayed page coordinates (+Y is down). Convert
  // them to PDF user-space coordinates and isolate the operator with a saved
  // graphics state so the surrounding text and graphics are unchanged.
  return {
    start: operator.start,
    end: operator.end,
    replacement: `q ${pdfNumber(movement.a)} ${pdfNumber(movement.b)} ${pdfNumber(movement.c)} ${pdfNumber(movement.d)} ${pdfNumber(movement.e ?? movement.pdfX ?? movement.x)} ${pdfNumber(movement.f ?? movement.pdfY ?? movement.y)} cm ${replacement} Q`,
  };
}

function textObjectTranslation(movement) {
  if (!movement) return "";
  const a = Number(movement.a);
  const b = Number(movement.b);
  const c = Number(movement.c);
  const d = Number(movement.d);
  const e = Number(movement.e ?? movement.pdfX ?? movement.x);
  const f = Number(movement.f ?? movement.pdfY ?? movement.y);
  if (![a, b, c, d, e, f].every(Number.isFinite)) return null;
  if (Math.abs(a - 1) > 0.0001 || Math.abs(b) > 0.0001 || Math.abs(c) > 0.0001 || Math.abs(d - 1) > 0.0001) return null;
  return Math.abs(e) > 0.0001 || Math.abs(f) > 0.0001 ? `${pdfNumber(e)} ${pdfNumber(f)} Td ` : "";
}

function textMatrixAt(content, targetStart) {
  let matrix = [1, 0, 0, 1, 0, 0];
  for (const operator of operatorList(content)) {
    if (operator.start >= targetStart) break;
    if (operator.name === "Tm" && operator.operands.length >= 6) {
      const values = operator.operands.slice(-6).map((operand) => Number(operand.value));
      if (values.every(Number.isFinite)) matrix = values;
    } else if (operator.name === "Td" && operator.operands.length >= 2) {
      const tx = Number(operator.operands.at(-2)?.value);
      const ty = Number(operator.operands.at(-1)?.value);
      if (Number.isFinite(tx) && Number.isFinite(ty)) {
        matrix[4] += matrix[0] * tx + matrix[2] * ty;
        matrix[5] += matrix[1] * tx + matrix[3] * ty;
      }
    }
  }
  return matrix;
}

function clampFormattedMovement(stream, operatorStart, movement, textWidth, alignmentShift) {
  if (!movement || textObjectTranslation(movement) === null || !stream?.content) return movement;
  const clip = rectangularClipBoundsAt(stream.content, operatorStart);
  if (!clip) return movement;
  const matrix = textMatrixAt(stream.content, operatorStart);
  const scaleX = Number(matrix[0]);
  if (!Number.isFinite(scaleX) || Math.abs(scaleX) < 0.0001 || !Number.isFinite(textWidth)) return movement;
  const baseStart = Number(matrix[4]) + scaleX * Number(alignmentShift || 0);
  const baseEnd = baseStart + scaleX * textWidth;
  const baseMin = Math.min(baseStart, baseEnd);
  const baseMax = Math.max(baseStart, baseEnd);
  const lowerShift = Number(clip.minX) - baseMin;
  const upperShift = Number(clip.maxX) - baseMax;
  if (![lowerShift, upperShift].every(Number.isFinite) || lowerShift > upperShift) return movement;
  const requested = Number(movement.e ?? movement.pdfX ?? movement.x);
  if (!Number.isFinite(requested)) return movement;
  const lower = scaleX > 0 ? lowerShift / scaleX : upperShift / scaleX;
  const upper = scaleX > 0 ? upperShift / scaleX : lowerShift / scaleX;
  return { ...movement, e: Math.min(upper, Math.max(lower, requested)) };
}

function displayOffsetToPdf(page, movement) {
  const rawRotation = page?.getRotation?.();
  const angle = ((Number(rawRotation?.angle ?? rawRotation) || 0) % 360 + 360) % 360;
  const x = Number(movement?.x) || 0;
  const y = Number(movement?.y) || 0;
  const scaleValue = Number(movement?.scale);
  const scale = Number.isFinite(scaleValue) ? Math.max(0.25, Math.min(4, scaleValue)) : 1;
  const scaleXValue = Number(movement?.scaleX);
  const scaleYValue = Number(movement?.scaleY);
  const scaleX = Number.isFinite(scaleXValue) ? Math.max(0.25, Math.min(4, scaleXValue)) : scale;
  const scaleY = Number.isFinite(scaleYValue) ? Math.max(0.25, Math.min(4, scaleYValue)) : scale;
  const rotationValue = Number(movement?.rotation);
  const rotation = Number.isFinite(rotationValue) ? rotationValue : 0;
  const originX = Number.isFinite(Number(movement?.originX)) ? Number(movement.originX) : 0;
  const originY = Number.isFinite(Number(movement?.originY)) ? Number(movement.originY) : 0;
  const radians = rotation * Math.PI / 180;
  const a = scaleX * Math.cos(radians);
  const b = -scaleX * Math.sin(radians);
  const c = scaleY * Math.sin(radians);
  const d = scaleY * Math.cos(radians);
  let pdfX = x;
  let pdfY = -y;
  if (angle === 90) {
    pdfX = y;
    pdfY = x;
  } else if (angle === 180) {
    pdfX = -x;
    pdfY = y;
  } else if (angle === 270) {
    pdfX = -y;
    pdfY = -x;
  }
  return { a, b, c, d, e: pdfX + originX - (a * originX + c * originY), f: pdfY + originY - (b * originX + d * originY) };
}

function patchTextOperator(operator, operand, encodedHex, font, fallbackKey = "", movement = null, format = null, formattedFontKey = "", alignmentShift = 0) {
  const encoded = `<${encodedHex}>`;
  const encodedToken = font?.encoding ? literalPdfStringFromHex(encodedHex) : encoded;
  // Do not leave empty hex strings in a grouped replacement. Some PDF
  // renderers treat `<> Tj` as a malformed Type0 text string and stop
  // painting subsequent text on the page. Keep the operator semantics with
  // an empty literal/array instead, so the original page remains renderable.
  if (format && formattedFontKey) {
    const body = formattedTextBody(operator, encodedHex, format, formattedFontKey, alignmentShift);
    // q/Q and cm are graphics-state operators and are not valid inside a
    // BT/ET text object. Preview renderers often recover from that malformed
    // nesting, while stricter PDF viewers can stop painting the containing
    // Form XObject. A drag is a text-space translation, so keep it inside the
    // text object with Td. This is also valid for embedded Form XObjects.
    const translation = textObjectTranslation(movement);
    return { start: operator.start, end: operator.end, replacement: `${translation ?? ""}${body}` };
  }
  if (!encodedHex && !fallbackKey) {
    if (operator.name === "TJ") return movedOperator(operator, "[] TJ", movement) || { start: operand.start, end: operand.end, replacement: "[]" };
    if (operator.name === "\"") {
      const wordSpacing = operator.operands[0]?.raw ?? "0";
      const characterSpacing = operator.operands[1]?.raw ?? "0";
      return movedOperator(operator, `${wordSpacing} Tw ${characterSpacing} Tc T* () Tj`, movement) || { start: operator.start, end: operator.end, replacement: `${wordSpacing} ${characterSpacing} () \"` };
    }
    return movedOperator(operator, operator.name === "'" ? "T* () Tj" : "() Tj", movement) || { start: operand.start, end: operand.end, replacement: "()" };
  }
  if (!fallbackKey && operator.name !== "TJ") {
    const wordSpacing = operator.operands[0]?.raw ?? "0";
    const characterSpacing = operator.operands[1]?.raw ?? "0";
    const body = operator.name === "Tj" ? `${encodedToken} Tj`
      : operator.name === "'" ? `T* ${encodedToken} Tj`
        : `${wordSpacing} Tw ${characterSpacing} Tc T* ${encodedToken} Tj`;
    return movedOperator(operator, body, movement) || { start: operand.start, end: operand.end, replacement: encodedToken };
  }
  if (!font?.key || !font.fontSize) throw new Error("The selected text run has no safely restorable font state.");
  const originalFont = `${pdfName(font.key)} ${font.fontSize} Tf`;
  const fallbackFont = `${pdfName(fallbackKey)} ${font.fontSize} Tf`;
  if (operator.name === "Tj") {
    const body = `${fallbackFont} ${encoded} Tj ${originalFont}`;
    return movedOperator(operator, body, movement) || { start: operator.start, end: operator.end, replacement: body };
  }
  if (operator.name === "TJ") {
    const replacementToken = !fallbackKey && font?.encoding ? literalPdfStringFromHex(encodedHex) : encoded;
    const body = `${fallbackKey ? `${fallbackFont} ` : ""}${replacementTextArray(operand, replacementToken)}${fallbackKey ? ` ${originalFont}` : ""}`;
    return movedOperator(operator, body, movement) || { start: operator.start, end: operator.end, replacement: body };
  }
  if (operator.name === "'") {
    const body = `T* ${fallbackFont} ${encoded} Tj ${originalFont}`;
    return movedOperator(operator, body, movement) || { start: operator.start, end: operator.end, replacement: body };
  }
  if (operator.name === "\"") {
    const wordSpacing = operator.operands[0]?.raw ?? "0";
    const characterSpacing = operator.operands[1]?.raw ?? "0";
    const body = `${wordSpacing} Tw ${characterSpacing} Tc T* ${fallbackFont} ${encoded} Tj ${originalFont}`;
    return movedOperator(operator, body, movement) || { start: operator.start, end: operator.end, replacement: body };
  }
  throw new Error("This text operator cannot be safely replaced.");
}

function applyPatches(content, patches) {
  const sorted = [...patches].sort((left, right) => right.start - left.start);
  let result = Buffer.from(content);
  for (const patch of sorted) result = Buffer.concat([result.subarray(0, patch.start), Buffer.from(patch.replacement, "latin1"), result.subarray(patch.end)]);
  return new Uint8Array(result);
}

function yieldToEventLoop() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function normalizedTextIdentity(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\s\u200b-\u200f\u202a-\u202e\ufeff]+/g, "");
}

function resolveSelectedRun(page, edit) {
  const requestedRunId = String(edit?.runId || "");
  const exact = page.runs.find((item) => item.runId === requestedRunId);
  if (exact) return exact;
  // PDF.js expands Form XObjects and can normalize a font's Unicode mapping
  // differently from the raw stream parser used for export. Keep the source
  // hash check in applyPdfTextEdits, then use the browser's stable operator
  // ordinal plus the selected text as a safe compatibility fallback.
  const ordinal = Number(edit?.operatorOrdinal);
  const hash = String(edit?.originalTextHash || "");
  const identity = normalizedTextIdentity(edit?.originalText);

  // PDF.js can merge adjacent glyph fragments into one visible run. In that
  // case the browser sends the first operator ordinal plus the full ordered
  // operator list, while the raw export parser exposes the operators as
  // separate runs. Resolve the group before falling back to single-run
  // matching so a valid one-character edit is not rejected as stale.
  const submittedGroups = Array.isArray(edit?.operatorGroups) && edit.operatorGroups.length
    ? edit.operatorGroups
    : Array.isArray(edit?.operatorOrdinals) && edit.operatorOrdinals.length
      ? [{ operatorOrdinal: ordinal, operatorOrdinals: edit.operatorOrdinals, originalText: edit.originalText }]
      : [];
  for (const submittedGroup of submittedGroups) {
    const groupOrdinals = Array.isArray(submittedGroup?.operatorOrdinals) && submittedGroup.operatorOrdinals.length
      ? submittedGroup.operatorOrdinals.map(Number)
      : [Number(submittedGroup?.operatorOrdinal)];
    const selectedOrdinal = Number(submittedGroup?.operatorOrdinal);
    if (!groupOrdinals.every((value) => Number.isInteger(value) && value >= 0) || !Number.isInteger(selectedOrdinal) || selectedOrdinal < 0) continue;
    const groupRuns = resolveRunGroup(page, {
      selectedOrdinal,
      ordinals: groupOrdinals,
      originalText: submittedGroup?.originalText || edit?.originalText,
    });
    if (!groupRuns?.length) continue;
    const hashCandidate = hash ? groupRuns.find((item) => item.originalTextHash === hash) : null;
    if (hashCandidate) return hashCandidate;
    const ordinalCandidate = groupRuns.find((item) => item.ordinal === selectedOrdinal);
    if (ordinalCandidate) return ordinalCandidate;
    return groupRuns[0];
  }

  if (!Number.isInteger(ordinal) || ordinal < 0) {
    const identityCandidates = page.runs.filter((item) => identity && normalizedTextIdentity(item.text) === identity);
    const hashCandidates = hash ? identityCandidates.filter((item) => item.originalTextHash === hash) : [];
    return hashCandidates.length === 1 ? hashCandidates[0] : identityCandidates.length === 1 ? identityCandidates[0] : null;
  }
  const ordinalCandidates = page.runs.filter((item) => item.ordinal === ordinal);
  const hashCandidate = hash ? ordinalCandidates.find((item) => item.originalTextHash === hash) : null;
  if (hashCandidate) return hashCandidate;
  const textCandidates = identity ? ordinalCandidates.filter((item) => normalizedTextIdentity(item.text) === identity) : [];
  if (textCandidates.length === 1) return textCandidates[0];

  // The browser and raw PDF parsers can enumerate Form XObject text in a
  // different order. When the browser ordinal points outside the raw list,
  // resolve the same source text globally and use the closest occurrence.
  const identityCandidates = page.runs.filter((item) => identity && normalizedTextIdentity(item.text) === identity);
  const hashIdentityCandidates = hash ? identityCandidates.filter((item) => item.originalTextHash === hash) : [];
  if (hashIdentityCandidates.length === 1) return hashIdentityCandidates[0];
  if (identityCandidates.length === 1) return identityCandidates[0];
  if (identityCandidates.length > 1) {
    return [...identityCandidates].sort((left, right) => Math.abs(left.ordinal - ordinal) - Math.abs(right.ordinal - ordinal))[0];
  }
  return null;
}

function resolveRunGroup(page, group) {
  const ordinals = group.ordinals;
  const direct = ordinals.map((ordinal) => page.runs.find((item) => item.ordinal === ordinal));
  const directValid = direct.length > 0 && direct.every(Boolean) && direct.every((item, index) => index === 0 || item.ordinal === direct[index - 1].ordinal + 1);
  const expected = normalizedTextIdentity(group.originalText);
  if (directValid && (!expected || normalizedTextIdentity(direct.map((item) => item.text).join("")) === expected)) return direct;
  if (!expected) return directValid ? direct : null;

  const requestedStart = Number(group.selectedOrdinal ?? ordinals[0]);
  const candidates = [];
  for (let start = 0; start < page.runs.length; start += 1) {
    const streamKey = page.runs[start].streamKey;
    let combined = "";
    for (let end = start; end < page.runs.length; end += 1) {
      if (page.runs[end].streamKey !== streamKey) break;
      combined += page.runs[end].text;
      const normalized = normalizedTextIdentity(combined);
      if (normalized === expected) {
        candidates.push({
          runs: page.runs.slice(start, end + 1),
          distance: Math.abs(page.runs[start].ordinal - requestedStart),
          lengthDelta: Math.abs((end - start + 1) - ordinals.length),
        });
        break;
      }
      if (normalized.length > expected.length) break;
    }
  }
  candidates.sort((left, right) => left.distance - right.distance || left.lengthDelta - right.lengthDelta);
  return candidates[0]?.runs || (directValid ? direct : null);
}

export async function applyPdfTextEdits(input, edits = [], options = {}) {
  const bytes = bytesFor(input);
  const sourceHash = sha256Hex(bytes);
  if (options.sourceHash && String(options.sourceHash).toLowerCase() !== sourceHash) throw new Error("The uploaded PDF changed. Reload the original PDF before exporting.");
  if (!Array.isArray(edits) || edits.length === 0) throw new Error("Add at least one text edit before exporting.");
  if (edits.length > 500) throw new Error("This PDF has too many text edits for one export.");
  let document;
  try {
    document = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  } catch (error) {
    throw new Error(options.password ? "Password-protected PDFs cannot be safely modified by this editor. Save an unlocked copy and try again." : "This PDF is encrypted, corrupt, or unsupported for text editing.");
  }
  const pages = document.getPages();
  const pageData = [];
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page = pages[pageIndex];
    pageData.push({ page, ...collectPageRuns(page, pageIndex, document.context, sourceHash) });
    options.onProgress?.(10 + Math.round(((pageIndex + 1) / pages.length) * 60));
    // A large PDF can contain hundreds of pages and many thousands of text
    // operators. Give the local agent a chance to answer job-status requests
    // between page scans instead of making the browser think the export died.
    if (pageIndex % 2 === 1) await yieldToEventLoop();
  }
  const patchesByPage = new Map();
  const addPatch = (pageIndex, streamKey, patch) => {
    if (!patchesByPage.has(pageIndex)) patchesByPage.set(pageIndex, new Map());
    const patchesByStream = patchesByPage.get(pageIndex);
    if (!patchesByStream.has(streamKey)) patchesByStream.set(streamKey, []);
    patchesByStream.get(streamKey).push(patch);
  };
  const warnings = [];
  let fallbackSequence = 1;
  const seen = new Set();
  for (const edit of edits) {
    const pageIndex = Number(edit?.pageIndex);
    const page = pageData[pageIndex];
    if (!page || !Number.isInteger(pageIndex)) throw new Error("One text edit points to an invalid PDF page.");
    const run = resolveSelectedRun(page, edit);
    if (!run) throw new Error("A selected text run no longer matches the uploaded PDF. Reload the original PDF and try again.");
    const operatorGroups = Array.isArray(edit?.operatorGroups) && edit.operatorGroups.length
      ? edit.operatorGroups.map((group) => ({
        selectedOrdinal: Number(group?.operatorOrdinal),
        ordinals: Array.isArray(group?.operatorOrdinals) && group.operatorOrdinals.length ? group.operatorOrdinals.map(Number) : [Number(group?.operatorOrdinal)],
        originalText: group?.originalText || edit?.originalText,
        originalTextHash: group?.originalTextHash || edit?.originalTextHash,
      }))
      : [{
        selectedOrdinal: run.ordinal,
        ordinals: Array.isArray(edit?.operatorOrdinals) && edit.operatorOrdinals.length ? edit.operatorOrdinals.map(Number) : [run.ordinal],
        originalText: edit?.originalText,
        originalTextHash: edit?.originalTextHash,
      }];
    if (operatorGroups.some(({ selectedOrdinal, ordinals }) => !Number.isInteger(selectedOrdinal) || selectedOrdinal < 0 || !ordinals.length || !ordinals.every((value, index) => Number.isInteger(value) && value >= 0 && (index === 0 || value > ordinals[index - 1])) || !ordinals.includes(selectedOrdinal))) throw new Error("A duplicate PDF text edit must include ordered text groups.");
    const groupedRunsByGroup = operatorGroups.map((group) => resolveRunGroup(page, group));
    if (groupedRunsByGroup.some((groupRuns) => !groupRuns)) throw new Error("The grouped PDF text edit does not match a contiguous text region.");
    if (!groupedRunsByGroup[0].some((item) => item.runId === run.runId)) throw new Error("The grouped PDF text edit does not include its selected text operator.");
    const groupedRuns = groupedRunsByGroup.flat();
    if (groupedRuns.some((item) => seen.has(item.runId))) throw new Error("A text run was edited more than once in the same export.");
    groupedRuns.forEach((item) => seen.add(item.runId));
    const normalized = normalizedTextIdentity;
    let originalTextMatches = false;
    for (const [groupIndex, groupRuns] of groupedRunsByGroup.entries()) {
      const groupedText = groupRuns.map((item) => item.text).join("");
      const expectedText = operatorGroups[groupIndex].originalText;
      if (expectedText && normalized(expectedText) !== normalized(groupedText)) throw new Error(`The selected text for “${run.text.slice(0, 60)}” no longer matches the PDF.`);
      if (expectedText) originalTextMatches = true;
    }
    // PDF.js and the raw export parser can decode the same original glyphs
    // through different font maps, producing different hashes. The source
    // bytes have already been verified above, and the grouped visible text
    // has now been matched to the selected operators, so that text identity
    // is the safe compatibility fallback for a parser-only hash difference.
    if (String(edit?.originalTextHash || "") !== run.originalTextHash && !originalTextMatches) throw new Error(`The original text for “${run.text.slice(0, 60)}” no longer matches the PDF.`);
    if (groupedRuns.some((item) => !item.editable)) {
      const unsafe = groupedRuns.find((item) => !item.editable);
      throw new Error(`“${unsafe.text.slice(0, 60)}” cannot be safely edited: ${unsafe.reason}`);
    }
    const format = hasTextFormat(edit?.format) ? normalizeTextFormat(edit.format, run) : null;
    const targetStream = page.streams.find((item) => item.key === run.streamKey);
    const movement = displayOffsetToPdf(page.page, { x: Number(edit?.offsetX) || 0, y: Number(edit?.offsetY) || 0, scale: edit?.scale, scaleX: edit?.scaleX, scaleY: edit?.scaleY, rotation: edit?.rotation, originX: edit?.originX, originY: edit?.originY });
    if (edit?.moveOnly && !format) {
      // Movement-only edits must preserve the original text operators. Using
      // the extracted Unicode text as a replacement can change logos and
      // other glyphs whose PDF font has private or duplicate mappings.
      for (const groupRuns of groupedRunsByGroup) {
        for (const groupedRun of groupRuns) {
          const stream = page.streams.find((item) => item.key === groupedRun.streamKey);
          const operator = stream && operatorList(stream.content).find((item) => item.start === groupedRun.operatorStart && item.end === groupedRun.operatorEnd && item.name === groupedRun.operator);
          if (!operator) throw new Error(`The text operator for “${run.text.slice(0, 60)}” could not be located safely.`);
          const originalOperator = Buffer.from(stream.content.slice(operator.start, operator.end)).toString("latin1");
          const patch = movedOperator(operator, originalOperator, movement);
          if (!patch) continue;
          addPatch(pageIndex, groupedRun.streamKey, patch);
        }
      }
      continue;
    }
    const replacement = String(edit?.replacementText ?? run.text ?? "");
    if (replacement.includes("\n") || replacement.includes("\r")) throw new Error("Text replacements must stay on one line so the original PDF positioning is preserved.");
    const font = fontDetails(page.page, document.context, run.fontKey, run.resourceStack);
    let formattedFontKey = "";
    let formattedFont = null;
    if (format) {
      const definition = textFormatFontName(format);
      const fontObject = await (definition === "Helvetica" || definition === "Helvetica-Bold" || definition === "Helvetica-Oblique" || definition === "Helvetica-BoldOblique" || definition === "Times-Roman" || definition === "Times-Bold" || definition === "Times-Italic" || definition === "Times-BoldItalic" || definition === "Courier" || definition === "Courier-Bold" || definition === "Courier-Oblique" || definition === "Courier-BoldOblique"
        ? document.embedFont(definition)
        : embedBundledFallbackFont(document, format.fontFamily, format));
      if (!fontObject) throw new Error(`The selected ${format.fontFamily} font could not be embedded in the PDF.`);
      formattedFont = fontObject;
      formattedFontKey = ensureFallbackFontResource(document, page.page, formattedFont, fallbackSequence, run.resourceStack, targetStream);
      fallbackSequence += 1;
    }
    const encoded = formattedFont ? formattedFont.encodeText(replacement).toString().replace(/^<|>$/g, "") : encodedTextFor(replacement, font);
    let encodedHex = encoded;
    let fallbackKey = "";
    if (encodedHex === null) {
      const fallbackFamilies = bundledFontFallbackFamilies(font.baseFont, replacement);
      // The centralized fallback map may select NotoSansDevanagari (or its
      // nearest bundled family) before any standard-font fallback is used.
      let fallbackFont = null;
      let fallbackLabel = "";
      for (const fallbackFamily of fallbackFamilies) {
        try {
          const candidate = await embedBundledFallbackFont(document, fallbackFamily, font.baseFont);
          if (!candidate || !bundledFontSupportsText(candidate, replacement)) continue;
          encodedHex = candidate.encodeText(replacement).toString().replace(/^<|>$/g, "");
          fallbackFont = candidate;
          fallbackLabel = fallbackFamily.replace(/([a-z])([A-Z])/g, "$1 $2");
          break;
        } catch {
          // Try the language-specific fallback or standard family below.
        }
      }
      if (!fallbackFont || encodedHex === null) {
        const fallbackFontName = fallbackStandardFont(font.baseFont);
        fallbackFont = await document.embedFont(fallbackFontName);
        try {
          encodedHex = fallbackFont.encodeText(replacement).toString().replace(/^<|>$/g, "");
          fallbackLabel = fallbackFontName;
        } catch {
          throw new Error(`The replacement for “${run.text.slice(0, 60)}” uses characters that are not available in the bundled fallback font.`);
        }
      }
      fallbackKey = ensureFallbackFontResource(document, page.page, fallbackFont, fallbackSequence, run.resourceStack, targetStream);
      fallbackSequence += 1;
      warnings.push(`Used the bundled ${fallbackLabel} fallback for “${run.text.slice(0, 60)}”. The original font could not encode all replacement characters.`);
    }
    let alignmentShift = 0;
    let formattedTextWidth = 0;
    if (format && formattedFont) {
      const boxWidth = Number(edit?.boxWidth) || 0;
      formattedTextWidth = formattedFont.widthOfTextAtSize(replacement, Number(format.fontSize) || 18) + Math.max(0, Array.from(replacement).length - 1) * (Number(format.characterSpacing) || 0);
      if (boxWidth > 0 && format.alignment === "center") alignmentShift = (boxWidth - formattedTextWidth) / 2;
      if (boxWidth > 0 && format.alignment === "right") alignmentShift = boxWidth - formattedTextWidth;
    }
    for (const groupRuns of groupedRunsByGroup) {
      for (const [groupIndex, groupedRun] of groupRuns.entries()) {
        const stream = page.streams.find((item) => item.key === groupedRun.streamKey);
        const operator = stream && operatorList(stream.content).find((item) => item.start === groupedRun.operatorStart && item.end === groupedRun.operatorEnd && item.name === groupedRun.operator);
        if (!operator) throw new Error(`The text operator for “${run.text.slice(0, 60)}” could not be located safely.`);
        const operand = textOperand(operator);
        if (!operand) throw new Error(`The text operator for “${run.text.slice(0, 60)}” is unsupported.`);
        const firstInDuplicate = groupIndex === 0;
        const operatorMovement = firstInDuplicate && format
          ? clampFormattedMovement(stream, groupedRun.operatorStart, movement, formattedTextWidth, alignmentShift)
          : firstInDuplicate ? movement : null;
        const patch = patchTextOperator(operator, operand, firstInDuplicate ? encodedHex : "", firstInDuplicate ? { ...font, fontSize: run.fontSize } : { key: "", fontSize: 0 }, firstInDuplicate ? fallbackKey : "", operatorMovement, firstInDuplicate ? format : null, firstInDuplicate ? formattedFontKey : "", firstInDuplicate ? alignmentShift : 0);
        addPatch(pageIndex, groupedRun.streamKey, patch);
      }
    }
    const originalWidth = Math.max(1, graphemeCount(run.text));
    if (graphemeCount(replacement) > originalWidth) warnings.push(`Replacement text for “${run.text.slice(0, 60)}” may overflow its original area. Surrounding content was not reflowed.`);
  }
  for (const [pageIndex, patchesByStream] of patchesByPage) {
    const page = pageData[pageIndex];
    for (const [streamKey, patches] of patchesByStream) {
      const sourceStream = page.streams.find((item) => item.key === streamKey);
      if (!sourceStream) throw new Error("The PDF text stream could not be located safely.");
      const updated = applyPatches(sourceStream.content, patches);
      if (sourceStream.isPage) {
        const stream = document.context.flateStream(updated);
        page.page.node.set(PDFName.Contents, document.context.register(stream));
      } else {
        const stream = document.context.flateStream(updated);
        stream.dict = sourceStream.object.dict.clone(document.context);
        stream.dict.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
        if (sourceStream.reference) document.context.assign(sourceStream.reference, stream);
      }
    }
  }
  const output = await document.save({ useObjectStreams: false });
  return { bytes: output, sourceHash, editCount: edits.length, warnings };
}

export { runIdFor };
