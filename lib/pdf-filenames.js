const GENERATED_PDF_EDIT_SUFFIX = /(?:_(?:ocr_)?text)?_edited$/i;

export function pdfEditBaseStem(filename, fallback = "document") {
  let stem = String(filename || "").trim().replace(/\.pdf$/i, "");
  while (stem && GENERATED_PDF_EDIT_SUFFIX.test(stem)) {
    stem = stem.replace(GENERATED_PDF_EDIT_SUFFIX, "").trim();
  }
  return stem || fallback;
}

export function defaultPdfEditFilename(filename, fallback = "document") {
  return `${pdfEditBaseStem(filename, fallback)}_edited.pdf`;
}
