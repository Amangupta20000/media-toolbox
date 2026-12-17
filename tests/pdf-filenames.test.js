import assert from "node:assert/strict";
import test from "node:test";

import { defaultPdfEditFilename, pdfEditBaseStem } from "../lib/pdf-filenames.js";

test("PDF edit names stay stable when an edited result is reopened", () => {
  assert.equal(pdfEditBaseStem("report.pdf"), "report");
  assert.equal(pdfEditBaseStem("report_edited.pdf"), "report");
  assert.equal(pdfEditBaseStem("report_edited_edited_edited.pdf"), "report");
  assert.equal(pdfEditBaseStem("report_text_edited.pdf"), "report");
  assert.equal(pdfEditBaseStem("report_ocr_text_edited_edited.pdf"), "report");
  assert.equal(defaultPdfEditFilename("report.pdf"), "report_edited.pdf");
  assert.equal(defaultPdfEditFilename("report_edited_edited.pdf"), "report_edited.pdf");
});

test("PDF edit name fallback remains useful for missing source names", () => {
  assert.equal(defaultPdfEditFilename("", "blank_pages"), "blank_pages_edited.pdf");
});
