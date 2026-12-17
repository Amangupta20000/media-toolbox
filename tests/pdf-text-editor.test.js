import assert from "node:assert/strict";
import test from "node:test";
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts, decodePDFRawStream, rgb } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { applyPdfTextEdits, extractPdfTextRuns } from "../lib/pdf-text-editor.js";
import { createPdfTextPreview } from "../lib/pdf-text-preview.js";
import { processBrowserPdfTextEdits } from "../components/browser-processing.js";
import { mergeAdjacentTextRuns } from "../lib/pdf-text-runs.js";
import { bundledFontFallbackFamilies, fontFamilyFromPdfName, normalizeTextFormat, scaleTextFormat, textFormatDefaults } from "../lib/pdf-text-format.js";

const samplePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

test("text formatting defaults inherit the selected PDF run instead of editor defaults", () => {
  const source = {
    baseFont: "Times-BoldItalic",
    fontSize: 22,
    color: "#27648a",
    alignment: "right",
  };
  const defaults = textFormatDefaults(source);
  assert.equal(defaults.fontFamily, "Times-Roman");
  assert.equal(defaults.fontSize, 22);
  assert.equal(defaults.bold, true);
  assert.equal(defaults.italic, true);
  assert.equal(defaults.color, "#27648a");
  assert.equal(defaults.alignment, "right");

  assert.equal(fontFamilyFromPdfName("Calibri-BoldItalic"), "OpenSans");
  assert.equal(fontFamilyFromPdfName("Cambria-Italic"), "Merriweather");
  assert.equal(fontFamilyFromPdfName("Consolas-Bold"), "FiraMono");
  assert.equal(fontFamilyFromPdfName("CourierNewPS-BoldMT"), "Courier");
  assert.equal(fontFamilyFromPdfName("HelveticaNeue-Bold"), "OpenSans");
  assert.equal(fontFamilyFromPdfName("UnknownEmbeddedSans-BoldItalic"), "OpenSans");
  assert.deepEqual(bundledFontFallbackFamilies("NotoSansDevanagari-Bold", "Hello"), ["NotoSansDevanagari", "OpenSans"]);
  const nearest = textFormatDefaults({ baseFont: "Calibri-BoldItalic", fontSize: 21 });
  assert.equal(nearest.fontFamily, "OpenSans");
  assert.equal(nearest.fontSize, 21);
  assert.equal(nearest.bold, true);
  assert.equal(nearest.italic, true);

  const centered = normalizeTextFormat({ alignment: "center" }, source);
  assert.equal(centered.fontFamily, "Times-Roman");
  assert.equal(centered.fontSize, 22);
  assert.equal(centered.bold, true);
  assert.equal(centered.italic, true);
  assert.equal(centered.color, "#27648a");
  assert.equal(centered.alignment, "center");
  assert.equal(textFormatDefaults({ bbox: { x0: 0, y0: 0, x1: 40, y1: 31 } }).fontSize, 31);

  const raster = scaleTextFormat(centered, 2);
  assert.equal(raster.fontSize, 44);
  assert.equal(raster.characterSpacing, 0);
});

async function createFixture() {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const firstPage = document.addPage([500, 320]);
  firstPage.setRotation(degrees(90));
  firstPage.drawRectangle({ x: 24, y: 24, width: 210, height: 90, color: rgb(0.95, 0.85, 0.62), opacity: 0.42 });
  firstPage.drawText("First occurrence", { x: 35, y: 260, font, size: 18, color: rgb(0.72, 0.08, 0.12), opacity: 0.68 });
  firstPage.drawText("Duplicate", { x: 35, y: 210, font, size: 16, color: rgb(0.1, 0.3, 0.7) });
  firstPage.drawText("Duplicate", { x: 35, y: 170, font, size: 16, color: rgb(0.1, 0.3, 0.7) });
  const secondPage = document.addPage([500, 320]);
  const image = await document.embedPng(samplePng);
  secondPage.drawImage(image, { x: 34, y: 230, width: 32, height: 32 });
  secondPage.drawText("Across pages", { x: 35, y: 180, font, size: 18, color: rgb(0.15, 0.55, 0.3) });
  return document.save({ useObjectStreams: false });
}

async function createFormTextFixture() {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const sourcePage = document.addPage([500, 320]);
  sourcePage.drawText("Text inside a form", { x: 35, y: 260, font, size: 18 });
  const embeddedPage = await document.embedPage(sourcePage);
  const visiblePage = document.addPage([500, 320]);
  visiblePage.drawPage(embeddedPage, { x: 0, y: 0, width: 500, height: 320 });
  return document.save({ useObjectStreams: false });
}

async function searchableText(bytes) {
  const pdf = await getDocument({ data: new Uint8Array(bytes), disableWorker: true }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent({ disableCombineTextItems: true });
    pages.push(content.items.map((item) => item.str).join(" "));
  }
  return pages;
}

function firstStream(document, page) {
  const contents = page.node.Contents();
  const reference = contents instanceof PDFArray ? contents.get(0) : contents;
  return document.context.lookup(reference);
}

function decodedPageContent(document, page) {
  return Buffer.from(decodePDFRawStream(firstStream(document, page)).decode()).toString("latin1");
}

function decodedFormContent(document, page, name = "") {
  const resources = page.node.Resources();
  const xObjects = resources?.lookupMaybe(PDFName.XObject, PDFDict);
  const reference = name
    ? xObjects?.get(PDFName.of(name))
    : [...(xObjects?.entries() || [])].map(([, value]) => value).find((value) => {
      const candidate = document.context.lookup(value);
      return candidate?.dict?.get(PDFName.of("Subtype"))?.asString?.() === "/Form";
    });
  const form = reference ? document.context.lookup(reference) : null;
  return form ? Buffer.from(decodePDFRawStream(form).decode()).toString("latin1") : "";
}

function xObjectCount(page) {
  const resources = page.node.Resources();
  const xObjects = resources?.lookupMaybe(PDFName.XObject, PDFDict);
  return xObjects ? [...xObjects.entries()].length : 0;
}

function type0Fixture(operator = "Tj", baseFont = "Helvetica", cmapEntries = [["0001", "0041"], ["0002", "0042"]], textCodes = ["0001", "0002"]) {
  return (async () => {
    const document = await PDFDocument.create();
    const page = document.addPage([400, 260]);
    const context = document.context;
    const cmap = `/CIDInit /ProcSet findresource begin
12 dict begin begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def /CMapType 2 def
1 begincodespacerange <0000> <FFFF> endcodespacerange
${cmapEntries.length} beginbfchar ${cmapEntries.map(([code, unicode]) => `<${code}> <${unicode}>`).join(" ")} endbfchar
endcmap CMapName currentdict /CMap defineresource pop end end`;
    const cmapReference = context.register(context.flateStream(Buffer.from(cmap, "latin1")));
    const descendantReference = context.register(context.obj({
      Type: PDFName.Font,
      Subtype: PDFName.of("CIDFontType0"),
      BaseFont: PDFName.of(baseFont),
      CIDSystemInfo: context.obj({ Registry: context.obj("Adobe"), Ordering: context.obj("Identity"), Supplement: 0 }),
      DW: 1000,
    }));
    const type0Reference = context.register(context.obj({
      Type: PDFName.Font,
      Subtype: PDFName.of("Type0"),
      BaseFont: PDFName.of(baseFont),
      Encoding: PDFName.of("Identity-H"),
      DescendantFonts: context.obj([descendantReference]),
      ToUnicode: cmapReference,
    }));
    const resources = page.node.Resources();
    resources.set(PDFName.Font, context.obj({ F1: type0Reference }));
    const textOperator = operator === "TJ" ? `[<${textCodes[0]}> -120 <${textCodes[1]}>] TJ` : `<${textCodes[0]}> Tj`;
    page.node.set(PDFName.Contents, context.register(context.flateStream(Buffer.from(`BT /F1 18 Tf 1 0 0 1 40 180 Tm ${textOperator} ET`, "latin1"))));
    return document.save({ useObjectStreams: false });
  })();
}

async function oneByteToUnicodeFixture() {
  const document = await PDFDocument.create();
  const page = document.addPage([400, 220]);
  const context = document.context;
  const cmap = `/CIDInit /ProcSet findresource begin
12 dict begin begincmap
/CMapName /Test-One-Byte def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange
2 beginbfrange <20> <7A> <0020> <7B> <7B> <2013> endbfrange
endcmap CMapName currentdict /CMap defineresource pop end end`;
  const cmapReference = context.register(context.flateStream(Buffer.from(cmap, "latin1")));
  const fontReference = context.register(context.obj({
    Type: PDFName.Font,
    Subtype: PDFName.of("Type1"),
    BaseFont: PDFName.of("Helvetica"),
    FirstChar: 32,
    LastChar: 122,
    ToUnicode: cmapReference,
  }));
  page.node.Resources().set(PDFName.Font, context.obj({ F1: fontReference }));
  page.node.set(PDFName.Contents, context.register(context.flateStream(Buffer.from("BT /F1 18 Tf 40 140 Td (2+ years) Tj ET", "latin1"))));
  return document.save({ useObjectStreams: false });
}

test("PDF text extraction creates stable, distinct run IDs for duplicate text", async () => {
  const source = await createFixture();
  const first = await extractPdfTextRuns(source);
  const second = await extractPdfTextRuns(source);
  assert.equal(first.pageCount, 2);
  assert.deepEqual(first, second);
  const duplicates = first.pages[0].runs.filter((run) => run.text === "Duplicate");
  assert.equal(duplicates.length, 2);
  assert.notEqual(duplicates[0].runId, duplicates[1].runId);
  assert.equal(duplicates[0].originalTextHash, duplicates[1].originalTextHash);
  assert.ok(first.pages[0].runs.every((run) => run.runId.startsWith("p0-o")));
  assert.equal(first.pages[1].runs[0].pageIndex, 1);
});

test("PDF text extraction honors one-byte ToUnicode codespaces with ranged mappings", async () => {
  const source = await oneByteToUnicodeFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  assert.equal(run.text, "2+ years");
  assert.equal(run.editable, true);
  const output = await applyPdfTextEdits(source, [{
    pageIndex: run.pageIndex,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "3+ years",
  }], { sourceHash: extracted.sourceHash });
  const edited = await extractPdfTextRuns(output.bytes);
  assert.equal(edited.pages[0].runs[0].text, "3+ years");
});

test("PDF text editing discovers and patches text inside Form XObjects", async () => {
  const source = await createFormTextFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[1].runs.find((item) => item.text === "Text inside a form");
  assert.ok(run);
  assert.match(run.streamKey, /^form:/);
  const edit = { pageIndex: 1, operatorOrdinal: run.ordinal, runId: run.runId, originalText: run.text, originalTextHash: run.originalTextHash, replacementText: "Updated form text" };
  const preview = await createPdfTextPreview(source, [edit]);
  const output = await applyPdfTextEdits(source, [edit], { sourceHash: extracted.sourceHash });
  assert.match((await searchableText(preview))[1], /Updated form text/);
  assert.match((await searchableText(output.bytes))[1], /Updated form text/);
});

test("live PDF preview resolves a browser operator ordinal that differs in a Form XObject", async () => {
  const source = await createFormTextFixture();
  const preview = await createPdfTextPreview(source, [{
    pageIndex: 1,
    operatorOrdinal: 99,
    originalText: "Text inside a form",
    replacementText: "Preview identity replacement",
    mode: "native",
  }]);
  assert.match((await searchableText(preview))[1], /Preview identity replacement/);
});

test("PDF text export accepts a source-verified browser run identity fallback", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{
    pageIndex: run.pageIndex,
    operatorOrdinal: run.ordinal,
    runId: `${run.runId}-browser-pdfjs-identity`,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Browser identity replacement",
  }], { sourceHash: extracted.sourceHash });
  assert.match((await searchableText(output.bytes))[0], /Browser identity replacement/);
  await assert.rejects(() => applyPdfTextEdits(source, [{
    pageIndex: run.pageIndex,
    operatorOrdinal: run.ordinal,
    runId: run.runId,
    originalTextHash: run.originalTextHash,
    replacementText: "changed",
  }], { sourceHash: "0".repeat(64) }), /uploaded PDF changed/);
});

test("PDF text export resolves a browser ordinal that differs from the raw PDF order", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{
    pageIndex: run.pageIndex,
    operatorOrdinal: 99,
    runId: "browser-pdfjs-ordinal",
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Ordinal-safe replacement",
  }]);
  assert.match((await searchableText(output.bytes))[0], /Ordinal-safe replacement/);
});

test("PDF.js glyph fragments merge into one logical word without merging real spaces", () => {
  const items = [
    { str: "अ", transform: [19.5, 0, 0, 19.5, 259.5, 760.92], width: 15, height: 19.5, fontName: "g_d0_f1" },
    { str: "स्व", transform: [19.5, 0, 0, 19.5, 274.5, 760.92], width: 0, height: 19.5, fontName: "g_d0_f1" },
    { str: " ", transform: [19.5, 0, 0, 19.5, 274.5, 760.92], width: 24.9, height: 19.5, fontName: "g_d0_f1" },
    { str: "ी", transform: [19.5, 0, 0, 19.5, 293.2, 760.92], width: 5.77, height: 19.5, fontName: "g_d0_f1" },
    { str: "करण", transform: [19.5, 0, 0, 19.5, 298.97, 760.92], width: 37, height: 19.5, fontName: "g_d0_f1" },
    { str: "यह", transform: [11.25, 0, 0, 11.25, 54, 709.92], width: 11.65, height: 11.25, fontName: "g_d0_f2" },
    { str: " ", transform: [11.25, 0, 0, 11.25, 65.65, 709.92], width: 7.38, height: 11.25, fontName: "g_d0_f2" },
    { str: "शब्द", transform: [11.25, 0, 0, 11.25, 71.19, 709.92], width: 24, height: 11.25, fontName: "g_d0_f2" },
  ];
  let ordinal = 0;
  const runs = items.flatMap((item, itemIndex) => item.str.trim() ? [{ item, itemIndex, ordinal: ordinal++, operatorIndex: itemIndex, operatorOrdinals: [ordinal - 1], operatorEndIndex: itemIndex, text: item.str, originalText: item.str, operatorText: item.str, editable: true, reason: "" }] : []);
  const merged = mergeAdjacentTextRuns(runs, items);
  assert.deepEqual(merged.map((run) => run.text), ["अस्वीकरण", "यह", "शब्द"]);
  assert.deepEqual(merged[0].operatorOrdinals, [0, 1, 2, 3]);
  assert.equal(Math.round(merged[0].item.width), 76);
});

test("PDF text edits support multiple pages, same-font characters, overflow warnings, and searchable output", async () => {
  const source = await createFixture();
  const originalDocument = await PDFDocument.load(source);
  const originalPages = originalDocument.getPages();
  const extracted = await extractPdfTextRuns(source);
  const firstRun = extracted.pages[0].runs.find((run) => run.text === "First occurrence");
  const duplicateRun = extracted.pages[0].runs.find((run) => run.text === "Duplicate");
  const secondPageRun = extracted.pages[1].runs.find((run) => run.text === "Across pages");
  const edits = [firstRun, duplicateRun, secondPageRun].map((run, index) => ({
    pageIndex: run.pageIndex,
    runId: run.runId,
    originalTextHash: run.originalTextHash,
    replacementText: index === 0 ? "Café" : index === 1 ? "A much longer duplicate label" : "Another page",
  }));
  const originalContent = decodedPageContent(originalDocument, originalPages[0]);
  const colorCommand = originalContent.match(/[\d.]+ [\d.]+ [\d.]+ (?:rg|scn)/)?.[0];
  const sourceSnapshot = Buffer.from(source);
  const output = await applyPdfTextEdits(source, edits);
  assert.equal(output.editCount, 3);
  assert.ok(output.warnings.some((warning) => warning.includes("overflow")));
  assert.deepEqual(Buffer.from(source), sourceSnapshot, "the original PDF bytes must not be modified");

  const outputDocument = await PDFDocument.load(output.bytes);
  const outputPages = outputDocument.getPages();
  assert.equal(outputPages.length, originalPages.length);
  assert.equal(outputPages[0].getRotation().angle, 90);
  assert.equal(xObjectCount(outputPages[1]), xObjectCount(originalPages[1]));
  const editedContent = decodedPageContent(outputDocument, outputPages[0]);
  assert.ok(editedContent.includes("210 90 l"), "the original vector rectangle should remain in the page stream");
  if (colorCommand) assert.ok(editedContent.includes(colorCommand), "the original text color command should remain unchanged");
  const text = await searchableText(output.bytes);
  assert.match(text[0], /Café/);
  assert.match(text[0], /much longer duplicate label/);
  assert.match(text[1], /Another page/);
});

test("PDF text editor can replace a run with an empty string without changing its font", async () => {
  const input = await createFixture();
  const extracted = await extractPdfTextRuns(input);
  const run = extracted.pages[0].runs.find((item) => item.text === "First occurrence");
  const edited = await applyPdfTextEdits(input, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "" }]);
  const after = await extractPdfTextRuns(edited.bytes);
  assert.equal(after.pages[0].runs[0].text, "");
  assert.deepEqual(edited.warnings, []);
});

test("PDF text edits reject stale identities, duplicate submissions, and encrypted or invalid input safely", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  await assert.rejects(() => applyPdfTextEdits(source, [{ pageIndex: run.pageIndex, runId: `${run.runId}-stale`, originalTextHash: run.originalTextHash, replacementText: "changed" }]), /selected text run|original text|run/);
  await assert.rejects(() => applyPdfTextEdits(source, [
    { pageIndex: run.pageIndex, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "one" },
    { pageIndex: run.pageIndex, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "two" },
  ]), /more than once/);
  await assert.rejects(() => applyPdfTextEdits(Buffer.from("not a PDF"), [{ pageIndex: 0, runId: "invalid", originalTextHash: "0".repeat(64), replacementText: "changed" }], { password: true }), /Password-protected|encrypted|unsupported/);
  await assert.rejects(() => applyPdfTextEdits(source, [], {}), /at least one text edit/);
});

test("PDF text extraction identifies pages without selectable text as non-editable", async () => {
  const document = await PDFDocument.create();
  document.addPage([300, 200]);
  const extracted = await extractPdfTextRuns(await document.save());
  assert.equal(extracted.pages.length, 1);
  assert.equal(extracted.pages[0].editableCount, 0);
  assert.deepEqual(extracted.pages[0].runs, []);
});

test("PDF text editor uses a bundled fallback font when a Type0 font cannot encode the replacement", async () => {
  const source = await type0Fixture();
  const extracted = await extractPdfTextRuns(source);
  assert.equal(extracted.pages[0].runs[0].text, "A");
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "New" }]);
  assert.ok(output.warnings.some((warning) => warning.includes("bundled Helvetica fallback")));
  assert.match((await searchableText(output.bytes))[0], /New/);
  await assert.rejects(() => applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "漢字" }]), /bundled fallback font/);
});

test("PDF text editor uses the bundled Devanagari fallback for Hindi replacements", async () => {
  const source = await type0Fixture("Tj", "Arial", [["0001", "0041"]], ["0001"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "करण" }]);
  assert.ok(output.warnings.some((warning) => warning.includes("Noto Sans Devanagari")));
  assert.match((await searchableText(output.bytes))[0], /करण/);
});

test("native text replacement keeps the original bold font resource and point size", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([420, 220]);
  const font = await document.embedFont(StandardFonts.HelveticaBold);
  page.drawText("Bold source", { x: 35, y: 100, font, size: 28, color: rgb(0.1, 0.35, 0.7) });
  const source = await document.save({ useObjectStreams: false });
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "Bold replacement" }]);
  assert.equal(output.warnings.some((warning) => /bundled fallback/i.test(warning)), false);
  const outputDocument = await PDFDocument.load(output.bytes);
  const content = decodedPageContent(outputDocument, outputDocument.getPages()[0]);
  assert.match(content, /\/Helvetica-Bold-[^ ]+ 28 Tf/);
  assert.doesNotMatch(content, /MTFallback/);
  assert.match((await searchableText(output.bytes))[0], /Bold replacement/);
});

test("existing native PDF text supports format-only and replacement formatting in preview and export", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs.find((item) => item.text === "First occurrence");
  const format = {
    fontFamily: "Courier",
    fontSize: 24,
    bold: true,
    italic: true,
    underline: true,
    color: "#d12a2a",
    alignment: "center",
    characterSpacing: 1.5,
    lineSpacing: 1.4,
  };
  const edit = {
    pageIndex: run.pageIndex,
    operatorOrdinal: run.ordinal,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Formatted text",
    format,
    boxWidth: Number(run.item?.width) || 180,
  };
  const output = await applyPdfTextEdits(source, [edit]);
  const outputDocument = await PDFDocument.load(output.bytes);
  const content = decodedPageContent(outputDocument, outputDocument.getPages()[0]);
  assert.match(content, /Tf/);
  assert.match(content, /Tc/);
  assert.match(content, /TL/);
  assert.match(content, /0\.82[\s\S]*0\.165[\s\S]*0\.165 rg/);
  assert.match((await searchableText(output.bytes))[0], /Formatted\s+text/);

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  const previewDocument = await PDFDocument.load(preview);
  const previewContent = decodedPageContent(previewDocument, previewDocument.getPages()[0]);
  assert.match(previewContent, /Tf/);
  assert.match(previewContent, /Tc/);
  assert.match(previewContent, /TL/);
  assert.match((await searchableText(preview))[0], /Formatted\s+text/);

  const formatOnly = await applyPdfTextEdits(source, [{ ...edit, replacementText: undefined }]);
  assert.match((await searchableText(formatOnly.bytes))[0], /First\s+occurrence/);
});

test("right-aligned embedded text uses valid BT/ET operators in preview and export", async () => {
  const source = await createFormTextFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[1].runs.find((item) => item.text === "Text inside a form");
  const edit = {
    pageIndex: 1,
    operatorOrdinal: run.ordinal,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Right aligned form text",
    format: {
      fontFamily: "Helvetica",
      fontSize: 18,
      bold: false,
      italic: false,
      underline: false,
      color: "#000000",
      alignment: "right",
      characterSpacing: 0,
      lineSpacing: 1.2,
    },
    boxWidth: 240,
  };
  const output = await applyPdfTextEdits(source, [edit], { sourceHash: extracted.sourceHash });
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedFormContent(outputDocument, outputDocument.getPages()[1]);
  const pageFonts = outputDocument.getPages()[1].node.Resources()?.lookupMaybe(PDFName.Font, PDFDict);
  assert.ok(pageFonts?.has(PDFName.of("MTFallback1")), "formatted form text must expose its fallback font at page scope");
  assert.match(outputContent, /Td\s+<[^>]+>\s+Tj/);
  assert.ok([...outputContent.matchAll(/BT([\s\S]*?)ET/g)].every((match) => !/\bq\b|\bQ\b/.test(match[1])));
  assert.match((await searchableText(output.bytes))[1], /Right aligned form text/);

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  const previewDocument = await PDFDocument.load(preview);
  const previewContent = decodedFormContent(previewDocument, previewDocument.getPages()[1]);
  assert.ok([...previewContent.matchAll(/BT([\s\S]*?)ET/g)].every((match) => !/\bq\b|\bQ\b/.test(match[1])));
  assert.match((await searchableText(preview))[1], /Right aligned form text/);
});

test("right-aligned embedded text remains visible when moved before export", async () => {
  const source = await createFormTextFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[1].runs.find((item) => item.text === "Text inside a form");
  const edit = {
    pageIndex: 1,
    operatorOrdinal: run.ordinal,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Moved right aligned form text",
    format: {
      fontFamily: "Helvetica",
      fontSize: 18,
      bold: false,
      italic: false,
      underline: false,
      color: "#000000",
      alignment: "right",
      characterSpacing: 0,
      lineSpacing: 1.2,
    },
    boxWidth: 240,
    offsetX: 12,
    offsetY: -8,
  };
  const output = await applyPdfTextEdits(source, [edit], { sourceHash: extracted.sourceHash });
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedFormContent(outputDocument, outputDocument.getPages()[1]);
  assert.match(outputContent, /12 8 Td/);
  assert.ok([...outputContent.matchAll(/BT([\s\S]*?)ET/g)].every((match) => !/\bq\b|\bQ\b|\bcm\b/.test(match[1])));
  assert.match((await searchableText(output.bytes))[1], /Moved right aligned form text/);

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  const previewDocument = await PDFDocument.load(preview);
  const previewContent = decodedFormContent(previewDocument, previewDocument.getPages()[1]);
  assert.match(previewContent, /12 8 Td/);
  assert.ok([...previewContent.matchAll(/BT([\s\S]*?)ET/g)].every((match) => !/\bq\b|\bQ\b|\bcm\b/.test(match[1])));
  assert.match((await searchableText(preview))[1], /Moved right aligned form text/);
});

test("all native text formatting controls remain visible in embedded-form export and preview", async () => {
  const source = await createFormTextFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[1].runs.find((item) => item.text === "Text inside a form");
  const edit = {
    pageIndex: 1,
    operatorOrdinal: run.ordinal,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Formatted form text",
    format: {
      fontFamily: "Courier",
      fontSize: 24,
      bold: true,
      italic: true,
      underline: true,
      color: "#d12a2a",
      alignment: "center",
      characterSpacing: 1.5,
      lineSpacing: 1.4,
    },
    boxWidth: 240,
    offsetX: 12,
    offsetY: -8,
  };
  const assertFormattedOutput = async (bytes, label) => {
    const outputDocument = await PDFDocument.load(bytes);
    const outputContent = decodedFormContent(outputDocument, outputDocument.getPages()[1]);
    assert.match(outputContent, /\/(?:MTFallback|MTPreviewFallback)\d+ 24 Tf 1\.5 Tc 33\.6 TL 0\.82 0\.165 0\.165 rg/, `${label} should emit font, size, spacing, line spacing, and colour operators`);
    assert.match(outputContent, /12 8 Td/, `${label} should keep movement inside the text object`);
    assert.ok([...outputContent.matchAll(/BT([\s\S]*?)ET/g)].every((match) => !/\bq\b|\bQ\b|\bcm\b/.test(match[1])), `${label} must not put graphics-state operators inside BT/ET`);
    assert.match(Buffer.from(bytes).toString("latin1"), /Courier-BoldOblique/, `${label} should preserve bold italic font selection`);
    assert.match((await searchableText(bytes))[1], /Formatted\s+form\s+text/, `${label} should keep the replacement selectable and visible`);
  };

  const output = await applyPdfTextEdits(source, [edit], { sourceHash: extracted.sourceHash });
  await assertFormattedOutput(output.bytes, "export");

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  await assertFormattedOutput(preview, "preview");
});

test("WinAnsi replacements inside a Form XObject use literal PDF strings", async () => {
  const source = await createFormTextFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[1].runs.find((item) => item.text === "Text inside a form");
  const output = await applyPdfTextEdits(source, [{
    pageIndex: 1,
    operatorOrdinal: run.ordinal,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Updated (safe) text",
  }], { sourceHash: extracted.sourceHash });
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedFormContent(outputDocument, outputDocument.getPages()[1]);
  assert.ok(outputContent.includes("(Updated \\(safe\\) text) Tj"));
  assert.doesNotMatch(outputContent, /<5570646174656420/);
  assert.match((await searchableText(output.bytes))[1], /Updated \(safe\) text/);
});

test("fallback text keeps bold styling when the original bold font cannot encode it", async () => {
  const source = await type0Fixture("Tj", "Arial-BoldMT");
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "New" }]);
  assert.ok(output.warnings.some((warning) => /bundled Open Sans fallback/i.test(warning)));
  const outputDocument = await PDFDocument.load(output.bytes);
  assert.match(Buffer.from(output.bytes).toString("latin1"), /OpenSans-Bold/);
  assert.match(decodedPageContent(outputDocument, outputDocument.getPages()[0]), /18 Tf/);
});

test("fallback text keeps a bundled source family and style when a subset cannot encode it", async () => {
  const source = await type0Fixture("Tj", "Roboto-BoldItalic", [["0001", "0041"]], ["0001"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "New" }]);
  assert.ok(output.warnings.some((warning) => /Roboto fallback/i.test(warning)));
  assert.match(Buffer.from(output.bytes).toString("latin1"), /Roboto-BoldItalic/);
  const outputDocument = await PDFDocument.load(output.bytes);
  assert.match(decodedPageContent(outputDocument, outputDocument.getPages()[0]), /18 Tf/);
  assert.match((await searchableText(output.bytes))[0], /New/);
});

test("fallback text chooses the nearest bundled family for an unavailable source font", async () => {
  const source = await type0Fixture("Tj", "Calibri-BoldItalic", [["0001", "0041"]], ["0001"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "New" }]);
  assert.ok(output.warnings.some((warning) => /Open Sans fallback/i.test(warning)));
  assert.match(Buffer.from(output.bytes).toString("latin1"), /OpenSans-BoldItalic/);
  const outputDocument = await PDFDocument.load(output.bytes);
  assert.match(decodedPageContent(outputDocument, outputDocument.getPages()[0]), /18 Tf/);
});

test("standard fallback text keeps Times family and italic weight", async () => {
  const source = await type0Fixture("Tj", "Times-BoldItalic", [["0001", "0041"]], ["0001"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "New" }]);
  assert.ok(output.warnings.some((warning) => /Times-BoldItalic fallback/i.test(warning)));
  assert.match(Buffer.from(output.bytes).toString("latin1"), /Times-BoldItalic/);
});

test("every bundled source family keeps its family, size, and weight when a subset cannot encode a replacement", async () => {
  const cases = [
    ["Roboto-BoldItalic", "Roboto-BoldItalic", "New"],
    ["OpenSans-BoldItalic", "OpenSans-BoldItalic", "New"],
    ["Lato-BoldItalic", "Lato-BoldItalic", "New"],
    ["Montserrat-BoldItalic", "Montserrat-BoldItalic", "New"],
    ["Nunito-BoldItalic", "Nunito-BoldItalic", "New"],
    ["Merriweather-BoldItalic", "Merriweather-BoldItalic", "New"],
    ["FiraMono-Bold", "FiraMono-Bold", "New"],
    ["NotoSansDevanagari-Bold", "NotoSansDevanagari-Bold", "करण"],
    ["NotoSerifDevanagari-Bold", "NotoSerifDevanagari-Bold", "New"],
  ];
  for (const [sourceFont, expectedFont, replacementText] of cases) {
    const source = await type0Fixture("Tj", sourceFont, [["0001", "0041"]], ["0001"]);
    const extracted = await extractPdfTextRuns(source);
    const run = extracted.pages[0].runs[0];
    const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText }]);
    const outputDocument = await PDFDocument.load(output.bytes);
    assert.match(Buffer.from(output.bytes).toString("latin1"), new RegExp(expectedFont), sourceFont);
    assert.match(decodedPageContent(outputDocument, outputDocument.getPages()[0]), /18 Tf/, sourceFont);
    assert.match((await searchableText(output.bytes))[0], new RegExp(replacementText), sourceFont);
  }
});

test("a language-specific source font falls back to the nearest family before Helvetica", async () => {
  const source = await type0Fixture("Tj", "NotoSansDevanagari-BoldItalic", [["0001", "0041"]], ["0001"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "New" }]);
  assert.ok(output.warnings.some((warning) => /Open Sans fallback/i.test(warning)));
  assert.match(Buffer.from(output.bytes).toString("latin1"), /OpenSans-BoldItalic/);
  assert.doesNotMatch(Buffer.from(output.bytes).toString("latin1"), /Helvetica(?:-BoldOblique)?/);
});

test("PDF text editor preserves numeric TJ positioning adjustments", async () => {
  const source = await type0Fixture("TJ");
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  assert.equal(run.text, "AB");
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "CD" }]);
  const outputDocument = await PDFDocument.load(output.bytes);
  assert.match(decodedPageContent(outputDocument, outputDocument.getPages()[0]), /-120/);
  assert.match((await searchableText(output.bytes))[0], /CD/);
});

test("PDF text editor replaces grouped text operators without leaving the original glyphs", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([400, 220]);
  const context = document.context;
  const fontReference = context.register(context.obj({ Type: PDFName.Font, Subtype: PDFName.of("Type1"), BaseFont: PDFName.of("Helvetica"), Encoding: PDFName.of("WinAnsiEncoding") }));
  page.node.Resources().set(PDFName.Font, context.obj({ F1: fontReference }));
  page.node.set(PDFName.Contents, context.register(context.flateStream(Buffer.from("BT /F1 18 Tf 40 120 Tm (A) Tj 14 0 Td (B) Tj ET", "latin1"))));
  const source = await document.save({ useObjectStreams: false });
  const extracted = await extractPdfTextRuns(source);
  const first = extracted.pages[0].runs[0];
  const second = extracted.pages[0].runs[1];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: first.runId, originalTextHash: first.originalTextHash, originalText: "AB", operatorOrdinals: [first.ordinal, second.ordinal], replacementText: "CD" }]);
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedPageContent(outputDocument, outputDocument.getPages()[0]);
  assert.doesNotMatch(outputContent, /<>\s+Tj/);
  assert.match(outputContent, /\(\)\s+Tj/);
  const text = (await searchableText(output.bytes))[0];
  assert.match(text, /CD/);
  assert.doesNotMatch(text, /AB/);
});

test("PDF text export resolves a browser-merged run from its operator group", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([400, 220]);
  const context = document.context;
  const fontReference = context.register(context.obj({ Type: PDFName.Font, Subtype: PDFName.of("Type1"), BaseFont: PDFName.of("Helvetica"), Encoding: PDFName.of("WinAnsiEncoding") }));
  page.node.Resources().set(PDFName.Font, context.obj({ F1: fontReference }));
  page.node.set(PDFName.Contents, context.register(context.flateStream(Buffer.from("BT /F1 18 Tf 40 120 Tm (A) Tj 14 0 Td (B) Tj ET", "latin1"))));
  const source = await document.save({ useObjectStreams: false });
  const extracted = await extractPdfTextRuns(source);
  const first = extracted.pages[0].runs[0];
  const second = extracted.pages[0].runs[1];
  const output = await applyPdfTextEdits(source, [{
    pageIndex: 0,
    operatorOrdinal: 99,
    operatorOrdinals: [first.ordinal, second.ordinal],
    runId: "browser-merged-run",
    originalText: "AB",
    originalTextHash: first.originalTextHash,
    replacementText: "CD",
  }]);
  assert.match((await searchableText(output.bytes))[0], /CD/);
  assert.doesNotMatch((await searchableText(output.bytes))[0], /AB/);
});

test("PDF text export accepts a verified visible run when parser text hashes differ", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{
    pageIndex: run.pageIndex,
    operatorOrdinal: 999,
    runId: "browser-parser-run",
    originalText: run.text,
    originalTextHash: "0".repeat(64),
    replacementText: "Parser-compatible text",
  }]);
  assert.match((await searchableText(output.bytes))[0], /Parser-compatible text/);
  assert.doesNotMatch((await searchableText(output.bytes))[0], /First occurrence/);
});

test("PDF text editor replaces identical same-position copies together", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([400, 220]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  page.drawText("Same", { x: 40, y: 120, font, size: 18 });
  page.drawText("Same", { x: 40, y: 120, font, size: 18 });
  const source = await document.save({ useObjectStreams: false });
  const extracted = await extractPdfTextRuns(source);
  const copies = extracted.pages[0].runs.filter((run) => run.text === "Same");
  assert.equal(copies.length, 2);
  const output = await applyPdfTextEdits(source, [{
    pageIndex: 0,
    runId: copies[0].runId,
    originalText: "Same",
    originalTextHash: copies[0].originalTextHash,
    operatorGroups: copies.map((run) => ({ operatorOrdinal: run.ordinal, operatorOrdinals: [run.ordinal] })),
    replacementText: "Changed",
  }]);
  const text = (await searchableText(output.bytes))[0];
  assert.equal((text.match(/Changed/g) || []).length, 2);
  assert.doesNotMatch(text, /Same/);
  const preview = await createPdfTextPreview(source, [{
    pageIndex: 0,
    operatorOrdinal: copies[0].ordinal,
    operatorGroups: copies.map((run) => ({ operatorOrdinal: run.ordinal, operatorOrdinals: [run.ordinal] })),
    replacementText: "Previewed",
    mode: "native",
  }]);
  const previewText = (await searchableText(preview))[0];
  assert.equal((previewText.match(/Previewed/g) || []).length, 2);
  assert.doesNotMatch(previewText, /Same/);
});

test("live PDF preview rewrites native text instead of drawing over the original", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs.find((item) => item.text === "First occurrence");
  const preview = await createPdfTextPreview(source, [{ pageIndex: run.pageIndex, operatorOrdinal: run.ordinal, replacementText: "Changed heading", mode: "native" }]);
  const after = await extractPdfTextRuns(preview);
  assert.equal(after.pages[0].runs.some((item) => item.text === "Changed heading"), true);
  assert.equal(after.pages[0].runs.some((item) => item.text === "First occurrence"), false);
});

test("Browser PDF text export rewrites plain native replacements and reports progress", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs.find((item) => item.text === "First occurrence");
  const progress = [];
  const file = {
    name: "source.pdf",
    size: source.byteLength,
    arrayBuffer: async () => source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength),
  };
  const browserOutput = await processBrowserPdfTextEdits(file, [{
    pageIndex: run.pageIndex,
    operatorOrdinal: run.ordinal,
    operatorOrdinals: run.operatorOrdinals,
    operatorGroups: run.operatorGroups,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "Browser replacement",
    mode: "native",
  }], { onProgress: (value) => progress.push(value) });
  assert.equal(browserOutput.result.pageCount, 2);
  assert.equal(browserOutput.result.editCount, 1);
  assert.equal(browserOutput.result.method, "Browser PDF text replacement");
  assert.match((await searchableText(await browserOutput.blob.arrayBuffer()))[0], /Browser replacement/);
  assert.doesNotMatch((await searchableText(await browserOutput.blob.arrayBuffer()))[0], /First occurrence/);
  assert.equal(progress.at(-1), 100);
});

test("Browser PDF text export uses a standard fallback for symbols missing from the source font map", async () => {
  const source = await type0Fixture("Tj", "Arial", [["0001", "0041"]], ["0001"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const file = {
    name: "source.pdf",
    size: source.byteLength,
    arrayBuffer: async () => source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength),
  };
  const browserOutput = await processBrowserPdfTextEdits(file, [{
    pageIndex: run.pageIndex,
    operatorOrdinal: run.ordinal,
    runId: run.runId,
    originalText: run.text,
    originalTextHash: run.originalTextHash,
    replacementText: "A / B",
    mode: "native",
  }]);
  assert.match((await searchableText(await browserOutput.blob.arrayBuffer()))[0], /A \/ B/);
});

test("live PDF preview rebuilds all native edits and restores the source when edits are cleared", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const first = extracted.pages[0].runs.find((item) => item.text === "First occurrence");
  const duplicate = extracted.pages[0].runs.find((item) => item.text === "Duplicate");
  const edited = await createPdfTextPreview(source, [
    { pageIndex: first.pageIndex, operatorOrdinal: first.ordinal, replacementText: "Changed heading", mode: "native" },
    { pageIndex: duplicate.pageIndex, operatorOrdinal: duplicate.ordinal, replacementText: "Changed duplicate", mode: "native" },
  ]);
  const editedText = await extractPdfTextRuns(edited);
  assert.equal(editedText.pages[0].runs.some((item) => item.text === "Changed heading"), true);
  assert.equal(editedText.pages[0].runs.some((item) => item.text === "Changed duplicate"), true);
  const restored = await createPdfTextPreview(source, []);
  const restoredText = await extractPdfTextRuns(restored);
  assert.equal(restoredText.pages[0].runs.some((item) => item.text === "First occurrence"), true);
  assert.equal(restoredText.pages[0].runs.some((item) => item.text === "Duplicate"), true);
});

test("native text movement is applied to the selected operator in preview and export", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs.find((item) => item.text === "First occurrence");
  const edit = { pageIndex: run.pageIndex, operatorOrdinal: run.ordinal, runId: run.runId, originalText: run.text, originalTextHash: run.originalTextHash, replacementText: run.text, offsetX: 12, offsetY: -8 };
  const output = await applyPdfTextEdits(source, [edit]);
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedPageContent(outputDocument, outputDocument.getPages()[0]);
  assert.match(outputContent, /q 1 0 0 1 -8 12 cm/);
  assert.match((await searchableText(output.bytes))[0], /First occurrence/);

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  const previewDocument = await PDFDocument.load(preview);
  assert.match(decodedPageContent(previewDocument, previewDocument.getPages()[0]), /q 1 0 0 1 -8 12 cm/);
});

test("movement-only edits preserve the original PDF text operator in preview and export", async () => {
  // Both source glyph codes map to A. Re-encoding the displayed text would
  // select 0001 even though the source artwork uses 0002.
  const source = await type0Fixture("Tj", "LogoFont", [["0001", "0041"], ["0002", "0041"]], ["0002"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const edit = { pageIndex: 0, operatorOrdinal: run.ordinal, runId: run.runId, originalText: run.text, originalTextHash: run.originalTextHash, moveOnly: true, offsetX: 12, offsetY: -8 };

  const output = await applyPdfTextEdits(source, [edit]);
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedPageContent(outputDocument, outputDocument.getPages()[0]);
  assert.match(outputContent, /q 1 0 0 1 12 8 cm <0002> Tj Q/);
  assert.match((await searchableText(output.bytes))[0], /A/);

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  const previewDocument = await PDFDocument.load(preview);
  const previewContent = decodedPageContent(previewDocument, previewDocument.getPages()[0]);
  assert.match(previewContent, /q 1 0 0 1 12 8 cm <0002> Tj Q/);
});

test("native text size and rotation preserve the original operator in preview and export", async () => {
  const source = await type0Fixture("Tj", "LogoFont", [["0001", "0041"], ["0002", "0041"]], ["0002"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const edit = { pageIndex: 0, operatorOrdinal: run.ordinal, runId: run.runId, originalText: run.text, originalTextHash: run.originalTextHash, moveOnly: true, scale: 2, rotation: 90, originX: 40, originY: 180 };

  const output = await applyPdfTextEdits(source, [edit]);
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedPageContent(outputDocument, outputDocument.getPages()[0]);
  assert.match(outputContent, /q 0 -2 2 0 -320 260 cm <0002> Tj Q/);

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  const previewDocument = await PDFDocument.load(preview);
  const previewContent = decodedPageContent(previewDocument, previewDocument.getPages()[0]);
  assert.match(previewContent, /q 0 -2 2 0 -320 260 cm <0002> Tj Q/);
});

test("native text side scaling changes one axis in preview and export", async () => {
  const source = await type0Fixture("Tj", "LogoFont", [["0001", "0041"], ["0002", "0041"]], ["0002"]);
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  const edit = { pageIndex: 0, operatorOrdinal: run.ordinal, runId: run.runId, originalText: run.text, originalTextHash: run.originalTextHash, moveOnly: true, scale: 1, scaleX: 2, scaleY: 0.5, originX: 40, originY: 180 };

  const output = await applyPdfTextEdits(source, [edit]);
  const outputDocument = await PDFDocument.load(output.bytes);
  const outputContent = decodedPageContent(outputDocument, outputDocument.getPages()[0]);
  assert.match(outputContent, /q 2 0 0 0\.5 -40 90 cm <0002> Tj Q/);

  const preview = await createPdfTextPreview(source, [{ ...edit, mode: "native" }]);
  const previewDocument = await PDFDocument.load(preview);
  const previewContent = decodedPageContent(previewDocument, previewDocument.getPages()[0]);
  assert.match(previewContent, /q 2 0 0 0\.5 -40 90 cm <0002> Tj Q/);
});

test("live PDF preview removes native text when the replacement is empty", async () => {
  const source = await createFixture();
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs.find((item) => item.text === "First occurrence");
  const preview = await createPdfTextPreview(source, [{ pageIndex: run.pageIndex, operatorOrdinal: run.ordinal, replacementText: "", mode: "native" }]);
  const after = await extractPdfTextRuns(preview);
  assert.equal(after.pages[0].runs.some((item) => item.text === "First occurrence"), false);
  assert.equal(after.pages[0].runs[0].text, "");
});

test("live PDF preview uses the embedded ToUnicode map for Hindi replacements", async () => {
  const source = await type0Fixture("Tj", "Hindi", [["0001", "0915"], ["0002", "0916"]]);
  const extracted = await extractPdfTextRuns(source);
  assert.equal(extracted.pages[0].runs[0].text, "क");
  const preview = await createPdfTextPreview(source, [{ pageIndex: 0, operatorOrdinal: 0, replacementText: "ख", mode: "native" }]);
  const afterPreview = await searchableText(preview);
  assert.match(afterPreview[0], /ख/);
  assert.doesNotMatch(afterPreview[0], /क/);
  const run = extracted.pages[0].runs[0];
  const output = await applyPdfTextEdits(source, [{ pageIndex: 0, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "ख" }]);
  assert.deepEqual(output.warnings, []);
});

test("native extraction supports ReportLab WinAnsi bullet text", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([400, 220]);
  const context = document.context;
  const fontReference = context.register(context.obj({
    Type: PDFName.Font,
    Subtype: PDFName.of("Type1"),
    BaseFont: PDFName.of("Helvetica"),
    Encoding: PDFName.of("WinAnsiEncoding"),
  }));
  page.node.Resources().set(PDFName.Font, context.obj({ F1: fontReference }));
  page.node.set(PDFName.Contents, context.register(context.flateStream(Buffer.from("BT /F1 12 Tf 40 100 Td (\\177 Bullet text) Tj ET", "latin1"))));
  const source = await document.save({ useObjectStreams: false });
  const extracted = await extractPdfTextRuns(source);
  const run = extracted.pages[0].runs[0];
  assert.equal(run.text, "• Bullet text");
  assert.equal(run.editable, true);
  const output = await applyPdfTextEdits(source, [{ pageIndex: run.pageIndex, runId: run.runId, originalTextHash: run.originalTextHash, replacementText: "• Updated text" }]);
  assert.match((await searchableText(output.bytes))[0], /Updated text/);
});
