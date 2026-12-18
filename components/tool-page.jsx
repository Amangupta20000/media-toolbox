"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Download, FileCheck2, Info, LoaderCircle, LockKeyhole, RotateCcw, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { AppShell } from "./app-shell.jsx";
import { AdsterraNativeBanner } from "./adsterra-native-banner.jsx";
import { FileDropzone, formatBytes } from "./file-dropzone.jsx";
import { clipboardImageFile, isSupportedImageFile } from "../lib/image-input.js";
import { takeHistoryEdit } from "./history-edit.js";
import { ProcessingMode } from "./processing-mode.jsx";
import { ResultDownloadNote } from "./result-download-note.jsx";
import { downloadFilename, downloadUrlWithFilename, filenameStem, ResultFilenameField } from "./result-filename.jsx";
import { ToolHistory, ToolViewTabs } from "./tool-history.jsx";
import { ToolFaqContent, ToolSeoContent } from "./tool-seo-content.jsx";
import { DismissibleMessage } from "./dismissible-message.jsx";
import { deleteProcessingJob, getProcessingJob, isProcessingLocationReady, preferredProcessingMode, processingCapabilities, probeProcessingLocations, uploadWithProgress } from "./processing-client.js";
import { BROWSER_IMAGE_MAX_BYTES, BROWSER_PDF_MAX_BYTES, browserSupportsFormat, processBrowserImage, processBrowserPdfCompression } from "./browser-processing.js";
import { ProcessingOptionsPanel } from "./processing-options.jsx";
import { PdfResultPreview } from "./pdf-result-preview.jsx";
import { pushAnalyticsEvent } from "../lib/analytics.js";

const imageFormats = [
  ["original", "Original", "Keep encoded format"],
  ["jpeg", "JPG", "Small, shareable files"],
  ["png", "PNG", "Graphics & transparency"],
  ["heic", "HEIC", "Efficient photo storage"],
  ["tiff", "TIFF", "Editing & archival"],
  ["gif", "GIF", "Legacy compatibility"],
  ["bmp", "BMP", "Legacy software"],
];

const imageAccept = ".jpg,.jpeg,.png,.heic,.heif,.tif,.tiff,.gif,.bmp";
const maxImageFiles = 5;
const LOCAL_IMAGE_MAX_BYTES = 25 * 1024 * 1024;

// Design 2 is intentionally scoped to the non-PDF media tool wrapper. The
// shared stylesheet and shell are owned by the wider application, so this
// component keeps the visual migration local to the approved tool family.
export function NonPdfDesign2Styles() {
  return <style jsx global>{`
    .app-shell:has(.design2-tool-page) {
      color: #f4f0e7 !important;
      background: #101513 !important;
    }
    .app-shell:has(.design2-tool-page) .content-wrap { background: transparent !important; }
    .design2-tool-page {
      --tool2-ink: #f4f0e7;
      --tool2-muted: #c5c5b9;
      --tool2-subtle: #9fa79d;
      --tool2-mint: #9ed6bd;
      --tool2-lime: #efff59;
      --tool2-gold: #d3b071;
      --tool2-surface: rgba(38, 43, 40, .92);
      --tool2-surface-deep: rgba(16, 21, 19, .88);
      --tool2-line: rgba(211, 176, 113, .38);
      --tool2-line-soft: rgba(241, 239, 224, .18);
      color: var(--tool2-ink);
      font-family: var(--home-font-sans, "DM Sans", ui-sans-serif, system-ui, sans-serif);
    }

    .design2-tool-page a,
    .design2-tool-page button,
    .design2-tool-page input,
    .design2-tool-page select,
    .design2-tool-page textarea { font-family: var(--home-font-sans, "DM Sans", ui-sans-serif, system-ui, sans-serif); }

    .design2-tool-page .page-heading {
      align-items: flex-start;
      gap: 22px;
      margin: 0 !important;
      padding: clamp(22px, 4vw, 42px);
      color: var(--tool2-ink);
      background: linear-gradient(116deg, rgba(43, 47, 39, .96), rgba(22, 27, 24, .94));
      border: 1px solid var(--tool2-line);
      border-radius: 26px;
      box-shadow: 0 20px 48px rgba(0, 0, 0, .16), inset 0 1px 0 rgba(255,255,255,.07);
    }
    .design2-tool-page .page-heading h1 {
      max-width: 860px;
      margin: 9px 0 14px;
      color: var(--tool2-ink);
      font-family: var(--home-font-display, "Instrument Serif", Georgia, serif);
      font-size: clamp(42px, 5.4vw, 76px);
      font-weight: 400;
      letter-spacing: -.055em;
      line-height: .95;
    }
    .design2-tool-page .page-heading p {
      max-width: 730px;
      margin: 0;
      color: var(--tool2-muted);
      font-size: clamp(14px, 1.4vw, 17px);
      line-height: 1.55;
    }
    .design2-tool-page .section-kicker,
    .design2-tool-page .card-index,
    .design2-tool-page .required-label,
    .design2-tool-page .optional-label,
    .design2-tool-page .tool-quick-start-note strong,
    .design2-tool-page .job-status-pill {
      font-family: var(--home-font-mono, "DM Mono", ui-monospace, monospace);
      letter-spacing: .13em;
      text-transform: uppercase;
    }
    .design2-tool-page .section-kicker { color: var(--tool2-mint); font-size: 11px; font-weight: 600; }
    .design2-tool-page .kicker-line { background: var(--tool2-mint); }
    .design2-tool-page .heading-note {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-top: 5px;
      padding: 9px 12px;
      color: var(--tool2-muted);
      background: rgba(16, 21, 19, .45);
      border: 1px solid var(--tool2-line-soft);
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
    }
    .design2-tool-page .heading-note svg { color: var(--tool2-mint); }

    .design2-tool-page .tool-view-tabs {
      display: inline-flex;
      align-self: flex-start;
      gap: 5px;
      margin: 0 !important;
      padding: 5px;
      overflow-x: auto;
      background:
        radial-gradient(ellipse 130% 180% at 50% 0%, rgba(183, 137, 62, .18) 0%, rgba(110, 80, 36, .08) 32%, transparent 72%),
        linear-gradient(145deg, rgba(16, 21, 19, .98), rgba(16, 21, 19, .96));
      border: 1px solid rgba(211, 176, 113, .55);
      border-radius: 999px;
      box-shadow: inset 0 0 0 1px rgba(244, 240, 231, .05), 0 8px 20px rgba(0, 0, 0, .2);
    }
    .design2-tool-page .tool-view-tabs button {
      min-width: 108px;
      min-height: 38px;
      padding: 0 17px;
      border: 1px solid transparent;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }

    .design2-tool-page .tool-quick-start,
    .design2-tool-page .capability-strip,
    .design2-tool-page .tool-card,
    .design2-tool-page .job-card,
    .design2-tool-page .tool-seo-content,
    .design2-tool-page .tool-faq-content {
      color: var(--tool2-ink);
      background: linear-gradient(122deg, var(--tool2-surface), rgba(28, 33, 30, .91));
      border: 1px solid var(--tool2-line);
      box-shadow: 0 15px 36px rgba(0, 0, 0, .13), inset 0 1px 0 rgba(255,255,255,.045);
    }
    .design2-tool-page .tool-quick-start,
    .design2-tool-page .tool-seo-content,
    .design2-tool-page .tool-faq-content { border-radius: 24px; }
    .design2-tool-page .tool-card,
    .design2-tool-page .job-card { border-radius: 22px; }
    .design2-tool-page .tool-quick-start { gap: 15px; margin: 0 !important; padding: 20px 22px; }
    .design2-tool-page .tool-quick-start-heading strong { color: var(--tool2-ink); font-size: 20px; }
    .design2-tool-page .tool-quick-start-intro { color: var(--tool2-muted); font-size: 13px; }
    .design2-tool-page .tool-quick-start-steps li { background: rgba(16, 21, 19, .48); border-color: var(--tool2-line-soft); border-radius: 14px; }
    .design2-tool-page .tool-quick-start-steps li > b { color: #1b241b; background: var(--tool2-lime); }
    .design2-tool-page .tool-quick-start-steps strong { color: var(--tool2-ink); font-size: 12px; }
    .design2-tool-page .tool-quick-start-steps small,
    .design2-tool-page .tool-quick-start-note { color: var(--tool2-muted); font-size: 11px; }
    .design2-tool-page .tool-quick-start-note svg { color: var(--tool2-mint); }
    .design2-tool-page .tool-quick-start-note strong { color: var(--tool2-gold); }
    .design2-tool-page .capability-strip { min-height: 48px; height: auto; margin: 0 !important; padding: 11px 15px; color: var(--tool2-muted); background: rgba(17, 22, 20, .8); border-radius: 14px; font-size: 11px; }
    .design2-tool-page .capability-dot { background: var(--tool2-gold); box-shadow: 0 0 0 4px rgba(211,176,113,.12); }
    .design2-tool-page .capability-dot.ready { background: var(--tool2-mint); box-shadow: 0 0 0 4px rgba(158,213,193,.13); }

    .design2-tool-page .workspace-grid { gap: 16px; }
    .design2-tool-page .tool-card { padding: clamp(18px, 2.2vw, 28px); }
    .design2-tool-page .card-heading { color: var(--tool2-ink); }
    .design2-tool-page .card-heading h2,
    .design2-tool-page .action-copy h2,
    .design2-tool-page .job-card h2 { color: var(--tool2-ink); }
    .design2-tool-page .card-index { color: var(--tool2-gold); }
    .design2-tool-page .required-label,
    .design2-tool-page .optional-label { color: var(--tool2-gold); background: rgba(211,176,113,.13); border-color: rgba(211,176,113,.3); }
    .design2-tool-page .card-description,
    .design2-tool-page .action-copy p,
    .design2-tool-page .info-note,
    .design2-tool-page .limit-row,
    .design2-tool-page .info-note svg { color: var(--tool2-mint); }
    .design2-tool-page .limit-row { border-color: var(--tool2-line-soft); }
    .design2-tool-page .limit-row strong { color: var(--tool2-gold); }
    .design2-tool-page .action-icon { color: #1b241b; background: var(--tool2-lime); }

    .design2-tool-page .dropzone {
      min-height: 215px;
      color: var(--tool2-muted);
      background: rgba(16, 21, 19, .58);
      border: 1px dashed rgba(158, 213, 193, .56);
      border-radius: 18px;
      transition: border-color .18s ease, background .18s ease, box-shadow .18s ease, transform .18s ease;
    }
    .design2-tool-page .dropzone:hover,
    .design2-tool-page .dropzone.dragging,
    .design2-tool-page .dropzone.paste-ready { background: rgba(211,176,113,.1); border-color: var(--tool2-lime); box-shadow: inset 0 0 0 3px rgba(239,255,89,.1), 0 0 0 1px rgba(239,255,89,.14); transform: translateY(-1px); }
    .design2-tool-page .upload-symbol { color: var(--tool2-mint); background: rgba(158,213,193,.13); border-color: rgba(158,213,193,.12); border-radius: 16px; }
    .design2-tool-page .dropzone-empty strong { color: var(--tool2-ink); font-size: 15px; }
    .design2-tool-page .dropzone-empty span { color: var(--tool2-muted); font-size: 12px; }
    .design2-tool-page .browse-chip { color: #1b241b !important; background: var(--tool2-lime); border-radius: 999px; font-size: 11px !important; transition: background .18s ease, transform .18s ease; }
    .design2-tool-page .dropzone:hover .browse-chip { background: #f8ff9d; transform: translateY(-1px); }
    .design2-tool-page .selected-file { color: var(--tool2-ink); background: rgba(158,213,193,.1); border-color: rgba(158,213,193,.4); border-radius: 13px; }
    .design2-tool-page .file-symbol { color: var(--tool2-mint); background: rgba(158,213,193,.13); }
    .design2-tool-page .selected-file-copy strong { color: var(--tool2-ink); }
    .design2-tool-page .selected-file-copy span,
    .design2-tool-page .dropzone-add-more { color: var(--tool2-subtle); }
    .design2-tool-page .clear-file { color: var(--tool2-gold); background: rgba(211,176,113,.1); border-color: rgba(211,176,113,.35); }
    .design2-tool-page .clear-file:hover { color: #1b241b; background: var(--tool2-lime); border-color: var(--tool2-lime); }

    /* The SVG source card is a gold-accented Design 2 control. Keep the
       upload affordance from inheriting the old mint/blue dropzone treatment. */
    .design2-tool-page .svg-source-card .dropzone { border-color: rgba(211,176,113,.62); }
    .design2-tool-page .svg-source-card .dropzone:hover,
    .design2-tool-page .svg-source-card .dropzone.dragging,
    .design2-tool-page .svg-source-card .dropzone.paste-ready { border-color: var(--tool2-lime); }
    .design2-tool-page .svg-source-card .upload-symbol,
    .design2-tool-page .svg-source-card .file-symbol {
      color: var(--tool2-gold);
      background: rgba(211,176,113,.14);
      border-color: rgba(211,176,113,.22);
    }
    .design2-tool-page .svg-source-card .selected-file { border-color: rgba(211,176,113,.42); background: rgba(211,176,113,.08); }

    .design2-tool-page .format-option,
    .design2-tool-page .method-option,
    .design2-tool-page .input-mode-toggle button {
      color: var(--tool2-muted);
      background: rgba(16, 21, 19, .52);
      border-color: var(--tool2-line-soft);
      border-radius: 13px;
      transition: color .18s ease, background .18s ease, border-color .18s ease, transform .18s ease, box-shadow .18s ease;
    }
    .design2-tool-page .format-option:hover:not(:disabled),
    .design2-tool-page .method-option:hover:not(:disabled),
    .design2-tool-page .input-mode-toggle button:hover:not(:disabled) { color: var(--tool2-ink); background: rgba(211,176,113,.11); border-color: var(--tool2-gold); transform: translateY(-2px); }
    .design2-tool-page .format-option.selected,
    .design2-tool-page .method-option.selected,
    .design2-tool-page .input-mode-toggle button.selected { color: #1b241b; background: var(--tool2-lime); border-color: var(--tool2-lime); box-shadow: 0 0 0 2px rgba(239,255,89,.12); }
    .design2-tool-page .format-option strong,
    .design2-tool-page .method-option strong { color: inherit; }
    .design2-tool-page .format-option small,
    .design2-tool-page .method-option small { color: var(--tool2-subtle); }
    .design2-tool-page .format-option.selected small,
    .design2-tool-page .method-option.selected small { color: #394331; }
    .design2-tool-page .format-radio { background: rgba(211,176,113,.7); }
    .design2-tool-page .format-option.selected .format-radio { background: #1b241b; }

    /* SVG output choices need their own responsive grid. The legacy dark-theme
       rules target .format-option directly, so keep these controls explicitly
       inside the Design 2 palette and prevent the scale choices from collapsing
       into a single, clipped column on narrow screens. */
    .design2-tool-page .svg-scale-grid,
    .design2-tool-page .svg-background-options {
      display: grid;
      gap: 10px;
      width: 100%;
      min-width: 0;
    }
    .design2-tool-page .svg-scale-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); margin-bottom: 20px; }
    .design2-tool-page .svg-background-options { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-bottom: 14px; }
    .design2-tool-page .svg-scale-grid .format-option,
    .design2-tool-page .svg-background-options .format-option {
      min-width: 0;
      min-height: 78px;
      padding: 13px 14px 12px;
      overflow: hidden;
      color: var(--tool2-muted) !important;
      background: rgba(16, 21, 19, .72) !important;
      border: 1px solid var(--tool2-line-soft) !important;
      border-radius: 16px;
    }
    .design2-tool-page .svg-scale-grid .format-option:hover:not(:disabled),
    .design2-tool-page .svg-background-options .format-option:hover:not(:disabled) {
      color: var(--tool2-ink) !important;
      background: rgba(211, 176, 113, .14) !important;
      border-color: var(--tool2-gold) !important;
    }
    .design2-tool-page .svg-scale-grid .format-option.selected,
    .design2-tool-page .svg-background-options .format-option.selected {
      color: #1b241b !important;
      background: var(--tool2-lime) !important;
      border-color: var(--tool2-lime) !important;
      box-shadow: 0 0 0 2px rgba(239, 255, 89, .12);
    }
    .design2-tool-page .svg-scale-grid .format-option strong,
    .design2-tool-page .svg-background-options .format-option strong {
      max-width: 100%;
      padding-right: 14px;
      color: inherit !important;
      font-size: 13px;
      line-height: 1.15;
    }
    .design2-tool-page .svg-scale-grid .format-option small,
    .design2-tool-page .svg-background-options .format-option small {
      max-width: 100%;
      color: var(--tool2-subtle) !important;
      font-size: 10px;
      line-height: 1.35;
      white-space: normal;
    }
    .design2-tool-page .svg-scale-grid .format-option.selected small,
    .design2-tool-page .svg-background-options .format-option.selected small { color: #394331 !important; }
    .design2-tool-page .svg-scale-grid .format-option .format-radio,
    .design2-tool-page .svg-background-options .format-option .format-radio {
      background: rgba(211, 176, 113, .78) !important;
      box-shadow: none;
    }
    .design2-tool-page .svg-scale-grid .format-option.selected .format-radio,
    .design2-tool-page .svg-background-options .format-option.selected .format-radio {
      background: #1b241b !important;
      box-shadow: 0 0 0 3px rgba(27, 36, 27, .16);
    }
    .design2-tool-page .svg-background-options .format-option > svg { color: var(--tool2-mint) !important; }
    .design2-tool-page .svg-background-options .format-option.selected > svg { color: #1b241b !important; }
    .design2-tool-page .svg-scale-grid .format-option.unavailable { opacity: .52; }
    .design2-tool-page .svg-gradient-swatch { background: linear-gradient(135deg, var(--tool2-mint), var(--tool2-gold)); }

    .design2-tool-page .field-label { color: var(--tool2-muted); font-size: 11px; }
    .design2-tool-page .field-label span { color: var(--tool2-subtle); }
    .design2-tool-page .select-input,
    .design2-tool-page .url-input,
    .design2-tool-page .input-with-suffix,
    .design2-tool-page .svg-code-input { color: var(--tool2-ink); background: rgba(16,21,19,.72); border-color: var(--tool2-line-soft); }
    .design2-tool-page .select-input:focus,
    .design2-tool-page .url-input:focus,
    .design2-tool-page .input-with-suffix:focus-within,
    .design2-tool-page .svg-code-input:focus { border-color: var(--tool2-mint); box-shadow: 0 0 0 3px rgba(158,213,193,.14); }
    .design2-tool-page .input-with-suffix input { color: var(--tool2-ink); background: transparent; }
    .design2-tool-page .input-with-suffix > span { color: var(--tool2-subtle); }
    .design2-tool-page .pdf-quality-range,
    .design2-tool-page .svg-range-control input { accent-color: var(--tool2-lime); }
    .design2-tool-page .svg-code-input::placeholder,
    .design2-tool-page .url-input::placeholder { color: #78827a; }
    .design2-tool-page .svg-code-divider,
    .design2-tool-page .text-button { color: var(--tool2-muted); }
    .design2-tool-page .text-button:hover { color: var(--tool2-lime); }
    .design2-tool-page .svg-preview-card,
    .design2-tool-page .result-image-preview,
    .design2-tool-page .result-video-preview,
    .design2-tool-page .result-audio-preview,
    .design2-tool-page .result-pdf-preview,
    .design2-tool-page .result-archive-note,
    .design2-tool-page .result-summary > div,
    .design2-tool-page .svg-custom-size,
    .design2-tool-page .svg-background-controls,
    .design2-tool-page .svg-aspect-toggle { color: var(--tool2-muted); background: rgba(16,21,19,.5); border-color: var(--tool2-line-soft); }
    .design2-tool-page .svg-preview-frame,
    .design2-tool-page .result-preview-frame { background: repeating-conic-gradient(rgba(158,213,193,.12) 0 25%, rgba(16,21,19,.55) 0 50%) 50% / 16px 16px; border-color: var(--tool2-line-soft); }
    .design2-tool-page .svg-color-picker,
    .design2-tool-page .svg-range-control,
    .design2-tool-page .svg-range-control output { color: var(--tool2-muted); }
    .design2-tool-page .svg-color-picker code,
    .design2-tool-page .svg-aspect-toggle strong { color: var(--tool2-ink); }
    .design2-tool-page .svg-output-note,
    .design2-tool-page .result-download-note { color: var(--tool2-muted); background: rgba(158,213,193,.1); border-color: rgba(158,213,193,.32); }
    .design2-tool-page .svg-output-note svg,
    .design2-tool-page .result-download-note-copy svg { color: var(--tool2-mint); }

    .design2-tool-page .primary-button,
    .design2-tool-page .secondary-button {
      min-height: 44px;
      border-radius: 999px;
      font-size: 12px;
      transition: color .18s ease, background .18s ease, border-color .18s ease, transform .18s ease, box-shadow .18s ease;
    }
    .design2-tool-page .primary-button { color: #1b241b; background: var(--tool2-lime); border-color: var(--tool2-lime); box-shadow: 0 10px 20px rgba(239,255,89,.12); }
    .design2-tool-page .primary-button:hover:not(:disabled) { color: #1b241b; background: #f8ff9d; border-color: #f8ff9d; transform: translateY(-2px); box-shadow: 0 13px 26px rgba(239,255,89,.18); }
    .design2-tool-page .secondary-button { color: var(--tool2-ink); background: transparent; border-color: var(--tool2-line-soft); }
    .design2-tool-page .secondary-button:hover:not(:disabled) { color: #1b241b; background: var(--tool2-lime); border-color: var(--tool2-lime); transform: translateY(-2px); }
    .design2-tool-page .primary-button:disabled,
    .design2-tool-page .secondary-button:disabled { color: #7d857d; background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.12); box-shadow: none; }
    .design2-tool-page .error-banner { color: #ffd6c6; background: rgba(118,44,35,.28); border-color: rgba(232,144,113,.5); }
    .design2-tool-page .trust-row { margin: 4px 0 5px; color: var(--tool2-muted); font-size: 11px; }
    .design2-tool-page .trust-row svg { color: var(--tool2-mint); }
    /* Export/result states use the same content grid as the processing and
       capability widgets. The legacy max-width made completed image results
       look like a narrower, separate surface on wide screens. */
    .design2-tool-page .job-card { width: 100%; max-width: none; box-sizing: border-box; padding: clamp(24px, 4vw, 44px); }
    .design2-tool-page .job-status-pill { color: #1b241b; background: var(--tool2-lime); }
    .design2-tool-page .job-id,
    .design2-tool-page .job-message,
    .design2-tool-page .conversion-progress-meta { color: var(--tool2-muted); }
    .design2-tool-page .job-icon { color: var(--tool2-mint); background: rgba(158,213,193,.12); }
    .design2-tool-page .batch-job-list { gap: 10px; }
    .design2-tool-page .batch-job-row {
      color: var(--tool2-ink);
      background: rgba(16, 21, 19, .72);
      border-color: var(--tool2-line-soft);
      border-radius: 15px;
      box-shadow: inset 0 1px 0 rgba(255,255,255,.03);
    }
    .design2-tool-page .batch-job-row.complete { background: rgba(158,213,193,.09); border-color: rgba(158,213,193,.35); }
    .design2-tool-page .batch-job-row.failed { color: #ffd6c6; background: rgba(118,44,35,.22); border-color: rgba(232,144,113,.45); }
    .design2-tool-page .batch-job-row-status { color: var(--tool2-mint); }
    .design2-tool-page .batch-job-row.failed .batch-job-row-status { color: #e89071; }
    .design2-tool-page .batch-job-row-status span { color: var(--tool2-gold); }
    .design2-tool-page .batch-job-row-copy strong { color: var(--tool2-ink); }
    .design2-tool-page .batch-job-row-copy span { color: var(--tool2-subtle); }
    .design2-tool-page .batch-job-row.failed .batch-job-row-copy span { color: #f0b09b; }
    .design2-tool-page .result-filename-field > span { color: var(--tool2-gold); }
    .design2-tool-page .result-filename-field small { color: var(--tool2-subtle); }
    .design2-tool-page .result-filename-input-wrap input {
      color: var(--tool2-ink);
      background: rgba(16, 21, 19, .72);
      border-color: var(--tool2-line-soft);
    }
    .design2-tool-page .result-filename-input-wrap input:focus { border-color: var(--tool2-mint); box-shadow: 0 0 0 3px rgba(158,213,193,.14); }
    .design2-tool-page .result-filename-input-wrap strong { color: var(--tool2-subtle); background: rgba(158,213,193,.1); border-color: var(--tool2-line-soft); }
    .design2-tool-page .progress-track,
    .design2-tool-page .conversion-progress-track { background: rgba(255,255,255,.1); }
    .design2-tool-page .progress-track span,
    .design2-tool-page .conversion-progress-track span { background: linear-gradient(90deg, var(--tool2-gold), var(--tool2-mint)); }
    .design2-tool-page .job-log-panel { background: rgba(16,21,19,.7); border-color: var(--tool2-line-soft); }
    .design2-tool-page .job-log-heading { color: var(--tool2-gold); background: rgba(211,176,113,.1); border-color: var(--tool2-line-soft); }
    .design2-tool-page .job-log-heading > span:first-child,
    .design2-tool-page .job-log-entry { color: var(--tool2-muted); }
    .design2-tool-page .job-log-entry time { color: var(--tool2-mint); }
    .design2-tool-page .job-log-empty { color: var(--tool2-subtle); }
    .design2-tool-page .tool-seo-content,
    .design2-tool-page .tool-faq-content { width: 100%; max-width: 100%; padding: clamp(22px, 3vw, 34px); }
    .design2-tool-page .tool-seo-content h2,
    .design2-tool-page .tool-faq-content h2,
    .design2-tool-page .tool-faq-content h3 { color: var(--tool2-ink); }
    .design2-tool-page .tool-seo-content p,
    .design2-tool-page .tool-seo-content li,
    .design2-tool-page .tool-faq-content p,
    .design2-tool-page .tool-faq-content summary { color: var(--tool2-muted); }
    .design2-tool-page .tool-seo-content a,
    .design2-tool-page .tool-faq-content a { color: var(--tool2-mint); }
    .design2-tool-page .tool-seo-content a:hover,
    .design2-tool-page .tool-faq-content a:hover { color: var(--tool2-lime); }

    /* Shared Design 2 guide system. The SEO guide is one component used by
       every media tool, so all of its widgets stay on the same editorial
       surface instead of falling back to the legacy blue cards. */
    .design2-tool-page .design2-guide-content {
      position: relative;
      isolation: isolate;
      overflow: hidden;
      background: transparent !important;
      background-image: none !important;
      border-color: rgba(211,176,113,.42) !important;
      box-shadow: 0 20px 48px rgba(0,0,0,.2), inset 0 1px 0 rgba(244,240,231,.08) !important;
    }
    .design2-tool-page .design2-guide-content::before {
      display: none !important;
      background: none !important;
    }
    .design2-tool-page .design2-guide-content > * { position: relative; z-index: 1; }
    .design2-tool-page .design2-guide-content .tool-seo-intro {
      max-width: 900px;
      margin: 0 0 26px;
      padding-bottom: 22px;
      border-bottom: 1px solid var(--tool2-line-soft);
    }
    .design2-tool-page .design2-guide-content .tool-seo-intro .section-kicker,
    .design2-tool-page .design2-guide-content .tool-seo-guide-widget .section-kicker {
      color: var(--tool2-gold) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-intro .kicker-line,
    .design2-tool-page .design2-guide-content .tool-seo-guide-widget .kicker-line {
      background: var(--tool2-gold) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-intro h2,
    .design2-tool-page .design2-guide-content .tool-seo-panel h2,
    .design2-tool-page .design2-guide-content .tool-seo-context-card h2,
    .design2-tool-page .design2-guide-content .tool-seo-worked-example h2,
    .design2-tool-page .design2-guide-content .tool-seo-comparison h2,
    .design2-tool-page .design2-guide-content .tool-seo-related h2,
    .design2-tool-page .design2-guide-content .tool-seo-faq > h2 {
      color: transparent !important;
      background: linear-gradient(105deg, var(--tool2-ink) 8%, var(--tool2-gold) 95%);
      -webkit-background-clip: text;
      background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .design2-tool-page .design2-guide-content .tool-seo-intro h2 {
      margin: 9px 0 10px;
      font-family: var(--home-font-display, "Instrument Serif", Georgia, serif);
      font-size: clamp(30px, 4vw, 48px);
      font-weight: 400;
      letter-spacing: -.045em;
      line-height: 1;
    }
    .design2-tool-page .design2-guide-content .tool-seo-intro p,
    .design2-tool-page .design2-guide-content .tool-seo-panel-description,
    .design2-tool-page .design2-guide-content .tool-seo-context-card p,
    .design2-tool-page .design2-guide-content .tool-seo-worked-example p,
    .design2-tool-page .design2-guide-content .tool-seo-example-details > div,
    .design2-tool-page .design2-guide-content .tool-seo-panel ol,
    .design2-tool-page .design2-guide-content .tool-seo-panel ul,
    .design2-tool-page .design2-guide-content .tool-seo-faq-answer {
      color: var(--tool2-muted) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-intro p { font-size: 14px; line-height: 1.7; }
    .design2-tool-page .design2-guide-content .tool-seo-byline,
    .design2-tool-page .design2-guide-content .tool-seo-byline strong { color: var(--tool2-subtle) !important; }
    .design2-tool-page .design2-guide-content .tool-seo-byline strong { color: var(--tool2-gold) !important; }
    .design2-tool-page .design2-guide-content .tool-seo-guide-widget { margin: 0 0 14px; }
    .design2-tool-page .design2-guide-content .tool-seo-guide-widget > :last-child { margin-bottom: 0; }
    .design2-tool-page .design2-guide-content .tool-seo-grid,
    .design2-tool-page .design2-guide-content .tool-seo-context,
    .design2-tool-page .design2-guide-content .tool-seo-worked-example,
    .design2-tool-page .design2-guide-content .tool-seo-comparison,
    .design2-tool-page .design2-guide-content .tool-seo-related { margin-bottom: 0; }
    .design2-tool-page .design2-guide-content .tool-seo-panel,
    .design2-tool-page .design2-guide-content .tool-seo-context-card,
    .design2-tool-page .design2-guide-content .tool-seo-worked-example,
    .design2-tool-page .design2-guide-content .tool-seo-comparison,
    .design2-tool-page .design2-guide-content .tool-seo-related,
    .design2-tool-page .design2-guide-content .tool-seo-faq {
      color: var(--tool2-ink);
      background: rgba(255,255,255,.035) !important;
      border-color: rgba(211,176,113,.28) !important;
      box-shadow: none !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-panel,
    .design2-tool-page .design2-guide-content .tool-seo-context-card,
    .design2-tool-page .design2-guide-content .tool-seo-worked-example,
    .design2-tool-page .design2-guide-content .tool-seo-comparison,
    .design2-tool-page .design2-guide-content .tool-seo-related,
    .design2-tool-page .design2-guide-content .tool-seo-faq { border-radius: 18px; }
    .design2-tool-page .design2-guide-content .tool-seo-context-card,
    .design2-tool-page .design2-guide-content .tool-seo-worked-example {
      background: linear-gradient(125deg, rgba(158,213,193,.08), rgba(211,176,113,.08)) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-example-details > div {
      background: rgba(16,21,19,.54) !important;
      border-color: var(--tool2-line-soft) !important;
      border-radius: 13px;
    }
    .design2-tool-page .design2-guide-content .tool-seo-example-details strong { color: var(--tool2-gold); }
    .design2-tool-page .design2-guide-content .tool-seo-panel li::marker,
    .design2-tool-page .design2-guide-content .tool-seo-example-details li::marker,
    .design2-tool-page .design2-guide-content .tool-seo-comparison-table li::marker { color: var(--tool2-gold) !important; }
    .design2-tool-page .design2-guide-content .tool-seo-trust li::marker { content: "✓  "; }
    .design2-tool-page .design2-guide-content .tool-seo-comparison table,
    .design2-tool-page .design2-guide-content .tool-seo-comparison-table {
      color: var(--tool2-muted) !important;
      background: rgba(16,21,19,.68) !important;
      border-color: var(--tool2-line-soft) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-comparison th,
    .design2-tool-page .design2-guide-content .tool-seo-comparison td,
    .design2-tool-page .design2-guide-content .tool-seo-comparison-table th,
    .design2-tool-page .design2-guide-content .tool-seo-comparison-table td {
      color: var(--tool2-muted) !important;
      border-color: var(--tool2-line-soft) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-comparison thead th,
    .design2-tool-page .design2-guide-content .tool-seo-comparison-table thead th {
      color: var(--tool2-ink) !important;
      background: rgba(211,176,113,.12) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-comparison tbody th,
    .design2-tool-page .design2-guide-content .tool-seo-comparison-table tbody th {
      color: var(--tool2-ink) !important;
      background: rgba(255,255,255,.025) !important;
    }
    .design2-tool-page .design2-guide-content .tool-seo-comparison-table-wrap,
    .design2-tool-page .design2-guide-content .tool-seo-comparison-scroll {
      overflow-x: auto;
      border: 1px solid var(--tool2-line-soft) !important;
      border-radius: 13px;
      background: rgba(16,21,19,.42);
    }
    .design2-tool-page .design2-guide-content .tool-seo-related-grid { gap: 12px; }
    .design2-tool-page .design2-guide-content .tool-seo-related-link {
      color: var(--tool2-ink) !important;
      background: rgba(16,21,19,.54) !important;
      border-color: var(--tool2-line-soft) !important;
      border-radius: 14px;
      transition: color .18s ease, background .18s ease, border-color .18s ease, transform .18s ease;
    }
    .design2-tool-page .design2-guide-content .tool-seo-related-link:hover,
    .design2-tool-page .design2-guide-content .tool-seo-related-link:focus-visible {
      color: var(--tool2-lime) !important;
      background: rgba(239,255,89,.08) !important;
      border-color: rgba(239,255,89,.48) !important;
      transform: translateY(-2px);
    }
    .design2-tool-page .design2-guide-content .tool-seo-related-link small { color: var(--tool2-subtle) !important; }
    .design2-tool-page .design2-guide-content .tool-seo-related-link > span:last-child { color: var(--tool2-gold) !important; }
    .design2-tool-page .design2-guide-content .tool-seo-faq { padding: 23px 25px; }
    .design2-tool-page .design2-guide-content .tool-seo-faq-item { border-color: var(--tool2-line-soft); }
    .design2-tool-page .design2-guide-content .tool-seo-faq-question { color: var(--tool2-ink) !important; }
    .design2-tool-page .design2-guide-content .tool-seo-faq-question:hover,
    .design2-tool-page .design2-guide-content .tool-seo-faq-question:focus-visible { color: var(--tool2-lime) !important; }
    .design2-tool-page .design2-guide-content .tool-seo-faq-question svg { color: var(--tool2-gold) !important; }
    .design2-tool-page .design2-guide-content .adsterra-standard-ad,
    .design2-tool-page .design2-guide-content .adsterra-native-ad {
      color: var(--tool2-subtle);
      background: rgba(16,21,19,.68);
      border-color: rgba(211,176,113,.32);
      border-radius: 18px;
      box-shadow: inset 0 1px 0 rgba(244,240,231,.04);
    }
    .design2-tool-page .design2-guide-content .adsterra-standard-ad-label,
    .design2-tool-page .design2-guide-content .adsterra-native-ad-label { color: var(--tool2-gold); }

    @media (max-width: 780px) {
      .design2-tool-page .page-heading { padding: 22px 20px; border-radius: 21px; }
      .design2-tool-page .page-heading h1 { font-size: clamp(40px, 11vw, 58px); }
      .design2-tool-page .heading-note { align-self: flex-start; }
      .design2-tool-page .tool-quick-start { padding: 18px; }
      .design2-tool-page .tool-quick-start-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .design2-tool-page .capability-strip { align-items: flex-start; flex-direction: column; gap: 4px; }
      .design2-tool-page .capability-strip > span,
      .design2-tool-page .capability-main { overflow: visible; white-space: normal; }
      .design2-tool-page .tool-card { padding: 20px; border-radius: 20px; }
      .design2-tool-page .action-card { align-items: stretch; flex-direction: column; gap: 16px; }
      .design2-tool-page .action-card .primary-button { width: 100%; }
      .design2-tool-page .trust-row { align-items: flex-start; flex-direction: column; gap: 9px; }
      .design2-tool-page .tool-seo-content,
      .design2-tool-page .tool-faq-content { padding: 20px; border-radius: 20px; }
      .design2-tool-page .design2-guide-content .tool-seo-intro { margin-bottom: 20px; padding-bottom: 18px; }
      .design2-tool-page .design2-guide-content .tool-seo-intro h2 { font-size: clamp(29px, 9vw, 42px); }
      .design2-tool-page .design2-guide-content .tool-seo-intro p { font-size: 13px; }
      .design2-tool-page .design2-guide-content .tool-seo-grid,
      .design2-tool-page .design2-guide-content .tool-seo-context,
      .design2-tool-page .design2-guide-content .tool-seo-worked-example { grid-template-columns: 1fr; }
      .design2-tool-page .svg-scale-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .design2-tool-page .svg-background-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .design2-tool-page .svg-scale-grid .format-option,
      .design2-tool-page .svg-background-options .format-option { min-height: 72px; padding: 12px; }
      .design2-tool-page .design2-guide-content .tool-seo-faq { padding: 19px 18px; }
    }
    @media (max-width: 520px) {
      .design2-tool-page .tool-view-tabs { align-self: stretch; }
      .design2-tool-page .tool-view-tabs button { min-width: max-content; padding-inline: 14px; }
      .design2-tool-page .tool-quick-start-steps { grid-template-columns: 1fr; }
      .design2-tool-page .format-grid,
      .design2-tool-page .svg-scale-grid,
      .design2-tool-page .svg-background-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .design2-tool-page .page-heading p { font-size: 14px; }
    }
  `}</style>;
}

const imageMethods = [
  ["auto", "Auto", "Use the best available worker path", "recommended"],
  ["imagemagick", "ImageMagick", "Portable Linux conversion + libheif", "linux"],
  ["sips", "macOS sips", "Local Mac fallback", "macOS"],
];

const pdfCompressionProfiles = [
  ["balanced", "Balanced", "Good size reduction for everyday sharing", "ebook"],
  ["small", "Smallest file", "More image compression for email and web", "screen"],
  ["quality", "Higher quality", "Preserve more image detail while optimizing", "prepress"],
  ["custom", "Custom", "Choose image quality and color settings", "custom"],
];

function compressionQualityLabel(value) {
  const quality = Number(value) || 0;
  if (quality < 40) return "Low";
  if (quality < 60) return "Medium";
  if (quality < 80) return "High";
  return "Very high";
}

const pdfTargetUnits = {
  kb: { label: "KB", multiplier: 1000, min: 10, maxLocal: 200000, maxBrowser: 10000, step: 1 },
  mb: { label: "MB", multiplier: 1000000, min: 0.01, maxLocal: 200, maxBrowser: 10, step: 0.01 },
};

function pdfTargetUnitDetails(unit) {
  return pdfTargetUnits[unit] || pdfTargetUnits.mb;
}

function pdfTargetDisplayValue(targetMb, unit) {
  if (targetMb === "") return "";
  if (unit === "kb") {
    const value = Number(targetMb) * 1000;
    return Number.isFinite(value) ? String(value) : "";
  }
  return String(targetMb);
}

function estimatePdfCompression(source, profile, customQuality, removeColor, customTargetMb) {
  if (!source?.size) return null;
  const targetMb = Number(customTargetMb);
  if (profile === "custom" && Number.isFinite(targetMb) && targetMb > 0) {
    const originalBytes = Number(source.size);
    const estimatedBytes = Math.max(1000, Math.round(targetMb * 1000 * 1000));
    return { originalBytes, estimatedBytes, reductionPercent: Math.max(0, Math.round((1 - estimatedBytes / originalBytes) * 100)), target: true };
  }
  // This is only the instant fallback while the sampled estimate is being
  // calculated. The ratios mirror the bundled worker's current visual pass,
  // rather than promising the much smaller output of a different service.
  let estimatedRatio = { balanced: 0.69, small: 0.46, quality: 0.80 }[profile] || 0.69;
  if (profile === "custom") {
    const quality = Math.max(25, Math.min(90, Number(customQuality) || 72));
    estimatedRatio = 0.28 + ((quality - 25) / 65) * 0.50;
  }
  if (profile === "custom" && removeColor) estimatedRatio *= 0.86;
  const originalBytes = Number(source.size);
  const estimatedBytes = Math.max(1000, Math.round(originalBytes * estimatedRatio));
  return { originalBytes, estimatedBytes, reductionPercent: Math.max(0, Math.round((1 - estimatedBytes / originalBytes) * 100)) };
}

let pdfEstimateLibraryPromise;

async function loadPdfEstimateLibrary() {
  if (!pdfEstimateLibraryPromise) {
    pdfEstimateLibraryPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((library) => {
      if (library.GlobalWorkerOptions) library.GlobalWorkerOptions.workerSrc = "/api/pdf/worker";
      return library;
    });
  }
  return pdfEstimateLibraryPromise;
}

function estimateCompressionSettings(profile, customQuality) {
  if (profile === "small") return { quality: 58, maxImageDimension: 1600, rasterDpi: 72 };
  if (profile === "quality") return { quality: 84, maxImageDimension: 3000, rasterDpi: 120 };
  if (profile === "custom") {
    const quality = Math.max(25, Math.min(90, Number(customQuality) || 72));
    const qualityProgress = (quality - 25) / 65;
    return { quality, maxImageDimension: Math.round(1200 + qualityProgress * 1800), rasterDpi: Math.round(72 + qualityProgress * 48) };
  }
  return { quality: 72, maxImageDimension: 2200, rasterDpi: 96 };
}

function pdfImageInfo(operatorList, OPS) {
  const imageOperations = new Set([
    "paintImageXObject",
    "paintInlineImageXObject",
    "paintImageXObjectRepeat",
    "paintInlineImageXObjectGroup",
    "paintImageMaskXObject",
    "paintImageMaskXObjectGroup",
    "paintImageMaskXObjectRepeat",
  ].map((name) => OPS?.[name]).filter((value) => Number.isFinite(value)));
  let count = 0;
  let totalPixels = 0;
  let largestPixels = 0;
  for (const [index, operation] of operatorList.fnArray.entries()) {
    if (!imageOperations.has(operation)) continue;
    const args = operatorList.argsArray[index] || [];
    const imageData = Array.isArray(args[0]) ? args[0][0] : args[0];
    const width = Number(args[1] || imageData?.width || 0);
    const height = Number(args[2] || imageData?.height || 0);
    const pixels = width > 0 && height > 0 ? width * height : 0;
    count += 1;
    totalPixels += pixels;
    largestPixels = Math.max(largestPixels, pixels);
  }
  return { count, totalPixels, largestPixels };
}

function isImageHeavyPdfPage(info, profile = "balanced") {
  return info.count > 0 && (profile === "small" || info.largestPixels >= 500_000 || info.totalPixels >= 1_000_000);
}

function jpegDataUrlBytes(dataUrl) {
  const base64 = String(dataUrl || "").split(",", 2)[1] || "";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(base64.length * 0.75) - padding);
}

async function samplePdfPageJpegBytes(page, settings, removeColor) {
  const scale = settings.rasterDpi / 72;
  const viewport = page.getViewport({ scale, rotation: page.rotate || 0 });
  const rendered = document.createElement("canvas");
  rendered.width = Math.max(1, Math.ceil(viewport.width));
  rendered.height = Math.max(1, Math.ceil(viewport.height));
  const context = rendered.getContext("2d", { alpha: false });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, rendered.width, rendered.height);
  await page.render({ canvasContext: context, viewport }).promise;
  const maxDimension = Math.max(rendered.width, rendered.height);
  const target = maxDimension <= settings.maxImageDimension ? rendered : document.createElement("canvas");
  if (target !== rendered) {
    const ratio = settings.maxImageDimension / maxDimension;
    target.width = Math.max(1, Math.round(rendered.width * ratio));
    target.height = Math.max(1, Math.round(rendered.height * ratio));
    const targetContext = target.getContext("2d", { alpha: false });
    targetContext.fillStyle = "#ffffff";
    targetContext.fillRect(0, 0, target.width, target.height);
    if (removeColor) targetContext.filter = "grayscale(1)";
    targetContext.drawImage(rendered, 0, 0, target.width, target.height);
  } else if (removeColor) {
    const grayscale = document.createElement("canvas");
    grayscale.width = rendered.width;
    grayscale.height = rendered.height;
    const grayscaleContext = grayscale.getContext("2d", { alpha: false });
    grayscaleContext.filter = "grayscale(1)";
    grayscaleContext.drawImage(rendered, 0, 0);
    rendered.width = grayscale.width;
    rendered.height = grayscale.height;
    rendered.getContext("2d", { alpha: false }).drawImage(grayscale, 0, 0);
  }
  const bytes = jpegDataUrlBytes(target.toDataURL("image/jpeg", Math.max(0.48, (settings.quality - 4) / 100)));
  rendered.width = 0;
  if (target !== rendered) target.width = 0;
  return bytes;
}

async function calculatePdfCompressionEstimate(source, profile, customQuality, removeColor, customTargetMb) {
  const fallback = estimatePdfCompression(source, profile, customQuality, removeColor, customTargetMb);
  if (fallback?.target) return fallback;
  const library = await loadPdfEstimateLibrary();
  const bytes = new Uint8Array(await source.arrayBuffer());
  const sourceByteLength = bytes.byteLength;
  const pdf = await library.getDocument({ data: bytes }).promise;
  try {
    const heavyPages = [];
    const pageCount = pdf.numPages;
    for (let index = 1; index <= pageCount; index += 1) {
      const page = await pdf.getPage(index);
      const info = pdfImageInfo(await page.getOperatorList(), library.OPS);
      if (profile === "small" || isImageHeavyPdfPage(info, profile)) heavyPages.push(index);
      page.cleanup?.();
    }
    if (!heavyPages.length) return { ...fallback, pageCount, heavyPages: 0, sampledPages: 0, sampled: false };
    const settings = estimateCompressionSettings(profile, customQuality);
    const sampleIndexes = [...new Set(Array.from({ length: 8 }, (_, index) => Math.round((index * (heavyPages.length - 1)) / 7)))]
      .map((index) => heavyPages[index])
      .filter(Boolean);
    const sampledBytes = [];
    for (const pageNumber of sampleIndexes) {
      const page = await pdf.getPage(pageNumber);
      sampledBytes.push(await samplePdfPageJpegBytes(page, settings, profile === "custom" && removeColor));
      page.cleanup?.();
    }
    const averagePageBytes = sampledBytes.reduce((total, value) => total + value, 0) / Math.max(1, sampledBytes.length);
    const heavyFraction = heavyPages.length / pageCount;
    const rasterizedBytes = averagePageBytes * heavyPages.length;
    const preservedBytes = sourceByteLength * (1 - heavyFraction) * 0.78;
    const pdfOverheadBytes = pageCount * 2800;
    const sampledEstimate = Math.max(1000, Math.round(rasterizedBytes + preservedBytes + pdfOverheadBytes));
    const structuralRatio = { balanced: 0.94, small: 0.90, quality: 0.97, custom: 0.92 }[profile] || 0.94;
    const estimatedBytes = Math.min(sampledEstimate, Math.round(sourceByteLength * structuralRatio));
    return {
      originalBytes: sourceByteLength,
      estimatedBytes,
      reductionPercent: Math.max(0, Math.round((1 - estimatedBytes / sourceByteLength) * 100)),
      pageCount,
      heavyPages: heavyPages.length,
      sampledPages: sampledBytes.length,
      sampled: true,
    };
  } finally {
    await pdf.cleanup?.();
    await pdf.destroy?.();
  }
}

export function ToolPage({ tool }) {
  const isImage = tool === "image-converter";
  const isPdfCompressor = tool === "pdf-compressor";
  const isVideo = tool === "video-repair";
  const [source, setSource] = useState(null);
  const [imageFiles, setImageFiles] = useState([]);
  const [imageSettings, setImageSettings] = useState([]);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [sameConversion, setSameConversion] = useState(false);
  const [sameSize, setSameSize] = useState(false);
  const [reference, setReference] = useState(null);
  const [method, setMethod] = useState("auto");
  const [compressionProfile, setCompressionProfile] = useState("balanced");
  const [customQuality, setCustomQuality] = useState(72);
  const [removeColor, setRemoveColor] = useState(false);
  const [customTargetMb, setCustomTargetMb] = useState("");
  const [customTargetUnit, setCustomTargetUnit] = useState("mb");
  const [compressionEstimate, setCompressionEstimate] = useState({ status: "idle", data: null });
  const [uploadProgress, setUploadProgress] = useState(0);
  const [jobId, setJobId] = useState(null);
  const [jobMode, setJobMode] = useState("local");
  const [job, setJob] = useState(null);
  const [batchJobs, setBatchJobs] = useState(null);
  const [error, setError] = useState("");
  const [capabilities, setCapabilities] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewError, setPreviewError] = useState(false);
  const [locations, setLocations] = useState(null);
  const [processingMode, setProcessingMode] = useState("local");
  const [activeView, setActiveView] = useState("tool");
  const browserObjectUrlsRef = useRef(new Set());
  const browserRunRef = useRef(0);
  const trackedJobStatesRef = useRef(new Set());

  useEffect(() => {
    let active = true;
    probeProcessingLocations({ tool }).then((value) => {
      if (!active) return;
      setLocations(value);
      // An authorized local agent may have no browser session yet. `ready`
      // means the agent has confirmed this origin and uploadWithProgress can
      // create the short-lived session when the user submits the job. This
      // keeps the trial from starting during a passive health probe while
      // avoiding a dead-end where Local is never selectable in a new browser.
      const preferred = preferredProcessingMode(value);
      setProcessingMode(preferred);
      setCapabilities(processingCapabilities(value, preferred));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [tool]);

  useEffect(() => setCapabilities(processingCapabilities(locations, processingMode)), [locations, processingMode]);

  useEffect(() => {
    if (isImage && processingMode === "browser" && imageFiles.some((file) => file.size > BROWSER_IMAGE_MAX_BYTES)) {
      setError("Browser mode supports images up to 5 MB each. Remove larger images or use the Local agent.");
    }
  }, [isImage, processingMode, imageFiles]);

  useEffect(() => () => {
    for (const url of browserObjectUrlsRef.current) URL.revokeObjectURL(url);
    browserObjectUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    setPreviewError(false);
    const previewSource = isImage ? imageFiles[0] : null;
    if (!previewSource) {
      setPreviewUrl("");
      return undefined;
    }
    const objectUrl = URL.createObjectURL(previewSource);
    setPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [isImage, imageFiles]);

  useEffect(() => {
    if (!isPdfCompressor || !source) {
      setCompressionEstimate({ status: "idle", data: null });
      return undefined;
    }
    let active = true;
    const fallback = estimatePdfCompression(source, compressionProfile, customQuality, removeColor, customTargetMb);
    // Do not show the quick ratio while the PDF is being sampled. That value
    // can describe a different worker path than the page-aware estimate and
    // causes a visible 32 MB -> 21 MB jump for image-heavy documents.
    setCompressionEstimate({ status: "loading", data: fallback?.target ? fallback : null });
    calculatePdfCompressionEstimate(source, compressionProfile, customQuality, removeColor, customTargetMb).then((data) => {
      if (active) setCompressionEstimate({ status: "ready", data });
    }).catch(() => {
      if (active) setCompressionEstimate({ status: "fallback", data: fallback });
    });
    return () => { active = false; };
  }, [isPdfCompressor, source, compressionProfile, customQuality, removeColor, customTargetMb]);

  useEffect(() => {
    if (!jobId || jobMode === "browser") return undefined;
    let active = true;
    const poll = async () => {
      try {
        const current = await getProcessingJob(jobMode, jobId);
        if (!active) return;
        setJob(current);
        if (current.status === "queued" || current.status === "processing") window.setTimeout(poll, 1000);
      } catch (pollError) {
        if (active) setError(pollError instanceof Error ? pollError.message : "Unable to read job status.");
      }
    };
    poll();
    return () => { active = false; };
  }, [jobId, jobMode]);

  useEffect(() => {
    if (!batchJobs?.length || jobMode === "browser") return undefined;
    let active = true;
    let timer;
    const poll = async () => {
      const updated = await Promise.all(batchJobs.map(async (entry) => {
        if (["completed", "failed", "cancelled"].includes(entry.status)) return entry;
        try {
          return await getProcessingJob(jobMode, entry.id);
        } catch (pollError) {
          return { ...entry, status: "failed", error: pollError instanceof Error ? pollError.message : "Unable to read job status." };
        }
      }));
      if (!active) return;
      const changed = updated.some((entry, index) => entry !== batchJobs[index]);
      if (changed) setBatchJobs(updated);
      if (updated.some((entry) => entry.status === "queued" || entry.status === "processing")) timer = window.setTimeout(poll, 1000);
    };
    poll();
    return () => { active = false; if (timer) window.clearTimeout(timer); };
  }, [batchJobs, jobMode]);

  const batchBusy = Boolean(batchJobs?.some((entry) => entry.status === "queued" || entry.status === "processing"));
  const busy = Boolean(jobId && job && (job.status === "queued" || job.status === "processing")) || batchBusy;
  const canSubmit = Boolean(isImage ? imageFiles.length : source) && !busy && !uploadProgress;
  const title = isImage ? "Free private image converter" : isPdfCompressor ? "Free PDF compressor" : "Repair damaged MP4, MOV, and video files locally";
  const eyebrow = isImage ? "Private browser conversion" : isPdfCompressor ? "Reduce PDF size" : "Recover damaged video";
  const description = isImage ? "Convert supported images in your browser without uploading them to a server. Use Local agent for HEIC, TIFF, larger files, and full native format support." : isPdfCompressor ? "Reduce PDF file size with a balanced browser profile or advanced Local agent profiles while keeping the original PDF untouched." : "Use the Local agent to repair readable video containers, rebuild missing metadata, and create a new file without changing your original video.";
  const heicReady = capabilities?.image?.heic || capabilities?.image?.sips;
  const imageMagickReady = capabilities?.image?.imagemagick !== false;
  const sipsReady = capabilities?.image?.sips === true;
  const matchingReferenceReady = capabilities?.video?.defaultReference === true;
  const pdfCompressorReady = capabilities?.pdf?.compressor !== false;

  const defaultImageSettings = () => ({ format: "original", maxSizeKb: "", jpegConfirmed: false });

  const updateImageSetting = (index, key, value) => {
    setImageSettings((current) => current.map((setting, settingIndex) => {
      const applyToSetting = settingIndex === index || (key === "format" && sameConversion) || (key === "maxSizeKb" && sameSize) || (key === "jpegConfirmed" && sameConversion);
      if (!applyToSetting) return setting;
      return { ...setting, [key]: value, ...(key === "format" && value !== "jpeg" ? { jpegConfirmed: false } : {}) };
    }));
  };

  const toggleSameConversion = (checked) => {
    setSameConversion(checked);
    if (!checked || !imageSettings.length) return;
    const current = imageSettings[activeImageIndex] || { format: "original", jpegConfirmed: false };
    setImageSettings((settings) => settings.map((setting) => ({ ...setting, format: current.format, jpegConfirmed: current.format === "jpeg" ? current.jpegConfirmed : false })));
  };

  const toggleSameSize = (checked) => {
    setSameSize(checked);
    if (!checked || !imageSettings.length) return;
    const current = imageSettings[activeImageIndex] || { maxSizeKb: "" };
    setImageSettings((settings) => settings.map((setting) => ({ ...setting, maxSizeKb: current.maxSizeKb })));
  };

  const handleImageFiles = (candidates, replace = false) => {
    const incoming = Array.from(candidates || []);
    if (!incoming.length) return;
    const invalid = incoming.find((file) => !isSupportedImageFile(file));
    if (invalid) { setError(`${invalid.name || "One selected file"} is not a supported image. Choose JPG, PNG, HEIC, TIFF, GIF, or BMP.`); return; }
    const maxBytes = processingMode === "browser" ? BROWSER_IMAGE_MAX_BYTES : LOCAL_IMAGE_MAX_BYTES;
    const maxLabel = processingMode === "browser" ? "5 MB" : "25 MB";
    const oversized = incoming.find((file) => file.size > maxBytes);
    if (oversized) { setError(`${oversized.name || "Each image"} must be ${maxLabel} or smaller in ${processingMode === "browser" ? "Browser mode" : "Local agent mode"}.`); return; }
    const existing = replace ? [] : imageFiles;
    const additions = incoming.filter((file) => !existing.some((current) => current.name === file.name && current.size === file.size && current.lastModified === file.lastModified));
    const next = [...existing, ...additions];
    if (next.length > maxImageFiles) { setError(`Choose up to ${maxImageFiles} images per request.`); return; }
    setImageFiles(next);
    setActiveImageIndex((current) => replace ? 0 : Math.min(current, Math.max(next.length - 1, 0)));
    if (replace) { setSameConversion(false); setSameSize(false); }
    setImageSettings((current) => {
      const base = replace ? [] : current.slice(0, existing.length);
      return [...base, ...additions.map(defaultImageSettings)];
    });
    setPreviewUrl("");
    setPreviewError(false);
    setError("");
    pushAnalyticsEvent("input_selected", { tool, input_type: "image", count: next.length });
  };

  const removeImageFile = (index) => {
    setActiveImageIndex((active) => Math.min(active, Math.max(imageFiles.length - 2, 0)));
    setImageFiles((current) => current.filter((_, fileIndex) => fileIndex !== index));
    setImageSettings((current) => current.filter((_, settingIndex) => settingIndex !== index));
    setError("");
  };

  const handleSourceFile = (file) => {
    if (isImage) {
      handleImageFiles([file], true);
      return;
    }
    if (isPdfCompressor && processingMode === "browser" && file.size > BROWSER_PDF_MAX_BYTES) {
      setError("Browser mode supports PDFs up to 10 MB. Use the Local agent for larger documents.");
      return;
    }
    setSource(file);
    setError("");
    pushAnalyticsEvent("input_selected", { tool, input_type: isPdfCompressor ? "pdf" : "video", count: 1 });
  };

  const selectProcessingMode = (mode) => {
    setProcessingMode(mode);
    if (mode === "browser" && isPdfCompressor && compressionProfile !== "balanced") setCompressionProfile("balanced");
    if (mode === "browser" && isImage && imageFiles.some((file) => file.size > BROWSER_IMAGE_MAX_BYTES)) {
      setError("Browser mode supports images up to 5 MB each. Remove larger images or use the Local agent.");
    } else if (mode === "browser" && isPdfCompressor && source?.size > BROWSER_PDF_MAX_BYTES) {
      setError("This PDF is over the 10 MB Browser mode limit. Use the Local agent for this file.");
    } else {
      setError("");
    }
    setActiveView("tool");
  };

  const reset = () => {
    browserRunRef.current += 1;
    for (const url of browserObjectUrlsRef.current) URL.revokeObjectURL(url);
    browserObjectUrlsRef.current.clear();
    if (jobMode !== "browser" && jobId && job && (job.status === "queued" || job.status === "processing")) deleteProcessingJob(jobMode, jobId).catch(() => undefined);
    if (jobMode !== "browser" && batchJobs) batchJobs.filter((entry) => entry.status === "queued" || entry.status === "processing").forEach((entry) => deleteProcessingJob(jobMode, entry.id).catch(() => undefined));
    setSource(null); setImageFiles([]); setImageSettings([]); setActiveImageIndex(0); setSameConversion(false); setSameSize(false); setReference(null); setMethod("auto"); setCompressionProfile("balanced"); setCustomQuality(72); setRemoveColor(false); setCustomTargetMb(""); setUploadProgress(0); setJobId(null); setJob(null); setBatchJobs(null); setError(""); setPreviewUrl(""); setPreviewError(false);
  };

  useEffect(() => {
    if (!isImage) return undefined;
    const handlePaste = (event) => {
      if (event.defaultPrevented || busy || uploadProgress) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      const file = clipboardImageFile(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      handleImageFiles([file]);
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [isImage, busy, uploadProgress, handleImageFiles]);

  useEffect(() => {
    const pending = takeHistoryEdit(tool);
    if (!pending?.downloadUrl) return undefined;
    let active = true;
    fetch(pending.downloadUrl, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("The saved result could not be reopened.");
      const blob = await response.blob();
      if (!active) return;
      handleSourceFile(new File([blob], pending.filename || "saved-result", { type: pending.mime || blob.type || "application/octet-stream" }));
    }).catch((loadError) => {
      if (active) setError(loadError instanceof Error ? loadError.message : "The saved result could not be reopened.");
    });
    return () => { active = false; };
  }, [tool]);

  const submit = async () => {
    setError("");
    if (!(isImage ? imageFiles.length : source)) { setError(`Choose a ${isImage ? "source image" : isPdfCompressor ? "PDF" : "video"} first.`); return; }
    if (!isProcessingLocationReady(locations, processingMode)) { setError("Admin login or activation is required in the Local agent dashboard."); return; }
    if (isImage && imageFiles.length > maxImageFiles) { setError(`Choose up to ${maxImageFiles} images per request.`); return; }
    if (isImage && processingMode === "browser" && imageFiles.some((file) => file.size > BROWSER_IMAGE_MAX_BYTES)) { setError("Browser mode supports images up to 5 MB each. Remove larger images or use the Local agent."); return; }
    if (isImage && imageSettings.some((setting) => setting.maxSizeKb && (!/^\d+$/.test(setting.maxSizeKb) || Number(setting.maxSizeKb) <= 0))) { setError("Enter a positive whole number of KB for every image with a size target."); return; }
    if (isImage && imageSettings.some((setting) => setting.format === "jpeg" && !setting.jpegConfirmed)) { setError("Confirm the JPEG transparency warning for every JPG output."); return; }
    if (isPdfCompressor && !pdfCompressionProfiles.some(([value]) => value === compressionProfile)) { setError("Choose a supported compression level."); return; }
    if (isPdfCompressor && processingMode === "browser" && compressionProfile !== "balanced") { setCompressionProfile("balanced"); setError("Browser mode supports the Balanced PDF compression profile only."); return; }
    if (isPdfCompressor && compressionProfile === "custom" && (!Number.isFinite(Number(customQuality)) || Number(customQuality) < 25 || Number(customQuality) > 90)) { setError("Choose a custom image quality between 25 and 90."); return; }
    if (isPdfCompressor && compressionProfile === "custom" && customTargetMb !== "" && (!Number.isFinite(Number(customTargetMb)) || Number(customTargetMb) < 0.01 || Number(customTargetMb) > (processingMode === "browser" ? 10 : 200))) { setError(processingMode === "browser" ? "Choose a Browser mode target between 10 KB and 10 MB." : "Choose a custom target size between 10 KB and 200 MB."); return; }
    if (isPdfCompressor && processingMode === "browser" && source.size > BROWSER_PDF_MAX_BYTES) { setError("Browser mode supports PDFs up to 10 MB. Use the Local agent for larger documents."); return; }
    if (processingMode === "browser") {
      if (isPdfCompressor) {
        const runId = ++browserRunRef.current;
        const logEntry = (message, level = "info") => ({ time: new Date().toISOString(), level, message });
        pushAnalyticsEvent("processing_started", { tool, mode: processingMode });
        setJobMode("browser");
        setJobId(null);
        setJob({ id: `browser-${runId}`, status: "processing", progress: 1, stage: "Reading PDF", message: "The browser is preparing the PDF.", logs: [logEntry("Browser PDF compression started.")], warnings: [], error: null, result: null });
        try {
          const compressed = await processBrowserPdfCompression(source, { profile: compressionProfile, customQuality, removeColor, customTargetMb }, {
            onProgress: (progress, message) => {
              if (browserRunRef.current === runId) setJob((current) => current ? { ...current, progress, stage: message || "Processing", logs: [...(current.logs || []).slice(-79), logEntry(message || "Browser compression progress updated.")] } : current);
            },
          });
          if (browserRunRef.current !== runId) return;
          const downloadUrl = URL.createObjectURL(compressed.blob);
          browserObjectUrlsRef.current.add(downloadUrl);
          setJob((current) => current ? { ...current, status: "completed", progress: 100, stage: "Complete", message: "The compressed PDF is ready to download.", logs: [...(current.logs || []).slice(-79), logEntry("Browser PDF compression completed.")], warnings: compressed.result.warnings || [], error: null, result: { ...compressed.result, downloadUrl, previewUrl: downloadUrl } } : current);
        } catch (browserError) {
          if (browserRunRef.current === runId) {
            const errorMessage = browserError instanceof Error ? browserError.message : "The browser could not compress this PDF.";
            setJob((current) => current ? { ...current, status: "failed", progress: 100, stage: "Failed", message: "Browser compression failed.", logs: [...(current.logs || []).slice(-79), logEntry(errorMessage, "error")], warnings: [], error: errorMessage, result: null } : current);
          }
        }
        return;
      }
      if (!isImage) { setError("Browser mode is not available for this tool. Use the Local agent on a desktop computer."); return; }
      const unsupported = imageSettings.find((setting) => !browserSupportsFormat(setting.format));
      if (unsupported) { setError("Browser mode can create Original, PNG, or JPG files in this browser. Choose one of those formats or use the Local agent."); return; }
      const runId = ++browserRunRef.current;
      pushAnalyticsEvent("processing_started", { tool, mode: processingMode });
      const entries = imageFiles.map((file, index) => ({ id: `browser-${runId}-${index}`, status: "queued", progress: 0, stage: "Queued", message: "Waiting for the browser conversion.", logs: [], warnings: [], error: null, result: null }));
      setJobMode("browser");
      setBatchJobs(entries);
      setJobId(null);
      setJob(null);
      for (const [index, file] of imageFiles.entries()) {
        if (browserRunRef.current !== runId) return;
        setBatchJobs((current) => current?.map((entry, entryIndex) => entryIndex === index ? { ...entry, status: "processing", stage: "Processing", message: "Rendering in this browser." } : entry));
        try {
          const converted = await processBrowserImage(file, imageSettings[index] || {}, {
            onProgress: (progress, message) => setBatchJobs((current) => current?.map((entry, entryIndex) => entryIndex === index ? { ...entry, progress, stage: message || "Processing" } : entry)),
          });
          if (browserRunRef.current !== runId) return;
          const downloadUrl = URL.createObjectURL(converted.blob);
          browserObjectUrlsRef.current.add(downloadUrl);
          const result = { ...converted.result, downloadUrl, previewUrl: downloadUrl };
          setBatchJobs((current) => current?.map((entry, entryIndex) => entryIndex === index ? { ...entry, status: "completed", progress: 100, stage: "Complete", message: "The image is ready to download.", warnings: result.warnings || [], result } : entry));
        } catch (browserError) {
          if (browserRunRef.current !== runId) return;
          setBatchJobs((current) => current?.map((entry, entryIndex) => entryIndex === index ? { ...entry, status: "failed", progress: 100, stage: "Failed", message: "Browser conversion failed.", error: browserError instanceof Error ? browserError.message : "The browser could not process this image." } : entry));
        }
      }
      return;
    }
    const form = new FormData();
    pushAnalyticsEvent("processing_started", { tool, mode: processingMode });
    form.append("tool", tool);
    if (isImage) imageFiles.forEach((file) => form.append("source", file, file.name));
    else form.append("source", source, source.name);
    if (isImage) {
      form.append("imageOptions", JSON.stringify(imageFiles.map((file, index) => ({ format: imageSettings[index]?.format || "original", method, maxSizeKb: imageSettings[index]?.maxSizeKb || "", jpegConfirmed: Boolean(imageSettings[index]?.jpegConfirmed) }))));
      form.append("method", method);
    } else if (isPdfCompressor) {
      form.append("compressionProfile", compressionProfile);
      form.append("customQuality", String(customQuality));
      form.append("removeColor", removeColor ? "1" : "0");
      form.append("customTargetMb", String(customTargetMb));
    } else if (reference) form.append("reference", reference, reference.name);
    if (processingMode === "local") { form.append("retention", "keep"); form.append("historyStatus", "saved"); }
    try {
      setUploadProgress(1);
      const response = await uploadWithProgress(form, processingMode, setUploadProgress);
      setUploadProgress(0);
      setJobMode(processingMode);
      const ids = Array.isArray(response.jobIds) ? response.jobIds : [response.jobId];
      if (isImage && ids.length > 1) {
        setBatchJobs(ids.map((id) => ({ id, status: "queued", progress: 0, stage: "Queued", message: "Waiting for the worker.", logs: [], warnings: [], error: null, result: null })));
      } else {
        setJobId(ids[0]);
        setJob({ id: ids[0], status: "queued", progress: 0, stage: "Queued", message: "Waiting for the worker.", logs: [], warnings: [], error: null, result: null });
      }
    } catch (submitError) {
      setUploadProgress(0);
      setError(submitError instanceof Error ? submitError.message : "The upload failed.");
    }
  };

  useEffect(() => {
    if (!job || !["completed", "failed"].includes(job.status)) return;
    const key = `${tool}:${job.id}:${job.status}`;
    if (trackedJobStatesRef.current.has(key)) return;
    trackedJobStatesRef.current.add(key);
    const resultType = isImage ? "image" : isPdfCompressor ? "pdf" : "video";
    pushAnalyticsEvent(job.status === "completed" ? "processing_completed" : "processing_failed", job.status === "completed"
      ? { tool, mode: jobMode, result_type: resultType }
      : { tool, mode: jobMode, error_category: "worker_failure" });
  }, [isImage, isPdfCompressor, job, jobMode, tool]);

  useEffect(() => {
    if (!batchJobs?.length || batchJobs.some((entry) => !["completed", "failed", "cancelled"].includes(entry.status))) return;
    const key = `${tool}:batch:${batchJobs.map((entry) => `${entry.id}:${entry.status}`).join(",")}`;
    if (trackedJobStatesRef.current.has(key)) return;
    trackedJobStatesRef.current.add(key);
    const failed = batchJobs.some((entry) => entry.status !== "completed");
    pushAnalyticsEvent(failed ? "processing_failed" : "processing_completed", failed
      ? { tool, mode: jobMode, error_category: "batch_failure" }
      : { tool, mode: jobMode, result_type: "image_batch" });
  }, [batchJobs, jobMode, tool]);

  return <AppShell>
    <NonPdfDesign2Styles />
    <div className="tool-page-layout design2-tool-page">
    <div className="page-heading"><div><div className="section-kicker"><span className="kicker-line" /> {eyebrow}</div><h1>{title}</h1><p>{description}</p></div><div className="heading-note"><ShieldCheck size={16} /><span>Original files stay untouched</span></div></div>
    <ToolViewTabs value={activeView} onChange={setActiveView} />
    <ProcessingOptionsPanel tool={tool} locations={locations} value={processingMode} hidden={activeView !== "processing"} onSelect={selectProcessingMode} />
    {activeView === "history" ? <ToolHistory tool={tool} /> : activeView === "processing" ? null : <>
    <ProcessingMode value={processingMode} onChange={selectProcessingMode} onChangeView={() => setActiveView("processing")} locations={locations} tool={tool} />
    {isVideo && <section className="tool-quick-start video-quick-start" aria-labelledby="video-quick-start-title"><div className="tool-quick-start-heading"><span className="section-kicker"><span className="kicker-line" /> Before you start</span><strong id="video-quick-start-title">Video repair runs on the Local agent</strong></div><p className="tool-quick-start-intro">Browser mode is not available for this tool because recovery uses native desktop tools and may need more storage than a browser can safely provide.</p><ol className="tool-quick-start-steps"><li><b>1</b><span><strong>Start the agent</strong><small>Install, open, and authorize it on this computer.</small></span></li><li><b>2</b><span><strong>Add the damaged video</strong><small>Keep the original file until the result is checked.</small></span></li><li><b>3</b><span><strong>Add a reference if needed</strong><small>Use a healthy recording with matching settings.</small></span></li><li><b>4</b><span><strong>Preview the result</strong><small>Check video, audio, duration, and warnings.</small></span></li></ol><div className="tool-quick-start-note"><Info size={16} /><span><strong>Local-agent limit:</strong> videos up to 2 GB. <Link href="/how-to-setup-agent">View the setup guide</Link> before starting if the agent is not connected.</span></div></section>}
    <div className="capability-strip"><div className="capability-main"><span className={`capability-dot ${capabilities?.status === "ready" ? "ready" : ""}`} /><span>{processingMode === "browser" ? isPdfCompressor ? "Browser compression ready" : "Browser conversion ready" : capabilities?.status === "ready" ? "Local agent worker online" : "Connecting to Local agent"}</span></div>{processingMode === "browser" ? <span>No upload · browser memory only</span> : isImage ? <span>{heicReady ? (capabilities?.image?.heic ? "HEIC enabled" : "HEIC enabled via local fallback") : capabilities?.status === "ready" ? "HEIC unavailable" : "HEIC capability checking"}</span> : isPdfCompressor ? <span>{capabilities?.status !== "ready" ? "PDF compression capability checking" : pdfCompressorReady ? "PDF compression ready" : "PDF structural optimization fallback"}</span> : <span>{capabilities?.video?.untrunc ? (matchingReferenceReady ? "Reference recovery + fallback" : "Reference recovery · upload a reference") : capabilities?.status === "ready" ? "FFmpeg recovery enabled · reference recovery unavailable" : "Video capabilities checking"}</span>}</div>
    {job ? <JobStatusCard job={job} tool={tool} isImage={isImage} isPdfCompressor={isPdfCompressor} pdfTargetUnit={customTargetUnit} mode={jobMode} keepResult={jobMode === "local"} onReset={reset} /> : batchJobs ? <BatchJobStatusCard jobs={batchJobs} tool={tool} mode={jobMode} onReset={reset} /> : <div className="workspace-grid">
      <section className="tool-card primary-card"><div className="card-heading"><div><span className="card-index">01</span><h2>{isImage ? "Add up to 5 images" : isPdfCompressor ? "Add a PDF" : "Add a damaged video"}</h2></div><span className="required-label">Required</span></div><FileDropzone files={isImage ? imageFiles : undefined} file={isImage ? undefined : source} onFiles={isImage ? handleImageFiles : undefined} onFile={isImage ? undefined : handleSourceFile} onRemoveFile={isImage ? removeImageFile : undefined} onClear={() => { setSource(null); setImageFiles([]); setImageSettings([]); setActiveImageIndex(0); setSameConversion(false); setSameSize(false); setPreviewUrl(""); setPreviewError(false); }} multiple={isImage} variant={isImage ? "image" : isPdfCompressor ? "pdf" : "video"} accept={isImage ? imageAccept : isPdfCompressor ? ".pdf,application/pdf" : "video/*,.mkv,.webm,.avi,.3gp"} label={isImage ? "Drop up to 5 images here" : isPdfCompressor ? "Drop a PDF here" : "Drop a video here"} hint={isImage ? "or click to browse · paste an image directly" : "or click to browse from your device"} required disabled={Boolean(uploadProgress)} />{isImage && imageFiles[0] && previewUrl && <div className="image-preview-card"><div className="preview-heading"><span>First image preview</span><small>Local only · not uploaded</small></div><div className="image-preview-frame">{previewError ? <DismissibleMessage className="preview-unavailable" resetKey={`${imageFiles[0].name}-preview`}><AlertTriangle size={18} /><span>This browser cannot preview this image format, but the file can still be processed.</span></DismissibleMessage> : <img src={previewUrl} alt={`Preview of ${imageFiles[0].name}`} onError={() => setPreviewError(true)} />}</div></div>}<div className="limit-row"><span>Maximum file size</span><strong>{isImage ? processingMode === "browser" ? "5 MB each · 5 per request" : "25 MB each · 5 per request" : isPdfCompressor ? processingMode === "browser" ? "10 MB · browser limit" : "200 MB" : "2 GB"}</strong></div></section>
    {isImage ? <ImageSettingsCard files={imageFiles} settings={imageSettings} activeIndex={activeImageIndex} sameConversion={sameConversion} onChange={updateImageSetting} onActiveIndexChange={setActiveImageIndex} sameSize={sameSize} method={method} capabilities={capabilities} processingMode={processingMode} imageMagickReady={imageMagickReady} sipsReady={sipsReady} onSameConversionChange={toggleSameConversion} onSameSizeChange={toggleSameSize} onMethodChange={setMethod} /> : isPdfCompressor ? <PdfCompressionSettingsCard source={source} profile={compressionProfile} customQuality={customQuality} removeColor={removeColor} customTargetMb={customTargetMb} customTargetUnit={customTargetUnit} estimate={compressionEstimate} onChange={setCompressionProfile} onCustomQualityChange={setCustomQuality} onRemoveColorChange={setRemoveColor} onCustomTargetChange={setCustomTargetMb} onCustomTargetUnitChange={setCustomTargetUnit} capabilities={capabilities} processingMode={processingMode} /> : <section className="tool-card settings-card"><div className="card-heading"><div><span className="card-index">02</span><h2>Reference video</h2></div><span className={matchingReferenceReady ? "optional-label" : "required-label"}>{matchingReferenceReady ? "Optional matching reference" : "Upload for missing metadata"}</span></div><p className="card-description">A healthy recording from the same device or app can rebuild missing MP4 metadata. For the best match, use the same resolution, frame rate, codec, and recording settings.</p><FileDropzone file={reference} onFile={setReference} onClear={() => setReference(null)} variant="video" accept="video/*,.mkv,.webm,.avi,.3gp" label="Drop a healthy reference video" hint={matchingReferenceReady ? "or continue without one" : "needed only when MP4 metadata is missing"} disabled={Boolean(uploadProgress)} /><div className="info-note"><Info size={16} /><span>{capabilities?.video?.untrunc ? (matchingReferenceReady ? "A configured matching reference will be tried when needed. You can upload your own healthy recording when you have one." : "Readable containers can often be repaired without a reference. Add a healthy recording from the same device or app when MP4 metadata is missing.") : "FFmpeg can repair readable containers. Missing MP4 metadata requires Untrunc and a matching healthy reference."}</span></div></section>}
      <section className="tool-card action-card"><div className="action-copy"><div className="action-icon"><Zap size={19} /></div><div><h2>Ready when you are</h2><p>{isImage ? "Your output will be created as a new file." : isPdfCompressor ? "The original PDF stays untouched; a smaller copy is created." : "The Local agent will try the safest recovery method first."}</p></div></div><button className="primary-button" onClick={submit} disabled={!canSubmit} data-analytics-cta={isImage ? "convert_image" : isPdfCompressor ? "compress_pdf" : "repair_video"} data-analytics-surface={tool}>{uploadProgress ? <><LoaderCircle className="spin" size={18} /> Uploading {uploadProgress}%</> : <><Sparkles size={18} /> {isImage ? "Convert image" : isPdfCompressor ? "Compress PDF" : "Repair video"}</>}</button></section>
    </div>}
    {!job && !isImage && !isPdfCompressor && <VideoRecoverySummary hasMatchingReference={matchingReferenceReady} hasUntrunc={capabilities?.video?.untrunc} />}
    {error && <DismissibleMessage className="error-banner" resetKey={error}><AlertTriangle size={18} /><span>{error}</span></DismissibleMessage>}
    {!job && !batchJobs && <div className="trust-row">{isVideo ? <><div><CheckCircle2 size={16} /> Original stays untouched</div><div><Clock3 size={16} /> Check the recovered result</div><div><ShieldCheck size={16} /> Local recovery pipeline</div></> : <><div><CheckCircle2 size={16} /> No resizing by default</div><div><Clock3 size={16} /> Temporary processing only</div><div><ShieldCheck size={16} /> Private worker pipeline</div></>}</div>}
    <ToolSeoContent pathname={`/${tool}`} showResponsiveAd={!Boolean((job?.status === "completed" && job.result) || batchJobs?.some((entry) => entry.status === "completed" && entry.result))} />
    <ToolFaqContent pathname={`/${tool}`} />
    </>}
    </div>
  </AppShell>;
}

function PdfCompressionSettingsCard({ source, profile, customQuality, removeColor, customTargetMb, customTargetUnit, estimate, onChange, onCustomQualityChange, onRemoveColorChange, onCustomTargetChange, onCustomTargetUnitChange, capabilities, processingMode }) {
  const compressionReady = capabilities?.pdf?.compressor !== false;
  const compressionEngine = capabilities?.pdf?.compressorEngine || "the bundled PDF optimizer";
  const targetUnit = pdfTargetUnitDetails(customTargetUnit);
  const targetValue = pdfTargetDisplayValue(customTargetMb, customTargetUnit);
  const targetMax = processingMode === "browser" ? targetUnit.maxBrowser : targetUnit.maxLocal;
  const updateTargetValue = (value) => {
    const cleaned = value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
    if (customTargetUnit !== "kb" || cleaned === "") {
      onCustomTargetChange(cleaned);
      return;
    }
    const numeric = Number(cleaned);
    onCustomTargetChange(Number.isFinite(numeric) ? String(numeric / 1000) : "");
  };
  return <section className="tool-card settings-card pdf-compression-settings-card">
    <div className="card-heading"><div><span className="card-index">02</span><h2>Choose compression</h2></div><span className="optional-label">PDF quality</span></div>
    <p className="card-description">Choose the balance between file size and image detail. The original stays unchanged; {profile === "small" ? "Smallest file rebuilds every page as an optimized image." : "image-heavy pages may be rebuilt as optimized images to match the selected compression quality."}</p>
    <div className="format-grid" aria-label="PDF compression profiles">{pdfCompressionProfiles.map(([value, label, detail]) => { const unavailable = processingMode === "browser" && value !== "balanced"; return <button type="button" key={value} className={`format-option ${profile === value ? "selected" : ""} ${unavailable ? "unavailable" : ""}`} disabled={unavailable} title={unavailable ? "This profile is available with desktop processing only." : undefined} onClick={() => onChange(value)}><span className="format-radio" /><strong>{label}</strong><small className={unavailable ? "locked-format-note" : undefined}>{unavailable ? <><LockKeyhole size={10} aria-hidden="true" /> Local agent only</> : detail}</small></button>; })}</div>
    {profile === "custom" && <div className="pdf-custom-controls">
      <label className="field-label" htmlFor="pdf-custom-target"><span>Target file size</span><strong>Optional · 10 KB–{processingMode === "browser" ? "10 MB" : "200 MB"}</strong></label>
      <div className="pdf-custom-target-row">
        <div className="input-with-suffix"><input id="pdf-custom-target" type="number" min={targetUnit.min} max={targetMax} step={targetUnit.step} inputMode="decimal" value={targetValue} onChange={(event) => updateTargetValue(event.target.value)} placeholder={customTargetUnit === "kb" ? "e.g. 500" : "e.g. 25"} aria-label={`Custom target PDF size in ${targetUnit.label}`} /><span>{targetUnit.label} target</span></div>
        <div className="input-mode-toggle pdf-target-unit-toggle" role="group" aria-label="Custom target size unit">
          {Object.entries(pdfTargetUnits).map(([unit, details]) => <button type="button" key={unit} className={customTargetUnit === unit ? "selected" : ""} aria-pressed={customTargetUnit === unit} onClick={() => onCustomTargetUnitChange(unit)}>{details.label}</button>)}
        </div>
      </div>
      <label className="field-label" htmlFor="pdf-custom-quality"><span>Image quality</span><strong>{customQuality} · {compressionQualityLabel(customQuality)}</strong></label>
      <input id="pdf-custom-quality" className="pdf-quality-range" type="range" min="25" max="90" step="1" value={customQuality} onChange={(event) => onCustomQualityChange(Number(event.target.value))} aria-label="Custom image quality" />
      <label className="pdf-custom-toggle"><span><strong>Remove color from images</strong><small>Convert rasterized images to grayscale for a smaller result.</small></span><input type="checkbox" checked={removeColor} onChange={(event) => onRemoveColorChange(event.target.checked)} /></label>
    </div>}
    <PdfCompressionEstimate source={source} profile={profile} customQuality={customQuality} removeColor={removeColor} customTargetMb={customTargetMb} estimate={estimate} />
    <div className="info-note"><Info size={16} /><span>{processingMode === "browser" ? "Browser mode accepts PDFs up to 10 MB and rebuilds image-heavy pages in this tab. Searchable text may not remain selectable on rebuilt pages; use Local agent for larger or searchable PDFs." : compressionReady ? `The worker will use ${String(compressionEngine).toLowerCase()}${profile === "small" ? " and rebuild every page for the Smallest-file pass" : ""}, preserve searchable text where possible, and keep the original if the selected pass would make the file larger.` : "The worker can still create a safe structural PDF rewrite, but stronger embedded-image compression is unavailable."}</span></div>
  </section>;
}

function PdfCompressionEstimate({ source, profile, customQuality, removeColor, customTargetMb, estimate: estimateState }) {
  const fallback = estimatePdfCompression(source, profile, customQuality, removeColor, customTargetMb);
  const loading = estimateState?.status === "loading";
  const estimate = estimateState?.data || (!loading ? fallback : null);
  if (!estimate) return <div className="pdf-compression-estimate empty"><strong>Estimated new file size</strong><span>{loading ? "Analyzing page samples for a closer estimate..." : "Add a PDF above to see an estimate."}</span></div>;
  const fillPercent = Math.max(5, Math.min(100, Math.round((estimate.estimatedBytes / estimate.originalBytes) * 100)));
  const statusText = estimate.target
    ? "Custom target; the worker will iterate validated compression passes."
    : estimateState?.status === "loading"
    ? "Analyzing page samples for a closer estimate..."
    : estimateState?.status === "fallback"
      ? "Quick estimate; detailed page sampling was unavailable."
      : estimate.sampled
        ? `Sampled ${estimate.sampledPages} page${estimate.sampledPages === 1 ? "" : "s"} from ${estimate.pageCount} pages.`
        : "Based on the selected compression profile.";
  return <div className="pdf-compression-estimate" aria-live="polite">
    <strong>Estimated new file size</strong>
    <div className="pdf-compression-estimate-value"><strong>~{formatBytes(estimate.estimatedBytes)}</strong><del>{formatBytes(estimate.originalBytes)}</del><span>(-{estimate.reductionPercent}%)</span></div>
    <div className="pdf-compression-estimate-bar" aria-hidden="true"><span style={{ width: `${fillPercent}%` }} /></div>
    <small>{statusText} Actual size depends on the content.</small>
  </div>;
}

function ImageSettingsCard({ files, settings, activeIndex, sameConversion, sameSize, method, capabilities, processingMode, imageMagickReady, sipsReady, onChange, onActiveIndexChange, onSameConversionChange, onSameSizeChange, onMethodChange }) {
  const activeFile = files[activeIndex];
  const activeSetting = settings[activeIndex] || { format: "original", maxSizeKb: "", jpegConfirmed: false };
  const selectImage = (index) => onActiveIndexChange(Math.max(0, Math.min(index, files.length - 1)));
  return <section className="tool-card settings-card image-batch-settings-card">
    <div className="card-heading"><div><span className="card-index">02</span><h2>{files.length ? "Set output" : "Choose output"}</h2></div><span className="optional-label">{files.length > 1 ? `${activeIndex + 1} of ${files.length}` : "Per-image target"}</span></div>
    <p className="card-description">Choose a conversion and optional KB target for the selected image. Pixel dimensions stay unchanged unless a browser target requires safe downscaling.{processingMode === "browser" ? " Browser targets are approximate within about ±10 KB." : ""}</p>
    {!files.length ? <div className="batch-settings-empty"><Info size={18} /><span>Add images above to configure each output.</span></div> : <>
      <div className="image-settings-pager" aria-label="Select image to configure">
        <button className="image-settings-pager-arrow" type="button" onClick={() => selectImage(activeIndex - 1)} disabled={activeIndex === 0} aria-label="Previous image" title="Previous image"><ChevronLeft size={16} /></button>
        <div className="image-settings-page-buttons" role="tablist" aria-label="Images">
          {files.map((file, index) => <button className={`image-settings-page-button ${index === activeIndex ? "active" : ""}`} type="button" role="tab" aria-selected={index === activeIndex} aria-label={`Configure image ${index + 1}: ${file.name}`} title={file.name} onClick={() => selectImage(index)} key={`${file.name}-${file.size}-${index}`}>{index + 1}</button>)}
        </div>
        <button className="image-settings-pager-arrow" type="button" onClick={() => selectImage(activeIndex + 1)} disabled={activeIndex === files.length - 1} aria-label="Next image" title="Next image"><ChevronRight size={16} /></button>
      </div>
      <div className="image-settings-current-file"><strong title={activeFile.name}>{activeFile.name}</strong><span>{formatBytes(activeFile.size)} · Image {activeIndex + 1} of {files.length}</span></div>
      {files.length > 1 && <div className="image-settings-sync" aria-label="Apply settings to all images">
        <label><input type="checkbox" checked={sameConversion} onChange={(event) => onSameConversionChange(event.target.checked)} /><span><strong>Conversion</strong> Make it same for all images</span></label>
        <label><input type="checkbox" checked={sameSize} onChange={(event) => onSameSizeChange(event.target.checked)} /><span><strong>Size</strong> Keep it same for all images</span></label>
      </div>}
      <div className="format-grid">{imageFormats.map(([value, label, detail]) => { const unavailable = processingMode === "browser" && !capabilities?.image?.formats?.[value]; return <button type="button" key={value} className={`format-option ${activeSetting.format === value ? "selected" : ""} ${unavailable ? "unavailable" : ""}`} disabled={unavailable} onClick={() => onChange(activeIndex, "format", value)}><span className="format-radio" /><strong>{label}</strong><small>{unavailable ? "Use Local agent" : detail}</small></button>; })}</div>
      <label className="field-label" htmlFor="active-image-size">Target size <span>KB</span></label>
      <div className="input-with-suffix"><input id="active-image-size" type="text" inputMode="numeric" value={activeSetting.maxSizeKb} onChange={(event) => onChange(activeIndex, "maxSizeKb", event.target.value.replace(/[^0-9]/g, ""))} placeholder="Leave blank for normal quality" aria-label={`Target size for ${activeFile.name}`} /><span>KB target</span></div>
      {activeSetting.format === "jpeg" && <label className="warning-check"><input type="checkbox" checked={Boolean(activeSetting.jpegConfirmed)} onChange={(event) => onChange(activeIndex, "jpegConfirmed", event.target.checked)} /><span><AlertTriangle size={16} /><span>JPEG flattens transparent pixels.{sameConversion ? " I understand for all images." : " I understand."}</span></span></label>}
    </>}
    {files.length > 0 && processingMode !== "browser" && <><label className="field-label">Processing method <span>Worker engine for all images</span></label><div className="method-list">{imageMethods.map(([value, label, detail, tag]) => { const unavailable = (value === "imagemagick" && capabilities?.status === "ready" && !imageMagickReady) || (value === "sips" && capabilities?.status === "ready" && !sipsReady); return <button type="button" key={value} className={`method-option ${method === value ? "selected" : ""} ${unavailable ? "unavailable" : ""}`} disabled={unavailable} onClick={() => onMethodChange(value)}><span className="method-copy"><strong>{label}</strong><small>{detail}</small></span><span className="method-tag">{unavailable ? "Unavailable" : tag}</span></button>; })}</div></>}
  </section>;
}

function BatchJobStatusCard({ jobs, tool, mode, onReset }) {
  const completed = jobs.filter((entry) => entry.status === "completed").length;
  const failed = jobs.filter((entry) => entry.status === "failed").length;
  const finished = completed + failed === jobs.length;
  return <section className={`job-card batch-job-card ${failed ? "failed" : finished ? "success" : ""}`}>
    <div className="job-topline"><span className="job-status-pill">{finished ? (failed ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />) : <LoaderCircle className="spin" size={15} />}{finished ? (failed ? "Batch finished with errors" : "Batch complete") : "Batch processing"}</span><span className="job-id">{completed}/{jobs.length} complete</span></div>
    <div className="job-icon">{finished && !failed ? <CheckCircle2 size={30} /> : <LoaderCircle className={finished ? "" : "spin"} size={30} />}</div>
    <h2>{finished ? (failed ? "Some images need attention" : "Your images are ready") : "Converting your images"}</h2>
    <p className="job-message">Each image is processed independently with the extension and size target you selected.</p>
    <div className="batch-job-list">{jobs.map((entry, index) => {
      const done = entry.status === "completed" && entry.result;
      const itemFailed = entry.status === "failed";
      const progress = Math.max(0, Math.min(100, Number(entry.progress) || 0));
      return <article className={`batch-job-row ${done ? "complete" : itemFailed ? "failed" : ""}`} key={entry.id}>
        <div className="batch-job-row-status">{done ? <CheckCircle2 size={17} /> : itemFailed ? <AlertTriangle size={17} /> : <LoaderCircle className="spin" size={17} />}<span>{index + 1}</span></div>
        <div className="batch-job-row-copy"><strong title={entry.result?.filename || entry.message}>{entry.result?.filename || `Image ${index + 1}`}</strong><span>{done ? `${formatBytes(entry.result.bytes)} · ready` : itemFailed ? entry.error || "Conversion failed." : `${entry.stage || "Queued"} · ${progress}%`}</span></div>
        {done && <BatchDownloadAction result={entry.result} tool={tool} mode={mode} />}
      </article>;
    })}</div>
    <div className="job-actions"><button className="secondary-button" onClick={onReset}><RotateCcw size={17} /> {finished ? "Convert more images" : "Cancel batch"}</button></div>
    {finished && completed > 0 && <AdsterraNativeBanner />}
  </section>;
}

async function downloadBrowserResult(url, filename) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("The converted image could not be downloaded.");
  const blob = await response.blob();
  const isMobile = Boolean(navigator.userAgentData?.mobile) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (isMobile && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
    const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
    if (navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function BatchDownloadAction({ result, tool, mode }) {
  const [filenameStemValue, setFilenameStemValue] = useState(() => filenameStem(result?.filename));
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const filename = downloadFilename(filenameStemValue, result?.filename);
  const download = async () => {
    setDownloadError("");
    setDownloading(true);
    try {
      await downloadBrowserResult(result.downloadUrl, filename);
      pushAnalyticsEvent("result_downloaded", { tool, result_type: "image" });
    } catch (error) {
      if (error?.name !== "AbortError") setDownloadError(error?.message || "Download failed. Try again or use Share/Save from the browser.");
    } finally {
      setDownloading(false);
    }
  };
  return <div className="batch-download-action"><ResultFilenameField originalFilename={result.filename} value={filenameStemValue} onChange={setFilenameStemValue} />{mode === "browser" ? <><button className="secondary-button" type="button" onClick={download} disabled={downloading}><Download size={16} /> {downloading ? "Preparing…" : "Download"}</button>{downloadError && <small className="batch-download-error" role="alert">{downloadError}</small>}</> : <a className="secondary-button" href={downloadUrlWithFilename(result.downloadUrl, filename)} download={filename} onClick={() => pushAnalyticsEvent("result_downloaded", { tool, result_type: "image" })}><Download size={16} /> Download</a>}</div>;
}

function VideoRecoverySummary({ hasMatchingReference, hasUntrunc }) {
  const capabilityText = hasUntrunc === undefined
    ? "Checking reference-video support."
    : hasUntrunc
      ? hasMatchingReference
        ? "A matching backup video is configured if you do not upload one."
        : "No backup video is set up. Upload a healthy matching video when needed."
      : "The reference-repair tool is not installed, so missing MP4 information cannot be rebuilt."
    ;
  return <section className="recovery-summary" aria-label="Video repair reference summary">
    <div className="recovery-summary-heading">Recovery summary</div>
    <div className="recovery-table-wrap">
      <table className="recovery-table">
        <thead><tr><th>Video situation</th><th>Need another video?</th><th>What happens</th></tr></thead>
        <tbody>
          <tr><td>Video opens normally</td><td>No</td><td>Make a new copy and fix its timing and file information.</td></tr>
          <tr><td>MKV or WebM file</td><td>No</td><td>Rebuild the file when MKVToolNix is available, then make an MP4 copy.</td></tr>
          <tr><td>Some parts are damaged, but the file opens</td><td>No</td><td>Save the parts that can still be read. Bad parts may be skipped.</td></tr>
          <tr><td>MP4/MOV/M4V/3GP will not open because its file information is missing (<code>moov</code>)</td><td><strong>Yes</strong></td><td>Use a healthy video from the same device/app to rebuild the file.</td></tr>
          <tr><td>The actual picture data is broken</td><td>Cannot fix the picture</td><td>Blank, frozen, or distorted parts may remain.</td></tr>
        </tbody>
      </table>
    </div>
    <p className="recovery-summary-status">{capabilityText}</p>
  </section>;
}

function formatDuration(value) {
  const milliseconds = Number(value);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "";
  const totalSeconds = Math.round(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function JobStatusCard({ job, tool, isImage, isPdfCompressor, pdfTargetUnit = "mb", mode, keepResult, onReset }) {
  const [filenameStemValue, setFilenameStemValue] = useState("");
  const done = job.status === "completed";
  const failed = job.status === "failed";
  const bestEffort = done && (job.warnings || []).some((warning) => /damaged frames/i.test(warning));
  const progress = Math.max(0, Math.min(100, job.progress));
  const filename = done && job.result ? downloadFilename(filenameStemValue || filenameStem(job.result.filename), job.result.filename) : "";
  const resultTargetUnit = pdfTargetUnitDetails(pdfTargetUnit);
  const resultTargetValue = job.result?.targetSizeMb ? pdfTargetUnit === "kb" ? String(Number(job.result.targetSizeMb) * 1000) : String(job.result.targetSizeMb) : "";
  return <section className={`job-card ${done ? "success" : failed ? "failed" : ""}`}>
    <div className="job-topline"><span className="job-status-pill">{done ? <CheckCircle2 size={15} /> : failed ? <AlertTriangle size={15} /> : <LoaderCircle className="spin" size={15} />}{done ? (bestEffort ? "Best effort" : "Complete") : failed ? "Needs attention" : job.status === "queued" ? "Queued" : "Processing"}</span><span className="job-id">Job {job.id.slice(0, 8)}</span></div>
    <div className="job-icon">{done ? <FileCheck2 size={30} /> : failed ? <AlertTriangle size={30} /> : <LoaderCircle className="spin" size={30} />}</div>
    <h2>{done ? (bestEffort ? "Best-effort result created" : "Your file is ready") : failed ? "We could not complete this job" : job.stage}</h2>
    <p className="job-message">{failed ? job.error : job.message}</p>
    {!done && !failed && <>
      <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
      <div className="progress-meta"><span>{job.stage}</span><strong>{progress}%</strong></div>
      {!isImage && !isPdfCompressor && <ConversionProgress conversion={job.conversion} />}
    </>}
    <JobLogPanel logs={job.logs || []} />
    {done && job.result && isImage && <ResultImagePreview result={job.result} />}
    {done && job.result && !isImage && !isPdfCompressor && <ResultVideoPreview result={job.result} />}
    {done && job.result && isPdfCompressor && <ResultPdfPreview result={job.result} />}
    {done && job.result && <div className="result-summary"><div><span>Output</span><strong>{job.result.filename}</strong></div><div><span>Size</span><strong>{formatBytes(job.result.bytes)}</strong></div>{isPdfCompressor && Number.isFinite(job.result.reductionPercent) && <div><span>Saved</span><strong>{job.result.reductionPercent > 0 ? `${job.result.reductionPercent}%` : "Already optimized"}</strong></div>}{isPdfCompressor && job.result.targetSizeMb && <div><span>Size target</span><strong>{job.result.targetMet ? `Under ${resultTargetValue} ${resultTargetUnit.label}` : "Not reached"}</strong></div>}{isImage && job.result.targetSizeKb && <div><span>Size target</span><strong>{job.result.targetMet ? `Near ${job.result.targetSizeKb} KB` : "Not reached"}</strong></div>}{isImage && job.result.width && <div><span>Resolution</span><strong>{job.result.width} × {job.result.height}</strong></div>}{isImage && job.result.inputFormat === "svg" && job.result.scale && <div><span>Export size</span><strong>{job.result.scale === "custom" ? `${job.result.width} × ${job.result.height} px` : `${job.result.scale}× intrinsic`}</strong></div>}{isImage && job.result.inputFormat === "svg" && job.result.background && <div><span>Background</span><strong>{job.result.background === "color" ? "Solid colour" : job.result.background === "gradient" ? "Gradient" : "Transparent"}</strong></div>}{!isImage && !isPdfCompressor && job.result.durationMs !== null && job.result.durationMs !== undefined && Number.isFinite(Number(job.result.durationMs)) && <div><span>Duration</span><strong>{formatDuration(job.result.durationMs)}</strong></div>}<div><span>Method</span><strong>{job.result.method || "Completed"}</strong></div></div>}
    {job.warnings.length > 0 && <div className="warning-list">{job.warnings.map((warning) => <DismissibleMessage key={warning} resetKey={warning}><AlertTriangle size={16} /><span>{warning}</span></DismissibleMessage>)}</div>}
    {done && job.result && <ResultDownloadNote result={job.result} mode={mode} keepResult={keepResult} filename={filename} />} {done && job.result && <ResultFilenameField originalFilename={job.result.filename} value={filenameStemValue || filenameStem(job.result.filename)} onChange={setFilenameStemValue} />}<div className="job-actions">{done && job.result && <a className="primary-button" href={downloadUrlWithFilename(job.result.downloadUrl, filename)} download={filename} onClick={() => pushAnalyticsEvent("result_downloaded", { tool, result_type: isImage ? "image" : isPdfCompressor ? "pdf" : "video" })}><Download size={18} /> Download result</a>}<button className="secondary-button" onClick={onReset}><RotateCcw size={17} /> {done || failed ? "Process another file" : "Cancel"}</button></div>{done && job.result && <AdsterraNativeBanner />}
  </section>;
}

function ConversionProgress({ conversion }) {
  if (!conversion || (!conversion.current && conversion.progress === null)) return null;
  const hasPercent = Number.isFinite(conversion.progress);
  const current = conversion.current || "00:00:00.0";
  const label = conversion.total
    ? `Video converted: ${current} of ${conversion.total}`
    : `Video converted: ${current}`;
  return <div className="conversion-progress" aria-label="Video conversion progress">
    <div className="conversion-progress-heading"><span>Video conversion</span><strong>{hasPercent ? `${conversion.progress}%` : "In progress"}</strong></div>
    <div className={`conversion-progress-track ${hasPercent ? "" : "indeterminate"}`}><span style={hasPercent ? { width: `${conversion.progress}%` } : undefined} /></div>
    <div className="conversion-progress-meta"><span>{label}</span><span>{hasPercent ? "Based on video time" : "Total length unavailable"}</span></div>
  </div>;
}

function ResultImagePreview({ result }) {
  const [previewError, setPreviewError] = useState(false);
  const browserResult = result.method?.startsWith("Browser canvas");
  return <div className="result-image-preview"><div className="preview-heading"><span>Converted preview</span><small>{browserResult ? "Rendered in this browser" : "Rendered from worker output"}</small></div><div className="result-preview-frame">{previewError ? <DismissibleMessage className="preview-unavailable" resetKey={`${result.filename}-preview`}><AlertTriangle size={18} /><span>This browser cannot preview {result.filename}, but the converted file is ready to download.</span></DismissibleMessage> : <img src={result.previewUrl || `${result.downloadUrl}?preview=1`} alt={`Converted preview of ${result.filename}`} onError={() => setPreviewError(true)} />}</div></div>;
}

function ResultPdfPreview({ result }) {
  return <PdfResultPreview result={result} title="Compressed PDF preview" subtitle="Scroll to review all pages" />;
}

function ResultVideoPreview({ result }) {
  const [previewError, setPreviewError] = useState(false);
  const previewUrl = result.previewUrl || `${result.downloadUrl}?preview=1`;
  return <div className="result-video-preview"><div className="preview-heading"><span>Repaired preview</span><small>Check the video before downloading</small></div><div className="result-video-frame">{previewError ? <DismissibleMessage className="preview-unavailable" resetKey={`${result.filename}-preview`}><AlertTriangle size={18} /><span>This browser cannot play this MP4, but the repaired file is ready to download.</span></DismissibleMessage> : <video controls preload="metadata" playsInline onError={() => setPreviewError(true)} aria-label={`Preview of ${result.filename}`}><source src={previewUrl} type="video/mp4" /></video>}</div></div>;
}

function formatLogTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "--:--:--" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function JobLogPanel({ logs }) {
  return <div className="job-log-panel"><div className="job-log-heading"><span><span className="log-live-dot" /> Worker log</span><span>{logs.length} events</span></div><div className="job-log-list" aria-live="polite">{logs.length ? logs.map((entry, index) => <div className={`job-log-entry ${entry.level === "error" ? "error" : ""}`} key={`${entry.time}-${index}`}><time>{formatLogTime(entry.time)}</time><span>{entry.message}</span></div>) : <div className="job-log-empty">Waiting for the worker to report progress…</div>}</div></div>;
}
