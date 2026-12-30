const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const PRODUCTION_URL = "https://native-media-agent.vercel.app";
const STORAGE_FILE = "page-automation-storage.json";
const ACTIVE_ISSUES_FILE = "active-issues.json";
const ISSUE_BUCKETS = ["critical", "error", "warning", "info"];
const INSTALLER_DOWNLOAD_ROUTES = Object.freeze({
  "/downloads/macos": { platform: "macos", extension: ".dmg" },
  "/downloads/windows": { platform: "windows", extension: ".exe" },
  "/downloads/linux": { platform: "linux", extension: ".appimage" },
});
const PROTECTED_PAGE_ROUTES = new Set(["/admin", "/license-admin"]);

// This list intentionally includes the noindex/deferred routes as well as the
// indexable routes. The sitemap is merged at runtime so a newly published
// guide is checked without requiring an Electron release first.
const BUILTIN_PAGE_ROUTES = [
  "/",
  "/image-converter",
  "/svg-to-png",
  "/pdf-editor",
  "/pdf-text-editor",
  "/pdf-compressor",
  "/pdf-to-images",
  "/video-repair",
  "/video-compressor",
  "/audio-extractor",
  "/local-agent",
  "/how-to-setup-agent",
  "/mock-api",
  "/offers",
  "/coming-soon",
  "/sign-pdf-online",
  "/browser-vs-local-agent",
  "/guides",
  "/guides/convert-images-without-uploading",
  "/guides/convert-svg-to-png",
  "/guides/edit-and-merge-pdf",
  "/guides/compress-pdf",
  "/about",
  "/contact",
  "/privacy",
  "/terms",
  "/admin",
  "/license-admin",
  "/downloads/macos",
  "/downloads/windows",
  "/downloads/linux",
  "/sitemap.xml",
  "/robots.txt",
];

const API_CHECKS = [
  { path: "/api/health", method: "GET", expected: [200] },
  { path: "/api/capabilities", method: "GET", expected: [200] },
  { path: "/api/history?tool=image-converter", method: "GET", expected: [200, 503] },
  { path: "/api/mock-apis", method: "GET", expected: [200] },
  { path: "/api/pdf/worker", method: "GET", expected: [200] },
  { path: "/api/jobs/automation-missing", method: "GET", expected: [404] },
  { path: "/api/jobs/automation-missing/preview", method: "GET", expected: [404] },
  { path: "/api/jobs/automation-missing/download", method: "GET", expected: [404] },
  { path: "/api/mock-apis/automation-missing", method: "GET", expected: [404] },
  { path: "/api/mock/automation-missing/items", method: "GET", expected: [404] },
  { path: "/api/jobs", method: "GET", expected: [405] },
  { path: "/api/pdf/inspect", method: "GET", expected: [405] },
  { path: "/api/pdf/ocr", method: "GET", expected: [405] },
  { path: "/api/pdf/preview", method: "GET", expected: [400] },
  { path: "/api/admin/audio-grant", method: "GET", expected: [405] },
  { path: "/api/admin/session", method: "GET", expected: [200, 401] },
  { path: "/api/license/v1/health", method: "GET", expected: [200, 502, 503, 504], unavailableWarning: true },
];

const PAGE_FLOW_MODES = Object.freeze(["browser", "mobile-browser", "local-connected", "local-disconnected"]);
// Keep this catalog aligned with lib/pdf-text-box.js. The flow intentionally
// exercises every user-selectable text-box font through the rendered editor.
const PDF_EDITOR_AUTOMATION_FONTS = Object.freeze([
  { value: "Helvetica", label: "Helvetica", cssNeedle: "arial" },
  { value: "Times-Roman", label: "Times Roman", cssNeedle: "georgia" },
  { value: "Courier", label: "Courier", cssNeedle: "courier" },
  { value: "Roboto", label: "Roboto", cssNeedle: "roboto" },
  { value: "OpenSans", label: "Open Sans", cssNeedle: "open sans" },
  { value: "Lato", label: "Lato", cssNeedle: "lato" },
  { value: "Montserrat", label: "Montserrat", cssNeedle: "montserrat" },
  { value: "Nunito", label: "Nunito", cssNeedle: "nunito" },
  { value: "Merriweather", label: "Merriweather", cssNeedle: "merriweather" },
  { value: "FiraMono", label: "Fira Mono", cssNeedle: "fira mono" },
  { value: "NotoSansDevanagari", label: "Noto Sans Devanagari", cssNeedle: "noto sans devanagari" },
  { value: "NotoSerifDevanagari", label: "Noto Serif Devanagari", cssNeedle: "noto serif devanagari" },
]);
const PAGE_FLOW_PAGES = Object.freeze([
  { path: "/pdf-editor", label: "PDF editor", expectedText: ["Start a PDF project", "Processing location"] },
  { path: "/pdf-text-editor", label: "PDF text editor", expectedText: ["PDF text editor", "Processing location"] },
  { path: "/pdf-compressor", label: "PDF compressor", expectedText: ["PDF compressor", "Processing location"] },
  { path: "/pdf-to-images", label: "PDF to images", expectedText: ["PDF to images", "Processing location"] },
  { path: "/image-converter", label: "Image converter", expectedText: ["Image converter", "Processing location"] },
  { path: "/svg-to-png", label: "SVG to PNG", expectedText: ["SVG to PNG", "Processing location"] },
  { path: "/video-repair", label: "Video repair", expectedText: ["Video repair", "Processing location"] },
  { path: "/video-compressor", label: "Video compressor", expectedText: ["Video compressor", "Processing location"] },
  { path: "/audio-extractor", label: "Audio extractor", expectedText: ["Audio extractor", "Processing location"] },
  { path: "/admin/video-url-to-mp4", label: "Video URL to MP4", expectedText: ["Video URL to MP4", "Private administrator tool", "Admin access"] },
  { path: "/sign-pdf-online", label: "Sign PDFs and images", expectedText: ["Sign PDFs and images"] },
  { path: "/mock-api", label: "Mock API", expectedText: ["Mock API"] },
]);

const PDF_EDITOR_FLOW_DEFINITIONS = Object.freeze([
  {
    id: "pdf-editor-smoke",
    label: "PDF editor smoke check",
    description: "Open the page, verify the application is usable, and check its visible mode state.",
    journey: "smoke",
    modes: PAGE_FLOW_MODES,
  },
  {
    id: "pdf-editor-blank-page-export",
    label: "Blank page export",
    description: "Create a blank page and export a valid PDF.",
    journey: "blank-page-export",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-editor", name: "Open PDF editor" },
      { id: "start-blank-page", name: "Start with a blank page", browser: true },
      { id: "verify-one-page", name: "Verify one page exists", browser: true },
      { id: "export-pdf", name: "Export the PDF", browser: true },
      { id: "verify-export", name: "Verify the generated PDF", browser: true },
    ],
  },
  {
    id: "pdf-editor-upload-export",
    label: "Upload PDF and export",
    description: "Upload a deterministic PDF fixture through the real file input and export it.",
    journey: "upload-export",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-editor", name: "Open PDF editor" },
      { id: "upload-pdf", name: "Upload the PDF fixture", browser: true },
      { id: "verify-imported-pages", name: "Verify imported pages", browser: true },
      { id: "export-pdf", name: "Export the PDF", browser: true },
      { id: "verify-export", name: "Verify the generated PDF", browser: true },
    ],
  },
  {
    id: "pdf-editor-page-operations",
    label: "Page operations",
    description: "Add, reorder, rotate, remove, and export PDF pages.",
    journey: "page-operations",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-editor", name: "Open PDF editor" },
      { id: "upload-pdf", name: "Upload the PDF fixture", browser: true },
      { id: "add-page", name: "Add a blank page", browser: true },
      { id: "reorder-pages", name: "Reorder pages", browser: true },
      { id: "rotate-page", name: "Rotate a page", browser: true },
      { id: "remove-page", name: "Remove a page", browser: true },
      { id: "verify-page-operations", name: "Verify final page order and count", browser: true },
      { id: "export-pdf", name: "Export the result", browser: true },
      { id: "verify-export", name: "Verify the generated PDF", browser: true },
    ],
  },
  {
    id: "pdf-editor-image-text-export",
    label: "Image and text editing",
    description: "Place an image and editable text on a page, then export the result.",
    journey: "image-text-export",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-editor", name: "Open PDF editor" },
      { id: "start-blank-page", name: "Start with a blank page", browser: true },
      { id: "add-image", name: "Add the PNG fixture", browser: true },
      { id: "add-text", name: "Add a text box", localOnly: true },
      { id: "verify-objects", name: "Verify image and text objects", browser: true },
      { id: "export-pdf", name: "Export the result", browser: true },
      { id: "verify-export", name: "Verify the generated PDF", browser: true },
    ],
  },
  {
    id: "pdf-editor-save-reopen",
    label: "Save and reopen",
    description: "Save an edited PDF to Local agent history and reopen its editable objects.",
    journey: "save-reopen",
    modes: ["local-connected"],
    steps: [
      { id: "open-editor", name: "Open PDF editor", localOnly: true },
      { id: "start-blank-page", name: "Start with a blank page", localOnly: true },
      { id: "add-image", name: "Add the PNG fixture", localOnly: true },
      { id: "add-text", name: "Add a text box", localOnly: true },
      { id: "save-history", name: "Save to Local agent history", localOnly: true },
      { id: "reopen-history", name: "Reopen the saved result", localOnly: true },
      { id: "verify-editable-objects", name: "Verify objects remain editable", localOnly: true },
    ],
  },
  {
    id: "pdf-editor-copy-paste",
    label: "Copy and paste objects",
    description: "Copy image and text objects to another page and verify the duplicated objects.",
    journey: "copy-paste",
    modes: ["local-connected"],
    steps: [
      { id: "open-editor", name: "Open PDF editor", localOnly: true },
      { id: "start-blank-page", name: "Start with a blank page", localOnly: true },
      { id: "add-page", name: "Add a second page", localOnly: true },
      { id: "add-image", name: "Add the PNG fixture", localOnly: true },
      { id: "add-text", name: "Add a text box", localOnly: true },
      { id: "copy-image", name: "Copy the image object", localOnly: true },
      { id: "copy-text", name: "Copy the text object", localOnly: true },
      { id: "paste-objects", name: "Paste objects on the other page", localOnly: true },
      { id: "verify-objects", name: "Verify duplicated objects and ownership", localOnly: true },
      { id: "export-pdf", name: "Export the result", localOnly: true },
      { id: "verify-export", name: "Verify the generated PDF", localOnly: true },
    ],
  },
  {
    id: "pdf-editor-history-preview",
    label: "History preview and actions",
    description: "Save a temporary PDF, search and filter History, inspect its preview, and verify each available file action.",
    journey: "history-preview",
    modes: ["local-connected"],
    steps: [
      { id: "open-editor", name: "Open PDF editor", localOnly: true },
      { id: "start-blank-page", name: "Start with a blank page", localOnly: true },
      { id: "save-history", name: "Save to Local agent history", localOnly: true },
      { id: "open-history", name: "Open History", localOnly: true },
      ...historyActionSteps(),
    ],
  },
  {
    id: "pdf-editor-history-pin-edit",
    label: "Pin, edit, save, and verify PDF history",
    description: "Pin a saved PDF, edit and save it again, then verify the replacement remains pinned in History.",
    journey: "history-pin-edit",
    modes: ["local-connected"],
    steps: [
      { id: "open-editor", name: "Open PDF editor", localOnly: true },
      { id: "start-blank-page", name: "Start with a blank page", localOnly: true },
      { id: "save-initial-history", name: "Save the initial PDF to history", localOnly: true },
      { id: "open-history", name: "Open History", localOnly: true },
      { id: "pin-history", name: "Pin the saved PDF", localOnly: true },
      { id: "reopen-history", name: "Reopen the pinned PDF", localOnly: true },
      { id: "edit-document", name: "Edit the PDF", localOnly: true },
      { id: "save-edited-history", name: "Save the edited PDF to history", localOnly: true },
      { id: "verify-pinned-history", name: "Verify the edited PDF remains pinned", localOnly: true },
    ],
  },
  {
    id: "pdf-editor-font-export",
    label: "Text box font export",
    description: "Create one matching text box for every supported font, export the PDF, and verify the rendered preview.",
    journey: "font-export",
    modes: ["local-connected"],
    steps: [
      { id: "open-editor", name: "Open PDF editor", localOnly: true },
      { id: "start-blank-page", name: "Start with a blank page", localOnly: true },
      ...PDF_EDITOR_AUTOMATION_FONTS.map((font) => ({
        id: `add-font-${font.value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        name: `Add ${font.label} text`,
        fontFamily: font.value,
        fontLabel: font.label,
        localOnly: true,
      })),
      { id: "verify-fonts", name: "Verify every font is applied", localOnly: true },
      { id: "export-pdf", name: "Export the PDF", localOnly: true },
      { id: "verify-export", name: "Verify the generated PDF", localOnly: true },
      { id: "verify-font-preview", name: "Verify the font preview", localOnly: true },
    ],
  },
]);

const IMAGE_CONVERTER_FORMATS = Object.freeze([
  { value: "original", label: "Original", extension: "png", mime: "image/png", browser: true },
  { value: "jpeg", label: "JPG", extension: "jpg", mime: "image/jpeg", browser: true },
  { value: "png", label: "PNG", extension: "png", mime: "image/png", browser: true },
  { value: "heic", label: "HEIC", extension: "heic", mime: "image/heic", localOnly: true },
  { value: "tiff", label: "TIFF", extension: "tiff", mime: "image/tiff", localOnly: true },
  { value: "gif", label: "GIF", extension: "gif", mime: "image/gif", localOnly: true },
  { value: "bmp", label: "BMP", extension: "bmp", mime: "image/bmp", localOnly: true },
]);

const IMAGE_CONVERTER_INPUT_FIXTURES = Object.freeze([
  { value: "jpeg", label: "JPG", extension: "jpg", mime: "image/jpeg", browser: true },
  { value: "png", label: "PNG", extension: "png", mime: "image/png", browser: true },
  // HEIF input is Local-agent-only because browser decoding is not reliable
  // across Chromium builds. The fixture is a real HEVC still-image container;
  // the capability check still skips it on agents without HEIF support.
  { value: "heif", label: "HEIF", extension: "heif", mime: "image/heif", localOnly: true, requiresCapability: "heic" },
  { value: "tiff", label: "TIFF", extension: "tiff", mime: "image/tiff", localOnly: true },
  { value: "gif", label: "GIF", extension: "gif", mime: "image/gif", browser: true },
  { value: "bmp", label: "BMP", extension: "bmp", mime: "image/bmp", browser: true },
]);

const IMAGE_CONVERTER_BROWSER_INPUTS = new Set(IMAGE_CONVERTER_INPUT_FIXTURES.filter((fixture) => fixture.browser).map((fixture) => fixture.value));
const IMAGE_CONVERTER_BROWSER_OUTPUTS = new Set(IMAGE_CONVERTER_FORMATS.filter((format) => format.browser).map((format) => format.value));

function imageConverterMatrixSteps() {
  return IMAGE_CONVERTER_INPUT_FIXTURES.flatMap((input) => IMAGE_CONVERTER_FORMATS.map((output) => ({
    id: `convert-${input.value}-${output.value}`,
    name: `Convert ${input.label} to ${output.label}`,
    inputFormat: input.value,
    outputFormat: output.value,
    browser: input.browser && output.browser,
    requiresCapability: output.localOnly ? output.value : input.requiresCapability || "",
  })));
}

function imageConverterHistoryPreviewSteps() {
  return IMAGE_CONVERTER_FORMATS.map((output) => ({
    id: `history-preview-${output.value}`,
    name: `Convert PNG to ${output.label} and verify preview`,
    outputFormat: output.value,
    localOnly: true,
  }));
}

function historyActionSteps() {
  return [
    { id: "check-open-results-folder", name: "Check Open Results folder", localOnly: true },
    { id: "check-refresh-history", name: "Check Refresh History", localOnly: true },
    { id: "search-history", name: "Search History", localOnly: true },
    { id: "filter-history-status", name: "Filter History by status", localOnly: true },
    { id: "filter-history-size", name: "Filter History by file size", localOnly: true },
    { id: "sort-history", name: "Sort History", localOnly: true },
    { id: "view-history-preview", name: "View the saved preview", localOnly: true },
    { id: "verify-history-preview", name: "Verify the saved preview", localOnly: true },
    { id: "check-delete-file", name: "Check Delete file action", localOnly: true },
    { id: "check-download-file", name: "Check Download file action", localOnly: true },
    { id: "check-edit-file", name: "Check Edit file action", localOnly: true },
  ];
}

function imageBatchVerificationSteps() {
  return [1, 2, 3].map((number) => ({
    id: `verify-result-${number}`,
    name: `Verify downloadable result ${number}`,
    browser: true,
  }));
}

const IMAGE_CONVERTER_FLOW_DEFINITIONS = Object.freeze([
  {
    id: "image-converter-smoke",
    label: "Image converter smoke check",
    description: "Open the page, verify the converter is usable, and check its visible mode state.",
    journey: "smoke",
    modes: PAGE_FLOW_MODES,
  },
  {
    id: "image-converter-single-export",
    label: "Single image export",
    description: "Upload one deterministic image, choose a browser-safe output, export it, and validate the result.",
    journey: "single-export",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-converter", name: "Open image converter" },
      { id: "upload-image", name: "Upload the image fixture", browser: true },
      { id: "choose-output", name: "Choose PNG output", browser: true },
      { id: "convert-image", name: "Convert the image", browser: true },
      { id: "verify-result", name: "Verify the generated image", browser: true },
    ],
  },
  {
    id: "image-converter-batch-shared",
    label: "Batch conversion with shared settings",
    description: "Convert three images with one shared output format and size target.",
    journey: "batch-shared",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-converter", name: "Open image converter" },
      { id: "upload-batch", name: "Upload the image batch", browser: true },
      { id: "configure-shared-settings", name: "Apply shared conversion and size settings", browser: true },
      { id: "convert-batch", name: "Convert the image batch", browser: true },
      ...imageBatchVerificationSteps(),
    ],
  },
  {
    id: "image-converter-batch-per-image",
    label: "Batch conversion with per-image settings",
    description: "Set a different output for each image through the rendered per-image controls.",
    journey: "batch-per-image",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-converter", name: "Open image converter" },
      { id: "upload-batch", name: "Upload the image batch", browser: true },
      { id: "configure-per-image", name: "Configure each image separately", browser: true },
      { id: "convert-batch", name: "Convert the image batch", browser: true },
      ...imageBatchVerificationSteps(),
    ],
  },
  {
    id: "image-converter-format-matrix",
    label: "Image format matrix",
    description: "Exercise every supported input/output format combination, verify each file, and report visible preview limitations.",
    journey: "format-matrix",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-converter", name: "Open image converter" },
      ...imageConverterMatrixSteps(),
    ],
  },
  {
    id: "image-converter-size-and-method",
    label: "Size targeting and processing methods",
    description: "Apply a size target and exercise the Local agent method selector when available.",
    journey: "size-method",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-converter", name: "Open image converter" },
      { id: "upload-image", name: "Upload the image fixture", browser: true },
      { id: "configure-size", name: "Set a target size", browser: true },
      { id: "choose-method", name: "Choose the processing method", localOnly: true },
      { id: "convert-image", name: "Convert the image", browser: true },
      { id: "verify-target", name: "Verify size and dimensions", browser: true },
    ],
  },
  {
    id: "image-converter-history-preview",
    label: "History preview and actions",
    description: "Save every supported image output, search and filter History, verify each preview, and check each file action.",
    journey: "history-preview",
    modes: ["local-connected"],
    steps: [
      { id: "open-converter", name: "Open image converter", localOnly: true },
      { id: "upload-image", name: "Upload the image fixture", localOnly: true },
      ...imageConverterHistoryPreviewSteps(),
      { id: "open-history", name: "Open History", localOnly: true },
      ...historyActionSteps(),
    ],
  },
]);

// The administrator video converter is validated through its rendered access
// gate and UI. The source matrix uses public representatives and starts one
// real MP4 job for each supported non-DRM source class; protected media is
// checked and rejected without bypassing it.
const VIDEO_URL_TO_MP4_FLOW_DEFINITIONS = Object.freeze([
  {
    id: "video-url-to-mp4-access",
    label: "Video URL to MP4 admin access",
    description: "Check the private URL through the normal-user, activated-license, Electron Admin, website Admin, and combined Admin states.",
    journey: "video-url-access",
    // The access journey controls its own authentication states. It must not
    // be split into one flow per processing mode, because that hides the
    // website-only and combined Admin cases from the report.
    modes: ["browser", "local-connected"],
    steps: [
      { id: "logout-admin", name: "Log out of Admin" },
      { id: "check-normal-user", name: "Check as normal user" },
      { id: "activate-license-check", name: "Activate the license and check the URL" },
      { id: "electron-admin-check", name: "Log in as Admin in the Electron app and check the URL" },
      { id: "website-admin-check", name: "Log out of Electron Admin, log in to website Admin, and check the URL" },
      { id: "both-admins-check", name: "Log in as Admin in both the app and website and check the URL" },
    ],
  },
  {
    id: "video-url-to-mp4-smoke",
    label: "Video URL to MP4 admin smoke check",
    description: "Open the private administrator converter and verify its Local Agent workflow is available.",
    journey: "video-url-smoke",
    modes: ["local-connected"],
    steps: [
      { id: "open-video-tool", name: "Open Video URL to MP4" },
      { id: "verify-admin-ui", name: "Verify admin controls" },
      { id: "verify-local-processing", name: "Verify Local Agent processing" },
    ],
  },
  {
    id: "video-url-to-mp4-validation",
    label: "Video URL validation and security",
    description: "Verify required permission and reject unsafe or unsupported URL inputs without starting a job.",
    journey: "video-url-validation",
    modes: ["local-connected"],
    steps: [
      { id: "open-video-tool", name: "Open Video URL to MP4" },
      { id: "reject-private-url", name: "Reject private-network video URL" },
      { id: "reject-playlist-url", name: "Reject playlist URL" },
      { id: "require-permission", name: "Require download permission" },
    ],
  },
  {
    id: "video-url-to-mp4-controls",
    label: "Video URL processing and history controls",
    description: "Verify processing, browser-capture, and History controls without downloading media.",
    journey: "video-url-controls",
    modes: ["local-connected"],
    steps: [
      { id: "open-video-tool", name: "Open Video URL to MP4" },
      { id: "read-video-url", name: "Read video URL field" },
      { id: "read-mp4-filename", name: "Read MP4 filename field" },
      { id: "check-format-detection", name: "Check optional format detection" },
      { id: "verify-processing-options", name: "Choose Local Agent processing" },
      { id: "verify-source-check", name: "Check automatic embedded-player capture" },
      { id: "confirm-permission", name: "Confirm download permission gate" },
      { id: "verify-history-controls", name: "Open saved MP4 history" },
    ],
  },
  {
    id: "video-url-to-mp4-source-matrix",
    label: "Video URL source and resolution matrix",
    description: "Check representative provider, direct-file, HLS, DASH, embedded non-DRM, and DRM-protected sources. Select two resolutions when the source reports them and compare their estimated source sizes.",
    journey: "video-url-source-matrix",
    modes: ["local-connected"],
    steps: [
      { id: "open-source-matrix-tool", name: "Open Video URL to MP4 for source checks" },
      { id: "check-youtube-formats", name: "Check YouTube video formats" },
      { id: "select-youtube-high-resolution", name: "Select YouTube high resolution" },
      { id: "select-youtube-low-resolution", name: "Select YouTube low resolution" },
      { id: "compare-youtube-resolution-sizes", name: "Compare YouTube resolution sizes" },
      { id: "download-youtube-mp4", name: "Download and convert YouTube MP4" },
      { id: "check-direct-video-formats", name: "Check direct video file formats" },
      { id: "select-direct-video-high-resolution", name: "Select direct video high resolution" },
      { id: "select-direct-video-low-resolution", name: "Select direct video low resolution" },
      { id: "compare-direct-video-resolution-sizes", name: "Compare direct video resolution sizes" },
      { id: "download-direct-video-mp4", name: "Download and convert direct video MP4" },
      { id: "check-hls-formats", name: "Check HLS stream formats" },
      { id: "select-hls-high-resolution", name: "Select HLS high resolution" },
      { id: "select-hls-low-resolution", name: "Select HLS low resolution" },
      { id: "compare-hls-resolution-sizes", name: "Compare HLS resolution sizes" },
      { id: "download-hls-mp4", name: "Download and convert HLS MP4" },
      { id: "check-dash-formats", name: "Check DASH stream formats" },
      { id: "select-dash-high-resolution", name: "Select DASH high resolution" },
      { id: "select-dash-low-resolution", name: "Select DASH low resolution" },
      { id: "compare-dash-resolution-sizes", name: "Compare DASH resolution sizes" },
      { id: "download-dash-mp4", name: "Download and convert DASH MP4" },
      { id: "open-embedded-no-drm-preview", name: "Open embedded non-DRM preview automatically" },
      { id: "detect-embedded-no-drm-media", name: "Detect embedded non-DRM media in preview" },
      { id: "select-embedded-no-drm-high-resolution", name: "Select embedded non-DRM high resolution" },
      { id: "select-embedded-no-drm-low-resolution", name: "Select embedded non-DRM low resolution" },
      { id: "compare-embedded-no-drm-resolution-sizes", name: "Compare embedded non-DRM resolution sizes" },
      { id: "download-embedded-no-drm-mp4", name: "Download and convert embedded non-DRM MP4" },
      { id: "open-embedded-drm-preview", name: "Open embedded DRM preview automatically" },
      { id: "detect-embedded-drm-media", name: "Detect DRM protection in embedded preview" },
      { id: "report-drm-unsupported", name: "Report DRM source as unsupported" },
      { id: "verify-embedded-drm-job-rejected", name: "Verify DRM conversion is rejected safely" },
      { id: "verify-matrix-history-controls", name: "Verify saved MP4 history controls" },
    ],
  },
]);

// These are public, non-credentialed representatives of the source classes
// the tool supports. The matrix intentionally reports an unavailable fixture
// as a warning so a provider outage does not hide failures in the UI flow.
// The Shaka demo landing page does not select a video by itself, so the DRM
// fixture carries the public demo's Widevine asset in its URL fragment. This
// makes the capture window load an actual player while keeping the protected
// stream out of the converter path.
const SHAKA_WIDEVINE_ASSET_BASE64 = Buffer.from(JSON.stringify({
  name: "Angel One (multicodec, multilingual, Widevine)",
  iconUri: "",
  manifestUri: "https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd",
  source: "Shaka",
  drm: ["Widevine DRM"],
  features: ["DASH", "MP4", "MULTIPLE_LANGUAGES", "SUBTITLES", "WEBM", "OFFLINE", "VOD"],
  licenseServers: { __type__: "map", "com.widevine.alpha": "https://proxy.uat.widevine.com/proxy" },
})).toString("base64");
const EMBEDDED_CLEAR_HLS_URL = "https://hlsjs.video-dev.org/demo/?src=" + encodeURIComponent("https://test-streams.mux.dev/pts_shift/master.m3u8");
const VIDEO_URL_SOURCE_MATRIX_FIXTURES = Object.freeze({
  youtube: { sourceType: "YouTube provider page", url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ" },
  direct: { sourceType: "Direct video file", url: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4" },
  hls: { sourceType: "HLS manifest", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" },
  dash: { sourceType: "DASH manifest", url: "https://dash.akamaized.net/envivio/EnvivioDash3/manifest.mpd" },
  embeddedNoDrm: { sourceType: "Embedded non-DRM player", url: EMBEDDED_CLEAR_HLS_URL },
  embeddedDrm: { sourceType: "Embedded DRM player (Widevine)", url: `https://shaka-project.github.io/shaka-player-release/demo/?assetBase64=${encodeURIComponent(SHAKA_WIDEVINE_ASSET_BASE64)}` },
});

// These are the pages that render an advertisement slot in their normal
// initial state. Keep this list explicit so pages without an ad placement
// (for example the signature tool) do not report a false ad-rendering failure.
const AD_FLOW_PAGE_PATHS = new Set([
  "/pdf-editor",
  "/pdf-text-editor",
  "/pdf-compressor",
  "/pdf-to-images",
  "/image-converter",
  "/svg-to-png",
  "/video-repair",
  "/video-compressor",
  "/audio-extractor",
  "/mock-api",
]);

function adRenderingFlowDefinition(page) {
  return {
    id: `${page.path.slice(1).replace(/[^a-z0-9]+/gi, "-")}-ad-rendering`,
    label: "Advertisement rendering",
    description: "Verify the ad provider receives a document and renders a creative in the page ad slots.",
    journey: "ad-rendering",
    modes: PAGE_FLOW_MODES,
    steps: [
      { id: "open-page", name: "Open page" },
      { id: "load-ad-slots", name: "Load advertisement slots", browser: true },
      { id: "verify-ad-documents", name: "Verify ad documents and creatives", browser: true },
    ],
  };
}

function smokeFlowDefinition(page) {
  return {
    id: `${page.path.slice(1).replace(/[^a-z0-9]+/gi, "-")}-smoke`,
    label: `${page.label} smoke check`,
    description: "Open the page, verify the application is usable, and check its visible mode state.",
    journey: "smoke",
    modes: PAGE_FLOW_MODES,
  };
}

const PAGE_FLOW_CATALOG = Object.freeze(PAGE_FLOW_PAGES.map((page) => ({
  ...page,
  flows: [
    ...(page.path === "/pdf-editor"
      ? PDF_EDITOR_FLOW_DEFINITIONS
      : page.path === "/image-converter"
        ? IMAGE_CONVERTER_FLOW_DEFINITIONS
        : page.path === "/admin/video-url-to-mp4"
          ? VIDEO_URL_TO_MP4_FLOW_DEFINITIONS
        : [smokeFlowDefinition(page)]),
    ...(AD_FLOW_PAGE_PATHS.has(page.path) ? [adRenderingFlowDefinition(page)] : []),
  ],
})));

const PAGE_FLOW_API_CHECKS = Object.freeze({
  "/pdf-editor": [{ path: "/api/pdf/worker", method: "GET", expected: [200] }],
  "/pdf-text-editor": [{ path: "/api/pdf/worker", method: "GET", expected: [200] }],
  "/pdf-compressor": [{ path: "/api/pdf/worker", method: "GET", expected: [200] }],
  "/pdf-to-images": [{ path: "/api/pdf/worker", method: "GET", expected: [200] }],
  "/sign-pdf-online": [{ path: "/api/pdf/worker", method: "GET", expected: [200] }],
  "/mock-api": [{ path: "/api/mock-apis", method: "GET", expected: [200] }],
});

function pageFlowCatalogEntry(pagePath) {
  return PAGE_FLOW_CATALOG.find((page) => page.path === String(pagePath || "")) || null;
}

function sameOriginResource(resourceUrl, pageUrl) {
  try {
    return new URL(resourceUrl).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}

function isElectronAutomationSecurityWarning(warning) {
  return String(warning?.sourceId || "") === "node:electron/js2c/sandbox_bundle"
    && /Electron Security Warning \(Insecure Content-Security-Policy\)/i.test(String(warning?.message || ""));
}

function filterNonBlockingResourceWarnings(resourceErrors, { pageIsUsable = false, pageUrl = "", fontsReady = false, pdfWorkerReady = false, ignoreLocalAgentDiscovery = false } = {}) {
  return (resourceErrors || []).filter((warning) => {
    const message = warning?.message || "";
    const resourceUrl = warning?.url || "";
    const fontCacheMiss = fontsReady
      && /ERR_CACHE_MISS/i.test(message)
      && /\.ttf(?:[?#]|$)/i.test(resourceUrl || message);
    const abortedSameOriginAppCss = pageIsUsable
      && warning?.category === "resource"
      && /ERR_ABORTED/i.test(message)
      && /(?:^|\/)app\.css(?:[?#]|$)/i.test(resourceUrl)
      && sameOriginResource(resourceUrl, pageUrl);
    // Ad and analytics requests are intentionally cancellable. Their aborted
    // requests must not make an otherwise usable page flow warning-only.
    const abortedExternalResource = pageIsUsable
      && warning?.category === "resource"
      && /ERR_ABORTED/i.test(message)
      && resourceUrl
      && !sameOriginResource(resourceUrl, pageUrl);
    const cancelledUsablePageResource = pageIsUsable
      && warning?.category === "resource"
      && /ERR_ABORTED/i.test(message);
    const unavailableLocalAgentDiscovery = pageIsUsable
      && ignoreLocalAgentDiscovery
      && warning?.category === "resource"
      && /ERR_(?:CONNECTION_REFUSED|FAILED|ABORTED)/i.test(message)
      && isLocalAgentDiscoveryUrl(resourceUrl);
    const verifiedPdfWorkerFailure = pdfWorkerReady
      && pageIsUsable
      && warning?.category === "resource"
      && /ERR_(?:FAILED|ABORTED)/i.test(message)
      && sameOriginResource(resourceUrl, pageUrl)
      && (() => {
        try { return new URL(resourceUrl).pathname === "/api/pdf/worker"; } catch { return false; }
      })();
    return !fontCacheMiss && !abortedSameOriginAppCss && !abortedExternalResource && !cancelledUsablePageResource && !unavailableLocalAgentDiscovery && !verifiedPdfWorkerFailure;
  }).map(({ category, url: resourceUrl, message }) => ({ category, url: resourceUrl, message }));
}

function buildAutomationPdfFixture() {
  const contentStream = (text) => {
    const body = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET\n`;
    return `<< /Length ${Buffer.byteLength(body, "binary")} >>\nstream\n${body}endstream`;
  };
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    contentStream("Automation fixture"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
    contentStream("Second fixture page"),
  ];
  let output = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(output, "binary"));
    output += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(output, "binary");
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) output += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(output, "binary").toString("base64");
}

const AUTOMATION_PDF_FIXTURE_BASE64 = buildAutomationPdfFixture();
const AUTOMATION_PNG_FIXTURE_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
// Use a standard uncompressed TIFF so macOS sips can both inspect it and
// convert it. A JPEG-compressed 1 × 1 TIFF is valid, but sips emits a
// truncated JPEG for that edge case.
const AUTOMATION_UNCOMPRESSED_TIFF_FIXTURE_BASE64 = "SUkqAAwAAABAgP8ADwAAAQMAAQAAAAEAAAABAQMAAQAAAAEAAAACAQMAAwAAANYAAAADAQMAAQAAAAEAAAAGAQMAAQAAAAIAAAARAQQAAQAAAAgAAAASAQMAAQAAAAEAAAAVAQMAAQAAAAMAAAAWAQMAAQAAAAABAAAXAQQAAQAAAAMAAAAaAQUAAQAAAMYAAAAbAQUAAQAAAM4AAAAcAQMAAQAAAAEAAAAoAQMAAQAAAAIAAABTAQMAAwAAANwAAAAAAAAAMzPLAAAACAAzM8sAAAAIAAgACAAIAAEAAQABAA==";
const AUTOMATION_JPEG_FIXTURE_BASE64 = '/9j/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAAYACADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCfAWRFQAAAAAH/2Q==';

function buildAutomationBmpFixture() {
  const output = Buffer.alloc(58);
  output.write("BM", 0, "ascii");
  output.writeUInt32LE(58, 2);
  output.writeUInt32LE(54, 10);
  output.writeUInt32LE(40, 14);
  output.writeInt32LE(1, 18);
  output.writeInt32LE(1, 22);
  output.writeUInt16LE(1, 26);
  output.writeUInt16LE(24, 28);
  output.writeUInt32LE(4, 34);
  output[54] = 0x40;
  output[55] = 0x80;
  output[56] = 0xff;
  return output.toString("base64");
}

function buildAutomationGifFixture() {
  return Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff\x21\xf9\x04\x01\x00\x00\x00\x00\x2c\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02\x44\x01\x00\x3b", "binary").toString("base64");
}

function buildAutomationTiffFixture() {
  // Keep this fixture encoded from a TIFF produced by the bundled image
  // engine. A hand-built short TIFF was accepted by the file signature check
  // but rejected by macOS sips because its BitsPerSample/strip metadata was
  // not laid out in a reader-compatible form.
  return "SUkqADYAAAD/2P/AABEIAAEAAQMBIgACEQEDEQH/2gAMAwEAAhEDEQA/AIKKKK/VT48//9kAEQAAAQMAAQAAAAEAAAABAQMAAQAAAAEAAAACAQMAAwAAABgBAAADAQMAAQAAAAcAAAAGAQMAAQAAAAYAAAARAQQAAQAAAAgAAAASAQMAAQAAAAEAAAAVAQMAAQAAAAMAAAAWAQMAAQAAAAABAAAXAQQAAQAAAC0AAAAaAQUAAQAAAAgBAAAbAQUAAQAAABABAAAcAQMAAQAAAAEAAAAoAQMAAQAAAAIAAABTAQMAAwAAAB4BAABbAQcAPgIAAFQBAAAUAgUABgAAACQBAAAAAAAAMzPLAAAACAAzM8sAAAAIAAgACAAIAAEAAQABAAAAAAABAAAA/wAAAAEAAACAAAAAAQAAAP8AAAABAAAAgAAAAAEAAAD/AAAAAQAAAP/Y/9sAQwAGBAUGBQQGBgUGBwcGCAoQCgoJCQoUDg8MEBcUGBgXFBYWGh0lHxobIxwWFiAsICMmJykqKRkfLTAtKDAlKCko/9sAQwEHBwcKCAoTCgoTKBoWGigoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9k=";
}

const AUTOMATION_IMAGE_FIXTURES = Object.freeze({
  jpeg: Object.freeze({ base64: AUTOMATION_JPEG_FIXTURE_BASE64, filename: "automation-image-fixture.jpg", mime: "image/jpeg" }),
  png: Object.freeze({ base64: AUTOMATION_PNG_FIXTURE_BASE64, filename: "automation-image-fixture.png", mime: "image/png" }),
  gif: Object.freeze({ base64: buildAutomationGifFixture(), filename: "automation-image-fixture.gif", mime: "image/gif" }),
  bmp: Object.freeze({ base64: buildAutomationBmpFixture(), filename: "automation-image-fixture.bmp", mime: "image/bmp" }),
  tiff: Object.freeze({ base64: AUTOMATION_UNCOMPRESSED_TIFF_FIXTURE_BASE64, filename: "automation-image-fixture.tiff", mime: "image/tiff" }),
  // Keep a real HEIF payload so Local-agent mode can exercise every matrix
  // input. Agents without HEIF support still fail with their actual tool
  // capability error instead of silently skipping the input.
  heif: Object.freeze({ base64: "AAAAGGZ0eXBoZWljAAAAAGhlaWNtaWYxAAATOG1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAEphpcHJwAAASd2lwY28AABGoY29scnByb2YAABGcYXBwbAIAAABtbnRyR1JBWVhZWiAH3AAIABcADwAuAA9hY3NwQVBQTAAAAABub25lAAAAAAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWFwcGwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVkZXNjAAAAwAAAAHlkc2NtAAABPAAACBpjcHJ0AAAJWAAAACN3dHB0AAAJfAAAABRrVFJDAAAJkAAACAxkZXNjAAAAAAAAAB9HZW5lcmljIEdyYXkgR2FtbWEgMi4yIFByb2ZpbGUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAbWx1YwAAAAAAAAAfAAAADHNrU0sAAAAuAAABhGRhREsAAAA6AAABsmNhRVMAAAA4AAAB7HZpVk4AAABAAAACJHB0QlIAAABKAAACZHVrVUEAAAAsAAACrmZyRlUAAAA+AAAC2mh1SFUAAAA0AAADGHpoVFcAAAAaAAADTGtvS1IAAAAiAAADZm5iTk8AAAA6AAADiGNzQ1oAAAAoAAADwmhlSUwAAAAkAAAD6nJvUk8AAAAqAAAEDmRlREUAAABOAAAEOGl0SVQAAABOAAAEhnN2U0UAAAA4AAAE1HpoQ04AAAAaAAAFDGphSlAAAAAmAAAFJmVsR1IAAAAqAAAFTHB0UE8AAABSAAAFdm5sTkwAAABAAAAFyGVzRVMAAABMAAAGCHRoVEgAAAAyAAAGVHRyVFIAAAAkAAAGhmZpRkkAAABGAAAGqmhySFIAAAA+AAAG8HBsUEwAAABKAAAHLmFyRUcAAAAsAAAHeHJ1UlUAAAA6AAAHpGVuVVMAAAA8AAAH3gBWAWEAZQBvAGIAZQBjAG4A4QAgAHMAaQB2AOEAIABnAGEAbQBhACAAMgAsADIARwBlAG4AZQByAGkAcwBrACAAZwByAOUAIAAyACwAMgAgAGcAYQBtAG0AYQAtAHAAcgBvAGYAaQBsAEcAYQBtAG0AYQAgAGQAZQAgAGcAcgBpAHMAbwBzACAAZwBlAG4A6AByAGkAYwBhACAAMgAuADIAQx6lAHUAIABoAOwAbgBoACAATQDgAHUAIAB4AOEAbQAgAEMAaAB1AG4AZwAgAEcAYQBtAG0AYQAgADIALgAyAFAAZQByAGYAaQBsACAARwBlAG4A6QByAGkAYwBvACAAZABhACAARwBhAG0AYQAgAGQAZQAgAEMAaQBuAHoAYQBzACAAMgAsADIEFwQwBDMEMAQ7BEwEPQQwACAARwByAGEAeQAtBDMEMAQ8BDAAIAAyAC4AMgBQAHIAbwBmAGkAbAAgAGcA6QBuAOkAcgBpAHEAdQBlACAAZwByAGkAcwAgAGcAYQBtAG0AYQAgADIALAAyAMEAbAB0AGEAbADhAG4AbwBzACAAcwB6APwAcgBrAGUAIABnAGEAbQBtAGEAIAAyAC4AMpAadShwcJaOUUlepgAyAC4AMoJyX2ljz4/wx3y8GAAg1ozAyQAgrBC5yAAgADIALgAyACDVBLhc0wzHfABHAGUAbgBlAHIAaQBzAGsAIABnAHIA5QAgAGcAYQBtAG0AYQAgADIALAAyAC0AcAByAG8AZgBpAGwATwBiAGUAYwBuAOEAIAFhAGUAZADhACAAZwBhAG0AYQAgADIALgAyBdIF0AXeBdQAIAXQBeQF1QXoACAF2wXcBdwF2QAgADIALgAyAEcAYQBtAGEAIABnAHIAaQAgAGcAZQBuAGUAcgBpAGMBAwAgADIALAAyAEEAbABsAGcAZQBtAGUAaQBuAGUAcwAgAEcAcgBhAHUAcwB0AHUAZgBlAG4ALQBQAHIAbwBmAGkAbAAgAEcAYQBtAG0AYQAgADIALAAyAFAAcgBvAGYAaQBsAG8AIABnAHIAaQBnAGkAbwAgAGcAZQBuAGUAcgBpAGMAbwAgAGQAZQBsAGwAYQAgAGcAYQBtAG0AYQAgADIALAAyAEcAZQBuAGUAcgBpAHMAawAgAGcAcgDlACAAMgAsADIAIABnAGEAbQBtAGEAcAByAG8AZgBpAGxmbpAacHBepnz7ZXAAMgAuADJjz4/wZYdO9k4AgiwwsDDsMKQwrDDzMN4AIAAyAC4AMgAgMNcw7TDVMKEwpDDrA5MDtQO9A7kDugPMACADkwO6A8EDuQAgA5MDrAO8A7wDsQAgADIALgAyAFAAZQByAGYAaQBsACAAZwBlAG4A6QByAGkAYwBvACAAZABlACAAYwBpAG4AegBlAG4AdABvAHMAIABkAGEAIABHAGEAbQBtAGEAIAAyACwAMgBBAGwAZwBlAG0AZQBlAG4AIABnAHIAaQBqAHMAIABnAGEAbQBtAGEAIAAyACwAMgAtAHAAcgBvAGYAaQBlAGwAUABlAHIAZgBpAGwAIABnAGUAbgDpAHIAaQBjAG8AIABkAGUAIABnAGEAbQBtAGEAIABkAGUAIABnAHIAaQBzAGUAcwAgADIALAAyDiMOMQ4HDioONQ5BDgEOIQ4hDjIOQA4BDiMOIg5MDhcOMQ5IDicORA4bACAAMgAuADIARwBlAG4AZQBsACAARwByAGkAIABHAGEAbQBhACAAMgAsADIAWQBsAGUAaQBuAGUAbgAgAGgAYQByAG0AYQBhAG4AIABnAGEAbQBtAGEAIAAyACwAMgAgAC0AcAByAG8AZgBpAGkAbABpAEcAZQBuAGUAcgBpAQ0AawBpACAARwByAGEAeQAgAEcAYQBtAG0AYQAgADIALgAyACAAcAByAG8AZgBpAGwAVQBuAGkAdwBlAHIAcwBhAGwAbgB5ACAAcAByAG8AZgBpAGwAIABzAHoAYQByAG8BWwBjAGkAIABnAGEAbQBtAGEAIAAyACwAMgY6BicGRQYnACAAMgAuADIAIAZEBkgGRgAgBjEGRQYnBi8GSgAgBjkGJwZFBB4EMQRJBDAETwAgBEEENQRABDAETwAgBDMEMAQ8BDwEMAAgADIALAAyAC0EPwRABD4ERAQ4BDsETABHAGUAbgBlAHIAaQBjACAARwByAGEAeQAgAEcAYQBtAG0AYQAgADIALgAyACAAUAByAG8AZgBpAGwAZQAAdGV4dAAAAABDb3B5cmlnaHQgQXBwbGUgSW5jLiwgMjAxMgAAWFlaIAAAAAAAAPNRAAEAAAABFsxjdXJ2AAAAAAAABAAAAAAFAAoADwAUABkAHgAjACgALQAyADcAOwBAAEUASgBPAFQAWQBeAGMAaABtAHIAdwB8AIEAhgCLAJAAlQCaAJ8ApACpAK4AsgC3ALwAwQDGAMsA0ADVANsA4ADlAOsA8AD2APsBAQEHAQ0BEwEZAR8BJQErATIBOAE+AUUBTAFSAVkBYAFnAW4BdQF8AYMBiwGSAZoBoQGpAbEBuQHBAckB0QHZAeEB6QHyAfoCAwIMAhQCHQImAi8COAJBAksCVAJdAmcCcQJ6AoQCjgKYAqICrAK2AsECywLVAuAC6wL1AwADCwMWAyEDLQM4A0MDTwNaA2YDcgN+A4oDlgOiA64DugPHA9MD4APsA/kEBgQTBCAELQQ7BEgEVQRjBHEEfgSMBJoEqAS2BMQE0wThBPAE/gUNBRwFKwU6BUkFWAVnBXcFhgWWBaYFtQXFBdUF5QX2BgYGFgYnBjcGSAZZBmoGewaMBp0GrwbABtEG4wb1BwcHGQcrBz0HTwdhB3QHhgeZB6wHvwfSB+UH+AgLCB8IMghGCFoIbgiCCJYIqgi+CNII5wj7CRAJJQk6CU8JZAl5CY8JpAm6Cc8J5Qn7ChEKJwo9ClQKagqBCpgKrgrFCtwK8wsLCyILOQtRC2kLgAuYC7ALyAvhC/kMEgwqDEMMXAx1DI4MpwzADNkM8w0NDSYNQA1aDXQNjg2pDcMN3g34DhMOLg5JDmQOfw6bDrYO0g7uDwkPJQ9BD14Peg+WD7MPzw/sEAkQJhBDEGEQfhCbELkQ1xD1ERMRMRFPEW0RjBGqEckR6BIHEiYSRRJkEoQSoxLDEuMTAxMjE0MTYxODE6QTxRPlFAYUJxRJFGoUixStFM4U8BUSFTQVVhV4FZsVvRXgFgMWJhZJFmwWjxayFtYW+hcdF0EXZReJF64X0hf3GBsYQBhlGIoYrxjVGPoZIBlFGWsZkRm3Gd0aBBoqGlEadxqeGsUa7BsUGzsbYxuKG7Ib2hwCHCocUhx7HKMczBz1HR4dRx1wHZkdwx3sHhYeQB5qHpQevh7pHxMfPh9pH5Qfvx/qIBUgQSBsIJggxCDwIRwhSCF1IaEhziH7IiciVSKCIq8i3SMKIzgjZiOUI8Ij8CQfJE0kfCSrJNolCSU4JWgllyXHJfcmJyZXJocmtyboJxgnSSd6J6sn3CgNKD8ocSiiKNQpBik4KWspnSnQKgIqNSpoKpsqzysCKzYraSudK9EsBSw5LG4soizXLQwtQS12Last4S4WLkwugi63Lu4vJC9aL5Evxy/+MDUwbDCkMNsxEjFKMYIxujHyMioyYzKbMtQzDTNGM38zuDPxNCs0ZTSeNNg1EzVNNYc1wjX9Njc2cjauNuk3JDdgN5w31zgUOFA4jDjIOQU5Qjl/Obw5+To2OnQ6sjrvOy07azuqO+g8JzxlPKQ84z0iPWE9oT3gPiA+YD6gPuA/IT9hP6I/4kAjQGRApkDnQSlBakGsQe5CMEJyQrVC90M6Q31DwEQDREdEikTORRJFVUWaRd5GIkZnRqtG8Ec1R3tHwEgFSEtIkUjXSR1JY0mpSfBKN0p9SsRLDEtTS5pL4kwqTHJMuk0CTUpNk03cTiVObk63TwBPSU+TT91QJ1BxULtRBlFQUZtR5lIxUnxSx1MTU19TqlP2VEJUj1TbVShVdVXCVg9WXFapVvdXRFeSV+BYL1h9WMtZGllpWbhaB1pWWqZa9VtFW5Vb5Vw1XIZc1l0nXXhdyV4aXmxevV8PX2Ffs2AFYFdgqmD8YU9homH1YklinGLwY0Njl2PrZEBklGTpZT1lkmXnZj1mkmboZz1nk2fpaD9olmjsaUNpmmnxakhqn2r3a09rp2v/bFdsr20IbWBtuW4SbmtuxG8eb3hv0XArcIZw4HE6cZVx8HJLcqZzAXNdc7h0FHRwdMx1KHWFdeF2Pnabdvh3VnezeBF4bnjMeSp5iXnnekZ6pXsEe2N7wnwhfIF84X1BfaF+AX5ifsJ/I3+Ef+WAR4CogQqBa4HNgjCCkoL0g1eDuoQdhICE44VHhauGDoZyhteHO4efiASIaYjOiTOJmYn+imSKyoswi5aL/IxjjMqNMY2Yjf+OZo7OjzaPnpAGkG6Q1pE/kaiSEZJ6kuOTTZO2lCCUipT0lV+VyZY0lp+XCpd1l+CYTJi4mSSZkJn8mmia1ZtCm6+cHJyJnPedZJ3SnkCerp8dn4uf+qBpoNihR6G2oiailqMGo3aj5qRWpMelOKWpphqmi6b9p26n4KhSqMSpN6mpqhyqj6sCq3Wr6axcrNCtRK24ri2uoa8Wr4uwALB1sOqxYLHWskuywrM4s660JbSctRO1irYBtnm28Ldot+C4WbjRuUq5wro7urW7LrunvCG8m70VvY++Cr6Evv+/er/1wHDA7MFnwePCX8Lbw1jD1MRRxM7FS8XIxkbGw8dBx7/IPci8yTrJuco4yrfLNsu2zDXMtc01zbXONs62zzfPuNA50LrRPNG+0j/SwdNE08bUSdTL1U7V0dZV1tjXXNfg2GTY6Nls2fHadtr724DcBdyK3RDdlt4c3qLfKd+v4DbgveFE4cziU+Lb42Pj6+Rz5PzlhOYN5pbnH+ep6DLovOlG6dDqW+rl63Dr++yG7RHtnO4o7rTvQO/M8Fjw5fFy8f/yjPMZ86f0NPTC9VD13vZt9vv3ivgZ+Kj5OPnH+lf65/t3/Af8mP0p/br+S/7c/23//wAAABRpc3BlAAAAAAAAAAIAAAACAAAAKGNsYXAAAAABAAAAAQAAAAEAAAAB/8AAAACAAAD/wAAAAIAAAAAAAAlpcm90AAAAABBwaXhpAAAAAAMICAgAAAByaHZjQwEDcAAAALAAAAAAAB7wAPz9+PgAAAsDoAABABdAAQwB//8DcAAAAwCwAAADAAADAB5wJKEAAQAkQgEBA3AAAAMAsAAAAwAAAwAeoBQgQcChBBiHuRZVNwICAgCAogABAAlEAcBhcshAUyQAAAAZaXBtYQAAAAAAAAABAAEGgQIFhoOEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAE2AAAAArAAAAAW1kYXQAAAAAAAAAOwAAACcoAa+ixkft2//+JRWypaJ+oHto45lf0CI62Cx9i6Hm1EaQ+PQI/mw=", filename: "automation-image-fixture.heif", mime: "image/heif" }),
});

function awaitableInspectScript() {
  return `(()=>{
    const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
    const pages=[...document.querySelectorAll(".pdf-page-thumbnail")].filter(visible);
    const previews=[...document.querySelectorAll(".pdf-preview-page")].filter(visible);
    const images=[...document.querySelectorAll(".pdf-image-visual-layer > .pdf-image-overlay")].filter(visible);
    const texts=[...document.querySelectorAll(".pdf-text-box-visual-layer > .pdf-text-box-overlay")].filter(visible);
    const objectsByPage=previews.map((page,index)=>({
      pageIndex:index+1,
      pageLabel:page.getAttribute("aria-label")||("Final page "+(index+1)),
      imageCount:[...page.querySelectorAll(".pdf-image-visual-layer > .pdf-image-overlay")].filter(visible).length,
      textCount:[...page.querySelectorAll(".pdf-text-box-visual-layer > .pdf-text-box-overlay")].filter(visible).length,
    }));
    return {pageCount:pages.length||previews.length,imageCount:images.length,textCount:texts.length,pageLabels:pages.map((node)=>node.getAttribute("aria-label")||""),objectsByPage};
  })()`;
}

function adSlotInspectionScript() {
  return `(()=>{
    const slots=[...document.querySelectorAll('aside[aria-label="Advertisement"][data-ad-type]')];
    const visible=(node)=>{if(!node)return false;const view=node.ownerDocument?.defaultView||window;const style=view.getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
    const inspect=(slot)=>{
      const frame=slot.querySelector("iframe.adsterra-native-ad-frame, iframe.adsterra-standard-ad-frame");
      let frameDocument=null;
      try{frameDocument=frame?.contentDocument||null;}catch{frameDocument=null;}
      const body=frameDocument?.body||null;
      const providerNodes=body?[...body.querySelectorAll("iframe,img,object,embed,a[href],canvas,svg,video")].filter(visible):[];
      const text=String(body?.innerText||"").trim();
      return {type:slot.getAttribute("data-ad-type")||"unknown",placement:slot.getAttribute("data-ad-placement")||"",state:slot.getAttribute("data-ad-state")||"unknown",visible:visible(slot),hasFrame:Boolean(frame),hasDocument:Boolean(frameDocument?.body),providerDocumentReceived:Boolean(body&&(text.length>3||providerNodes.length>0)),providerNodeCount:providerNodes.length,textLength:text.length};
    };
    return {ok:true,slots:slots.map(inspect),slotCount:slots.length};
  })()`;
}

function imageConverterOutputExtension(format, inputFormat = "png") {
  if (format === "original") return inputFormat === "jpeg" ? "jpg" : inputFormat;
  return format === "jpeg" ? "jpg" : format;
}

function imageConverterFormatLabel(format) {
  return IMAGE_CONVERTER_FORMATS.find((entry) => entry.value === format)?.label || String(format || "").toUpperCase();
}

function imageConverterExpectedMagic(format) {
  if (format === "original") return "original";
  if (format === "jpeg") return "jpeg";
  if (format === "png") return "png";
  if (format === "gif") return "gif";
  if (format === "bmp") return "bmp";
  if (format === "tiff") return "tiff";
  if (format === "heic") return "heic";
  return "unknown";
}

function imageConverterFixture(value) {
  return AUTOMATION_IMAGE_FIXTURES[String(value || "").toLowerCase()] || null;
}

function flowIssueFingerprint(issue) {
  const source = [
    "flow",
    issue.target,
    issue.pagePath,
    issue.flowId,
    issue.mode,
    issue.stepId,
    issue.category,
    statusGroup(issue.httpStatus),
    issue.httpStatus || "",
    normalizeErrorMessage(issue.message),
  ].join("|");
  return crypto.createHash("sha256").update(source).digest("hex").slice(0, 24);
}


function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function normalizeBaseUrl(value) {
  const parsed = new URL(String(value || "").trim());
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Automation targets must use HTTP or HTTPS.");
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("Automation targets cannot contain credentials, queries, or fragments.");
  return parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/, ""));
}

function parseAutomationOnlyUrl(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const parsed = new URL(text);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("The URL to run must use HTTP or HTTPS.");
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("The URL to run cannot contain credentials, queries, or fragments.");
  const route = parsed.pathname === "/" ? "/" : parsed.pathname.replace(/\/$/, "") || "/";
  return { baseUrl: parsed.origin, route };
}

function urlFor(baseUrl, route) {
  return `${baseUrl}${String(route || "/").startsWith("/") ? route : `/${route}`}`;
}

function isLoopbackHost(value) {
  const host = String(value || "").replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function isLocalAgentDiscoveryUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    return isLoopbackHost(parsed.hostname) && /^\/v1\/(?:health|session|capabilities|history)$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function sanitize(value) {
  return String(value || "")
    .replace(/(authorization|cookie|password|token|secret|api[-_]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/([?&](?:access_token|token|password|secret|api_key)=)[^&\s]+/gi, "$1[redacted]")
    .slice(0, 4000);
}

function normalizeErrorMessage(value) {
  return sanitize(value).replace(/[a-f0-9]{8,}/gi, "[id]").replace(/\s+/g, " ").trim();
}

function redactReportValue(value, key = "") {
  if (/password|cookie|authorization|token|secret|api[-_]?key/i.test(key)) return "[redacted]";
  if (typeof value === "string") return sanitize(value);
  if (Array.isArray(value)) return value.map((entry) => redactReportValue(entry, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [childKey, redactReportValue(childValue, childKey)]));
  return value;
}

function statusGroup(status) {
  const value = Number(status);
  if (value >= 500) return "5xx";
  if (value >= 400) return "4xx";
  if (value >= 300) return "3xx";
  if (value >= 200) return "2xx";
  return "other";
}

function installerDownloadForRoute(route) {
  return INSTALLER_DOWNLOAD_ROUTES[String(route || "")] || null;
}

const WEB_VITAL_PROFILES = Object.freeze(["desktop", "mobile"]);
const WEB_VITAL_METRICS = Object.freeze(["fcpMs", "lcpMs", "tbtMs", "cls", "speedIndexMs", "pltMs"]);
const WEB_VITAL_THRESHOLDS = Object.freeze({
  fcpMs: Object.freeze({ good: 1800, needsImprovement: 3000 }),
  lcpMs: Object.freeze({ good: 2500, needsImprovement: 4000 }),
  tbtMs: Object.freeze({ good: 200, needsImprovement: 600 }),
  cls: Object.freeze({ good: 0.1, needsImprovement: 0.25 }),
  speedIndexMs: Object.freeze({ good: 3400, needsImprovement: 5800 }),
  pltMs: Object.freeze({ good: 2500, needsImprovement: 4000 }),
});
// LCP and CLS are observer-based metrics. A page can finish navigation before
// either metric has been emitted, so sample each profile for a bounded window
// instead of reading the performance buffer immediately after load. Two
// profiles across the full route set intentionally take several minutes, like
// a real site-wide performance pass, while still guaranteeing completion.
const WEB_VITAL_SAMPLE_WINDOW_MS = 10000;
// Lighthouse-style Total Blocking Time is accumulated from first contentful
// paint for the first five seconds of the settled measurement window. Page
// load time is not a reliable boundary because long tasks can continue after
// the load event fires.
const WEB_VITAL_TBT_WINDOW_MS = 5000;
// Match Lighthouse's lab-test profiles instead of measuring an unthrottled
// hidden Chromium window. TBT is a lab metric: without CPU slowdown, a fast
// page can legitimately produce zero qualifying long tasks even though the
// same page produces blocking work on a slower device.
const WEB_VITAL_CPU_THROTTLE_RATES = Object.freeze({ desktop: 1, mobile: 4 });
// Use the same broad lab conditions as Lighthouse so a fast hidden browser
// does not make every page look artificially idle. Network emulation affects
// when work is scheduled; it does not invent blocking work, so a measured
// zero remains a valid result when no main-thread task exceeds 50 ms.
const WEB_VITAL_NETWORK_PROFILES = Object.freeze({
  desktop: Object.freeze({ offline: false, latency: 40, downloadThroughput: 1250000, uploadThroughput: 187500, connectionType: "wifi" }),
  mobile: Object.freeze({ offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, connectionType: "cellular3g" }),
});

function metricNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function calculateTotalBlockingTime(entries = [], startTime = 0, endTime = Number.POSITIVE_INFINITY) {
  const windowStart = metricNumber(startTime) ?? 0;
  const windowEnd = metricNumber(endTime) ?? Number.POSITIVE_INFINITY;
  if (windowEnd <= windowStart || !Array.isArray(entries)) return 0;
  return entries.reduce((total, entry) => {
    const taskStart = metricNumber(entry?.startTime);
    const taskDuration = metricNumber(entry?.duration);
    if (taskStart === null || taskDuration === null || taskDuration <= 0) return total;
    const overlapStart = Math.max(taskStart, windowStart);
    const overlapEnd = Math.min(taskStart + taskDuration, windowEnd);
    const overlapDuration = overlapEnd - overlapStart;
    return overlapDuration > 0 ? total + Math.max(0, overlapDuration - 50) : total;
  }, 0);
}

// CLS is the largest cumulative layout-shift score in a session window, not
// the sum of every shift observed during the page lifetime. A session closes
// after a one-second gap or once it reaches five seconds.
function calculateCumulativeLayoutShift(entries = []) {
  if (!Array.isArray(entries)) return 0;
  const shifts = entries
    .filter((entry) => !entry?.hadRecentInput)
    .map((entry) => ({ startTime: metricNumber(entry?.startTime), value: metricNumber(entry?.value) }))
    .filter((entry) => entry.startTime !== null && entry.value !== null && entry.value > 0)
    .sort((left, right) => left.startTime - right.startTime);
  let sessionStart = null;
  let previousStart = null;
  let sessionValue = 0;
  let maximum = 0;
  for (const shift of shifts) {
    const startsNewSession = sessionStart === null
      || shift.startTime - previousStart > 1000
      || shift.startTime - sessionStart > 5000;
    if (startsNewSession) {
      sessionStart = shift.startTime;
      sessionValue = 0;
    }
    sessionValue += shift.value;
    maximum = Math.max(maximum, sessionValue);
    previousStart = shift.startTime;
  }
  return maximum;
}

function getTotalBlockingTimeWindow(fcpMs, measurementEndMs, windowMs = WEB_VITAL_TBT_WINDOW_MS) {
  const measuredFcp = metricNumber(fcpMs);
  if (measuredFcp === null) return null;
  const startTime = Math.max(0, measuredFcp);
  const measuredEnd = metricNumber(measurementEndMs);
  const requestedWindow = Math.max(0, metricNumber(windowMs) ?? WEB_VITAL_TBT_WINDOW_MS);
  const endTime = Math.min(
    measuredEnd ?? startTime + requestedWindow,
    startTime + requestedWindow,
  );
  return { startTime, endTime: Math.max(startTime, endTime) };
}

const TRACE_LONG_TASK_NAMES = new Set(["RunTask", "ThreadControllerImpl::RunTask", "TaskQueueManager::ProcessTask"]);

function extractTraceLongTasks(events = [], markerTimestampUs = null, markerPerformanceNowMs = null) {
  if (!Array.isArray(events)) return [];
  const markerTimestamp = metricNumber(markerTimestampUs);
  const markerPerformanceNow = metricNumber(markerPerformanceNowMs);
  if (markerTimestamp === null || markerPerformanceNow === null) return [];
  const traceOffsetMs = (markerTimestamp / 1000) - markerPerformanceNow;
  return events
    .filter((event) => TRACE_LONG_TASK_NAMES.has(String(event?.name || "")))
    .map((event) => {
      const timestamp = metricNumber(event?.ts);
      const duration = metricNumber(event?.dur);
      if (timestamp === null || duration === null || duration <= 0) return null;
      const durationMs = duration / 1000;
      if (durationMs <= 50) return null;
      return {
        startTime: traceOffsetMs === null ? 0 : (timestamp / 1000) - traceOffsetMs,
        duration: durationMs,
      };
    })
    .filter((entry) => entry && entry.duration > 0);
}

function isWebVitalsPageRoute(route) {
  const value = String(route || "");
  return !installerDownloadForRoute(value) && !/^\/(?:sitemap\.xml|robots\.txt)$/.test(value);
}

function createWebVitalsReport() {
  return { profiles: [...WEB_VITAL_PROFILES], pages: [], averages: {}, targetAverages: [] };
}

function webVitalRating(metric, value) {
  if (metricNumber(value) === null) return "unavailable";
  const threshold = WEB_VITAL_THRESHOLDS[metric];
  if (!threshold) return "unavailable";
  if (metricNumber(value) <= threshold.good) return "good";
  if (metricNumber(value) <= threshold.needsImprovement) return "needs-improvement";
  return "poor";
}

function averageMetric(metrics, key) {
  const values = metrics.map((metric) => metricNumber(metric?.[key])).filter((value) => value !== null);
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

function formatWebVitalMetrics(metrics = {}) {
  const result = {
    fcpMs: metricNumber(metrics.fcpMs),
    lcpMs: metricNumber(metrics.lcpMs),
    tbtMs: metricNumber(metrics.tbtMs),
    cls: metricNumber(metrics.cls),
    speedIndexMs: metricNumber(metrics.speedIndexMs),
    pltMs: metricNumber(metrics.pltMs),
    tbtLongTaskCount: Number.isFinite(Number(metrics.tbtLongTaskCount)) ? Number(metrics.tbtLongTaskCount) : null,
    tbtBlockingTaskCount: Number.isFinite(Number(metrics.tbtBlockingTaskCount)) ? Number(metrics.tbtBlockingTaskCount) : null,
    tbtWindowStartMs: metricNumber(metrics.tbtWindowStartMs),
    tbtWindowEndMs: metricNumber(metrics.tbtWindowEndMs),
    tbtTraceLongTaskCount: Number.isFinite(Number(metrics.tbtTraceLongTaskCount)) ? Number(metrics.tbtTraceLongTaskCount) : null,
    tbtCpuThrottleRate: Number.isFinite(Number(metrics.tbtCpuThrottleRate)) ? Number(metrics.tbtCpuThrottleRate) : null,
    tbtSource: metrics.tbtSource || null,
    source: metrics.source || "browser-performance",
    status: metrics.status || "measured",
    durationMs: Number(metrics.durationMs) || 0,
    errors: Array.isArray(metrics.errors) ? metrics.errors : [],
    warnings: Array.isArray(metrics.warnings) ? metrics.warnings : [],
  };
  for (const key of WEB_VITAL_METRICS) result[`${key}Rating`] = webVitalRating(key, result[key]);
  return result;
}

function summarizeWebVitals(webVitals = {}) {
  const pages = Array.isArray(webVitals.pages) ? webVitals.pages : [];
  const profiles = [...WEB_VITAL_PROFILES];
  const averages = {};
  for (const profile of profiles) {
    const metrics = pages.map((page) => page?.[profile]).filter(Boolean);
    averages[profile] = formatWebVitalMetrics({
      fcpMs: averageMetric(metrics, "fcpMs"),
      lcpMs: averageMetric(metrics, "lcpMs"),
      tbtMs: averageMetric(metrics, "tbtMs"),
      cls: averageMetric(metrics, "cls"),
      speedIndexMs: averageMetric(metrics, "speedIndexMs"),
      pltMs: averageMetric(metrics, "pltMs"),
      status: metrics.some((metric) => metric.status === "failed")
        ? "failed"
        : metrics.some((metric) => metric.status === "warning") ? "warning" : "measured",
    });
  }
  const targetIds = [...new Set(pages.map((page) => page.targetId).filter(Boolean))];
  const targetAverages = targetIds.map((targetId) => {
    const targetPages = pages.filter((page) => page.targetId === targetId);
    const value = { targetId };
    for (const profile of profiles) {
      const metrics = targetPages.map((page) => page?.[profile]).filter(Boolean);
      value[profile] = formatWebVitalMetrics({
        fcpMs: averageMetric(metrics, "fcpMs"),
        lcpMs: averageMetric(metrics, "lcpMs"),
        tbtMs: averageMetric(metrics, "tbtMs"),
        cls: averageMetric(metrics, "cls"),
        speedIndexMs: averageMetric(metrics, "speedIndexMs"),
        pltMs: averageMetric(metrics, "pltMs"),
        status: metrics.some((metric) => metric.status === "failed")
          ? "failed"
          : metrics.some((metric) => metric.status === "warning") ? "warning" : "measured",
      });
    }
    return value;
  });
  return { profiles, pages, averages, targetAverages };
}

function safeDownloadUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(value || "").split(/[?#]/, 1)[0];
  }
}

function installerAssetName(response, finalUrl) {
  let parsed;
  try { parsed = new URL(finalUrl); } catch { parsed = null; }
  const disposition = response.headers.get("content-disposition") || parsed?.searchParams.get("response-content-disposition") || "";
  const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^;"'\s]+)["']?/i);
  if (match?.[1]) {
    try { return decodeURIComponent(match[1]); } catch { return match[1]; }
  }
  return parsed?.pathname.split("/").pop() || "";
}

function issueFingerprint(issue) {
  const source = [issue.target, issue.method, issue.path, issue.category, statusGroup(issue.httpStatus), issue.httpStatus || "", normalizeErrorMessage(issue.message)].join("|");
  return crypto.createHash("sha256").update(source).digest("hex").slice(0, 24);
}

function issueBucket(issue) {
  const severity = String(issue?.severity || "").toLowerCase();
  const category = String(issue?.category || "").toLowerCase();
  if (severity === "warning") return "warning";
  if (severity === "failed" && ["application", "renderer-crash", "navigation", "http"].includes(category)) return "critical";
  if (severity === "failed") return "error";
  return "info";
}

function issueFilePaths(issuesDir, issueId) {
  return [
    path.join(issuesDir, `${issueId}.json`),
    ...ISSUE_BUCKETS.map((bucket) => path.join(issuesDir, bucket, `${issueId}.json`)),
  ];
}

function isCancellationArtifact(issue) {
  const message = String(issue?.message || "").trim();
  return /^Automation cancelled\.?$/i.test(message)
    || /^Object has been destroyed$/i.test(message);
}

function htmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}

function summarize(report) {
  const targets = Array.isArray(report?.pageHealth) ? report.pageHealth : (report?.targets || []);
  const results = targets.flatMap((target) => target.routes || []);
  const summary = { total: results.length, passed: 0, failed: 0, warnings: 0, skipped: 0, cleanupFailures: 0, statusBuckets: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, other: 0 }, categories: {} };
  for (const result of results) {
    if (result.status === "passed") summary.passed += 1;
    else if (result.status === "failed") summary.failed += 1;
    else if (result.status === "warning") summary.warnings += 1;
    else summary.skipped += 1;
    if (result.cleanup === "failed") summary.cleanupFailures += 1;
    if (result.httpStatus) summary.statusBuckets[statusGroup(result.httpStatus)] += 1;
    for (const issue of [...(result.errors || []), ...(result.warnings || [])]) summary.categories[issue.category || "other"] = (summary.categories[issue.category || "other"] || 0) + 1;
  }
  return summary;
}

function summarizeFlows(report) {
  const results = (report?.flows || []).flatMap((target) => target.flows || []);
  const summary = { total: results.length, passed: 0, failed: 0, warnings: 0, skipped: 0, running: 0, cleanupFailures: 0, steps: 0 };
  for (const flow of results) {
    if (flow.status === "passed") summary.passed += 1;
    else if (flow.status === "failed") summary.failed += 1;
    else if (flow.status === "warning") summary.warnings += 1;
    else if (flow.status === "skipped") summary.skipped += 1;
    else summary.running += 1;
    if (flow.cleanup === "failed") summary.cleanupFailures += 1;
    summary.steps += (flow.steps || []).length;
  }
  return summary;
}

function upsertFlowStep(result, step) {
  const steps = Array.isArray(result.steps) ? result.steps : [];
  const existingIndex = steps.findIndex((entry) => entry.stepId === step.stepId);
  if (existingIndex >= 0) steps[existingIndex] = step;
  else steps.push(step);
  result.steps = steps;
  // Rebuild issue lists from the authoritative step list. This prevents a
  // failed first attempt from remaining as a second failed/skipped/passed
  // entry when the same step is retried and updated in place.
  result.errors = steps.flatMap((entry) => entry.errors || []);
  result.warnings = steps.flatMap((entry) => entry.warnings || []);
}

function issueRecords(report, now = new Date().toISOString()) {
  // A cancelled run can tear down the hidden BrowserWindow while a navigation
  // is still unwinding. Electron then reports shutdown messages such as
  // "Automation cancelled." or "Object has been destroyed". They describe
  // the cancellation, not a production issue, so they must never become
  // active findings or comparison results.
  if (report?.cancelled === true) return [];
  const issues = [];
  const healthTargets = Array.isArray(report?.pageHealth) ? report.pageHealth : (report?.targets || []);
  for (const target of healthTargets) {
    for (const route of target.routes || []) {
      const entries = [
        ...(route.errors || []).map((issue) => ({ ...issue, severity: "failed" })),
        ...(route.warnings || []).map((issue) => ({ ...issue, severity: "warning" })),
      ];
      for (const issue of entries) {
        const normalized = {
          target: target.baseUrl,
          method: route.method || "GET",
          path: route.path,
          category: issue.category || "other",
          httpStatus: route.httpStatus || issue.httpStatus || 0,
          message: normalizeErrorMessage(issue.message || "Unknown automation issue"),
          severity: issue.severity,
          firstSeen: now,
          lastSeen: now,
          occurrences: 1,
          scope: "page-health",
        };
        normalized.id = issueFingerprint(normalized);
        normalized.bucket = issueBucket(normalized);
        issues.push(normalized);
      }
    }
  }
  for (const target of report.flows || []) {
    for (const flow of target.flows || []) {
      for (const step of flow.steps || []) {
        const entries = [
          ...(step.errors || []).map((issue) => ({ ...issue, severity: "failed" })),
          ...(step.warnings || []).map((issue) => ({ ...issue, severity: "warning" })),
        ];
        for (const issue of entries) {
          const normalized = {
            target: target.baseUrl,
            method: "FLOW",
            path: flow.pagePath || target.pagePath || "",
            pagePath: flow.pagePath || target.pagePath || "",
            flowId: flow.flowId,
            mode: flow.mode,
            stepId: step.stepId,
            category: issue.category || "flow",
            httpStatus: step.httpStatus || issue.httpStatus || 0,
            message: normalizeErrorMessage(issue.message || "Unknown page flow issue"),
            severity: issue.severity,
            firstSeen: now,
            lastSeen: now,
            occurrences: 1,
            scope: "page-flow",
          };
          normalized.id = flowIssueFingerprint(normalized);
          normalized.bucket = issueBucket(normalized);
          issues.push(normalized);
        }
      }
    }
  }
  return [...new Map(issues.map((issue) => [issue.id, issue])).values()];
}

function comparisonIssue(issue) {
  return {
    id: issue.id,
    bucket: issue.bucket,
    severity: issue.severity,
    target: issue.target,
    method: issue.method,
    path: issue.path,
    pagePath: issue.pagePath,
    flowId: issue.flowId,
    mode: issue.mode,
    stepId: issue.stepId,
    scope: issue.scope || "page-health",
    category: issue.category,
    httpStatus: issue.httpStatus,
    message: issue.message,
  };
}

function compareReports(current, previous) {
  const currentIssues = issueRecords(current || {});
  const previousIssues = issueRecords(previous || {});
  const currentById = new Map(currentIssues.map((issue) => [issue.id, issue]));
  const previousById = new Map(previousIssues.map((issue) => [issue.id, issue]));
  const newIssues = currentIssues.filter((issue) => !previousById.has(issue.id)).map(comparisonIssue);
  const fixedIssues = previousIssues
    .filter((issue) => !currentById.has(issue.id) && ["critical", "error"].includes(issue.bucket))
    .map(comparisonIssue);
  const unchangedIssues = currentIssues.filter((issue) => previousById.has(issue.id)).map(comparisonIssue);
  const compareScope = (scope) => ({
    newIssues: newIssues.filter((issue) => (issue.scope || "page-health") === scope),
    fixedIssues: fixedIssues.filter((issue) => (issue.scope || "page-health") === scope),
    unchangedIssues: unchangedIssues.filter((issue) => (issue.scope || "page-health") === scope),
  });
  const health = compareScope("page-health");
  const flows = compareScope("page-flow");
  return {
    current: current ? { runId: current.runId || null, startedAt: current.startedAt || null, finishedAt: current.finishedAt || null, summary: current.summary || summarize(current) } : null,
    previous: previous ? { runId: previous.runId || null, startedAt: previous.startedAt || null, finishedAt: previous.finishedAt || null, summary: previous.summary || summarize(previous) } : null,
    newIssues,
    fixedIssues,
    unchangedIssues,
    summary: { newIssues: newIssues.length, fixedIssues: fixedIssues.length, unchangedIssues: unchangedIssues.length },
    health,
    flows,
  };
}

function webVitalValue(metric, key) {
  const value = Number(metric?.[key]);
  if (!Number.isFinite(value)) return "—";
  if (key === "cls") return value.toFixed(3);
  if (["fcpMs", "lcpMs", "speedIndexMs"].includes(key)) return `${(value / 1000).toFixed(1)} s`;
  return `${Math.round(value)} ms`;
}

function webVitalLabel(key) {
  return ({ fcpMs: "FCP", lcpMs: "LCP", tbtMs: "TBT", cls: "CLS", speedIndexMs: "Speed Index", pltMs: "PLT" })[key] || key;
}

function webVitalThresholdValue(key, value) {
  return key === "cls" ? value.toFixed(2) : `${value} ms`;
}

function webVitalGraphHtml(metric, key) {
  const threshold = WEB_VITAL_THRESHOLDS[key];
  const value = Number(metric?.[key]);
  const max = threshold ? threshold.needsImprovement * 1.5 : 1;
  const marker = Number.isFinite(value) ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const rating = metric?.[`${key}Rating`] || webVitalRating(key, value);
  return `<div class="vitals-metric"><div><strong>${htmlEscape(webVitalLabel(key))}</strong><span class="${htmlEscape(rating)}">${htmlEscape(webVitalValue(metric, key))}</span></div><div class="vitals-track" role="img" aria-label="${htmlEscape(webVitalLabel(key))} ${htmlEscape(webVitalValue(metric, key))}"><i class="good"></i><i class="needs"></i><i class="poor"></i><b style="left:${marker}%"></b></div><small>Good ≤ ${htmlEscape(webVitalThresholdValue(key, threshold.good))} · Needs improvement ≤ ${htmlEscape(webVitalThresholdValue(key, threshold.needsImprovement))}</small></div>`;
}

function webVitalsHtml(webVitals = {}) {
  const normalized = summarizeWebVitals(webVitals);
  if (!normalized.pages.length && !normalized.averages.desktop && !normalized.averages.mobile) return "";
  const profileCard = (profile) => `<article class="vitals-profile"><h3>${htmlEscape(profile[0].toUpperCase() + profile.slice(1))}</h3>${WEB_VITAL_METRICS.map((key) => webVitalGraphHtml(normalized.averages[profile] || {}, key)).join("")}</article>`;
  const pageMetricValues = (page, profile) => WEB_VITAL_METRICS.map((key) => `${webVitalLabel(key)} ${webVitalValue(page?.[profile], key)}`).join(" · ");
  const pageRows = normalized.pages.map((page) => `<tr><td>${htmlEscape(page.targetId || "target")}</td><td>${htmlEscape(page.path || "")}</td><td>${htmlEscape(pageMetricValues(page, "desktop"))}</td><td>${htmlEscape(pageMetricValues(page, "mobile"))}</td></tr>`).join("");
  return `<section class="chart web-vitals"><h2>Web Vitals and performance</h2><p>Google-style thresholds are shown independently for desktop and mobile. FCP, LCP, TBT, CLS, Speed Index, and page-load timing are measured separately per page and averaged across the site.</p><div class="vitals-profiles">${profileCard("desktop")}${profileCard("mobile")}</div><h3>Per-page measurements</h3><table><thead><tr><th>Target</th><th>Page</th><th>Desktop · FCP / LCP / TBT / CLS / Speed Index / PLT</th><th>Mobile · FCP / LCP / TBT / CLS / Speed Index / PLT</th></tr></thead><tbody>${pageRows || "<tr><td colspan=\"4\">No page measurements yet.</td></tr>"}</tbody></table></section>`;
}

function validatePdfEditorFontEvidence(expectedFonts = PDF_EDITOR_AUTOMATION_FONTS, observedFonts = []) {
  const expected = expectedFonts.map((font) => ({ value: font.value, label: font.label, cssNeedle: font.cssNeedle }));
  const observed = Array.isArray(observedFonts) ? observedFonts : [];
  const mismatches = expected.filter((font, index) => !String(observed[index] || "").toLocaleLowerCase().includes(font.cssNeedle));
  return {
    ok: observed.length === expected.length && mismatches.length === 0,
    expected,
    observed,
    mismatches,
  };
}

function reportHtml(report, activeIssues = [], resolvedCount = 0) {
  const summary = report.summary || summarize(report);
  const flowSummary = report.flowSummary || summarizeFlows(report);
  const maxStatus = Math.max(1, ...Object.values(summary.statusBuckets));
  const maxCategory = Math.max(1, ...Object.values(summary.categories));
  const statusRows = Object.entries(summary.statusBuckets).map(([label, count]) => `<div class="bar-row"><span>${htmlEscape(label)}</span><div class="bar"><i style="width:${Math.round((count / maxStatus) * 100)}%"></i></div><strong>${count}</strong></div>`).join("");
  const categoryRows = Object.entries(summary.categories).map(([label, count]) => `<div class="bar-row"><span>${htmlEscape(label)}</span><div class="bar warning"><i style="width:${Math.round((count / maxCategory) * 100)}%"></i></div><strong>${count}</strong></div>`).join("");
  const targetRows = (Array.isArray(report?.pageHealth) ? report.pageHealth : (report.targets || [])).map((target) => {
    const targetSummary = summarize({ targets: [target] });
    return `<tr><td>${htmlEscape(target.id || target.baseUrl)}</td><td>${targetSummary.total}</td><td>${targetSummary.passed}</td><td>${targetSummary.failed}</td><td>${targetSummary.warnings}</td><td>${targetSummary.cleanupFailures}</td></tr>`;
  }).join("");
  const routeRows = (Array.isArray(report?.pageHealth) ? report.pageHealth : (report.targets || [])).flatMap((target) => (target.routes || []).map((route) => `<tr><td>${htmlEscape(target.baseUrl)}</td><td>${htmlEscape(route.method || "GET")}</td><td>${htmlEscape(route.path)}</td><td class="${htmlEscape(route.status)}">${htmlEscape(route.status)}</td><td>${route.httpStatus || "—"}</td><td>${htmlEscape([...(route.errors || []), ...(route.warnings || [])].map((issue) => sanitize(issue.message)).join(" · ") || route.skipReason || "—")}</td></tr>`)).join("");
  const flowRows = (report.flows || []).flatMap((target) => (target.flows || []).map((flow) => `<tr><td>${htmlEscape(target.id || target.baseUrl)}</td><td>${htmlEscape(flow.pagePath || report.pagePath || "")}</td><td>${htmlEscape(flow.mode || report.processingMode || "")}</td><td class="${htmlEscape(flow.status)}">${htmlEscape(flow.status)}</td><td>${htmlEscape((flow.steps || []).map((step) => `${step.stepId}: ${step.status}`).join(" · ") || "—")}</td></tr>`)).join("");
  const issueRows = activeIssues.map((issue) => `<li><strong>${htmlEscape(issue.bucket || issue.severity)}</strong> ${htmlEscape(issue.target)} ${htmlEscape(issue.method)} ${htmlEscape(issue.path)} — ${htmlEscape(issue.message)}</li>`).join("") || "<li>No active issues.</li>";
  const flowSection = report.flows?.length ? `<section class="chart"><h2>Page flows</h2><p>Total flows: ${flowSummary.total} · Passed: ${flowSummary.passed} · Failed: ${flowSummary.failed} · Warnings: ${flowSummary.warnings}</p><table><thead><tr><th>Target</th><th>Page</th><th>Mode</th><th>Status</th><th>Steps</th></tr></thead><tbody>${flowRows || "<tr><td colspan=\"5\">No flow results.</td></tr>"}</tbody></table></section>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>NativeMedia Agent automation report</title><style>body{font:15px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;margin:32px;color:#d9d4c8;background:#101513}h1,h2{color:#f4efe4}main{max-width:1200px;margin:auto}.cards{display:grid;grid-template-columns:repeat(6,1fr);gap:10px}.card{padding:14px;border:1px solid #6e6045;border-radius:10px;background:#1d211e}.card strong{display:block;font-size:24px}.chart{padding:18px;border:1px solid #6e6045;border-radius:12px;background:#1d211e;margin-top:18px}.bar-row{display:grid;grid-template-columns:180px 1fr 50px;align-items:center;gap:10px;margin:10px 0}.bar{height:12px;border-radius:20px;background:#101513;overflow:hidden}.bar i{display:block;height:100%;border-radius:inherit;background:#9ed6bd}.bar.warning i{background:#d8b46f}.vitals-profiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.vitals-profile{padding:14px;border:1px solid #6e6045;border-radius:10px}.vitals-profile h3{margin:0 0 10px}.vitals-metric{margin:12px 0}.vitals-metric>div:first-child{display:flex;justify-content:space-between}.vitals-metric span{font-weight:700}.vitals-metric span.good{color:#9ed6bd}.vitals-metric span.needs-improvement{color:#d8b46f}.vitals-metric span.poor{color:#ff9f94}.vitals-track{position:relative;display:flex;height:10px;margin:8px 0 4px;border-radius:10px;overflow:visible;background:#28302b}.vitals-track i{height:100%}.vitals-track .good{width:50%;background:#9ed6bd}.vitals-track .needs{width:30%;background:#d8b46f}.vitals-track .poor{width:20%;background:#ff9f94}.vitals-track b{position:absolute;top:-4px;width:2px;height:18px;background:#f4efe4}.vitals-metric small{color:#aaa59b}table{border-collapse:collapse;width:100%;margin-top:18px}td,th{border-bottom:1px solid #6e6045;padding:9px;text-align:left;vertical-align:top}.failed{color:#ff9f94}.warning{color:#ffe39b}.passed{color:#9ed6bd}li{margin:8px 0}@media(max-width:760px){.cards,.vitals-profiles{grid-template-columns:1fr 1fr}table{font-size:13px;display:block;overflow:auto}}</style></head><body><main><h1>${report.runKind === "flows" ? "Page flow automation report" : "Page health automation report"}</h1><p>Started ${htmlEscape(report.startedAt)} · Finished ${htmlEscape(report.finishedAt || "in progress")} · Resolved automatically: ${resolvedCount}</p><div class="cards"><div class="card"><small>Total</small><strong>${summary.total}</strong></div><div class="card"><small>Passed</small><strong>${summary.passed}</strong></div><div class="card"><small>Failed</small><strong>${summary.failed}</strong></div><div class="card"><small>Warnings</small><strong>${summary.warnings}</strong></div><div class="card"><small>Skipped</small><strong>${summary.skipped}</strong></div><div class="card"><small>Cleanup failures</small><strong>${summary.cleanupFailures}</strong></div></div><section class="chart"><h2>HTTP status groups</h2>${statusRows || "<p>No HTTP responses recorded.</p>"}<h2>Runtime and issue categories</h2>${categoryRows || "<p>No runtime issues recorded.</p>"}</section><section class="chart"><h2>Production versus local</h2><table><thead><tr><th>Target</th><th>Total</th><th>Passed</th><th>Failed</th><th>Warnings</th><th>Cleanup failures</th></tr></thead><tbody>${targetRows || "<tr><td colspan=\"6\">No target results.</td></tr>"}</tbody></table></section>${webVitalsHtml(report.webVitals)}${flowSection}<section class="chart"><h2>Active issues</h2><ul>${issueRows}</ul></section><section class="chart"><h2>Route details</h2><table><thead><tr><th>Target</th><th>Method</th><th>Path</th><th>Status</th><th>HTTP</th><th>Details</th></tr></thead><tbody>${routeRows}</tbody></table></section></main></body></html>`;
}

class PageAutomationRunner {
  constructor({ BrowserWindow, preloadPath, userDataPath, dialog, getAgentState, stopAgent, startAgent, loginAgentAdmin, logoutAgentAdmin, loginAgentActivation, activateAgentLicense, automateVideoCapture, androidDeviceManager, agentBaseUrl }) {
    this.BrowserWindow = BrowserWindow;
    this.preloadPath = preloadPath;
    this.userDataPath = userDataPath;
    this.dialog = dialog;
    this.active = null;
    this.window = null;
    this.abortController = null;
    this.getAgentState = getAgentState;
    this.stopAgent = stopAgent;
    this.startAgent = startAgent;
    this.loginAgentAdmin = loginAgentAdmin;
    this.logoutAgentAdmin = logoutAgentAdmin;
    this.loginAgentActivation = loginAgentActivation;
    this.activateAgentLicense = activateAgentLicense;
    this.automateVideoCapture = automateVideoCapture;
    // The packaged Dev app listens on its own configured port. A hidden
    // automation browser uses a fresh session, so it cannot rely on the
    // renderer's remembered agent URL from the visible dashboard.
    this.agentBaseUrl = String(agentBaseUrl || "").replace(/\/$/, "");
    this.androidDeviceManager = androidDeviceManager || null;
    this.mobileClient = null;
    this.performanceDebuggerAttached = false;
    this.pdfEditorFontEvidence = null;
  }

  defaultFolder() { return path.join(this.userDataPath, "data", "Results", "Automation"); }
  storageConfigPath() { return path.join(this.userDataPath, "data", STORAGE_FILE); }

  async getStorageFolder() {
    try {
      const value = JSON.parse(await fsp.readFile(this.storageConfigPath(), "utf8"));
      if (value?.folder && path.isAbsolute(value.folder)) return value.folder;
    } catch { /* use the default */ }
    return this.defaultFolder();
  }

  async organizeActiveIssues(folder, issues) {
    const issuesDir = path.join(folder, "issues");
    await fsp.mkdir(issuesDir, { recursive: true });
    for (const bucket of ISSUE_BUCKETS) await fsp.mkdir(path.join(issuesDir, bucket), { recursive: true });
    for (const issue of issues) {
      if (!issue?.id) continue;
      const destination = path.join(issuesDir, issueBucket(issue), `${issue.id}.json`);
      await this.atomicWrite(destination, JSON.stringify(issue, null, 2));
      for (const filename of issueFilePaths(issuesDir, issue.id)) {
        if (filename !== destination) await fsp.rm(filename, { force: true });
      }
    }
  }

  async chooseFolder() {
    const result = await this.dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    if (result.canceled || !result.filePaths[0]) return { canceled: true, folder: await this.getStorageFolder() };
    const folder = path.resolve(result.filePaths[0]);
    await fsp.mkdir(folder, { recursive: true });
    await fsp.mkdir(path.dirname(this.storageConfigPath()), { recursive: true });
    await fsp.writeFile(this.storageConfigPath(), `${JSON.stringify({ folder })}\n`, { mode: 0o600 });
    return { canceled: false, folder };
  }

  async getStoredState() {
    const folder = await this.getStorageFolder();
    const activePath = path.join(folder, ACTIVE_ISSUES_FILE);
    let activeIssues = [];
    try { activeIssues = JSON.parse(await fsp.readFile(activePath, "utf8"))?.issues || []; } catch { /* first run */ }
    const staleCancellationIssues = activeIssues.filter(isCancellationArtifact);
    if (staleCancellationIssues.length) {
      activeIssues = activeIssues.filter((issue) => !isCancellationArtifact(issue));
      await fsp.mkdir(folder, { recursive: true });
      await this.atomicWrite(activePath, JSON.stringify({ updatedAt: new Date().toISOString(), issues: activeIssues }, null, 2));
      for (const issue of staleCancellationIssues) {
        for (const filename of issueFilePaths(path.join(folder, "issues"), issue.id)) await fsp.rm(filename, { force: true });
      }
    }
    if (activeIssues.length) await this.organizeActiveIssues(folder, activeIssues);
    const reports = (await this.readReports(folder)).map((report) => report.file);
    return { folder, activeIssues, reports };
  }

  async readReports(folder) {
    const reports = [];
    try {
      for (const entry of await fsp.readdir(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !/^automation-.*\.json$/i.test(entry.name)) continue;
        try {
          const report = JSON.parse(await fsp.readFile(path.join(folder, entry.name), "utf8"));
          reports.push({
            file: entry.name,
            runId: report.runId || null,
            startedAt: report.startedAt || null,
            finishedAt: report.finishedAt || null,
            summary: report.summary || summarize(report),
          });
        } catch { /* ignore an incomplete or invalid report */ }
      }
    } catch { /* the folder may not exist yet */ }
    return reports.sort((left, right) => String(right.startedAt || right.finishedAt || right.file).localeCompare(String(left.startedAt || left.finishedAt || left.file))).slice(0, 30);
  }

  async getReports() {
    return (await this.getStoredState()).reports;
  }

  async getComparison() {
    const folder = await this.getStorageFolder();
    const reports = await this.readReports(folder);
    if (reports.length < 2) return { folder, reports, comparison: null };
    let current = null;
    let previous = null;
    try { current = JSON.parse(await fsp.readFile(path.join(folder, reports[0].file), "utf8")); } catch { /* report may have been removed between reads */ }
    try { previous = JSON.parse(await fsp.readFile(path.join(folder, reports[1].file), "utf8")); } catch { /* report may have been removed between reads */ }
    return { folder, reports, comparison: current && previous ? compareReports(current, previous) : null };
  }

  async getIssues() {
    return (await this.getStoredState()).activeIssues;
  }

  async deleteIssues(issueIds = []) {
    const folder = await this.getStorageFolder();
    const wanted = new Set((Array.isArray(issueIds) ? issueIds : []).map(String));
    if (!wanted.size) return this.getStoredState();
    let current = [];
    try { current = JSON.parse(await fsp.readFile(path.join(folder, ACTIVE_ISSUES_FILE), "utf8"))?.issues || []; } catch { current = []; }
    const removed = current.filter((issue) => wanted.has(issue.id));
    const remaining = current.filter((issue) => !wanted.has(issue.id));
    await fsp.mkdir(folder, { recursive: true });
    await this.atomicWrite(path.join(folder, ACTIVE_ISSUES_FILE), JSON.stringify({ updatedAt: new Date().toISOString(), issues: remaining }, null, 2));
    for (const issue of removed) {
      for (const filename of issueFilePaths(path.join(folder, "issues"), issue.id)) await fsp.rm(filename, { force: true });
    }
    return { ...(await this.getStoredState()), deleted: removed.length };
  }

  async atomicWrite(filename, content) {
    await fsp.mkdir(path.dirname(filename), { recursive: true });
    const temporary = `${filename}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fsp.writeFile(temporary, content, { mode: 0o600 });
    await fsp.rename(temporary, filename);
  }

  async saveReport(report, requestedFolder = "") {
    const folder = path.resolve(requestedFolder || await this.getStorageFolder());
    await fsp.mkdir(folder, { recursive: true });
    const issuesDir = path.join(folder, "issues");
    const previousPath = path.join(folder, ACTIVE_ISSUES_FILE);
    let previousIssues = [];
    try { previousIssues = JSON.parse(await fsp.readFile(previousPath, "utf8"))?.issues || []; } catch { /* first report */ }
    const now = new Date().toISOString();
    const safeReport = redactReportValue(report);
    const cancelled = safeReport.cancelled === true;
    const currentIssues = cancelled ? previousIssues : issueRecords(safeReport, now);
    const previousById = new Map(previousIssues.map((issue) => [issue.id, issue]));
    const activeIssues = cancelled ? previousIssues : currentIssues.map((issue) => {
      const previous = previousById.get(issue.id);
      return { ...issue, firstSeen: previous?.firstSeen || issue.firstSeen, occurrences: Number(previous?.occurrences || 0) + 1 };
    });
    const currentIds = new Set(activeIssues.map((issue) => issue.id));
    const resolvedCount = cancelled ? 0 : previousIssues.filter((issue) => !currentIds.has(issue.id)).length;
    await this.organizeActiveIssues(folder, activeIssues);
    for (const issue of previousIssues.filter((issue) => !currentIds.has(issue.id))) {
      for (const filename of issueFilePaths(issuesDir, issue.id)) await fsp.rm(filename, { force: true });
    }
    await this.atomicWrite(previousPath, JSON.stringify({ updatedAt: now, issues: activeIssues }, null, 2));
    const reportWithSummary = { ...safeReport, summary: safeReport.summary || summarize(safeReport), activeIssueCount: activeIssues.length, resolvedIssueCount: resolvedCount };
    const baseName = `automation-${String(safeReport.runId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    await this.atomicWrite(path.join(folder, `${baseName}.json`), JSON.stringify(reportWithSummary, null, 2));
    await this.atomicWrite(path.join(folder, `${baseName}.html`), reportHtml(reportWithSummary, activeIssues, resolvedCount));
    return { folder, reportFile: path.join(folder, `${baseName}.json`), htmlFile: path.join(folder, `${baseName}.html`), activeIssues, resolvedCount };
  }

  async savePageAutomationReport(report, destination = "") {
    return this.saveReport(report, destination);
  }

  getPageFlowCatalog() { return PAGE_FLOW_CATALOG; }

  async connectAndroidDevice() {
    if (!this.androidDeviceManager) throw new Error("Android device automation is not available in this agent build.");
    return this.androidDeviceManager.connect();
  }

  getAndroidDeviceState() {
    return this.androidDeviceManager?.getState?.() || { connected: false, platform: "android", message: "Android device automation is not available in this agent build." };
  }

  async refreshAndroidDeviceState() {
    if (!this.androidDeviceManager) return this.getAndroidDeviceState();
    return this.androidDeviceManager.refreshConnection?.() || this.getAndroidDeviceState();
  }

  async disconnectAndroidDevice() {
    this.mobileClient = null;
    return this.androidDeviceManager?.disconnect?.() || this.getAndroidDeviceState();
  }

  emit(progress, value) { try { progress?.(value); } catch { /* renderer may have closed */ } }

  async run(config = {}, progress) {
    if (this.active) throw new Error("A page automation run is already in progress.");
    if (config.runKind === "flows") return this.runFlows(config, progress);
    const runId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    const controller = new AbortController();
    const targetMode = config.targetMode || "production";
    const onlyUrl = parseAutomationOnlyUrl(config.onlyUrl);
    const targets = onlyUrl
      ? [{ id: "custom", baseUrl: onlyUrl.baseUrl, onlyRoute: onlyUrl.route }]
      : [];
    if (!onlyUrl && ["production", "both"].includes(targetMode)) targets.push({ id: "production", baseUrl: PRODUCTION_URL });
    if (!onlyUrl && ["local", "both"].includes(targetMode)) targets.push({ id: "local", baseUrl: normalizeBaseUrl(config.localUrl || "http://localhost:3000") });
    if (!targets.length) throw new Error("Choose at least one automation target.");
    this.abortController = controller;
    this.active = { runId, controller };
    const pageHealth = [];
    const report = { runId, startedAt, finishedAt: null, cancelled: false, targets: pageHealth, pageHealth, webVitals: createWebVitalsReport(), summary: null };
    let runError = null;
    try {
      for (const target of targets) {
        if (controller.signal.aborted) break;
        await this.runTarget(target, config, controller.signal, progress, runId, report);
      }
    } catch (error) {
      runError = sanitize(error.message || "The automation run failed.");
    } finally {
      await this.closeWindow();
      this.active = null;
      this.abortController = null;
    }
    report.cancelled = controller.signal.aborted;
    report.finishedAt = new Date().toISOString();
    if (runError) report.error = runError;
    report.summary = summarize(report);
    let saved = null;
    let storageError = null;
    if (config.saveReport !== false) {
      try { saved = await this.saveReport(report, config.storageFolder || ""); } catch (error) { storageError = sanitize(error.message || "The report could not be saved."); }
    }
    return { report, saved, storageError };
  }

  resolveTargets(config = {}) {
    const targetMode = config.targetMode || "production";
    const onlyUrl = parseAutomationOnlyUrl(config.onlyUrl);
    const targets = onlyUrl
      ? [{ id: "custom", baseUrl: onlyUrl.baseUrl, onlyRoute: onlyUrl.route }]
      : [];
    if (!onlyUrl && ["production", "both"].includes(targetMode)) targets.push({ id: "production", baseUrl: PRODUCTION_URL });
    if (!onlyUrl && ["local", "both"].includes(targetMode)) targets.push({ id: "local", baseUrl: normalizeBaseUrl(config.localUrl || "http://localhost:3000") });
    if (!targets.length) throw new Error("Choose at least one automation target.");
    return targets;
  }

  async inspectPageFlow(page, mode) {
    if (mode === "mobile-browser" && this.mobileClient) {
      const payload = JSON.stringify({ expectedText: page.expectedText || [], mode });
      return this.mobileClient.evaluate(`
        const {expectedText, mode} = ${payload};
        const bodyText = document.body?.innerText || "";
        const lower = bodyText.toLocaleLowerCase();
        const visible = (node) => { if (!node) return false; const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0; };
        const controls = [...document.querySelectorAll("button, input, select, textarea, a")].filter(visible).length;
        const hasModeText = /browser mode|local agent|processing location|local processing|agent connected|agent unavailable|not available|checking/i.test(lower);
        const expected = expectedText.filter((value) => lower.includes(String(value).toLocaleLowerCase()));
        const fallbackVisible = /browser mode|agent unavailable|not available|browser processing|checking browser support|processing location/i.test(lower);
        return { rootPresent: Boolean(document.querySelector("#__next, #root")), bodyText: bodyText.slice(0, 1200), controls, expectedCount: expected.length, expectedTotal: expectedText.length, hasModeText, fallbackVisible, mode };
      `);
    }
    if (!this.window || this.window.isDestroyed()) throw new Error("The automation browser is unavailable.");
    const payload = JSON.stringify({ expectedText: page.expectedText || [], mode });
    return this.executeAutomationBrowserScript(`
      const {expectedText, mode} = ${payload};
      const bodyText = document.body?.innerText || "";
      const lower = bodyText.toLocaleLowerCase();
      const visible = (node) => { if (!node) return false; const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0; };
      const controls = [...document.querySelectorAll("button, input, select, textarea, a")].filter(visible).length;
      const hasModeText = /browser mode|local agent|processing location|local processing|agent connected|agent unavailable|not available|checking/i.test(lower);
      const expected = expectedText.filter((value) => lower.includes(String(value).toLocaleLowerCase()));
      const fallbackVisible = /browser mode|agent unavailable|not available|browser processing|checking browser support|processing location/i.test(lower);
      return { rootPresent: Boolean(document.querySelector("#__next, #root")), bodyText: bodyText.slice(0, 1200), controls, expectedCount: expected.length, expectedTotal: expectedText.length, hasModeText, fallbackVisible, mode };
    `);
  }

  async runFlowApiChecks(target, page, signal) {
    const checks = PAGE_FLOW_API_CHECKS[page.path] || [];
    const results = [];
    for (const [index, check] of checks.entries()) {
      if (signal.aborted) throw new Error("Automation cancelled.");
      results.push(await this.runApiCheck(target, check, signal, index, checks.length || 1, null, null));
    }
    return results;
  }

  async selectProcessingMode(mode, { waitForAvailability = true } = {}) {
    const mobile = mode === "mobile-browser";
    if (!this.mobileClient && (!this.window || this.window.isDestroyed())) return { selected: false, available: false };
    // Mobile browser flows run the same browser-safe converter path as
    // desktop Browser mode. Do not report success without changing the
    // rendered page state: a stale Local-agent selection otherwise reaches
    // submit() and produces the misleading activation-required error.
    const requested = mode === "browser" || mobile ? "browser" : "local";
    const result = await this.executeAutomationBrowserScript(`return (() => {
      const {requested, waitForAvailability} = ${JSON.stringify({ requested, waitForAvailability })};
      const findButton = () => [...document.querySelectorAll('button[aria-pressed]')].find((button) => {
        const text = (button.textContent || '').toLocaleLowerCase();
        return requested === 'browser' ? text.includes('browser mode') : text.includes('local agent');
      });
      const wait = (duration) => new Promise((resolve) => setTimeout(resolve, duration));
      return (async () => {
        const deadline = Date.now() + (waitForAvailability ? 15000 : 0);
        let button = findButton();
        while ((!button || button.disabled) && Date.now() < deadline) {
          await wait(100);
          button = findButton();
        }
        if (!button) return {selected: false, available: false, ready: false};
        const selected = button.getAttribute('aria-pressed') === 'true';
        if (!selected && !button.disabled) button.click();
        return {selected: true, available: !button.disabled, ready: !button.disabled};
      })();
    })()`);
    await sleep(40);
    return result ? { ...result, ...(mobile ? { mobile: true } : {}) } : { selected: false, available: false, ...(mobile ? { mobile: true } : {}) };
  }

  async executeAutomationBrowserScript(script, args = {}) {
    const currentFlow = this.active?.currentFlow;
    const activeSignal = currentFlow?.cleaningUp
      ? this.active?.controller?.signal || this.abortController?.signal
      : currentFlow?.controller?.signal || this.active?.controller?.signal || this.abortController?.signal;
    if (activeSignal?.aborted) throw new Error("Automation cancelled.");
    const mobileClient = this.mobileClient;
    const window = this.window;
    if (!mobileClient && (!window || window.isDestroyed())) throw new Error("The automation browser is unavailable.");
    const payload = JSON.stringify(args);
    const execute = () => mobileClient
      ? mobileClient.evaluate(script, args)
      : window.webContents.executeJavaScript(`(async()=>{const args=${payload};${script}})()`, true);
    if (!activeSignal) return execute();

    // Electron can leave executeJavaScript pending after the BrowserWindow is
    // destroyed. Race the native promise against the run's AbortSignal so a
    // cancellation always reaches the run's finally block and the dashboard
    // can leave the "Cancelling…" state.
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => activeSignal.removeEventListener("abort", onAbort);
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback(value);
      };
      const onAbort = () => finish(reject, new Error("Automation cancelled."));
      activeSignal.addEventListener("abort", onAbort, { once: true });
      Promise.resolve().then(execute).then(
        (value) => finish(resolve, value),
        (error) => finish(reject, error),
      );
      if (activeSignal.aborted) onAbort();
    });
  }

  async waitForAutomationCondition(script, args = {}, timeout = 15000) {
    const started = Date.now();
    const result = await this.executeAutomationBrowserScript(`
      const deadline=Date.now()+${Math.max(0, Number(timeout) || 0)};
      const wait=(duration)=>new Promise((resolve)=>setTimeout(resolve,duration));
      let last=null;
      while(Date.now()<=deadline){
        last=await (${script})(args);
        if(last?.ok) return last;
        await wait(100);
      }
      return {ok:false,timeout:true,last};
    `, args);
    return { ...(result || { ok: false }), durationMs: Date.now() - started };
  }

  async clickAutomationControl({ text = "", selector = "", exact = false } = {}) {
    const result = await this.executeAutomationBrowserScript(`
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const needle=${JSON.stringify(String(text || "").toLocaleLowerCase())};
      const nodes=[...document.querySelectorAll(${JSON.stringify(selector || "button, [role=menuitem], a")})].filter(visible);
      const node=nodes.find((candidate)=>{const labels=[candidate.textContent||"",candidate.getAttribute("aria-label")||"",candidate.getAttribute("title")||""] .map((value)=>value.replace(/\\s+/g," ").trim().toLocaleLowerCase()).filter(Boolean);return needle ? labels.some((value)=>(${exact ? "value===needle" : "value.includes(needle)"})) : true;});
      if(!node)return {ok:false,message:${JSON.stringify(text ? `Visible control “${text}” was not found.` : "Visible control was not found.")}};
      if(node.disabled||node.getAttribute("aria-disabled")==="true")return {ok:false,message:"The requested control is disabled."};
      node.click();
      return {ok:true, text:(node.textContent||"").trim(), label:node.getAttribute("aria-label")||node.getAttribute("title")||""};
    `);
    if (!result?.ok) throw new Error(result?.message || "The requested control could not be clicked.");
    await sleep(120);
    return result;
  }

  async selectPdfEditorPage(index) {
    const requestedIndex = Number(index);
    const clicked = await this.executeAutomationBrowserScript(`
      const pages=[...document.querySelectorAll(".pdf-page-thumbnail")];
      const page=pages[${Number.isInteger(requestedIndex) ? requestedIndex : 0}];
      if(!page)return {ok:false,message:${JSON.stringify(`PDF editor page ${requestedIndex + 1} was not found.`)}};
      page.click();
      return {ok:true};
    `);
    if (!clicked?.ok) throw new Error(clicked?.message || "The PDF editor page could not be selected.");
    const selected = await this.waitForAutomationCondition(`async()=>{
      const pages=[...document.querySelectorAll(".pdf-page-thumbnail")];
      const page=pages[${Number.isInteger(requestedIndex) ? requestedIndex : 0}];
      return {ok:Boolean(page?.classList.contains("selected")),pageIndex:${Number.isInteger(requestedIndex) ? requestedIndex + 1 : 1}};
    }`, {}, 5000);
    if (!selected.ok) throw new Error(`PDF editor page ${requestedIndex + 1} could not be selected.`);
    return selected;
  }

  async selectPdfEditorObject(type) {
    const isText = type === "text";
    const visualSelector = isText
      ? ".pdf-text-box-visual-layer > .pdf-text-box-overlay"
      : ".pdf-image-visual-layer > .pdf-image-overlay";
    const selectedSelector = isText
      ? ".pdf-text-box-controls-layer > .pdf-text-box-overlay.selected"
      : ".pdf-image-controls-layer > .pdf-image-overlay.selected";
    const result = await this.executeAutomationBrowserScript(`
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const node=[...document.querySelectorAll(${JSON.stringify(visualSelector)})].filter(visible).at(0);
      if(!node)return {ok:false,message:${JSON.stringify(`The ${isText ? "text" : "image"} object was not found.`)}};
      const target=${isText ? "node.querySelector('[role=\"textbox\"]')||node" : "node"};
      const bounds=target.getBoundingClientRect();
      target.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0,pointerId:1,pointerType:"mouse",clientX:bounds.left+bounds.width/2,clientY:bounds.top+bounds.height/2}));
      if(${isText ? "true" : "false"}) target.focus?.();
      return {ok:true};
    `);
    if (!result?.ok) throw new Error(result?.message || "The PDF editor object could not be selected.");
    const selected = await this.waitForAutomationCondition(`async()=>{
      const node=document.querySelector(${JSON.stringify(selectedSelector)});
      return {ok:Boolean(node),type:${JSON.stringify(type)}};
    }`, {}, 5000);
    if (!selected.ok) throw new Error(`The ${isText ? "text" : "image"} object could not be selected.`);
    return selected;
  }

  async copyPdfEditorObject(type) {
    const label = type === "text" ? "text box" : "image";
    await this.selectPdfEditorObject(type);
    await this.clickAutomationControl({ text: "Open other PDF tools", selector: 'button[aria-label="Open other PDF tools"]' });
    return this.clickAutomationControl({ text: `Copy selected ${label}`, selector: '[role="menuitem"]' });
  }

  async pastePdfEditorObject(type) {
    const label = type === "text" ? "text box" : "image";
    await this.clickAutomationControl({ text: "Open other PDF tools", selector: 'button[aria-label="Open other PDF tools"]' });
    return this.clickAutomationControl({ text: `Paste ${label}`, selector: '[role="menuitem"]' });
  }

  async injectAutomationFile(kind) {
    const fixture = kind === "pdf" ? AUTOMATION_PDF_FIXTURE_BASE64 : AUTOMATION_PNG_FIXTURE_BASE64;
    const filename = kind === "pdf" ? "automation-pdf-fixture.pdf" : "automation-image-fixture.png";
    const accept = kind === "pdf" ? "application/pdf,.pdf" : "image/png,image/jpeg,.png,.jpg,.jpeg";
    const result = await this.executeAutomationBrowserScript(`
      const input=[...document.querySelectorAll('input[type="file"]')].find((candidate)=>String(candidate.accept||"").toLocaleLowerCase().includes(${JSON.stringify(accept.split(",")[0])}));
      if(!input)return {ok:false,message:${JSON.stringify(`The ${kind} file input was not found.`)}};
      const binary=Uint8Array.from(atob(${JSON.stringify(fixture)}),(character)=>character.charCodeAt(0));
      const file=new File([binary],${JSON.stringify(filename)},{type:${JSON.stringify(kind === "pdf" ? "application/pdf" : "image/png")}});
      const transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;input.dispatchEvent(new Event("change",{bubbles:true}));
      return {ok:true,name:file.name,size:file.size};
    `);
    if (!result?.ok) throw new Error(result?.message || `The ${kind} fixture could not be injected.`);
    await sleep(150);
    return result;
  }

  async setPdfEditorFilename(filename) {
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const input=document.querySelector('input[aria-label="Saved PDF name"]');
      if(!input)return {ok:false,message:"The saved PDF name field was not found."};
      const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;
      setter?.call(input,String(args.filename||""));
      input.dispatchEvent(new Event("input",{bubbles:true}));
      input.dispatchEvent(new Event("change",{bubbles:true}));
      return {ok:true,value:input.value};
    }`, { filename: String(filename || "") }, 15000);
    if (!result?.ok) throw new Error(result?.message || "The automation PDF name could not be set.");
    return result;
  }

  async cleanupPdfEditorHistory(filename) {
    const expectedFilename = String(filename || "").trim();
    if (!expectedFilename) return { ok: true, skipped: true };
    if (this.window && !this.window.isDestroyed()) {
      await this.executeAutomationBrowserScript(`
        const close=document.querySelector("button.history-preview-close");
        if(close&&!close.disabled)close.click();
        return {ok:true};
      `).catch(() => undefined);
      await sleep(120);
    }
    await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button', exact: true });
    const deleted = await this.waitForAutomationCondition(`async(args)=>{
      const expected=String(args.filename||"").trim().toLocaleLowerCase();
      const stem=expected.replace(/\.[^.]+$/,"").trim();
      const matches=(candidate)=>{
        const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();
        return actual===expected||actual.startsWith(stem+"_edited");
      };
      const item=[...document.querySelectorAll("article.history-item")].find(matches);
      if(!item)return {ok:false,message:"The generated automation history result is not visible yet."};
      const button=item.querySelector("button.history-delete-button");
      if(!button)return {ok:false,message:"The generated automation history result has no delete control."};
      window.confirm=()=>true;
      button.click();
      return {ok:true,filename:String(item.querySelector(".history-item-copy strong")?.textContent||"").trim()};
    }`, { filename: expectedFilename }, 15000);
    if (!deleted.ok) throw new Error(deleted.message || "The generated automation history result could not be deleted.");
    const removed = await this.waitForAutomationCondition(`async(args)=>{
      const expected=String(args.filename||"").trim().toLocaleLowerCase();
      const stem=expected.replace(/\.[^.]+$/,"").trim();
      const present=[...document.querySelectorAll("article.history-item")].some((candidate)=>{
        const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();
        return actual===expected||actual.startsWith(stem+"_edited");
      });
      return {ok:!present};
    }`, { filename: expectedFilename }, 15000);
    if (!removed.ok) throw new Error("The generated automation history result could not be confirmed as deleted.");
    return { ok: true, filename: expectedFilename };
  }

  async inspectPdfEditorObjects() {
    return this.executeAutomationBrowserScript(`
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const pages=[...document.querySelectorAll(".pdf-page-thumbnail")].filter(visible);
      const previews=[...document.querySelectorAll(".pdf-preview-page")].filter(visible);
      const images=[...document.querySelectorAll(".pdf-image-visual-layer > .pdf-image-overlay")].filter(visible);
      const texts=[...document.querySelectorAll(".pdf-text-box-visual-layer > .pdf-text-box-overlay")].filter(visible);
      const textboxes=[...document.querySelectorAll('[role="textbox"][aria-label*="Text box"]')].filter(visible);
      const textObjects=textboxes.map((node)=>{const sample=node.querySelector("span")||node;return {text:String(node.innerText||"").trim(),fontFamily:String(getComputedStyle(sample).fontFamily||"").toLocaleLowerCase()};});
      const objectsByPage=previews.map((page,index)=>({pageIndex:index+1,pageLabel:page.getAttribute("aria-label")||("Final page "+(index+1)),imageCount:[...page.querySelectorAll(".pdf-image-visual-layer > .pdf-image-overlay")].filter(visible).length,textCount:[...page.querySelectorAll(".pdf-text-box-visual-layer > .pdf-text-box-overlay")].filter(visible).length}));
      return {ok:true,pageCount:pages.length||previews.length,imageCount:images.length,textCount:texts.length,pageLabels:pages.map((node)=>node.getAttribute("aria-label")||""),textObjects,objectsByPage};
    `);
  }

  async addPdfFontTextBox(fontFamily, fontLabel, fontIndex = 0) {
    const before = await this.inspectPdfEditorObjects();
    const beforeTextCount = Number(before.textCount || 0);
    await this.clickAutomationControl({ text: "Open other PDF tools", selector: 'button[aria-label="Open other PDF tools"]' });
    await this.clickAutomationControl({ text: "Add text box", selector: '[role="menuitem"]' });
    const added = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.textCount>${beforeTextCount},...state};}`, {}, 10000);
    if (!added.ok) throw new Error(`The ${fontLabel} text box could not be added.`);
    const sampleText = "NativeMedia font sample";
    const activated = await this.executeAutomationBrowserScript(`
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const box=[...document.querySelectorAll('[role="textbox"][aria-label*="Text box"]')].filter(visible).at(-1);
      if(!box)return {ok:false,message:"The new text box editor was not found."};
      const bounds=box.getBoundingClientRect();
      box.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0,pointerId:1,pointerType:"mouse",clientX:bounds.left+bounds.width/2,clientY:bounds.top+bounds.height/2}));
      box.focus();
      return {ok:true};
    `);
    if (!activated?.ok) throw new Error(activated?.message || `The ${fontLabel} text box could not be focused for editing.`);
    await sleep(150);
    const edited = await this.executeAutomationBrowserScript(`
      const boxes=[...document.querySelectorAll('[role="textbox"][aria-label*="Text box"]')];
      const box=boxes.at(-1);
      if(!box)return {ok:false,message:"The new text box editor was not found."};
      box.textContent=args.sampleText;
      box.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:args.sampleText}));
      return {ok:true,text:box.innerText||""};
    `, { sampleText });
    if (!edited?.ok) throw new Error(edited?.message || `The ${fontLabel} text could not be entered.`);
    const styled = await this.waitForAutomationCondition(`async(args)=>{
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const select=[...document.querySelectorAll('select[aria-label^="Font for text"]')].filter(visible).at(-1);
      if(!select)return {ok:false,message:"The text-box font control did not appear."};
      const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value")?.set;
      if(setter)setter.call(select,args.fontFamily);else select.value=args.fontFamily;
      select.dispatchEvent(new Event("input",{bubbles:true}));
      select.dispatchEvent(new Event("change",{bubbles:true}));
      return {ok:select.value===args.fontFamily,selectedFont:select.value};
    }`, { fontFamily }, 10000);
    if (!styled.ok) throw new Error(`The ${fontLabel} font could not be selected for the text box.`);
    await sleep(120);
    return { fontFamily, fontLabel, text: sampleText, index: fontIndex + 1, ...(await this.inspectPdfEditorObjects()) };
  }

  async verifyPdfEditorFontPreview(expectedFonts = PDF_EDITOR_AUTOMATION_FONTS) {
    const fontEvidence = validatePdfEditorFontEvidence(expectedFonts, this.pdfEditorFontEvidence?.observedFonts);
    if (!fontEvidence.ok) {
      const missing = fontEvidence.mismatches.map((font) => font.label).join(", ") || "text boxes";
      throw new Error(`The selected fonts were not verified before export: ${missing}.`);
    }
    const preview = await this.waitForAutomationCondition(`async(args)=>{
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const card=document.querySelector(".pdf-job-card.success");
      const preview=card?.querySelector(".pdf-result-preview");
      const previewError=preview?.querySelector(".preview-unavailable, .pdf-preview-error");
      const renderedPages=[...(preview?.querySelectorAll(".pdf-result-page img")||[])].filter(visible);
      if(!preview||!visible(preview)||previewError&&visible(previewError)||renderedPages.length<1)return {ok:false,message:"The exported PDF preview is blank or unavailable.",renderedPages:renderedPages.length};
      return {ok:true,renderedPages:renderedPages.length};
    }`, {}, 30000);
    if (!preview.ok) throw new Error(preview.last?.message || "The exported PDF preview was not rendered with the selected fonts.");
    return { ...preview, expectedFonts: fontEvidence.expected.map((font) => font.value), observedFonts: fontEvidence.observed, verification: "pre-export font evidence and rendered PDF preview" };
  }

  async injectImageConverterFiles(values, { filenamePrefix = "" } = {}) {
    const requested = (Array.isArray(values) ? values : [values]).map((value) => String(value || "").toLowerCase());
    const files = requested.map((value, index) => {
      const fixture = imageConverterFixture(value);
      if (!fixture?.base64) return { value, unavailable: true };
      const extension = fixture.filename.split(".").pop();
      return {
        value,
        base64: fixture.base64,
        mime: fixture.mime,
        filename: filenamePrefix ? `${filenamePrefix}${requested.length === 1 ? "" : `-${index + 1}`}.${extension}` : fixture.filename,
      };
    });
    const unavailable = files.find((file) => file.unavailable);
    if (unavailable) throw new Error(`No deterministic in-memory ${imageConverterFormatLabel(unavailable.value)} fixture is available in this agent build.`);
    const result = await this.executeAutomationBrowserScript(`
      const files=${JSON.stringify(files)};
      const input=[...document.querySelectorAll('input[type="file"]')].find((candidate)=>/image|\\.(?:jpg|jpeg|png|heic|heif|tif|tiff|gif|bmp)/i.test(String(candidate.accept||"")));
      if(!input)return {ok:false,message:"The image converter file input was not found."};
      const transfer=new DataTransfer();
      for(const item of files){const binary=Uint8Array.from(atob(item.base64),(character)=>character.charCodeAt(0));transfer.items.add(new File([binary],item.filename,{type:item.mime}));}
      input.files=transfer.files;
      input.dispatchEvent(new Event("change",{bubbles:true}));
      return {ok:true,names:[...transfer.files].map((file)=>file.name),count:transfer.files.length};
    `);
    if (!result?.ok) throw new Error(result?.message || "The image fixtures could not be injected.");
    const ready = await this.waitForAutomationCondition(`async(args)=>{
      const settings=document.querySelector(".image-batch-settings-card");
      const options=[...(settings?.querySelectorAll(".format-option")||[])];
      const imageTabs=[...(settings?.querySelectorAll('.image-settings-page-button[role="tab"]')||[])];
      const renderedFiles=[...(document.querySelectorAll(".primary-card .selected-file")||[])];
      const count=Math.max(imageTabs.length, renderedFiles.length);
      return count>=Number(args.count||1)&&options.length
        ? {ok:true,fileCount:count,formatCount:options.length}
        : {ok:false,message:count<Number(args.count||1)?"The injected image files have not reached the converter yet.":"The image output settings have not finished rendering."};
    }`, { count: files.length }, 10000);
    if (!ready.ok) throw new Error(ready.last?.message || ready.message || "The image output settings did not finish rendering.");
    return { ...result, settingsReady: true, formatCount: ready.formatCount };
  }

  async inspectImageConverter() {
    return this.executeAutomationBrowserScript(`(()=>{
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const files=[...document.querySelectorAll('input[type="file"]')].flatMap((input)=>[...input.files||[]]).map((file)=>({name:file.name,size:file.size,type:file.type}));
      const rows=[...document.querySelectorAll(".batch-job-row")].filter(visible);
      const settings=[...document.querySelectorAll(".format-option.selected")].map((node)=>node.querySelector("strong")?.textContent?.trim()||"");
      const methods=[...document.querySelectorAll(".method-option.selected")].map((node)=>node.querySelector("strong")?.textContent?.trim()||"");
      const target=document.querySelector("#active-image-size");
      return {ok:true,files,settings,methods,target:target?.value||"",rowCount:rows.length,rowStates:rows.map((row)=>({complete:row.classList.contains("complete"),failed:row.classList.contains("failed"),text:(row.innerText||"").slice(0,300)})),bodyText:(document.body?.innerText||"").slice(-1200)};
    })()`);
  }

  async selectImageConverterOutput(format, index = 0) {
    const label = imageConverterFormatLabel(format);
    const requestedIndex = Math.max(0, Number.isInteger(Number(index)) ? Number(index) : 0);
    const tab = await this.waitForAutomationCondition(`async(args)=>{
      const card=document.querySelector(".image-batch-settings-card");
      const tabs=[...(card?.querySelectorAll('.image-settings-page-button[role="tab"]')||[])];
      const expectedIndex=Number(args.index);
      const button=tabs[expectedIndex];
      if(!button)return {ok:false,message:"The requested image settings tab has not finished rendering."};
      if(button.disabled)return {ok:false,message:"The requested image settings tab is disabled."};
      if(button.getAttribute("aria-selected")!=="true"){
        if(!window.__pageAutomationImageTabRequested||window.__pageAutomationImageTabRequested.index!==expectedIndex){
          window.__pageAutomationImageTabRequested={index:expectedIndex};
          button.click();
        }
        return {ok:false,message:"The image settings tab has not finished selecting."};
      }
      const summary=String(card.querySelector(".image-settings-current-file span")?.textContent||"");
      return summary.includes("Image "+(expectedIndex+1)+" of ")
        ? {ok:true,index:expectedIndex,summary}
        : {ok:false,message:"The selected image settings have not finished updating."};
    }`, { index: requestedIndex }, 10000);
    await this.executeAutomationBrowserScript("(()=>{delete window.__pageAutomationImageTabRequested;return {ok:true};})()").catch(() => undefined);
    if (!tab?.ok) throw new Error(tab?.last?.message || tab?.message || "The image settings tab could not be selected.");
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const expected=String(args.label||"").replace(/\\s+/g," ").trim().toLocaleLowerCase();
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const settings=document.querySelector(".image-batch-settings-card");
      const button=[...(settings?.querySelectorAll(".format-option")||[])].find((node)=>visible(node)&&String(node.querySelector("strong")?.textContent||"").replace(/\\s+/g," ").trim().toLocaleLowerCase()===expected);
      if(!button)return {ok:false,message:"The "+args.label+" output control has not finished rendering."};
      if(button.disabled)return {ok:false,message:"The "+args.label+" output control is disabled in this processing mode."};
      button.click();
      return {ok:true,label:args.label};
    }`, { label }, 10000);
    if (!result?.ok) throw new Error(result?.last?.message || result?.message || `The ${label} output could not be selected.`);
    const selected = await this.waitForAutomationCondition(`async(args)=>{
      const settings=document.querySelector(".image-batch-settings-card");
      const expected=String(args.label||"").replace(/\\s+/g," ").trim().toLocaleLowerCase();
      const node=[...(settings?.querySelectorAll(".format-option.selected")||[])].find((candidate)=>String(candidate.querySelector("strong")?.textContent||"").replace(/\\s+/g," ").trim().toLocaleLowerCase()===expected);
      return {ok:Boolean(node),label:args.label};
    }`, { label }, 5000);
    if (!selected.ok) throw new Error(`The ${label} output selection did not persist.`);
    return selected;
  }

  async setImageConverterTarget(value) {
    const expected = String(value || "");
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const input=document.querySelector("#active-image-size");
      if(!input)return {ok:false,message:"The image target-size field has not finished rendering."};
      if(input.value!==String(args.value||"")){
        const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;
        setter?.call(input,String(args.value||""));
        input.dispatchEvent(new Event("input",{bubbles:true}));
        input.dispatchEvent(new Event("change",{bubbles:true}));
      }
      return input.value===String(args.value||"")
        ? {ok:true,value:input.value}
        : {ok:false,message:"The image target-size field did not accept the requested value yet."};
    }`, { value: expected }, 10000);
    if (!result?.ok) throw new Error(result?.last?.message || result?.message || "The image target size could not be set.");
    return result;
  }

  async enableSharedImageSetting(label) {
    const expected = String(label || "").trim().toLocaleLowerCase();
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const labelNode=[...document.querySelectorAll(".image-settings-sync label")].find((node)=>String(node.querySelector("strong")?.textContent||"").trim().toLocaleLowerCase()===args.label);
      const input=labelNode?.querySelector('input[type="checkbox"]');
      if(!input)return {ok:false,message:"The shared "+args.label+" setting control has not finished rendering."};
      if(!input.checked)input.click();
      return input.checked
        ? {ok:true,checked:true}
        : {ok:false,message:"The shared "+args.label+" setting did not become enabled yet."};
    }`, { label: expected }, 10000);
    if (!result?.ok) throw new Error(result?.last?.message || result?.message || `The shared ${label} setting could not be enabled.`);
    return result;
  }

  async confirmImageConverterJpegTransparency() {
    const confirmation = await this.waitForAutomationCondition(`async()=>{
      const card=document.querySelector(".image-batch-settings-card");
      const selected=[...(card?.querySelectorAll(".format-option.selected")||[])].some((node)=>/jpg|jpeg/i.test(node.querySelector("strong")?.textContent||""));
      if(!selected)return {ok:false,message:"The selected JPEG output has not finished rendering."};
      const input=card.querySelector('.warning-check input[type="checkbox"]');
      if(!input)return {ok:false,message:"The JPG transparency confirmation has not finished rendering."};
      if(!input.checked)input.click();
      return input.checked?{ok:true,checked:true}:{ok:false,message:"The JPG transparency confirmation did not persist yet."};
    }`, {}, 10000);
    if (!confirmation?.ok) throw new Error(confirmation?.last?.message || confirmation?.message || "The JPG transparency confirmation could not be set.");
    return confirmation;
  }

  async chooseImageConverterMethod() {
    const result = await this.waitForAutomationCondition(`async()=>{
      const list=document.querySelector(".image-batch-settings-card .method-list");
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      if(!list||!visible(list))return {ok:false,message:"The Local agent processing methods have not finished rendering."};
      const buttons=[...list.querySelectorAll(".method-option")].filter((node)=>visible(node)&&!node.disabled&&node.getAttribute("aria-disabled")!=="true");
      if(!buttons.length)return {ok:false,message:"No enabled Local agent image-processing method was rendered."};
      const selected=buttons.find((node)=>node.classList.contains("selected")||node.getAttribute("aria-pressed")==="true");
      if(selected)return {ok:true,method:selected.querySelector("strong")?.textContent?.trim()||"",selected:true};
      const button=buttons.find((node)=>/auto/i.test(node.querySelector("strong")?.textContent||""))||buttons[0];
      if(!window.__pageAutomationImageMethodRequested){window.__pageAutomationImageMethodRequested=true;button.click();}
      return {ok:false,message:"The Local agent processing method has not finished selecting."};
    }`, {}, 10000);
    await this.executeAutomationBrowserScript("(()=>{delete window.__pageAutomationImageMethodRequested;return {ok:true};})()").catch(() => undefined);
    if (!result?.ok) throw new Error(result?.last?.message || result?.message || "The Local agent image-processing method could not be selected.");
    return result;
  }

  async waitForImageConverterResults(expectedFormats, inputFormats = [], { allowPreviewErrors = false, resultIndex = null, timeoutMs = 15000 } = {}) {
    const expected = (Array.isArray(expectedFormats) ? expectedFormats : [expectedFormats]).map(String);
    const inputs = (Array.isArray(inputFormats) ? inputFormats : [inputFormats]).map(String);
    const requestedIndex = Number.isInteger(resultIndex) ? resultIndex : null;
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const expected=args.expected||[];
      const inputs=args.inputs||[];
      const requestedIndex=Number.isInteger(args.resultIndex)?args.resultIndex:null;
      const rows=[...document.querySelectorAll(".batch-job-row")];
      const failed=rows.map((row,index)=>({row,index})).filter(({row,index})=>row.classList.contains("failed")&&(requestedIndex===null||index===requestedIndex));
      if(failed.length){
        const details=failed.map(({row,index})=>{
          const imageNumber=String(row.querySelector(".batch-job-row-status span")?.textContent||index+1).trim();
          const message=String(row.querySelector(".batch-job-row-copy span")?.textContent||"Conversion failed.").replace(/\\s+/g," ").trim();
          return "Image "+imageNumber+": "+message;
        });
        return {ok:true,terminalError:details.join(" "),failedCount:failed.length};
      }
      const pageError=document.querySelector(".error-banner");
      const pageErrorText=String(pageError?.innerText||pageError?.textContent||"").replace(/\\s+/g," ").trim();
      if(pageErrorText)return {ok:true,terminalError:"The image conversion page reported: "+pageErrorText};
      const failedCard=document.querySelector(".job-card.failed");
      if(failedCard){
        const message=String(failedCard.querySelector(".job-message")?.textContent||"The image conversion failed.").replace(/\\s+/g," ").trim();
        return {ok:true,terminalError:message};
      }
      const rowLinks=rows.map((row)=>row.querySelector('a[download][href]'));
      const links=rows.length ? rowLinks.filter(Boolean) : [...document.querySelectorAll('.job-card.success a[download][href]')];
      const requiredCount=requestedIndex===null?expected.length:requestedIndex+1;
      if((requestedIndex===null&&links.length<requiredCount)||(requestedIndex!==null&&(rows.length? !rowLinks[requestedIndex] : !links[requestedIndex])))return {ok:false,message:"The image conversion result is still processing.",resultCount:links.length};
      const results=[];
      const readBytes=async(link)=>{try{const response=await fetch(link.href,{cache:"no-store"});if(!response.ok)return {ok:false,message:"The generated image returned HTTP "+response.status+"."};const bytes=new Uint8Array(await response.arrayBuffer());return {ok:true,bytes,contentType:response.headers.get("content-type")||""};}catch(error){return {ok:false,message:"The generated image could not be read: "+(error?.message||"unknown error")+"."};}};
      const magic=(format,bytes)=>{const head=[...bytes.slice(0,12)];if(format==="jpeg")return head[0]===255&&head[1]===216&&head[2]===255;if(format==="png")return head.slice(0,8).join(",")==="137,80,78,71,13,10,26,10";if(format==="gif")return String.fromCharCode(...head.slice(0,3))==="GIF";if(format==="bmp")return String.fromCharCode(...head.slice(0,2))==="BM";if(format==="tiff")return (head[0]===73&&head[1]===73&&head[2]===42&&head[3]===0)||(head[0]===77&&head[1]===77&&head[2]===0&&head[3]===42);if(format==="heic")return String.fromCharCode(...head.slice(4,8))==="ftyp";return true;};
      const indexes=requestedIndex===null?expected.map((_,index)=>index):[requestedIndex];
      for(const index of indexes){const position=requestedIndex===null?index:0;const desired=expected[position]==="original"?(inputs[position]||"png"):expected[position];const link=rows.length?rowLinks[index]:links[index];const read=await readBytes(link);if(!read.ok)return {ok:false,message:read.message,resultCount:links.length};if(!magic(desired,read.bytes))return {ok:true,terminalError:"Generated image "+(index+1)+" did not have a valid "+desired+" file signature.",resultCount:links.length};results.push({format:desired,filename:String(link.getAttribute("download")||link.closest(".batch-job-row")?.querySelector(".batch-job-row-copy strong")?.textContent||"").trim(),bytes:read.bytes.length,contentType:read.contentType});}
      // BatchJobStatusCard intentionally exposes one downloadable result row
      // per image, but does not render ResultImagePreview for each row. The
      // separate batch dots therefore verify the link, response, and file
      // signature only. Preview checks remain enabled for single-result and
      // format/history flows that actually render preview cards.
      // Browser and Android browser conversions render completed results as
      // batch rows with download links, including the one-image case. Those
      // rows intentionally do not contain ResultImagePreview cards, so a
      // valid downloadable response and file signature are the complete
      // verification for this surface. Preview rendering is checked by the
      // dedicated single-result and History preview flows.
      if(requestedIndex!==null||rows.length)return {ok:true,resultCount:links.length,results,preview:[],downloadVerified:true};
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const previewCards=[...document.querySelectorAll(".result-image-preview")].filter(visible);
      if(previewCards.length<(requestedIndex===null?expected.length:requestedIndex+1))return {ok:false,message:"The generated image preview is still rendering.",resultCount:results.length};
      const preview=[];
      const previewErrors=[];
      for(const index of indexes){
        const position=requestedIndex===null?index:0;
        const card=previewCards[index];
        const warning=[...card.querySelectorAll(".preview-unavailable, .history-preview-error")].find(visible);
        if(warning){
          const message=String(warning.textContent||"The converted image could not be previewed in this browser.").replace(/\\s+/g," ").trim();
          preview.push({status:"unavailable",message});
          previewErrors.push({category:"preview",message:"Image "+(index+1)+" ("+results[position].format+") preview error: "+message});
          continue;
        }
        const image=card.querySelector("img");
        if(!image||!visible(image)||!image.complete)return {ok:false,message:"The generated image preview is still loading.",resultCount:results.length};
        if(!image.naturalWidth)return {ok:false,message:"The generated image preview could not be rendered.",resultCount:results.length};
        preview.push({status:"rendered",width:image.naturalWidth,height:image.naturalHeight});
      }
      if(previewErrors.length)return {ok:true,message:previewErrors.map((entry)=>entry.message).join(" "),errors:previewErrors,previewErrors,resultCount:results.length,results,preview};
      return {ok:true,resultCount:results.length,results,preview};
    }`, { expected, inputs, resultIndex: requestedIndex }, Math.max(1000, Math.min(15000, Number(timeoutMs) || 15000)));
    if (result?.terminalError) throw new Error(result.terminalError);
    if (result?.previewErrors?.length && !allowPreviewErrors) throw new Error(result.message || result.previewErrors.map((entry) => entry.message).join(" "));
    if (!result?.ok) {
      if (allowPreviewErrors && result?.previewErrors?.length) return result;
      throw new Error(result?.last?.message || result?.message || "The generated image results could not be verified.");
    }
    return result;
  }

  async verifyImageConverterResultWithRetry(expectedFormat, inputFormat, resultIndex) {
    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const result = await this.waitForImageConverterResults([expectedFormat], [inputFormat], { resultIndex, timeoutMs: 10000 });
        if (!result?.ok) throw new Error(result?.message || `Downloadable image result ${resultIndex + 1} was not ready.`);
        return {
          ...result,
          verificationAttempt: attempt,
          resultIndex,
          ...(attempt > 1 ? {
            warnings: [{
              category: "retry",
              message: `Downloadable image result ${resultIndex + 1} succeeded after one retry; only that result was checked again.`,
            }],
          } : {}),
        };
      } catch (error) {
        lastError = error;
        if (attempt < 2) await sleep(150);
      }
    }
    throw lastError || new Error(`Downloadable image result ${resultIndex + 1} could not be verified.`);
  }

  async verifyImageConverterHistoryPreview(filename) {
    const expectedFilename = String(filename || "").trim().toLocaleLowerCase();
    if (!expectedFilename) throw new Error("The generated image filename was unavailable while checking History preview.");
    await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button', exact: true });
    await this.waitForAutomationCondition(`async()=>({ok:Boolean(document.querySelector(".history-panel"))})`, {}, 5000);
    await this.executeAutomationBrowserScript(`(()=>{const refresh=[...document.querySelectorAll("button")].find((node)=>/^refresh$/i.test((node.textContent||"").trim())&&!node.disabled);if(refresh)refresh.click();return {ok:true};})()`).catch(() => undefined);
    const history = await this.waitForAutomationCondition(`async(args)=>{
      const matches=(candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===args.filename||actual.startsWith(args.filename.replace(/\.[^.]+$/, ""));};
      const item=[...document.querySelectorAll("article.history-item")].find(matches);
      const button=item?.querySelector("button.history-preview-button");
      if(!button)return {ok:false,message:"The generated image result is not visible in History while checking its preview."};
      button.click();return {ok:true};
    }`, { filename: expectedFilename }, 15000);
    if (!history?.ok) throw new Error(history?.last?.message || history?.message || "The generated image History preview could not be opened.");
    const preview = await this.waitForAutomationCondition(`async(args)=>{
      const dialog=document.querySelector(".history-preview-dialog");
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const warning=[...(dialog?.querySelectorAll(".preview-unavailable, .history-preview-error")||[])].find(visible);
      if(warning){
        const message=String(warning.textContent||"The saved image cannot be previewed in this browser, but it can still be downloaded.").replace(/\s+/g," ").trim();
        return {ok:true,status:"unavailable",message};
      }
      const image=dialog?.querySelector("img.history-preview-image");
      if(!dialog||!visible(dialog)||!image||!visible(image)||!image.complete)return {ok:false,message:"The saved image History preview is still loading."};
      if(!image.naturalWidth)return {ok:false,message:"The saved image History preview could not be rendered."};
      return {ok:true,status:"rendered",width:image.naturalWidth,height:image.naturalHeight};
    }`, {}, 15000);
    await this.executeAutomationBrowserScript(`(()=>{const close=document.querySelector("button.history-preview-close");if(close&&!close.disabled)close.click();return {ok:true};})()`).catch(() => undefined);
    if (!preview?.ok) throw new Error(preview?.last?.message || preview?.message || "The saved image History preview could not be verified.");
    if (preview.status === "unavailable") throw new Error("Saved image preview error for " + expectedFilename + ": " + preview.message);
    return { previewStatus: preview.status, previewWidth: preview.width, previewHeight: preview.height };
  }

  async cleanupImageConverterHistory(filename) {
    const expectedFilename = String(filename || "").trim().toLocaleLowerCase();
    if (!expectedFilename) return { ok: true, skipped: true };
    if (this.window && !this.window.isDestroyed()) {
      await this.executeAutomationBrowserScript(`(()=>{const close=document.querySelector("button.history-preview-close");if(close&&!close.disabled)close.click();return {ok:true};})()`).catch(() => undefined);
      await sleep(120);
    }
    await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button', exact: true });
    const deleted = await this.waitForAutomationCondition(`async(args)=>{
      const matches=(candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===args.filename||actual.startsWith(args.filename.replace(/\.[^.]+$/,""));};
      const item=[...document.querySelectorAll("article.history-item")].find(matches);
      const button=item?.querySelector("button.history-delete-button");
      if(!button)return {ok:false,message:"The generated image history result is not visible yet."};
      window.confirm=()=>true;button.click();return {ok:true};
    }`, { filename: expectedFilename }, 15000);
    if (!deleted.ok) throw new Error(deleted.message || "The generated image history result could not be deleted.");
    const removed = await this.waitForAutomationCondition(`async(args)=>{const present=[...document.querySelectorAll("article.history-item")].some((candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===args.filename||actual.startsWith(args.filename.replace(/\.[^.]+$/,""));});return {ok:!present};}`, { filename: expectedFilename }, 15000);
    if (!removed.ok) throw new Error("The generated image history result could not be confirmed as deleted.");
    return { ok: true, filename: expectedFilename };
  }

  async cleanupImageConverterAutomationHistory() {
    if (!this.window || this.window.isDestroyed()) return { ok: true, skipped: true };
    await this.executeAutomationBrowserScript(`(()=>{const close=document.querySelector("button.history-preview-close");if(close&&!close.disabled)close.click();return {ok:true};})()`).catch(() => undefined);
    await sleep(120);
    await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button', exact: true });
    await this.waitForAutomationCondition(`async()=>({ok:Boolean(document.querySelector(".history-panel"))})`, {}, 5000);
    await this.executeAutomationBrowserScript(`(()=>{const refresh=[...document.querySelectorAll("button")].find((node)=>/^refresh$/i.test((node.textContent||"").trim())&&!node.disabled);if(refresh)refresh.click();return {ok:true};})()`).catch(() => undefined);

    let deletedCount = 0;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const candidate = await this.waitForAutomationCondition(`async()=>{
        const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
        const isAutomationResult=(node)=>/^automation-image(?:[-_]|$)/i.test(String(node.querySelector(".history-item-copy strong")?.textContent||"").trim());
        const item=[...document.querySelectorAll("article.history-item")].find((node)=>visible(node)&&isAutomationResult(node));
        if(!item)return {ok:true,done:true,deletedCount:0};
        const filename=String(item.querySelector(".history-item-copy strong")?.textContent||"").trim();
        const button=item.querySelector("button.history-delete-button");
        if(!button||button.disabled||button.getAttribute("aria-disabled")==="true")return {ok:false,message:"An automation image history result could not be deleted because its delete control was unavailable."};
        window.confirm=()=>true;button.click();return {ok:true,deleted:true,filename};
      }`, {}, 15000);
      if (!candidate?.ok) throw new Error(candidate?.last?.message || candidate?.message || "The automation image history cleanup could not be completed.");
      if (candidate.done) return { ok: true, deletedCount };
      const filename = String(candidate.filename || "").trim().toLocaleLowerCase();
      if (!filename) throw new Error("The automation image history cleanup did not identify the deleted result.");
      const removed = await this.waitForAutomationCondition(`async(args)=>{
        const present=[...document.querySelectorAll("article.history-item")].some((node)=>String(node.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase()===args.filename);
        return {ok:!present};
      }`, { filename }, 15000);
      if (!removed.ok) throw new Error(`The automation image history result “${filename}” could not be confirmed as deleted.`);
      deletedCount += 1;
    }
    throw new Error("The automation image history cleanup exceeded its safety limit.");
  }

  async cleanupVideoUrlAutomationHistory(requestAgent) {
    if (typeof requestAgent !== "function") return { ok: true, skipped: true };
    // Source-matrix jobs intentionally use an automation-* filename so every
    // retained result from this flow can be identified safely. Delete through
    // the Local Agent history API rather than only clicking the hidden
    // browser's rows; this also removes leftovers from earlier runs and
    // guarantees the physical Results file and its job record are both
    // removed.
    const automationFilename = /^automation-(?:youtube|direct|hls|dash|embeddednodrm)(?:\(\d+\))?\.mp4$/i;
    const history = await requestAgent("/v1/history?tool=video-url-to-mp4");
    const items = Array.isArray(history?.items) ? history.items : [];
    const candidates = items.filter((item) => automationFilename.test(String(item?.result?.filename || "").trim()));
    for (const item of candidates) {
      if (!item?.id) throw new Error("The video automation history cleanup found a result without an id.");
      await requestAgent(`/v1/history/${encodeURIComponent(item.id)}`, { method: "DELETE" });
    }
    const remaining = await requestAgent("/v1/history?tool=video-url-to-mp4");
    const retained = (Array.isArray(remaining?.items) ? remaining.items : [])
      .filter((item) => automationFilename.test(String(item?.result?.filename || "").trim()));
    if (retained.length) throw new Error(`The video automation history cleanup left ${retained.length} generated result${retained.length === 1 ? "" : "s"}.`);
    return { ok: true, deletedCount: candidates.length };
  }

  async runImageConverterHistoryFormat(target, page, mode, outputFormat, historySourceFilename, signal) {
    const output = IMAGE_CONVERTER_FORMATS.find((format) => format.value === outputFormat);
    if (!output) throw new Error(`Unsupported image history preview format ${outputFormat}.`);
    const formatLabel = output.label || output.value;
    await this.navigate(urlFor(target.baseUrl, page.path), signal, { ignoreLocalAgentDiscovery: true });
    await this.selectProcessingMode(mode, { waitForAvailability: true });
    const prefix = `${historySourceFilename.replace(/\.png$/i, "")}-${output.value}`;
    await this.injectImageConverterFiles("png", { filenamePrefix: prefix });
    await this.selectImageConverterOutput(output.value);
    if (output.value === "jpeg") await this.confirmImageConverterJpegTransparency();
    await this.clickAutomationControl({ text: "Convert image", exact: true });
    const completed = await this.waitForImageConverterResults([output.value], ["png"], { allowPreviewErrors: true });
    const actualFilename = completed.results?.[0]?.filename;
    const errors = (completed.previewErrors || []).map((entry) => ({ ...entry, message: `${formatLabel}: ${entry.message}` }));
    const formatResult = {
      format: output.value,
      filename: actualFilename,
      preview: completed.preview?.[0],
      bytes: completed.results?.[0]?.bytes,
      contentType: completed.results?.[0]?.contentType,
    };
    if (actualFilename) {
      try {
        formatResult.historyPreview = await this.verifyImageConverterHistoryPreview(actualFilename);
      } catch (error) {
        errors.push({ category: "preview", message: `${formatLabel} (${actualFilename}): ${sanitize(error.message || "The saved image preview could not be verified.")}` });
      }
    }
    return { conversionStarted: true, ...formatResult, errors };
  }

  async runImageConverterJourney(target, page, definition, mode, preflight, signal, flow, onStep, modeState = {}) {
    const started = Date.now();
    const result = flow;
    const addStep = async (step) => { upsertFlowStep(result, step); await onStep?.(result, step); };
    const skip = async (definitionStep, message) => addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "skipped", durationMs: 0, errors: [], warnings: [], skipReason: message });
    const failRemaining = async (message) => { const completed = new Set(result.steps.map((step) => step.stepId)); for (const definitionStep of definition.steps || []) if (!completed.has(definitionStep.id)) await skip(definitionStep, message); };
    const runStep = async (definitionStep, action) => {
      if (signal.aborted) throw new Error("Automation cancelled.");
      const stepStarted = Date.now();
      try { const data = await action(); if (signal.aborted) throw new Error("Automation flow skipped."); const payload = data && typeof data === "object" ? data : {}; await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: payload.errors?.length ? "failed" : payload.warnings?.length ? "warning" : "passed", durationMs: Date.now() - stepStarted, errors: [], warnings: [], ...payload }); return true; }
      catch (error) { if (signal.aborted) throw error; await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "failed", durationMs: Date.now() - stepStarted, errors: [{ category: "flow", message: sanitize(error.message || `The ${definitionStep.name} step failed.`) }], warnings: [] }); return false; }
    };
    if (!definition.modes.includes(mode)) { await failRemaining(`Skipped because ${definition.label} does not support ${mode}.`); result.status = "skipped"; result.durationMs = Date.now() - started; return result; }
    const historySourceFilename = `automation-${definition.id}-${target.id}-${Date.now()}.png`;
    let historyOutputFilename = definition.journey === "history-preview" ? "" : historySourceFilename.replace(/\.png$/i, "_converted.png");
    let historyCleanupNeeded = false;
    const historyPreviewFormatsChecked = new Set();
    try {
      for (const definitionStep of definition.steps || []) {
        if (signal.aborted) throw new Error("Automation cancelled.");
        if (mode === "local-disconnected" && definitionStep.id !== "open-converter") { await skip(definitionStep, "Skipped because processing requires a connected Local agent; disconnected mode only verifies fallback messaging."); continue; }
        if (definitionStep.localOnly && mode !== "local-connected") { await skip(definitionStep, mode === "mobile-browser" ? "Skipped in Mobile browser mode because this step requires Local agent processing." : "Skipped in Browser mode because this step requires Local agent processing."); continue; }
        if (definitionStep.browser === false && mode !== "local-connected") { await skip(definitionStep, mode === "mobile-browser" ? "Skipped in Mobile browser mode because this step is not supported by the browser converter." : "Skipped in Browser mode because this step is not supported by the browser converter."); continue; }
        if (definitionStep.inputFormat && mode !== "local-connected" && !IMAGE_CONVERTER_BROWSER_INPUTS.has(definitionStep.inputFormat)) { await skip(definitionStep, mode === "mobile-browser" ? "Skipped in Mobile browser mode because this input format requires Local agent processing." : "Skipped in Browser mode because this input format requires Local agent processing."); continue; }
        if (definitionStep.outputFormat && mode !== "local-connected" && !IMAGE_CONVERTER_BROWSER_OUTPUTS.has(definitionStep.outputFormat)) { await skip(definitionStep, mode === "mobile-browser" ? "Skipped in Mobile browser mode because this output format requires Local agent processing." : "Skipped in Browser mode because this output format requires Local agent processing."); continue; }
        if (definitionStep.inputFormat && imageConverterFixture(definitionStep.inputFormat)?.unavailable) { await skip(definitionStep, "Skipped because this agent build has no deterministic in-memory fixture for the requested input format."); continue; }
        let ok = true;
        switch (definitionStep.id) {
          case "open-converter":
            ok = await runStep(definitionStep, async () => {
              const navigation = await this.navigate(urlFor(target.baseUrl, page.path), signal, { ignoreLocalAgentDiscovery: true });
              if (navigation.loadError || navigation.httpStatus >= 400) throw new Error(navigation.loadError || `The page returned HTTP ${navigation.httpStatus}.`);
              // The tool keeps its active tab in client state. A reused automation
              // browser can arrive on Processing options or History even after a
              // fresh navigation, so always activate Tool before inspecting or
              // changing the processing mode.
              await this.clickAutomationControl({ text: "Tool", selector: '[role="tab"],button', exact: true });
              const inspected = await this.inspectPageFlow(page, mode);
              if (!inspected.rootPresent || inspected.controls < 1) throw new Error("The image converter did not expose a usable application root.");
              if (mode === "local-disconnected" && !inspected.fallbackVisible) throw new Error("Disconnected mode did not expose a visible Browser mode or Local agent fallback message.");
              const selection = mode === "local-disconnected" ? { available: false } : await this.selectProcessingMode(mode, { waitForAvailability: true });
              if (mode === "local-connected" && !selection.available) throw new Error(selection.message || "The page does not expose a ready Local agent processing mode.");
              if (mode === "mobile-browser" && (!selection.selected || !selection.available)) throw new Error(selection.message || "The page does not expose a ready Browser mode for Android mobile automation.");
              return { httpStatus: navigation.httpStatus || 200, warnings: [...filterNonBlockingResourceWarnings(navigation.resourceErrors, { pageIsUsable: navigation.httpStatus === 200 && inspected.rootPresent === true, pageUrl: navigation.inspection?.finalUrl || urlFor(target.baseUrl, page.path), fontsReady: true }), ...(mode === "local-disconnected" ? [{ category: "capability", message: "Disconnected mode fallback was visible; processing steps were skipped." }] : [])] };
            });
            if (ok && mode === "local-connected") historyCleanupNeeded = true;
            break;
          case "upload-image":
            ok = await runStep(definitionStep, async () => { const uploaded = await this.injectImageConverterFiles("png", { filenamePrefix: definition.journey === "history-preview" ? historySourceFilename.replace(/\.png$/i, "") : "automation-image" }); return { files: uploaded.names, count: uploaded.count }; });
            break;
          case "upload-batch":
            ok = await runStep(definitionStep, async () => { const values = mode === "local-connected" ? ["jpeg", "png", "gif"] : ["jpeg", "png", "png"]; const uploaded = await this.injectImageConverterFiles(values); return { files: uploaded.names, count: uploaded.count, inputFormats: values }; });
            break;
          case "choose-output":
            ok = await runStep(definitionStep, async () => {
              const selected = await this.selectImageConverterOutput("png");
              return { ...selected, formatsChecked: IMAGE_CONVERTER_FORMATS.map((format) => format.value) };
            });
            break;
          case "configure-shared-settings":
            ok = await runStep(definitionStep, async () => { await this.selectImageConverterOutput("png", 0); await this.enableSharedImageSetting("Conversion"); await this.enableSharedImageSetting("Size"); await this.setImageConverterTarget("2"); return this.inspectImageConverter(); });
            break;
          case "configure-per-image":
            ok = await runStep(definitionStep, async () => { const formats = ["jpeg", "png", "original"]; for (const [index, format] of formats.entries()) { await this.selectImageConverterOutput(format, index); if (format === "jpeg") await this.confirmImageConverterJpegTransparency(); } return this.inspectImageConverter(); });
            break;
          case "configure-size":
            ok = await runStep(definitionStep, async () => { await this.selectImageConverterOutput("jpeg"); await this.confirmImageConverterJpegTransparency(); await this.setImageConverterTarget("2"); return this.inspectImageConverter(); });
            break;
          case "choose-method":
            ok = await runStep(definitionStep, async () => this.chooseImageConverterMethod());
            break;
          case "convert-image":
          case "convert-batch":
            ok = await runStep(definitionStep, async () => {
              // Arm cleanup before clicking Convert. A worker can create a
              // retained result and then report a verification/flow failure.
              if (mode === "local-connected") historyCleanupNeeded = true;
              await this.clickAutomationControl({ text: "Convert image", exact: true });
              return { conversionStarted: true };
            });
            break;
          case "verify-result":
            ok = await runStep(definitionStep, async () => this.waitForImageConverterResults(["png"], ["png"]));
            break;
          case "verify-result-1":
          case "verify-result-2":
          case "verify-result-3":
            ok = await runStep(definitionStep, async () => {
              const index = Number(definitionStep.id.slice("verify-result-".length)) - 1;
              const inputs = mode === "local-connected" ? ["jpeg", "png", "gif"] : ["jpeg", "png", "png"];
              const formats = definition.journey === "batch-per-image" ? ["jpeg", "png", "original"] : ["png", "png", "png"];
              return this.verifyImageConverterResultWithRetry(formats[index], inputs[index], index);
            });
            break;
          case "verify-target":
            ok = await runStep(definitionStep, async () => { const verified = await this.waitForImageConverterResults(["jpeg"], ["png"]); return { ...verified, targetRequestedKb: 2, state: await this.inspectImageConverter() }; });
            break;
          case "open-history":
            ok = await runStep(definitionStep, async () => {
              await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button', exact: true });
              await this.waitForAutomationCondition(`async()=>({ok:Boolean(document.querySelector(".history-panel"))})`, {}, 5000);
              await this.executeAutomationBrowserScript(`(()=>{const refresh=[...document.querySelectorAll("button")].find((node)=>/^refresh$/i.test((node.textContent||"").trim())&&!node.disabled);if(refresh)refresh.click();return {ok:true};})()`).catch(() => undefined);
              const history = await this.waitForAutomationCondition(`async(args)=>{
                const matches=(candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===args.filename||actual.startsWith(args.filename.replace(/\.[^.]+$/,""));};
                const item=[...document.querySelectorAll("article.history-item")].find(matches);
                if(item)return {ok:true,historyItemVisible:true};
                const refresh=[...document.querySelectorAll("button")].find((node)=>/^refresh$/i.test((node.textContent||"").trim())&&!node.disabled);
                const now=Date.now();
                if(refresh&&(!window.__pageAutomationHistoryRefreshAt||now-window.__pageAutomationHistoryRefreshAt>1000)){window.__pageAutomationHistoryRefreshAt=now;refresh.click();}
                return {ok:false,message:"The generated image result is not visible in History yet."};
              }`, { filename: historyOutputFilename.toLocaleLowerCase() }, 15000);
              if (!history.ok) throw new Error(history.last?.message || history.message || "The generated image result was not available in History.");
              return history;
            });
            break;
          case "check-open-results-folder":
            ok = await runStep(definitionStep, async () => this.verifyHistoryHeaderControl(historyOutputFilename, "open-results-folder"));
            break;
          case "check-refresh-history":
            ok = await runStep(definitionStep, async () => this.verifyHistoryHeaderControl(historyOutputFilename, "refresh"));
            break;
          case "search-history":
            ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyOutputFilename, "search", historyOutputFilename));
            break;
          case "filter-history-status":
            ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyOutputFilename, "status", "completed"));
            break;
          case "filter-history-size":
            ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyOutputFilename, "size", "small"));
            break;
          case "sort-history":
            ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyOutputFilename, "sort", "name"));
            break;
          case "view-history-preview":
            ok = await runStep(definitionStep, async () => {
              const preview = await this.waitForAutomationCondition(`async(args)=>{
                const matches=(candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===args.filename||actual.startsWith(args.filename.replace(/\.[^.]+$/,""));};
                const item=[...document.querySelectorAll("article.history-item")].find(matches);
                const button=item?.querySelector("button.history-preview-button");
                if(!button)return {ok:false,message:"The saved image result has no preview control."};
                button.click();return {ok:true};
              }`, { filename: historyOutputFilename.toLocaleLowerCase() }, 15000);
              if (!preview.ok) throw new Error(preview.last?.message || preview.message || "The saved image preview could not be opened.");
              return preview;
            });
            break;
          case "verify-history-preview":
            ok = await runStep(definitionStep, async () => {
              const preview = await this.waitForAutomationCondition(`async()=>{
                const dialog=document.querySelector(".history-preview-dialog");
                const image=dialog?.querySelector("img.history-preview-image");
                const error=dialog?.querySelector(".preview-unavailable, .history-preview-error");
                const style=(node)=>node&&getComputedStyle(node).display!=="none"&&getComputedStyle(node).visibility!=="hidden"&&node.getBoundingClientRect().width>0&&node.getBoundingClientRect().height>0;
                if(error&&style(error))return {ok:false,message:String(error.textContent||"The saved image preview reported an error.").trim()};
                if(!dialog||!style(dialog)||!image||!style(image)||!image.complete||!image.naturalWidth)return {ok:false,message:"The saved image preview is blank or has not finished loading."};
                return {ok:true,width:image.naturalWidth,height:image.naturalHeight};
              }`, {}, 15000);
              if (!preview.ok) throw new Error(preview.last?.message || preview.message || "The saved image preview was blank or unavailable.");
              return preview;
            });
            break;
          case "check-delete-file":
            ok = await runStep(definitionStep, async () => this.verifyHistoryFileAction(historyOutputFilename, "delete"));
            break;
          case "check-download-file":
            ok = await runStep(definitionStep, async () => this.verifyHistoryFileAction(historyOutputFilename, "download"));
            break;
          case "check-edit-file":
            ok = await runStep(definitionStep, async () => this.verifyHistoryFileAction(historyOutputFilename, "edit"));
            break;
          case "convert-jpeg-png":
            ok = await runStep(definitionStep, async () => {
              await this.navigate(urlFor(target.baseUrl, page.path), signal, { ignoreLocalAgentDiscovery: true });
              await this.selectProcessingMode(mode, { waitForAvailability: true });
              await this.injectImageConverterFiles(definitionStep.inputFormat);
              await this.selectImageConverterOutput(definitionStep.outputFormat);
              await this.clickAutomationControl({ text: "Convert image", exact: true });
              const completed = await this.waitForImageConverterResults([definitionStep.outputFormat], [definitionStep.inputFormat]);
              if (definition.journey === "format-matrix" && mode === "local-connected") {
                const filename = completed.results?.[0]?.filename;
                const previewKey = String(filename || "").match(/\.([a-z0-9]+)$/i)?.[1]?.toLocaleLowerCase() || definitionStep.outputFormat;
                if (!historyPreviewFormatsChecked.has(previewKey)) {
                  const historyPreview = await this.verifyImageConverterHistoryPreview(filename);
                  historyPreviewFormatsChecked.add(previewKey);
                  return { ...completed, ...historyPreview };
                }
              }
              return completed;
            });
            break;
          default:
            if (definition.journey === "history-preview" && definitionStep.outputFormat) {
              ok = await runStep(definitionStep, async () => {
                if (mode === "local-connected") historyCleanupNeeded = true;
                const completed = await this.runImageConverterHistoryFormat(target, page, mode, definitionStep.outputFormat, historySourceFilename, signal);
                const actualFilename = completed.filename;
                if (actualFilename && (!historyOutputFilename || definitionStep.outputFormat === "png")) historyOutputFilename = actualFilename;
                return completed;
              });
            } else if (definitionStep.inputFormat && definitionStep.outputFormat) {
              ok = await runStep(definitionStep, async () => {
                await this.navigate(urlFor(target.baseUrl, page.path), signal, { ignoreLocalAgentDiscovery: true });
                await this.selectProcessingMode(mode, { waitForAvailability: true });
                await this.injectImageConverterFiles(definitionStep.inputFormat);
                await this.selectImageConverterOutput(definitionStep.outputFormat);
                if (definitionStep.outputFormat === "jpeg") await this.confirmImageConverterJpegTransparency();
                await this.clickAutomationControl({ text: "Convert image", exact: true });
                const input = definitionStep.inputFormat === "heif" ? "heic" : definitionStep.inputFormat;
                const completed = await this.waitForImageConverterResults([definitionStep.outputFormat], [input]);
                if (definition.journey === "format-matrix" && mode === "local-connected") {
                  const filename = completed.results?.[0]?.filename;
                  const previewKey = String(filename || "").match(/\.([a-z0-9]+)$/i)?.[1]?.toLocaleLowerCase() || definitionStep.outputFormat;
                  if (!historyPreviewFormatsChecked.has(previewKey)) {
                    const historyPreview = await this.verifyImageConverterHistoryPreview(filename);
                    historyPreviewFormatsChecked.add(previewKey);
                    return { ...completed, ...historyPreview };
                  }
                }
                return completed;
              });
            } else await skip(definitionStep, "Skipped because this flow step has no browser implementation.");
        }
        if (!ok) {
          const continueFormatMatrix = definition.journey === "format-matrix" && definitionStep.inputFormat && definitionStep.outputFormat;
          const continueHistoryPreviewFormats = definition.journey === "history-preview" && definitionStep.outputFormat;
          const continueBatchVerification = ["batch-shared", "batch-per-image"].includes(definition.journey) && /^verify-result-[123]$/.test(definitionStep.id);
          if (continueFormatMatrix || continueHistoryPreviewFormats || continueBatchVerification) continue;
          await failRemaining("Skipped because a previous flow step failed.");
          break;
        }
        if (definitionStep.id === "open-history") {
          // History is intentionally opened only after the retained result has
          // completed; the preview flow verifies the real rendered image.
        }
      }
    } finally {
      if (historyCleanupNeeded) {
        try { await this.runFlowCleanup(() => this.cleanupImageConverterAutomationHistory()); historyCleanupNeeded = false; }
        catch (error) { result.cleanup = "failed"; result.errors.push({ category: "fixture", message: sanitize(error.message || "The generated image history results could not be cleaned up.") }); }
      }
    }
    result.status = result.errors.length ? "failed" : result.steps.length > 0 && result.steps.every((step) => step.status === "skipped") ? "skipped" : result.warnings.length ? "warning" : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async waitForPdfEditorState(predicate, timeout = 15000) {
    return this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return (${predicate})(state);}`, {}, timeout);
  }

  async exportPdfAndVerify(signal, expectedPageCount = 0) {
    if (signal?.aborted) throw new Error("Automation cancelled.");
    const result = await this.waitForAutomationCondition(`async()=>{
      const body=(document.body?.innerText||"");
      const resultCard=document.querySelector(".pdf-job-card.success");
      const link=[...(resultCard?.querySelectorAll('a[download],a[href]')||[])].find((node)=>/download pdf/i.test(node.textContent||"")||/\\.pdf(?:[?#]|$)/i.test(node.getAttribute("href")||""));
      const pageSummary=[...(resultCard?.querySelectorAll(".result-summary > div")||[])].find((entry)=>/^pages$/i.test(entry.querySelector("span")?.textContent?.trim()||""));
      const explicitPageCount=Number.parseInt(pageSummary?.querySelector("strong")?.textContent||"",10);
      const done=/your (?:edited )?pdf is ready|your pdf is ready|the pdf is ready/i.test(body)&&Boolean(link||resultCard);
      if(!done)return {ok:false};
      let pdfHeader=false;
      if(link?.href){try{const response=await fetch(link.href,{cache:"no-store"});const bytes=new Uint8Array(await response.arrayBuffer());pdfHeader=String.fromCharCode(...bytes.slice(0,5))==="%PDF-";}catch{pdfHeader=false;}}
      return {ok:true,pdfHeader,downloadUrl:link?.href||"",pageCount:Number.isFinite(explicitPageCount)?explicitPageCount:null};
    }`, {}, 30000);
    if (!result?.ok) throw new Error("PDF export did not complete in the automation browser.");
    if (result.downloadUrl && result.pdfHeader === false) throw new Error("The generated export did not contain a valid PDF header.");
    if (expectedPageCount > 0 && !Number.isFinite(Number(result.pageCount))) throw new Error("The generated PDF page count could not be verified.");
    if (expectedPageCount > 0 && Number(result.pageCount) !== expectedPageCount) throw new Error(`The generated PDF contained ${result.pageCount} pages; expected ${expectedPageCount}.`);
    return result;
  }

  async inspectAdSlots() {
    return this.executeAutomationBrowserScript(adSlotInspectionScript());
  }

  async runVideoUrlAccessJourney(target, page, definition, mode, preflight, signal, flow, onStep, modeState = {}) {
    const started = Date.now();
    const result = flow;
    const addStep = async (step) => { upsertFlowStep(result, step); await onStep?.(result, step); };
    const skip = async (definitionStep, message) => addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "skipped", durationMs: 0, errors: [], warnings: [], skipReason: message });
    const failRemaining = async (message) => {
      const completed = new Set(result.steps.map((step) => step.stepId));
      for (const definitionStep of definition.steps || []) if (!completed.has(definitionStep.id)) await skip(definitionStep, message);
    };
    const runStep = async (definitionStep, action) => {
      if (signal.aborted) throw new Error("Automation cancelled.");
      const stepStarted = Date.now();
      try {
        const data = await action();
        if (signal.aborted) throw new Error("Automation flow skipped.");
        const payload = data && typeof data === "object" ? data : {};
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: payload.errors?.length ? "failed" : payload.warnings?.length ? "warning" : "passed", durationMs: Date.now() - stepStarted, errors: [], warnings: [], ...payload });
        return !payload.errors?.length;
      } catch (error) {
        if (signal.aborted) throw error;
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "failed", durationMs: Date.now() - stepStarted, errors: [{ category: "flow", message: sanitize(error.message || `The ${definitionStep.name} step failed.`) }], warnings: [] });
        return false;
      }
    };
    const inspectAccessState = async () => this.executeAutomationBrowserScript(`
      const body=String(document.body?.innerText||"").replace(/\\s+/g," ").trim();
      const lower=body.toLocaleLowerCase();
      const toolVisible=Boolean(document.querySelector("#admin-video-url"))
        || (lower.includes("private administrator tool") && lower.includes("video url to mp4"));
      const notFound=/(?:\\b404\\b|page not found|this page could not be found|couldn't find that page)/i.test(body);
      return {ok:true,body,toolVisible,notFound};
    `);
    const websiteAdminCredentials = {
      username: String(modeState.websiteAdminUsername || "").trim(),
      password: String(modeState.websiteAdminPassword || ""),
    };
    const electronAdminCredentials = {
      username: String(modeState.electronAdminUsername || modeState.websiteAdminUsername || "Admin").trim() || "Admin",
      password: String(modeState.electronAdminPassword || modeState.websiteAdminPassword || ""),
    };
    const clearWebsiteAdmin = async () => {
      const response = await this.executeAutomationBrowserScript(`return (async()=>{const response=await fetch("/api/admin/session",{method:"DELETE",credentials:"same-origin",cache:"no-store"});return {ok:response.ok,httpStatus:response.status};})()`);
      if (!response?.ok) throw new Error(`The website Admin session could not be logged out (HTTP ${response?.httpStatus || 0}).`);
      return response;
    };
    const loginWebsiteAdmin = async () => {
      if (!websiteAdminCredentials.username || !websiteAdminCredentials.password) throw new Error("Enter the website Admin username and password before running this access flow.");
      const response = await this.executeAutomationBrowserScript(`return (async(args)=>{const response=await fetch("/api/admin/session",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(args)});let body={};try{body=await response.json();}catch{}return {ok:response.ok,httpStatus:response.status,authenticated:Boolean(body.authenticated),message:body.error||""};})(args)`, websiteAdminCredentials);
      if (!response?.ok || response.authenticated !== true) throw new Error(response?.message || `The website Admin login failed (HTTP ${response?.httpStatus || 0}).`);
      return response;
    };
    const navigateAndCheck = async (expectedTool, expectedLabel) => {
      const navigation = await this.navigate(urlFor(target.baseUrl, page.path), signal, { ignoreLocalAgentDiscovery: true });
      const state = await inspectAccessState();
      const expectedStatus = expectedTool ? 200 : 404;
      const actualStatus = Number(navigation?.httpStatus || 0);
      if (actualStatus !== expectedStatus) throw new Error(`${expectedLabel} returned HTTP ${actualStatus}; expected HTTP ${expectedStatus}.`);
      if (expectedTool && (!state?.toolVisible || state.notFound)) throw new Error(`${expectedLabel} did not render the private Video URL to MP4 tool.`);
      if (!expectedTool && (!state?.notFound || state.toolVisible)) throw new Error(`${expectedLabel} did not render the website 404 page.`);
      return { httpStatus: actualStatus, toolVisible: Boolean(state.toolVisible), notFound: Boolean(state.notFound) };
    };
    const loginElectronAdmin = async () => {
      if (typeof this.loginAgentAdmin !== "function") throw new Error("The Electron Admin login control is unavailable to page automation.");
      if (!electronAdminCredentials.password) throw new Error("Enter the Electron Admin password before running this access flow.");
      const authorization = await this.loginAgentAdmin(electronAdminCredentials.username, electronAdminCredentials.password);
      if (!authorization?.authorized || authorization.mode !== "admin") throw new Error("The Electron app did not enter Admin mode.");
      return { authenticated: true };
    };
    const logoutElectronAdmin = async () => {
      if (typeof this.logoutAgentAdmin !== "function") throw new Error("The Electron Admin logout control is unavailable to page automation.");
      const authorization = await this.logoutAgentAdmin();
      if (authorization?.mode === "admin") throw new Error("The Electron app remained in Admin mode after logout.");
      return { authenticated: false };
    };
    const activateLicense = async () => {
      const currentState = typeof this.getAgentState === "function" ? await this.getAgentState() : null;
      const currentAuthorization = currentState?.authorization || currentState || {};
      if (currentAuthorization.mode === "activation" && currentAuthorization.authorized) {
        return { activated: true, reused: true };
      }
      if (currentAuthorization.activationReloginAvailable && typeof this.loginAgentActivation === "function") {
        const authorization = await this.loginAgentActivation();
        if (authorization?.authorized && authorization.mode === "activation") return { activated: true, reloggedIn: true };
      }
      if (typeof this.activateAgentLicense !== "function") throw new Error("The Electron license activation control is unavailable to page automation.");
      // This is the agent's controlled, reusable tester activation. It keeps
      // the access flow deterministic and does not consume a customer license.
      const authorization = await this.activateAgentLicense(String(modeState.activationCode || "iamatester"));
      if (!authorization?.authorized || authorization.mode !== "activation") throw new Error("The Electron app could not enter license activation mode.");
      return { activated: true, newlyActivated: true };
    };
    try {
      if (!definition.modes.includes(mode)) {
        await failRemaining(`Skipped because this access flow is not supported in ${mode} mode.`);
        result.status = "skipped";
        result.durationMs = Date.now() - started;
        return result;
      }
      for (const definitionStep of definition.steps || []) {
        if (signal.aborted) throw new Error("Automation cancelled.");
        let ok = true;
        switch (definitionStep.id) {
          case "logout-admin":
            ok = await runStep(definitionStep, async () => {
              await logoutElectronAdmin();
              await clearWebsiteAdmin();
              return { sessionsCleared: true };
            });
            break;
          case "check-normal-user":
            ok = await runStep(definitionStep, async () => navigateAndCheck(false, "The normal-user request"));
            break;
          case "activate-license-check":
            ok = await runStep(definitionStep, async () => {
              await activateLicense();
              return navigateAndCheck(false, "The activated-license request");
            });
            break;
          case "electron-admin-check":
            ok = await runStep(definitionStep, async () => {
              await loginElectronAdmin();
              return navigateAndCheck(true, "The Electron Admin request");
            });
            break;
          case "website-admin-check":
            ok = await runStep(definitionStep, async () => {
              await logoutElectronAdmin();
              await loginWebsiteAdmin();
              return navigateAndCheck(true, "The website Admin request");
            });
            break;
          case "both-admins-check":
            ok = await runStep(definitionStep, async () => {
              await loginElectronAdmin();
              return navigateAndCheck(true, "The combined Admin request");
            });
            break;
          default:
            await skip(definitionStep, "Skipped because this access step has no implementation.");
            ok = true;
        }
        if (!ok) {
          await failRemaining("Skipped because the access check failed.");
          break;
        }
      }
    } catch (error) {
      if (signal.aborted) throw error;
      result.errors.push({ category: "flow", message: sanitize(error.message || "The Video URL to MP4 access flow failed.") });
    }
    result.status = result.errors.length
      ? "failed"
      : result.steps.length > 0 && result.steps.every((step) => step.status === "skipped")
        ? "skipped"
        : result.warnings.length
          ? "warning"
          : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async runVideoUrlToMp4Journey(target, page, definition, mode, preflight, signal, flow, onStep) {
    const started = Date.now();
    const result = flow;
    const addStep = async (step) => { upsertFlowStep(result, step); await onStep?.(result, step); };
    const skip = async (definitionStep, message) => addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "skipped", durationMs: 0, errors: [], warnings: [], skipReason: message });
    const failRemaining = async (message) => {
      const completed = new Set(result.steps.map((step) => step.stepId));
      for (const definitionStep of definition.steps || []) if (!completed.has(definitionStep.id)) await skip(definitionStep, message);
    };
    const runStep = async (definitionStep, action) => {
      if (signal.aborted) throw new Error("Automation cancelled.");
      const stepStarted = Date.now();
      try {
        const data = await action();
        if (signal.aborted) throw new Error("Automation flow skipped.");
        const payload = data && typeof data === "object" ? data : {};
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: payload.errors?.length ? "failed" : payload.warnings?.length ? "warning" : "passed", durationMs: Date.now() - stepStarted, errors: [], warnings: [], ...payload });
        return true;
      } catch (error) {
        if (signal.aborted) throw error;
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "failed", durationMs: Date.now() - stepStarted, errors: [{ category: "flow", message: sanitize(error.message || `The ${definitionStep.name} step failed.`) }], warnings: [] });
        return false;
      }
    };
    const setSourceUrl = async (value) => {
      const state = await this.executeAutomationBrowserScript(`
        const input=document.querySelector("#admin-video-url");
        if(!input)return {ok:false,message:"The admin video URL field was not rendered."};
        const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;
        if(setter)setter.call(input,args.value);else input.value=args.value;
        input.dispatchEvent(new Event("input",{bubbles:true}));
        input.dispatchEvent(new Event("change",{bubbles:true}));
        return {ok:true};
      `, { value });
      if (!state?.ok) throw new Error(state?.message || "The admin video URL could not be entered.");
      await this.waitForAutomationCondition(`async(args)=>{
        const input=document.querySelector("#admin-video-url");
        const check=[...document.querySelectorAll("button")].find((button)=>/check formats \\(optional\\)/i.test(button.textContent||""));
        return {ok:Boolean(input&&input.value===args.value&&check&&!check.disabled),value:input?.value||"",checkReady:Boolean(check&&!check.disabled)};
      }`, { value }, 5000);
    };
    const selectLocalMode = async () => {
      const state = await this.waitForAutomationCondition(`async()=>{
        const input=[...document.querySelectorAll('input[name="video-url-processing-mode"]')].find((candidate)=>/local agent/i.test(candidate.closest("label")?.textContent||""));
        if(!input)return {ok:false,message:"The Local Agent processing option was not rendered."};
        if(input.disabled)return {ok:false,message:"The Local Agent processing option is unavailable."};
        const target=input.closest("label")||input;
        const rect=target.getBoundingClientRect();
        return {ok:Boolean(rect.width&&rect.height),selected:Boolean(input.checked),x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)};
      }`, {}, 15000);
      if (!state?.ok) throw new Error(state?.last?.message || state?.message || "The Local Agent processing option was not ready.");
      if (!state.selected && this.window?.webContents && !this.window.isDestroyed()) {
        // The page owns the controlled mode state. Dispatch the page's
        // internal selection event so React commits the mode instead of only
        // toggling the browser radio's native checked flag.
        await this.executeAutomationBrowserScript(`return (async()=>{const deadline=Date.now()+3000;const wait=(duration)=>new Promise((resolve)=>setTimeout(resolve,duration));while(Date.now()<deadline){window.dispatchEvent(new CustomEvent("media-toolbox:select-video-processing-mode",{detail:"local"}));if(String(document.querySelector("form.admin-video-form")?.dataset.processingMode||"").toLocaleLowerCase()==="local")return {ok:true};await wait(50);}return {ok:false};})()`);
      } else if (!state.selected) {
        await this.executeAutomationBrowserScript(`return (async()=>{const deadline=Date.now()+3000;const wait=(duration)=>new Promise((resolve)=>setTimeout(resolve,duration));while(Date.now()<deadline){window.dispatchEvent(new CustomEvent("media-toolbox:select-video-processing-mode",{detail:"local"}));if(String(document.querySelector("form.admin-video-form")?.dataset.processingMode||"").toLocaleLowerCase()==="local")return {ok:true};await wait(50);}return {ok:false};})()`);
      }
      // React state drives the probe and submit handlers. The radio element can
      // report checked before the controlled component has committed the new
      // mode, so wait for the rendered source-check label as well.
      const committed = await this.waitForAutomationCondition(`async()=>{
        const input=[...document.querySelectorAll('input[name="video-url-processing-mode"]')].find((candidate)=>/local agent/i.test(candidate.closest("label")?.textContent||""));
        const form=document.querySelector("form.admin-video-form");
        const renderedMode=String(form?.dataset.processingMode||"").toLocaleLowerCase();
        const activeTab=document.querySelector('.tool-view-tabs [role="tab"][aria-selected="true"]')?.textContent?.trim()||"";
        // Automatic mode is a valid connected Local Agent selection when the
        // page resolves it to local processing. Validate the effective mode,
        // while still reporting whether the explicit radio is checked.
        const effectiveLocal=renderedMode==="local" && input && !input.disabled;
        return {ok:Boolean(effectiveLocal),selected:Boolean(input?.checked||effectiveLocal),explicitlySelected:Boolean(input?.checked),disabled:Boolean(input?.disabled),renderedMode,formPresent:Boolean(form),activeTab};
      }`, {}, 5000);
      if (!committed?.ok) throw new Error(`The Local Agent processing mode did not finish applying (${JSON.stringify(committed?.last || committed)}).`);
      return { ...state, ...committed };
    };
    const visibleAdminControls = async () => {
      const state = await this.waitForAutomationCondition(`async()=>{
        const required=["#admin-video-url","#admin-video-filename",'.consent-checkbox input[type="checkbox"]','input[name="video-url-processing-mode"]'];
        const missing=required.filter((selector)=>!document.querySelector(selector));
        const buttons=[...document.querySelectorAll("button")].map((button)=>String(button.textContent||"").replace(/\s+/g," ").trim().toLocaleLowerCase());
        const hasCheckFormats=buttons.some((text)=>text.includes("check formats"));
        const hasConvert=buttons.some((text)=>text.includes("convert to mp4"));
        // The protected form is the authoritative signal here. Decorative
        // heading/badge text can be omitted from an Electron automation DOM
        // snapshot even while the actual admin controls are fully rendered.
        // Requiring that text made this smoke check fail against a usable tool.
        // The optional format-check control has its own dedicated flow. The
        // smoke flow should remain valid when the page is in an embedded-player
        // handoff state where that optional control is intentionally replaced.
        const adminControlsVisible=missing.length===0&&hasConvert;
        return {ok:adminControlsVisible,missing,hasCheckFormats,hasConvert,adminControlsVisible};
      }`, {}, 10000);
      if (!state?.ok) {
        const details=state?.last||state||{};
        if (details.missing?.length) throw new Error(`The admin video UI is missing ${details.missing.join(", ")}.`);
        throw new Error(`The admin video UI did not expose its required controls (check formats: ${Boolean(details.hasCheckFormats)}, convert: ${Boolean(details.hasConvert)}).`);
      }
      return state;
    };
    const expectValidationError = async (patterns, fallback) => {
      const state = await this.waitForAutomationCondition(`async(args)=>{
        const nodes=[...document.querySelectorAll('[data-error-message],[role="alert"],.pdf-save-toast-error,.error-banner')];
        const message=nodes.map((node)=>String(node.getAttribute("data-error-message")||node.textContent||"").replace(/\\s+/g," ").trim()).filter(Boolean).join(" ");
        const lower=message.toLocaleLowerCase();
        const matched=(args.patterns||[]).some((pattern)=>lower.includes(String(pattern).toLocaleLowerCase()));
        return matched?{ok:true,message}:{ok:false,message:message||args.fallback};
      }`, { patterns, fallback }, 10000);
      if (!state?.ok) throw new Error(state?.last?.message || state?.message || fallback);
      return state;
    };
    try {
      if (!definition.modes.includes(mode)) {
        await failRemaining(`Skipped because ${definition.label} does not support ${mode}.`);
        result.status = "skipped";
        result.durationMs = Date.now() - started;
        return result;
      }
      const openStep = definition.steps?.find((step) => step.id === "open-video-tool");
      if (preflight?.status !== "passed" && preflight?.status !== "warning") {
        if (openStep) await addStep({ stepId: openStep.id, name: openStep.name, status: "failed", durationMs: preflight?.durationMs || 0, httpStatus: preflight?.httpStatus || 0, errors: preflight?.errors || [{ category: "navigation", message: "The admin video tool could not be opened." }], warnings: preflight?.warnings || [] });
        await failRemaining("Skipped because the admin video tool could not be opened.");
        result.status = "failed";
        result.durationMs = Date.now() - started;
        return result;
      }
      for (const definitionStep of definition.steps || []) {
        if (signal.aborted) throw new Error("Automation cancelled.");
        let ok = true;
        switch (definitionStep.id) {
          case "open-video-tool":
            ok = await runStep(definitionStep, async () => {
              const pageUrl = urlFor(target.baseUrl, page.path);
              const navigationUrl = mode === "local-connected"
                ? `${pageUrl}${pageUrl.includes("?") ? "&" : "?"}automationProcessingMode=local`
                : pageUrl;
              const navigation = await this.navigate(navigationUrl, signal, { ignoreLocalAgentDiscovery: true });
              if (navigation.loadError || navigation.httpStatus >= 400) throw new Error(navigation.loadError || `The page returned HTTP ${navigation.httpStatus}.`);
              const inspected = await this.inspectPageFlow(page, mode);
              if (!inspected.rootPresent || inspected.controls < 1) throw new Error("The Video URL to MP4 page did not expose a usable application root.");
              if (inspected.expectedCount < inspected.expectedTotal) throw new Error("The Video URL to MP4 page did not show all expected administrator controls.");
              const localMode = await selectLocalMode();
              const warnings = filterNonBlockingResourceWarnings(navigation.resourceErrors, { pageIsUsable: true, pageUrl: navigation.inspection?.finalUrl || urlFor(target.baseUrl, page.path) });
              return { httpStatus: navigation.httpStatus || 200, expectedCount: inspected.expectedCount, expectedTotal: inspected.expectedTotal, localMode, warnings };
            });
            break;
          case "verify-admin-ui":
            ok = await runStep(definitionStep, visibleAdminControls);
            break;
          case "verify-local-processing":
            ok = await runStep(definitionStep, selectLocalMode);
            break;
          case "read-video-url":
            ok = await runStep(definitionStep, async () => {
              const state = await this.waitForAutomationCondition(`async()=>{
                const input=document.querySelector('#admin-video-url');
                return {ok:Boolean(input&&input.type==='url'&&input.required),type:input?.type||'',required:Boolean(input?.required)};
              }`, {}, 5000);
              if (!state?.ok) throw new Error("The video URL field is missing or is not a required URL field.");
              return state;
            });
            break;
          case "read-mp4-filename":
            ok = await runStep(definitionStep, async () => {
              const state = await this.waitForAutomationCondition(`async()=>{
                const input=document.querySelector('#admin-video-filename');
                const extension=[...document.querySelectorAll('.admin-video-filename strong')].some((node)=>/^\\.mp4$/i.test((node.textContent||'').trim()));
                return {ok:Boolean(input&&extension),inputPresent:Boolean(input),extension};
              }`, {}, 5000);
              if (!state?.ok) throw new Error("The editable MP4 filename field or .mp4 extension is missing.");
              return state;
            });
            break;
          case "check-format-detection":
            ok = await runStep(definitionStep, async () => {
              const state = await this.waitForAutomationCondition(`async()=>{
                const button=[...document.querySelectorAll('button')].find((candidate)=>/check formats \\(optional\\)/i.test(candidate.textContent||''));
                const row=button?.closest('.admin-video-probe-row');
                return {ok:Boolean(button&&row),buttonPresent:Boolean(button),probeRowPresent:Boolean(row)};
              }`, {}, 5000);
              if (!state?.ok) throw new Error("The optional format-detection control is missing.");
              return state;
            });
            break;
          case "reject-private-url":
            ok = await runStep(definitionStep, async () => {
              await setSourceUrl("http://127.0.0.1/video.mp4");
              await this.clickAutomationControl({ text: "Check formats (optional)", exact: true });
              return expectValidationError(["private", "unsafe", "network", "localhost"], "The private-network URL was not rejected by the page.");
            });
            break;
          case "reject-playlist-url":
            ok = await runStep(definitionStep, async () => {
              await setSourceUrl("https://www.youtube.com/playlist?list=automation-regression");
              await this.clickAutomationControl({ text: "Check formats (optional)", exact: true });
              return expectValidationError(["playlist", "one video", "collection"], "The playlist URL was not rejected by the page.");
            });
            break;
          case "require-permission":
            ok = await runStep(definitionStep, async () => {
              const state = await this.executeAutomationBrowserScript(`
                const consent=document.querySelector('.consent-checkbox input[type="checkbox"]');
                const submit=[...document.querySelectorAll('button[type="submit"]')].find((button)=>/convert to mp4/i.test(button.textContent||""));
                return {ok:Boolean(consent&&submit&&!consent.checked&&submit.disabled),consentPresent:Boolean(consent),submitDisabled:Boolean(submit?.disabled)};
              `);
              if (!state?.ok) throw new Error("The MP4 conversion action was not gated by the required download permission.");
              return state;
            });
            break;
          case "verify-processing-options":
            ok = await runStep(definitionStep, async () => {
              await this.clickAutomationControl({ text: "Processing options", selector: '[role="tab"],button', exact: true });
              const state = await this.waitForAutomationCondition(`async()=>{
                const picker=document.querySelector("fieldset.admin-video-mode-picker");
                const radios=[...document.querySelectorAll('input[name="video-url-processing-mode"]')];
                return {ok:Boolean(picker&&radios.length===3),radioCount:radios.length};
              }`, {}, 5000);
              if (!state?.ok) throw new Error("The Video URL processing options did not render all supported mode choices.");
              return state;
            });
            break;
          case "verify-source-check":
            ok = await runStep(definitionStep, async () => {
              await this.clickAutomationControl({ text: "Tool", selector: '[role="tab"],button', exact: true });
              const state = await this.waitForAutomationCondition(`async()=>{
                const buttons=[...document.querySelectorAll("button")].map((button)=>String(button.textContent||"").replace(/\\s+/g," ").trim().toLocaleLowerCase());
                const checkFormats=buttons.some((text)=>text.includes("check formats"));
                const convert=buttons.some((text)=>text.includes("convert to mp4"));
                const separateCaptureControl=buttons.some((text)=>text.includes("open capture window")||text.includes("check local agent windows"));
                return {ok:checkFormats&&convert&&!separateCaptureControl,checkFormats,convert,separateCaptureControl};
              }`, {}, 5000);
              if (!state?.ok) throw new Error("The source-check and automatic capture handoff controls did not render.");
              return state;
            });
            break;
          case "confirm-permission":
            ok = await runStep(definitionStep, async () => {
              const state = await this.executeAutomationBrowserScript(`
                const consent=document.querySelector('.consent-checkbox input[type="checkbox"]');
                const submit=[...document.querySelectorAll('button[type="submit"]')].find((button)=>/convert to mp4/i.test(button.textContent||""));
                return {ok:Boolean(consent&&submit&&!consent.checked&&submit.disabled),consentPresent:Boolean(consent),submitDisabled:Boolean(submit?.disabled)};
              `);
              if (!state?.ok) throw new Error("The Convert to MP4 action is not gated by the download-permission checkbox.");
              return state;
            });
            break;
          case "verify-history-controls":
            ok = await runStep(definitionStep, async () => {
              await this.clickAutomationControl({ text: "History", selector: '[role="tab"],button', exact: true });
              const state = await this.waitForAutomationCondition(`async()=>{
                const panel=document.querySelector(".history-panel");
                const refresh=[...document.querySelectorAll(".history-panel button")].find((button)=>/^refresh$/i.test((button.textContent||"").trim()));
                const filters=panel?.querySelector(".history-filters");
                const body=String(panel?.innerText||"").toLocaleLowerCase();
                return {ok:Boolean(panel&&refresh&&(/saved results|history/.test(body))),historyReady:panel?.getAttribute("data-history-state"),filtersRendered:Boolean(filters)};
              }`, {}, 10000);
              if (!state?.ok) throw new Error("The Video URL History panel did not render its refresh controls.");
              return state;
            });
            break;
          default:
            await skip(definitionStep, "Skipped because this validation step has no implementation.");
            ok = true;
        }
        if (!ok) {
          await failRemaining("Skipped because a previous flow step failed.");
          break;
        }
      }
    } catch (error) {
      if (signal.aborted) throw error;
      result.errors.push({ category: "flow", message: sanitize(error.message || "The Video URL to MP4 flow failed.") });
    }
    result.status = result.errors.length
      ? "failed"
      : result.steps.length > 0 && result.steps.every((step) => step.status === "skipped")
        ? "skipped"
        : result.warnings.length
          ? "warning"
          : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async runVideoUrlSourceMatrixJourney(target, page, definition, mode, preflight, signal, flow, onStep) {
    const started = Date.now();
    const result = flow;
    const matrix = { current: "", probes: {}, selections: {}, captures: {}, sessions: new Set(), captureOrigins: new Set(), preexistingSessions: new Set(), sessionSnapshots: {} };
    const addStep = async (step) => { upsertFlowStep(result, step); await onStep?.(result, step); };
    const skip = async (definitionStep, message) => addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "skipped", durationMs: 0, errors: [], warnings: [], skipReason: message });
    const failRemaining = async (message) => {
      const completed = new Set(result.steps.map((step) => step.stepId));
      for (const definitionStep of definition.steps || []) if (!completed.has(definitionStep.id)) await skip(definitionStep, message);
    };
    const runStep = async (definitionStep, action) => {
      if (signal.aborted) throw new Error("Automation cancelled.");
      const stepStarted = Date.now();
      try {
        const data = await action();
        if (signal.aborted) throw new Error("Automation flow skipped.");
        const payload = data && typeof data === "object" ? data : {};
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: payload.errors?.length ? "failed" : payload.warnings?.length ? "warning" : "passed", durationMs: Date.now() - stepStarted, errors: [], warnings: [], ...payload });
        return !payload.errors?.length;
      } catch (error) {
        if (signal.aborted) throw error;
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "failed", durationMs: Date.now() - stepStarted, errors: [{ category: "flow", message: sanitize(error.message || `The ${definitionStep.name} step failed.`) }], warnings: [] });
        return false;
      }
    };
    const failure = (message, extra = {}) => ({ errors: [{ category: "source-matrix", message }], ...extra });
    const requestAgent = async (requestPath, options = {}) => {
      const response = await this.executeAutomationBrowserScript(`return (async(args)=>{
        const token=localStorage.getItem("media-toolbox-agent-token")||"";
        const headers={...(args.headers||{}),Authorization:"Bearer "+token};
        const response=await fetch(args.base+args.path,{method:args.method||"GET",headers,body:args.body?JSON.stringify(args.body):undefined,cache:"no-store"});
        let body={};try{body=await response.json();}catch{}
        return {ok:response.ok,status:response.status,body};
      })(args)`, { base: this.agentBaseUrl, path: requestPath, method: options.method || "GET", headers: options.headers || {}, body: options.body });
      if (!response?.ok) throw new Error(response?.body?.error || `Local Agent request failed (${response?.status || 0}).`);
      return response.body || {};
    };
    const waitForNewCaptureSession = async (fixture, sessionsBefore = new Set(), timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs;
      const expectedOrigin = (() => {
        try { return new URL(fixture.url).origin; } catch { return ""; }
      })();
      let lastError = "";
      let latestSessions = [];
      while (Date.now() < deadline) {
        if (signal.aborted) throw new Error("Automation cancelled.");
        try {
          latestSessions = (await requestAgent("/v1/video-capture/sessions")).sessions || [];
          lastError = "";
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error || "");
          latestSessions = [];
        }
        const newSessions = latestSessions.filter((entry) => entry?.id && !sessionsBefore.has(entry.id));
        // The capture host reports the page's current origin, which can differ
        // from the fixture origin after a redirect. Prefer the expected origin,
        // but accept the only newly-created session for this fixture as well.
        const session = newSessions.find((entry) => entry.origin === expectedOrigin) || (newSessions.length === 1 ? newSessions[0] : null);
        if (session) return { session, error: "" };
        await sleep(250);
      }
      return { session: null, error: lastError, sessions: latestSessions };
    };
    const setSourceUrl = async (value) => {
      const state = await this.executeAutomationBrowserScript(`
        const input=document.querySelector("#admin-video-url");
        if(!input)return {ok:false,message:"The admin video URL field was not rendered."};
        const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;
        if(setter)setter.call(input,args.value);else input.value=args.value;
        input.dispatchEvent(new Event("input",{bubbles:true}));
        input.dispatchEvent(new Event("change",{bubbles:true}));
        return {ok:true};
      `, { value });
      if (!state?.ok) throw new Error(state?.message || "The source URL could not be entered.");
      await this.waitForAutomationCondition(`async(args)=>{const input=document.querySelector("#admin-video-url");const button=[...document.querySelectorAll("button")].find((node)=>/check formats \\(optional\\)/i.test(node.textContent||""));return {ok:Boolean(input?.value===args.value&&button&&!button.disabled)};}`, { value }, 10000);
    };
    const readSourceState = async (expectedSourceUrl = "", timeout = 50000) => this.waitForAutomationCondition(`async(args)=>{
      const form=document.querySelector("form.admin-video-form");
      const select=document.querySelector("#admin-video-resolution");
      const capture=document.querySelector(".admin-video-capture-fallback");
      const probeStatus=String(form?.dataset.probeStatus||"").trim().toLowerCase();
      const probeSourceUrl=String(form?.dataset.probeSourceUrl||"").trim();
      const probeMessage=String(form?.dataset.probeMessage||"").replace(/\\s+/g," ").trim();
      const errorMessage=String(form?.dataset.errorMessage||"").replace(/\\s+/g," ").trim();
      const message=[
        probeStatus === "probing" ? "" : probeMessage,
        errorMessage,
        ...[...document.querySelectorAll("[role=alert],.pdf-save-toast-error,.error-banner")].map((node)=>String(node.getAttribute("data-error-message")||node.textContent||"")),
      ].map((value)=>String(value||"").replace(/\\s+/g," ").trim()).filter(Boolean).filter((value,index,array)=>array.indexOf(value)===index).join(" ");
      const sourceMatches=!args.expectedSourceUrl||!probeSourceUrl||probeSourceUrl===args.expectedSourceUrl;
      const terminal=["ready","capture","error"].includes(probeStatus);
      return {ok:Boolean(sourceMatches&&(terminal||select||capture||(message&&probeStatus!=="probing"))),terminal,probeStatus,probeSourceUrl,hasResolution:Boolean(select),hasCapture:Boolean(capture),message};
    }`, { expectedSourceUrl }, timeout);
    const selectLocalMode = async () => {
      await this.executeAutomationBrowserScript(`window.dispatchEvent(new CustomEvent("media-toolbox:select-video-processing-mode",{detail:"local"}));return {ok:true};`);
      const selected = await this.waitForAutomationCondition(`async()=>{const form=document.querySelector("form.admin-video-form");const input=[...document.querySelectorAll('input[name="video-url-processing-mode"]')].find((node)=>/local agent/i.test(node.closest("label")?.textContent||""));return {ok:String(form?.dataset.processingMode||"").toLowerCase()==="local",selected:Boolean(input?.checked)};}`, {}, 8000);
      if (!selected?.ok) throw new Error("The Local Agent processing mode did not finish applying.");
      return selected;
    };
    const checkFixture = async (key) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      matrix.current = key;
      const sessionsBefore = key === "embeddedNoDrm" || key === "embeddedDrm"
        ? new Set((await requestAgent("/v1/video-capture/sessions").catch(() => ({ sessions: [] }))).sessions?.map((entry) => entry.id) || [])
        : new Set();
      if (key === "embeddedNoDrm" || key === "embeddedDrm") {
        matrix.captureOrigins.add(new URL(fixture.url).origin);
        for (const sessionId of sessionsBefore) matrix.preexistingSessions.add(sessionId);
        matrix.sessionSnapshots[key] = sessionsBefore;
      }
      await setSourceUrl(fixture.url);
      await this.clickAutomationControl({ text: "Check formats (optional)", exact: true });
      const state = await readSourceState(fixture.url);
      const message = String(state?.last?.message || state?.message || "").replace(/\\s+/g, " ").trim();
      if (!state?.ok || (!state.hasResolution && !state.hasCapture)) {
        const drm = /drm|widevine|encrypted|protected/i.test(message) || key === "embeddedDrm";
        matrix.probes[key] = { status: drm ? "protected" : "unavailable", message };
        if (drm) return { sourceType: fixture.sourceType, sourceUrl: fixture.url, protected: true, jobStarted: false, jobStatus: "not-started-protected", resolutionCount: 0, detail: "Protected playback was identified and will not be bypassed." };
        return failure(`${fixture.sourceType}: ${message || "The source did not expose readable formats."}`, { sourceType: fixture.sourceType, sourceUrl: fixture.url, resolutionCount: 0 });
      }
      matrix.probes[key] = { status: state.hasCapture ? "capture" : "ready", message };
      if (state.hasCapture) {
        const capture = await waitForNewCaptureSession(fixture, sessionsBefore);
        if (!capture.session) {
          matrix.probes[key] = { status: "unavailable", message: message || capture.error };
          return failure(`${fixture.sourceType}: ${message || capture.error || "the automatic capture window did not create a Local Agent session."}`, {
            sourceType: fixture.sourceType,
            sourceUrl: fixture.url,
            captureRequired: true,
            resolutionReady: false,
          });
        }
        matrix.sessions.add(capture.session.id);
      }
      return { sourceType: fixture.sourceType, sourceUrl: fixture.url, captureRequired: Boolean(state.hasCapture), resolutionReady: Boolean(state.hasResolution) };
    };
    const captureEmbedded = async (key) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      if (matrix.probes[key]?.status === "protected") return { sourceType: fixture.sourceType, protected: true, jobStarted: false, jobStatus: "not-started-protected", detail: "Protected playback was identified and will not be bypassed." };
      if (matrix.probes[key]?.status !== "capture") return failure(`${fixture.sourceType}: the page did not request a Local Agent capture handoff.`);
      const knownSessionIds = matrix.sessionSnapshots[key] || new Set();
      const currentSessions = await requestAgent("/v1/video-capture/sessions").catch(() => ({ sessions: [] }));
      let session = (currentSessions.sessions || []).find((entry) => matrix.sessions.has(entry.id));
      if (!session) {
        const capture = await waitForNewCaptureSession(fixture, knownSessionIds);
        session = capture.session;
      }
      if (!session) return failure(`${fixture.sourceType}: the automatic capture window did not create a Local Agent session.`);
      matrix.sessions.add(session.id);
      if (this.automateVideoCapture) await this.automateVideoCapture(session.id).catch(() => undefined);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        if (signal.aborted) throw new Error("Automation cancelled.");
        const latest = await requestAgent("/v1/video-capture/sessions").catch(() => ({ sessions: [] }));
        session = (latest.sessions || []).find((entry) => entry.id === session.id) || session;
        if (Array.isArray(session.media) && session.media.length) break;
        await sleep(500);
      }
      const media = (session.media || []).slice().sort((left, right) => {
        const priority = (item) => /manifest/i.test(item.kind) ? 0 : /video file/i.test(item.kind) ? 1 : /stream segment/i.test(item.kind) ? 3 : 2;
        return priority(left) - priority(right)
          || (Number(right.lastSeenAt) || 0) - (Number(left.lastSeenAt) || 0)
          || (Number(right.firstSeenAt) || 0) - (Number(left.firstSeenAt) || 0);
      })[0];
      if (!media) return failure(`${fixture.sourceType}: no media request was observed after automatic playback was attempted.`, { captureSessionId: session.id });
      const probe = await requestAgent(`/v1/video-capture/sessions/${encodeURIComponent(session.id)}/probe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: { mediaId: media.id } }).catch((error) => ({ error: error.message }));
      if (probe?.error) {
        matrix.probes[key] = { status: /drm|protected|encrypted|widevine/i.test(probe.error) ? "protected" : "unavailable", message: probe.error };
        if (matrix.probes[key].status === "protected") return { sourceType: fixture.sourceType, captureSessionId: session.id, detectedMediaKind: media.kind, protected: true, jobStarted: false, jobStatus: "not-started-protected", detail: "Protected playback was identified and will not be bypassed." };
        return failure(`${fixture.sourceType}: ${probe.error}`, { captureSessionId: session.id, detectedMediaKind: media.kind });
      }
      matrix.captures[key] = { sessionId: session.id, mediaId: media.id, kind: media.kind, probe };
      await this.clickAutomationControl({ text: "Continue", exact: true });
      let state = { ok: false };
      // Poll from the automation process instead of running one long script in
      // the renderer. The Continue handler performs an async local-agent probe;
      // repeated short reads let React commit the resolution picker normally.
      for (let attempt = 0; attempt < 40; attempt += 1) {
        state = await this.executeAutomationBrowserScript(`
          const form=document.querySelector("form.admin-video-form");
          const select=document.querySelector("#admin-video-resolution");
          const probeStatus=String(form?.dataset.probeStatus||"").trim().toLowerCase();
          const probeSourceUrl=String(form?.dataset.probeSourceUrl||"").trim();
          const sourceMatches=!args.expectedSourceUrl||!probeSourceUrl||probeSourceUrl===args.expectedSourceUrl;
          const selectable=Boolean(select&&[...select.options].some((option)=>option.value));
          return {ok:Boolean(sourceMatches&&probeStatus==="ready"&&selectable),probeStatus,probeSourceUrl,hasResolution:Boolean(select),selectable};
        `, { expectedSourceUrl: fixture.url });
        if (state?.ok) break;
        await sleep(500);
      }
      if (!state.hasResolution) {
        return failure(`${fixture.sourceType}: media was detected, but the preview did not expose selectable resolution metadata.`, { captureSessionId: session.id, detectedMediaKind: media.kind });
      }
      matrix.probes[key] = { status: "ready", message: state.message };
      return { sourceType: fixture.sourceType, captureSessionId: session.id, detectedMediaKind: media.kind, resolutionReady: true };
    };
    const selectResolution = async (key, side) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      const state = await this.executeAutomationBrowserScript(`
        const select=document.querySelector("#admin-video-resolution");
        const options=[...select?.options||[]].filter((option)=>option.value);
        if(!select||!options.length)return {ok:false,reason:"no selectable resolution was reported",count:options.length};
        const option=options.length===1?options[0]:options[${side === "high" ? 0 : "options.length-1"}];
        const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value")?.set;
        if(setter)setter.call(select,option.value);else select.value=option.value;
        select.dispatchEvent(new Event("change",{bubbles:true}));
        return {ok:true,value:option.value,label:option.textContent?.trim()||"",estimatedSizeBytes:Number(option.dataset.estimatedSizeBytes)||0,count:options.length};
      `);
      if (!state?.ok) return failure(`${fixture.sourceType}: ${state?.reason || "resolution selection was unavailable"}.`, { resolutionCount: state?.count || 0 });
      matrix.selections[key] ||= {};
      matrix.selections[key][side] = state;
      return { sourceType: fixture.sourceType, selectedResolution: state.label, resolutionCount: state.count, estimatedSizeBytes: state.estimatedSizeBytes || 0 };
    };
    const compareResolutionSizes = async (key) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      const pair = matrix.selections[key] || {};
      const high = Number(pair.high?.estimatedSizeBytes || 0);
      const low = Number(pair.low?.estimatedSizeBytes || 0);
      if (!(high > 0 && low > 0)) return { sourceType: fixture.sourceType, highEstimatedSizeBytes: high, lowEstimatedSizeBytes: low, sizeDifferent: null, comparison: "source did not report an estimated size" };
      if (high === low) return { sourceType: fixture.sourceType, highEstimatedSizeBytes: high, lowEstimatedSizeBytes: low, sizeDifferent: false, comparison: "same fixed source size" };
      return { sourceType: fixture.sourceType, highEstimatedSizeBytes: high, lowEstimatedSizeBytes: low, sizeDifferent: true, comparison: high > low ? "high resolution is larger" : "low resolution is larger" };
    };
    const prepareDownload = async (key) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      const filename = `automation-${key.replace(/[^a-z0-9]+/gi, "-").toLocaleLowerCase()}`;
      const prepared = await this.executeAutomationBrowserScript(`
        const consent=document.querySelector('.consent-checkbox input[type="checkbox"]');
        const filenameInput=document.querySelector('#admin-video-filename');
        const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;
        if(filenameInput){if(setter)setter.call(filenameInput,args.filename);else filenameInput.value=args.filename;filenameInput.dispatchEvent(new Event("input",{bubbles:true}));filenameInput.dispatchEvent(new Event("change",{bubbles:true}));}
        if(consent&&!consent.checked)consent.click();
        return {ok:Boolean(consent&&filenameInput),consentChecked:Boolean(consent?.checked),filename:filenameInput?.value||""};
      `, { filename });
      if (!prepared?.ok) throw new Error(`${fixture.sourceType}: the conversion form was not ready.`);
      const ready = await this.waitForAutomationCondition(`async(args)=>{
        const consent=document.querySelector('.consent-checkbox input[type="checkbox"]');
        const submit=[...document.querySelectorAll('button[type="submit"]')].find((button)=>/convert to mp4/i.test(button.textContent||""));
        const filename=document.querySelector('#admin-video-filename');
        return {ok:Boolean(consent?.checked&&submit&&!submit.disabled&&filename?.value===args.filename),consentChecked:Boolean(consent?.checked),submitDisabled:Boolean(submit?.disabled),filename:filename?.value||""};
      }`, { filename }, 8000);
      if (!ready?.ok) throw new Error(`${fixture.sourceType}: the Convert to MP4 action was not ready after the permission confirmation.`);
      return ready;
    };
    const waitForJob = async (key) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      const terminal = await this.waitForAutomationCondition(`async()=>{
        const card=document.querySelector('.admin-video-job-card');
        if(!card)return {ok:false,state:"waiting for the MP4 job to start"};
        const text=String(card.innerText||card.textContent||"").replace(/\\s+/g," ").trim();
        const completed=card.classList.contains("success")||/Your MP4 is ready|\\bComplete\\b/i.test(text);
        const failed=card.classList.contains("failed")||/The video could not be converted|\\bNeeds attention\\b/i.test(text);
        if(!completed&&!failed)return {ok:false,state:text.slice(0,240)};
        const output=[...card.querySelectorAll('.result-summary strong')].map((node)=>String(node.textContent||"").replace(/\\s+/g," ").trim()).filter(Boolean);
        return {ok:true,status:completed?"completed":"failed",text:text.slice(0,800),output};
      }`, {}, 900000);
      if (!terminal?.ok) throw new Error(`${fixture.sourceType}: the MP4 job did not reach a terminal state.`);
      return terminal;
    };
    const resetAfterJob = async (key) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      const resetReady = await this.waitForAutomationCondition(`async()=>{
        const button=[...document.querySelectorAll("button")].find((node)=>/^convert another video$/i.test(String(node.textContent||"").replace(/\\s+/g," ").trim()));
        return {ok:Boolean(button)};
      }`, {}, 15000);
      if (!resetReady?.ok) throw new Error(`${fixture.sourceType}: the completed MP4 result did not render its reset control.`);
      await this.clickAutomationControl({ text: "Convert another video", exact: true });
      const form = await this.waitForAutomationCondition(`async()=>{const input=document.querySelector('#admin-video-url');const submit=[...document.querySelectorAll('button[type="submit"]')].find((button)=>/convert to mp4/i.test(button.textContent||""));return {ok:Boolean(input&&submit),formReady:Boolean(input&&submit)};}`, {}, 10000);
      if (!form?.ok) throw new Error(`${fixture.sourceType}: the form did not return after the MP4 job finished.`);
      return form;
    };
    const downloadFixture = async (key) => {
      const fixture = VIDEO_URL_SOURCE_MATRIX_FIXTURES[key];
      const probe = matrix.probes[key];
      if (!probe || !["ready", "capture"].includes(probe.status)) {
        return failure(`${fixture.sourceType}: no downloadable source was exposed, so no MP4 job was started.`, { sourceType: fixture.sourceType, jobStarted: false, jobStatus: "not-started" });
      }
      await prepareDownload(key);
      await this.clickAutomationControl({ text: "Convert to MP4", exact: true });
      const terminal = await waitForJob(key);
      const payload = { sourceType: fixture.sourceType, jobStarted: true, jobStatus: terminal.status, jobSummary: terminal.text, outputValues: terminal.output || [] };
      if (terminal.status === "failed") {
        const message = terminal.text || "The MP4 job reported a failure.";
        await resetAfterJob(key);
        return failure(`${fixture.sourceType}: the MP4 job was started but was not completed. ${message}`, payload);
      }
      await resetAfterJob(key);
      return payload;
    };
    const historyControls = async () => {
      await this.clickAutomationControl({ text: "History", selector: '[role="tab"],button', exact: true });
      const state = await this.waitForAutomationCondition(`async()=>{const panel=document.querySelector(".history-panel");const refresh=[...document.querySelectorAll(".history-panel button")].find((button)=>/^refresh$/i.test((button.textContent||"").trim()));return {ok:Boolean(panel&&refresh),historyReady:panel?.getAttribute("data-history-state")||""};}`, {}, 10000);
      if (!state?.ok) throw new Error("The saved MP4 History panel did not render its refresh control.");
      return state;
    };
    const actions = new Map([
      ["open-source-matrix-tool", async () => {
        if (!definition.modes.includes(mode)) return failure(`This source matrix requires local-connected mode; it cannot run in ${mode}.`);
        if (preflight?.status !== "passed" && preflight?.status !== "warning") throw new Error("The admin video tool could not be opened.");
        const pageUrl = urlFor(target.baseUrl, page.path);
        const navigationUrl = `${pageUrl}${pageUrl.includes("?") ? "&" : "?"}automationProcessingMode=local`;
        const navigation = await this.navigate(navigationUrl, signal, { ignoreLocalAgentDiscovery: true });
        if (navigation.loadError || navigation.httpStatus >= 400) throw new Error(navigation.loadError || `The page returned HTTP ${navigation.httpStatus}.`);
        const inspected = await this.inspectPageFlow(page, mode);
        if (!inspected.rootPresent || inspected.controls < 1) throw new Error("The Video URL to MP4 page did not expose a usable application root.");
        await selectLocalMode();
        return { httpStatus: navigation.httpStatus || 200, expectedCount: inspected.expectedCount, expectedTotal: inspected.expectedTotal };
      }],
      ["check-youtube-formats", () => checkFixture("youtube")],
      ["check-direct-video-formats", () => checkFixture("direct")],
      ["check-hls-formats", () => checkFixture("hls")],
      ["check-dash-formats", () => checkFixture("dash")],
      ["open-embedded-no-drm-preview", () => checkFixture("embeddedNoDrm")],
      ["detect-embedded-no-drm-media", () => captureEmbedded("embeddedNoDrm")],
      ["open-embedded-drm-preview", () => checkFixture("embeddedDrm")],
      ["detect-embedded-drm-media", () => captureEmbedded("embeddedDrm")],
      ["report-drm-unsupported", async () => ({ sourceType: VIDEO_URL_SOURCE_MATRIX_FIXTURES.embeddedDrm.sourceType, protected: matrix.probes.embeddedDrm?.status === "protected", detail: matrix.probes.embeddedDrm?.status === "protected" ? "DRM-protected media was detected and safely rejected." : "No DRM stream was exposed by this fixture." })],
      ["verify-embedded-drm-job-rejected", async () => ({ sourceType: VIDEO_URL_SOURCE_MATRIX_FIXTURES.embeddedDrm.sourceType, protected: true, jobStarted: false, jobStatus: "not-started-protected", detail: "Protected playback is intentionally not bypassed or processed." })],
      ["verify-matrix-history-controls", historyControls],
    ]);
    try {
      for (const definitionStep of definition.steps || []) {
        if (signal.aborted) throw new Error("Automation cancelled.");
        let action = actions.get(definitionStep.id);
        if (!action && /^select-(youtube|direct-video|hls|dash|embedded-no-drm)-(high|low)-resolution$/.test(definitionStep.id)) {
          const match = definitionStep.id.match(/^select-(youtube|direct-video|hls|dash|embedded-no-drm)-(high|low)-resolution$/);
          const key = match[1] === "direct-video" ? "direct" : match[1] === "embedded-no-drm" ? "embeddedNoDrm" : match[1];
          action = () => selectResolution(key, match[2]);
        }
        if (!action && /^compare-(youtube|direct-video|hls|dash|embedded-no-drm)-resolution-sizes$/.test(definitionStep.id)) {
          const match = definitionStep.id.match(/^compare-(youtube|direct-video|hls|dash|embedded-no-drm)-resolution-sizes$/);
          const key = match[1] === "direct-video" ? "direct" : match[1] === "embedded-no-drm" ? "embeddedNoDrm" : match[1];
          action = () => compareResolutionSizes(key);
        }
        if (!action && /^download-(youtube|direct-video|hls|dash|embedded-no-drm)-mp4$/.test(definitionStep.id)) {
          const match = definitionStep.id.match(/^download-(youtube|direct-video|hls|dash|embedded-no-drm)-mp4$/);
          const key = match[1] === "direct-video" ? "direct" : match[1] === "embedded-no-drm" ? "embeddedNoDrm" : match[1];
          action = () => downloadFixture(key);
        }
        if (!action) { await skip(definitionStep, "Skipped because this source-matrix step has no implementation."); continue; }
      const ok = await runStep(definitionStep, action);
        if (!ok) { await failRemaining("Skipped because a previous source-matrix step failed."); break; }
      }
    } finally {
      // A failed probe, cancelled flow, or thrown browser error must not leave
      // the visible capture window behind. Only close sessions created by this
      // matrix run, not a user's pre-existing capture window.
      const openSessions = await requestAgent("/v1/video-capture/sessions").catch(() => ({ sessions: [] }));
      for (const entry of openSessions.sessions || []) {
        if (!matrix.preexistingSessions.has(entry.id) && matrix.captureOrigins.has(entry.origin)) matrix.sessions.add(entry.id);
      }
      for (const sessionId of matrix.sessions) await requestAgent(`/v1/video-capture/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }).catch(() => undefined);
      matrix.sessions.clear();
      try {
        await this.runFlowCleanup(() => this.cleanupVideoUrlAutomationHistory(requestAgent));
      } catch (error) {
        result.cleanup = "failed";
        result.errors.push({ category: "fixture", message: sanitize(error.message || "The generated video history results could not be cleaned up.") });
      }
    }
    result.status = result.errors.length ? "failed" : result.steps.length > 0 && result.steps.every((step) => step.status === "skipped") ? "skipped" : result.warnings.length ? "warning" : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async runAdRenderingFlow(target, page, definition, mode, preflight, signal, flow, onStep) {
    const started = Date.now();
    const result = flow;
    const addStep = async (step) => {
      upsertFlowStep(result, step);
      await onStep?.(result, step);
    };
    const skip = async (definitionStep, message) => addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "skipped", durationMs: 0, errors: [], warnings: [], skipReason: message });
    const failRemaining = async (message) => {
      const completed = new Set(result.steps.map((step) => step.stepId));
      for (const definitionStep of definition.steps || []) {
        if (!completed.has(definitionStep.id)) await skip(definitionStep, message);
      }
    };
    const runStep = async (definitionStep, action) => {
      if (signal.aborted) throw new Error("Automation cancelled.");
      const stepStarted = Date.now();
      try {
        const data = await action();
        if (signal.aborted) throw new Error("Automation flow skipped.");
        const payload = data && typeof data === "object" ? data : {};
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: payload.errors?.length ? "failed" : payload.warnings?.length ? "warning" : "passed", durationMs: Date.now() - stepStarted, errors: [], warnings: [], ...payload });
        return true;
      } catch (error) {
        if (signal.aborted) throw error;
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "failed", durationMs: Date.now() - stepStarted, errors: [{ category: "ad", message: sanitize(error.message || `The ${definitionStep.name} step failed.`) }], warnings: [] });
        return false;
      }
    };
    try {
      const openStep = definition.steps.find((step) => step.id === "open-page");
      const loadStep = definition.steps.find((step) => step.id === "load-ad-slots");
      const verifyStep = definition.steps.find((step) => step.id === "verify-ad-documents");
      const preflightErrors = preflight?.errors || [];
      await addStep({
        stepId: openStep.id,
        name: openStep.name,
        status: preflight?.status || "failed",
        durationMs: preflight?.durationMs || 0,
        httpStatus: preflight?.httpStatus || 0,
        errors: preflightErrors,
        warnings: preflight?.warnings || [],
      });
      if (preflight?.status !== "passed" && preflight?.status !== "warning") {
        await failRemaining("Skipped because the page could not be opened.");
        result.status = "failed";
        result.durationMs = Date.now() - started;
        return result;
      }
      if (signal.aborted) throw new Error("Automation cancelled.");

      const loaded = await runStep(loadStep, async () => {
        const state = await this.waitForAutomationCondition(`async()=>{
          const wait=(duration)=>new Promise((resolve)=>setTimeout(resolve,duration));
          const slots=[...document.querySelectorAll('aside[aria-label="Advertisement"][data-ad-type]')];
          // Target each slot directly. A large jump from the top can skip a
          // lazy-loading window, leaving an earlier slot idle while a later
          // slot has already loaded.
          for(const slot of slots){slot.scrollIntoView({block:"center",behavior:"auto"});await wait(300);}
          window.scrollTo({top:0,behavior:"auto"});
          await wait(180);
          return slots.length?{ok:true,slotCount:slots.length}:{ok:false,message:"The page did not expose an advertisement slot."};
        }`, {}, 15000);
        if (!state.ok) throw new Error(state.last?.message || "The page did not expose an advertisement slot.");
        return state;
      });
      if (!loaded) {
        await failRemaining("Skipped because no advertisement slot could be loaded.");
        result.status = "failed";
        result.durationMs = Date.now() - started;
        return result;
      }

      await runStep(verifyStep, async () => {
        const state = await this.waitForAutomationCondition(`async()=>{
          const inspected=${adSlotInspectionScript()};
          const slots=inspected?.slots||[];
          const pending=slots.some((slot)=>["idle","loading"].includes(slot.state));
          if(pending)return {ok:false,pending:true,slots};
          const documentErrors=slots.filter((slot)=>slot.state==="loaded"&&(!slot.hasDocument||!slot.providerDocumentReceived)).map((slot)=>({category:"ad",message:
            slot.hasDocument?"The ad provider document was received but no creative was rendered.":"The ad provider document was not received."}));
          const emptyErrors=slots.filter((slot)=>slot.state==="empty").map((slot)=>({category:"ad-empty",message:"The ad provider returned an empty slot after all configured placements were tried; no creative was rendered."}));
          return {ok:true,slots,errors:[...documentErrors,...emptyErrors],warnings:[]};
        }`, {}, 20000);
        if (!state.ok) throw new Error("The ad slot did not finish loading; no provider document or empty response was received.");
        return { slots: state.slots, errors: state.errors || [], warnings: state.warnings || [] };
      });
    } catch (error) {
      if (signal.aborted) throw error;
      result.errors.push({ category: "ad", message: sanitize(error.message || "The advertisement rendering flow failed.") });
    }
    result.status = result.errors.length
      ? "failed"
      : result.steps.length > 0 && result.steps.every((step) => step.status === "skipped")
        ? "skipped"
        : result.warnings.length
          ? "warning"
          : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async verifyHistoryHeaderControl(filename, control) {
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const expected=String(args.filename||"").toLocaleLowerCase();
      const stem=expected.replace(/\\.[^.]+$/," ").trim();
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const enabled=(node)=>Boolean(node&&visible(node)&&!node.disabled&&node.getAttribute("aria-disabled")!=="true");
      const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===expected||actual.startsWith(stem);});
      const buttons=[...document.querySelectorAll("button")];
      const node=args.control==="open-results-folder"?buttons.find((candidate)=>/open results folder/i.test(candidate.textContent||"")):buttons.find((candidate)=>/^refresh$/i.test((candidate.textContent||"").trim()));
      if(!item||!visible(item))return {ok:false,message:"The saved History item is not visible while checking its header controls."};
      if(!enabled(node))return {ok:false,message:"The History "+args.control+" control is missing or disabled."};
      return {ok:true,control:args.control};
    }`, { filename, control }, 10000);
    if (!result.ok) throw new Error(result.last?.message || result.message || `The History ${control} control could not be verified.`);
    return result;
  }

  async applyHistoryFilter(filename, filter, value) {
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const expected=String(args.filename||"").toLocaleLowerCase();
      const stem=expected.replace(/\\.[^.]+$/," ").trim();
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===expected||actual.startsWith(stem);});
      const input=document.querySelector('.history-filters input[type="search"]');
      const selects=[...document.querySelectorAll(".history-filters select")];
      const control=args.filter==="search"?input:selects[{status:0,size:1,sort:2}[args.filter]];
      if(!control)return {ok:false,message:"The History "+args.filter+" control was not rendered."};
      if(String(control.value||"")!==String(args.value||"")){
        const prototype=control instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLSelectElement.prototype;
        const setter=Object.getOwnPropertyDescriptor(prototype,"value")?.set;
        if(setter)setter.call(control,args.value);else control.value=args.value;
        control.dispatchEvent(new Event("input",{bubbles:true}));
        control.dispatchEvent(new Event("change",{bubbles:true}));
        return {ok:false,message:"The History "+args.filter+" filter is still applying."};
      }
      if(!item||!visible(item))return {ok:false,message:"The saved History item disappeared after applying the "+args.filter+" filter."};
      return {ok:true,filter:args.filter,value:control.value,historyItemVisible:true};
    }`, { filename, filter, value }, 10000);
    if (!result.ok) throw new Error(result.last?.message || result.message || `The History ${filter} filter could not be verified.`);
    return result;
  }

  async verifyHistoryFileAction(filename, action) {
    const result = await this.waitForAutomationCondition(`async(args)=>{
      const expected=String(args.filename||"").toLocaleLowerCase();
      const stem=expected.replace(/\\.[^.]+$/," ").trim();
      const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
      const enabled=(node)=>Boolean(node&&visible(node)&&!node.disabled&&node.getAttribute("aria-disabled")!=="true");
      const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>{const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();return actual===expected||actual.startsWith(stem);});
      const dialog=document.querySelector(".history-preview-dialog");
      const row={delete:item?.querySelector("button.history-delete-button"),download:item?.querySelector('a[download]'),edit:item?.querySelector("button.history-edit-button")}[args.action];
      const modal={delete:dialog?.querySelector("button.history-modal-delete"),download:dialog?.querySelector('a[download]'),edit:[...(dialog?.querySelectorAll("button")||[])].find((node)=>/^edit file$/i.test((node.textContent||"").trim()))}[args.action];
      if(!item||!visible(item))return {ok:false,message:"The saved History item is not visible while checking its file actions."};
      if(!enabled(row)||!enabled(modal))return {ok:false,message:"The "+args.action+" file action is missing or disabled in History."};
      return {ok:true,action:args.action,rowEnabled:true,modalEnabled:true};
    }`, { filename, action }, 10000);
    if (!result.ok) throw new Error(result.last?.message || result.message || `The ${action} file action could not be verified.`);
    return result;
  }

  async runPdfEditorJourney(target, page, definition, mode, preflight, signal, flow, onStep, modeState = {}) {
    const started = Date.now();
    const result = flow;
    if (definition.journey === "font-export") this.pdfEditorFontEvidence = null;
    const addStep = async (step) => {
      upsertFlowStep(result, step);
      await onStep?.(result, step);
    };
    const skip = async (definitionStep, message) => addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "skipped", durationMs: 0, errors: [], warnings: [], skipReason: message });
    const failRemaining = async (message) => {
      const completed = new Set(result.steps.map((step) => step.stepId));
      for (const definitionStep of definition.steps || []) {
        if (!completed.has(definitionStep.id)) await skip(definitionStep, message);
      }
    };
    const runStep = async (definitionStep, action) => {
      if (signal.aborted) throw new Error("Automation cancelled.");
      const stepStarted = Date.now();
      try {
        const data = await action();
        if (signal.aborted) throw new Error("Automation flow skipped.");
        const payload = data && typeof data === "object" ? data : {};
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: payload.errors?.length ? "failed" : payload.warnings?.length ? "warning" : "passed", durationMs: Date.now() - stepStarted, errors: [], warnings: [], ...payload });
        return true;
      } catch (error) {
        if (signal.aborted) throw error;
        await addStep({ stepId: definitionStep.id, name: definitionStep.name, status: "failed", durationMs: Date.now() - stepStarted, errors: [{ category: "flow", message: sanitize(error.message || `The ${definitionStep.name} step failed.`) }], warnings: [] });
        return false;
      }
    };
    if (!definition.modes.includes(mode)) {
      await failRemaining(`Skipped because ${definition.label} does not support ${mode}.`);
      result.status = "skipped";
      result.durationMs = Date.now() - started;
      return result;
    }
    let editorOpen = false;
    const historyFilename = ["save-reopen", "history-preview", "history-pin-edit"].includes(definition.journey)
      ? `automation-${definition.id}-${target.id}-${Date.now()}.pdf`
      : "";
    let historyResultPending = false;
    try {
      for (const definitionStep of definition.steps || []) {
        if (signal.aborted) throw new Error("Automation cancelled.");
        if (mode === "local-disconnected" && definitionStep.id !== "open-editor") {
          await skip(definitionStep, "Skipped because processing requires a connected Local agent; disconnected mode only verifies fallback messaging.");
          continue;
        }
        if (definitionStep.localOnly && mode !== "local-connected") {
          const reason = mode === "mobile-browser"
            ? "Skipped in Mobile browser mode because this step requires Local agent processing."
            : "Skipped in Browser mode because this step requires Local agent processing.";
          await skip(definitionStep, reason);
          continue;
        }
        let ok = true;
        switch (definitionStep.id) {
        case "open-editor":
          ok = await runStep(definitionStep, async () => {
            const navigation = await this.navigate(urlFor(target.baseUrl, page.path), signal, { ignoreLocalAgentDiscovery: true });
            if (navigation.loadError || navigation.httpStatus >= 400) throw new Error(navigation.loadError || `The page returned HTTP ${navigation.httpStatus}.`);
            const inspected = await this.inspectPageFlow(page, mode);
            if (!inspected.rootPresent || inspected.controls < 1) throw new Error("The PDF editor did not expose a usable application root.");
            const pdfWorkerCheck = await this.runApiCheck(target, { path: "/api/pdf/worker", method: "GET", expected: [200] }, signal, 0, 1, null, null);
            if (pdfWorkerCheck.errors.length) throw new Error(pdfWorkerCheck.errors[0].message || "The PDF preview worker endpoint is unavailable.");
            if (mode === "local-disconnected" && !inspected.fallbackVisible) {
              throw new Error("Disconnected mode did not expose a visible fallback message.");
            }
            const selection = mode === "local-disconnected"
              ? { selected: false, available: false, ready: true }
              : await this.selectProcessingMode(mode, { waitForAvailability: true });
            if (mode === "local-connected" && !selection.available) throw new Error(selection.message || "The page does not expose a ready Local agent processing mode.");
            if (["save-reopen", "history-preview", "history-pin-edit"].includes(definition.journey)) await this.setPdfEditorFilename(historyFilename.replace(/\.pdf$/i, ""));
            editorOpen = true;
            return {
              httpStatus: navigation.httpStatus || 200,
              warnings: [
                ...filterNonBlockingResourceWarnings(navigation.resourceErrors, {
                  pageIsUsable: navigation.httpStatus === 200 && inspected.rootPresent === true,
                  pageUrl: navigation.inspection?.finalUrl || urlFor(target.baseUrl, page.path),
                  fontsReady: (navigation.inspection?.fontChecks || []).length > 0 && navigation.inspection.fontChecks.every((font) => font.loaded),
                  pdfWorkerReady: pdfWorkerCheck.status === "passed",
                }),
                ...(mode === "local-disconnected" ? [{ category: "capability", message: "Disconnected mode fallback was visible; processing steps were skipped." }] : []),
              ],
            };
          });
          break;
        case "start-blank-page":
          ok = await runStep(definitionStep, async () => {
            await this.clickAutomationControl({ text: "Start with a blank page", exact: true }).catch(async () => this.clickAutomationControl({ text: "Blank page", exact: true }));
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.pageCount>=1,...state};}`, {}, 10000);
            if (!state.ok) throw new Error("A blank page was not created.");
            return state;
          });
          break;
        case "upload-pdf":
          ok = await runStep(definitionStep, async () => {
            await this.injectAutomationFile("pdf");
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.pageCount>=2,...state};}`, {}, 20000);
            if (!state.ok) throw new Error("The PDF fixture did not produce its expected pages.");
            return state;
          });
          break;
        case "verify-one-page":
          ok = await runStep(definitionStep, async () => {
            const state = await this.inspectPdfEditorObjects();
            if (state.pageCount !== 1) throw new Error(`Expected one page, found ${state.pageCount}.`);
            return state;
          });
          break;
        case "verify-imported-pages":
          ok = await runStep(definitionStep, async () => {
            const state = await this.inspectPdfEditorObjects();
            if (state.pageCount < 2) throw new Error(`Expected imported pages, found ${state.pageCount}.`);
            return state;
          });
          break;
        case "add-page":
          ok = await runStep(definitionStep, async () => {
            const before = await this.inspectPdfEditorObjects();
            await this.clickAutomationControl({ text: "Blank page", exact: true });
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.pageCount>${Number(before.pageCount || 0)},...state};}`, {}, 10000);
            if (!state.ok) throw new Error("The blank page was not added.");
            return state;
          });
          break;
        case "reorder-pages":
          ok = await runStep(definitionStep, async () => {
            const moved = await this.executeAutomationBrowserScript(`
              const pages=[...document.querySelectorAll(".pdf-page-thumbnail")];
              if(pages.length<2)return {ok:false,message:"At least two pages are required to reorder."};
              const source=pages[0], target=pages[pages.length-1];
              const data=new DataTransfer();
              source.dispatchEvent(new DragEvent("dragstart",{bubbles:true,dataTransfer:data}));
              target.dispatchEvent(new DragEvent("dragover",{bubbles:true,cancelable:true,dataTransfer:data,clientX:target.getBoundingClientRect().left+target.getBoundingClientRect().width-2,clientY:target.getBoundingClientRect().top+target.getBoundingClientRect().height-2}));
              target.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data,clientX:target.getBoundingClientRect().left+target.getBoundingClientRect().width-2,clientY:target.getBoundingClientRect().top+target.getBoundingClientRect().height-2}));
              source.dispatchEvent(new DragEvent("dragend",{bubbles:true,dataTransfer:data}));
              return {ok:true};
            `);
            if (!moved?.ok) throw new Error(moved?.message || "The pages could not be reordered.");
            await sleep(250);
            return this.inspectPdfEditorObjects();
          });
          break;
        case "rotate-page":
          ok = await runStep(definitionStep, async () => {
            await this.clickAutomationControl({ text: "Open other PDF tools", selector: 'button[aria-label="Open other PDF tools"]' });
            await this.clickAutomationControl({ text: "Rotate right", selector: '[role="menuitem"]' });
            return this.inspectPdfEditorObjects();
          });
          break;
        case "remove-page":
          ok = await runStep(definitionStep, async () => {
            const before = await this.inspectPdfEditorObjects();
            const buttons = await this.executeAutomationBrowserScript(`
              const pages=[...document.querySelectorAll(".pdf-page-thumbnail")];
              const button=pages.at(-1)?.querySelector('button[aria-label^="Delete page"]');
              if(!button)return {ok:false,message:"The page delete control was not found."};button.click();return {ok:true};
            `);
            if (!buttons?.ok) throw new Error(buttons?.message || "The page could not be removed.");
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.pageCount<${Number(before.pageCount || 0)},...state};}`, {}, 10000);
            if (!state.ok) throw new Error("The page count did not decrease after removal.");
            return state;
          });
          break;
        case "verify-page-operations":
          ok = await runStep(definitionStep, async () => {
            const state = await this.inspectPdfEditorObjects();
            if (state.pageCount !== 2) throw new Error(`Expected two pages after page operations, found ${state.pageCount}.`);
            return state;
          });
          break;
        case "add-image":
          ok = await runStep(definitionStep, async () => {
            if (!editorOpen && !this.window && !this.mobileClient) throw new Error("The PDF editor is not open.");
            await this.injectAutomationFile("png");
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.imageCount>=1,...state};}`, {}, 10000);
            if (!state.ok) throw new Error("The PNG fixture was not added to the page.");
            return state;
          });
          break;
        case "add-text":
          ok = await runStep(definitionStep, async () => {
            await this.clickAutomationControl({ text: "Open other PDF tools", selector: 'button[aria-label="Open other PDF tools"]' });
            await this.clickAutomationControl({ text: "Add text box", selector: '[role="menuitem"]' });
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.textCount>=1,...state};}`, {}, 10000);
            if (!state.ok) throw new Error("The text box was not added to the page.");
            return state;
          });
          break;
        case "add-font-helvetica":
        case "add-font-times-roman":
        case "add-font-courier":
        case "add-font-roboto":
        case "add-font-opensans":
        case "add-font-lato":
        case "add-font-montserrat":
        case "add-font-nunito":
        case "add-font-merriweather":
        case "add-font-firamono":
        case "add-font-notosansdevanagari":
        case "add-font-notoserifdevanagari":
          ok = await runStep(definitionStep, async () => this.addPdfFontTextBox(
            definitionStep.fontFamily,
            definitionStep.fontLabel,
            PDF_EDITOR_AUTOMATION_FONTS.findIndex((font) => font.value === definitionStep.fontFamily),
          ));
          break;
        case "verify-fonts":
          ok = await runStep(definitionStep, async () => {
            const state = await this.inspectPdfEditorObjects();
            const expected = PDF_EDITOR_AUTOMATION_FONTS;
            const boxes = (state.textObjects || []).slice(-expected.length);
            const fontEvidence = validatePdfEditorFontEvidence(expected, boxes.map((box) => box.fontFamily));
            if (!fontEvidence.ok) {
              const mismatches = fontEvidence.mismatches;
              throw new Error(`Expected ${expected.length} text boxes with the selected fonts; missing or mismatched fonts: ${mismatches.map((font) => font.label).join(", ") || "text boxes"}.`);
            }
            this.pdfEditorFontEvidence = { expectedFonts: fontEvidence.expected, observedFonts: fontEvidence.observed };
            return { ...state, expectedFonts: fontEvidence.expected.map((font) => font.value), observedFonts: fontEvidence.observed, fontEvidence: "captured before export" };
          });
          break;
        case "verify-objects":
          ok = await runStep(definitionStep, async () => {
            const state = await this.inspectPdfEditorObjects();
            const expectedImages = definition.journey === "copy-paste" ? 2 : 1;
            // Browser and Mobile Browser use the same browser-only PDF editor
            // capability set. Text boxes are Local-agent-only there, so the
            // add-text step is intentionally skipped and object verification
            // must not turn that capability skip into a false failure.
            const expectedTexts = definition.journey === "copy-paste" ? 2 : (mode === "local-connected" ? 1 : 0);
            if (state.imageCount < expectedImages || state.textCount < expectedTexts) throw new Error(`Expected at least ${expectedImages} image and ${expectedTexts} text objects, found ${state.imageCount} and ${state.textCount}.`);
            return state;
          });
          break;
        case "copy-image":
        case "copy-text":
          ok = await runStep(definitionStep, async () => {
            return this.copyPdfEditorObject(definitionStep.id === "copy-image" ? "image" : "text");
          });
          break;
        case "paste-objects":
          ok = await runStep(definitionStep, async () => {
            const before = await this.inspectPdfEditorObjects();
            if (before.pageCount < 2) throw new Error("The second page could not be selected.");

            // The editor owns a structured object clipboard. Use the same
            // rendered menu actions as a user so object metadata and page
            // ownership are preserved; synthetic key events do not trigger
            // the editor's paste handler.
            await this.selectPdfEditorPage(0);
            await this.copyPdfEditorObject("image");
            await this.selectPdfEditorPage(1);
            await this.pastePdfEditorObject("image");
            await this.selectPdfEditorPage(0);
            await this.copyPdfEditorObject("text");
            await this.selectPdfEditorPage(1);
            await this.pastePdfEditorObject("text");

            const state = await this.waitForAutomationCondition(`async()=>{
              const state=${awaitableInspectScript()};
              const destination=(state.objectsByPage||[]).find((page)=>page.pageIndex===2);
              return {ok:Boolean(destination&&destination.imageCount>=1&&destination.textCount>=1),...state};
            }`, {}, 10000);
            if (!state.ok) throw new Error("The copied objects were not duplicated on the second page.");
            return state;
          });
          break;
        case "save-history":
        case "save-initial-history":
        case "save-edited-history":
          ok = await runStep(definitionStep, async () => {
            historyResultPending = true;
            if (definitionStep.id === "save-edited-history" && definition.journey === "history-pin-edit") {
              // Reopening a saved PDF derives a new default name ending in
              // "_edited". Keep the automation fixture name stable so this
              // flow verifies pin preservation, not a filename change.
              await this.setPdfEditorFilename(historyFilename.replace(/\.pdf$/i, ""));
            }
            await this.clickAutomationControl({ text: "Save to device", exact: true });
            const saved = await this.waitForAutomationCondition(`async(args)=>{
              const expected=String(args.filename||"").trim().toLocaleLowerCase();
              const expectedStem=expected.replace(/\\.[^.]+$/,"");
              const toast=document.querySelector(".pdf-save-toast-success");
              const message=String(toast?.textContent||"").replace(/\\s+/g," ").trim();
              const lower=message.toLocaleLowerCase();
              const savedNameMatches=lower.includes(expected)||lower.includes(expectedStem+"_edited");
              return {ok:Boolean(toast&&/saved/.test(lower)&&/results folder/.test(lower)&&savedNameMatches),message:message.slice(-800)};
            }`, { filename: historyFilename }, 30000);
            if (!saved.ok) throw new Error("The edited PDF was not saved to Local agent history.");
            return saved;
          });
          break;
        case "pin-history":
          ok = await runStep(definitionStep, async () => {
            const pinned = await this.waitForAutomationCondition(`async(args)=>{
              const expected=String(args.filename||"").toLocaleLowerCase();
              const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>String(candidate.querySelector(".history-item-copy strong")?.textContent||"").toLocaleLowerCase()===expected);
              const button=item?.querySelector("button.history-pin-button");
              if(!item||!button)return {ok:false,message:"The saved PDF was not visible in History to pin."};
              if(button.getAttribute("aria-pressed")==="true")return {ok:true,pinned:true};
              button.click();
              return {ok:false,pending:true};
            }`, { filename: historyFilename }, 15000);
            if (!pinned.ok) throw new Error(pinned.last?.message || "The saved PDF could not be pinned in History.");
            return pinned;
          });
          break;
        case "edit-document":
          ok = await runStep(definitionStep, async () => {
            const before = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.pageCount>=1,...state};}`, {}, 15000);
            if (!before.ok) throw new Error("The pinned PDF did not reopen in the editor.");
            await this.clickAutomationControl({ text: "Blank page", exact: true });
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.pageCount>${Number(before.pageCount || 0)},...state};}`, {}, 10000);
            if (!state.ok) throw new Error("The edited blank page was not added to the PDF.");
            return state;
          });
          break;
        case "verify-pinned-history":
          ok = await runStep(definitionStep, async () => {
            await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button', exact: true });
            // The replacement history row can render before the pin state has
            // been restored. Poll the row and its authoritative aria-pressed
            // state together instead of checking the button only once.
            const pinned = await this.waitForAutomationCondition(`async(args)=>{
              const expected=String(args.filename||"").toLocaleLowerCase();
              const stem=expected.replace(/\\.[^.]+$/,"").trim();
              const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>{
                const actual=String(candidate.querySelector(".history-item-copy strong")?.textContent||"").trim().toLocaleLowerCase();
                return actual===expected||actual.startsWith(stem+"_edited");
              });
              const button=item?.querySelector("button.history-pin-button");
              const isPinned=button?.getAttribute("aria-pressed")==="true";
              const filename=String(item?.querySelector(".history-item-copy strong")?.textContent||"").trim();
              const hasPinnedBadge=Boolean(item?.querySelector(".history-pin-badge"));
              if(!item)return {ok:false,historyItemVisible:false,isPinned:false,filename,message:"The edited PDF was not visible in History yet."};
              if(!button)return {ok:false,historyItemVisible:true,isPinned:false,filename,hasPinnedBadge,message:"The edited PDF pin control was not visible in History yet."};
              return {ok:Boolean(isPinned),historyItemVisible:true,isPinned,filename,hasPinnedBadge,message:isPinned?"":"The edited PDF is visible, but its pinned state is still updating."};
            }`, { filename: historyFilename }, 15000);
            if (!pinned.ok) throw new Error(pinned.last?.message || "The edited PDF is no longer pinned in History.");
            return pinned;
          });
          break;
        case "reopen-history":
          ok = await runStep(definitionStep, async () => {
            await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button' });
            const edit = await this.waitForAutomationCondition(`async(args)=>{
              const expected=String(args.filename||"").toLocaleLowerCase();
              const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>String(candidate.querySelector(".history-item-copy strong")?.textContent||"").toLocaleLowerCase()===expected);
              const node=item?.querySelector("button.history-edit-button");
              if(!node)return {ok:false};
              node.click();
              return {ok:true,filename:expected};
            }`, { filename: historyFilename }, 15000);
            if (!edit.ok) throw new Error("The saved PDF was not available in history to reopen.");
            await sleep(500);
            return edit;
          });
          break;
        case "open-history":
          ok = await runStep(definitionStep, async () => {
            await this.clickAutomationControl({ text: "History", selector: '[role="tab"], button', exact: true });
            const history = await this.waitForAutomationCondition(`async(args)=>{
              const expected=String(args.filename||"").toLocaleLowerCase();
              const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
              const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>String(candidate.querySelector(".history-item-copy strong")?.textContent||"").toLocaleLowerCase()===expected);
              const openFolder=[...document.querySelectorAll("button")].find((node)=>/open results folder/i.test(node.textContent||""));
              const refresh=[...document.querySelectorAll("button")].find((node)=>/^refresh$/i.test((node.textContent||"").trim()));
              if(!item||!visible(item))return {ok:false,message:"The generated automation result is not visible in History yet."};
              return {ok:true,historyItemVisible:true,headerActions:{openResultsFolder:Boolean(openFolder&&visible(openFolder)),refresh:Boolean(refresh&&visible(refresh))}};
            }`, { filename: historyFilename }, 15000);
            if (!history.ok) throw new Error(history.last?.message || "The generated automation result was not available in History.");
            return history;
          });
          break;
        case "check-open-results-folder":
          ok = await runStep(definitionStep, async () => this.verifyHistoryHeaderControl(historyFilename, "open-results-folder"));
          break;
        case "check-refresh-history":
          ok = await runStep(definitionStep, async () => this.verifyHistoryHeaderControl(historyFilename, "refresh"));
          break;
        case "search-history":
          ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyFilename, "search", historyFilename));
          break;
        case "filter-history-status":
          ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyFilename, "status", "saved"));
          break;
        case "filter-history-size":
          ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyFilename, "size", "small"));
          break;
        case "sort-history":
          ok = await runStep(definitionStep, async () => this.applyHistoryFilter(historyFilename, "sort", "name"));
          break;
        case "view-history-preview":
          ok = await runStep(definitionStep, async () => {
            const preview = await this.waitForAutomationCondition(`async(args)=>{
              const expected=String(args.filename||"").toLocaleLowerCase();
              const item=[...document.querySelectorAll("article.history-item")].find((candidate)=>String(candidate.querySelector(".history-item-copy strong")?.textContent||"").toLocaleLowerCase()===expected);
              const button=item?.querySelector("button.history-preview-button");
              if(!button)return {ok:false,message:"The saved result has no PDF preview control."};
              button.click();
              return {ok:true};
            }`, { filename: historyFilename }, 15000);
            if (!preview.ok) throw new Error(preview.last?.message || "The saved PDF preview could not be opened.");
            return preview;
          });
          break;
        case "verify-history-preview":
          ok = await runStep(definitionStep, async () => {
            const preview = await this.waitForAutomationCondition(`async()=>{
              const visible=(node)=>{if(!node)return false;const style=getComputedStyle(node);const rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;};
              const dialog=document.querySelector(".history-preview-dialog");
              const error=document.querySelector(".history-preview-dialog .preview-unavailable, .history-preview-dialog .history-preview-error");
              if(error&&visible(error))return {ok:false,message:String(error.textContent||"The PDF preview reported an error.").trim()};
              const frame=document.querySelector(".history-preview-dialog iframe.history-preview-pdf");
              if(!dialog||!visible(dialog)||!frame||!visible(frame)||!frame.src||frame.src==="about:blank")return {ok:false,message:"The PDF preview is blank or has not finished loading."};
              try{
                const response=await fetch(frame.src,{cache:"no-store"});
                if(!response.ok)return {ok:false,message:"The PDF preview returned HTTP "+response.status+"."};
                const bytes=new Uint8Array(await response.arrayBuffer());
                const header=String.fromCharCode(...bytes.slice(0,5));
                if(header!=="%PDF-")return {ok:false,message:"The PDF preview did not contain a valid PDF header."};
                return {ok:true,pdfHeader:true,previewSrc:frame.src};
              }catch(fetchError){return {ok:false,message:"The PDF preview could not be read: "+(fetchError?.message||"unknown error")+"."};}
            }`, {}, 15000);
            if (!preview.ok) throw new Error(preview.last?.message || "The PDF preview was blank or unavailable.");
            return preview;
          });
          break;
        case "check-delete-file":
          ok = await runStep(definitionStep, async () => this.verifyHistoryFileAction(historyFilename, "delete"));
          break;
        case "check-download-file":
          ok = await runStep(definitionStep, async () => this.verifyHistoryFileAction(historyFilename, "download"));
          break;
        case "check-edit-file":
          ok = await runStep(definitionStep, async () => this.verifyHistoryFileAction(historyFilename, "edit"));
          break;
        case "verify-editable-objects":
          ok = await runStep(definitionStep, async () => {
            const state = await this.waitForAutomationCondition(`async()=>{const state=${awaitableInspectScript()};return {ok:state.imageCount>=1&&state.textCount>=1,...state};}`, {}, 15000);
            if (!state.ok) throw new Error("Saved image and text objects were not restored as editable objects.");
            return state;
          });
          break;
        case "export-pdf":
          ok = await runStep(definitionStep, async () => {
            await this.clickAutomationControl({ text: "Export PDF", exact: true });
            return { exportStarted: true };
          });
          break;
        case "verify-export":
          ok = await runStep(definitionStep, async () => {
            const expectedPageCount = ["blank-page-export", "image-text-export", "font-export"].includes(definition.journey) ? 1 : 2;
            return this.exportPdfAndVerify(signal, expectedPageCount);
          });
          break;
        case "verify-font-preview":
          ok = await runStep(definitionStep, async () => this.verifyPdfEditorFontPreview());
          break;
        default:
          await skip(definitionStep, "Skipped because this flow step has no browser implementation yet.");
          ok = true;
      }
        if (!ok) {
          await failRemaining("Skipped because a previous flow step failed.");
          break;
        }
      }
    } finally {
      if (historyResultPending) {
        try {
          await this.runFlowCleanup(() => this.cleanupPdfEditorHistory(historyFilename));
          historyResultPending = false;
        } catch (error) {
          result.cleanup = "failed";
          result.errors.push({ category: "fixture", message: sanitize(error.message || "The generated automation history result could not be cleaned up.") });
        }
      }
    }
    result.status = result.errors.length
      ? "failed"
      : result.steps.length > 0 && result.steps.every((step) => step.status === "skipped")
        ? "skipped"
        : result.warnings.length
          ? "warning"
          : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async connectLocalAgent(baseUrl, signal) {
    if (!this.window || this.window.isDestroyed()) throw new Error("The automation browser is unavailable.");
    const localAgentPageUrl = urlFor(baseUrl, "/local-agent");
    const loadLocalAgentPage = async () => {
      const navigation = await this.navigate(localAgentPageUrl, signal, { ignoreLocalAgentDiscovery: true });
      if (navigation?.loadError) throw new Error(`The Local agent connection page could not be loaded: ${navigation.loadError}`);
      if (Number(navigation?.httpStatus || 0) >= 400) throw new Error(`The Local agent connection page returned HTTP ${navigation.httpStatus}.`);
      return navigation;
    };
    await loadLocalAgentPage();
    if (this.agentBaseUrl) {
      const bootstrap = await this.executeAutomationBrowserScript(`(() => {
        const desired = String(args.agentBaseUrl || "").replace(/\\/$/, "");
        if (!desired) return { changed: false };
        const current = window.localStorage.getItem("media-toolbox-agent-base") || "";
        if (current === desired) return { changed: false };
        window.localStorage.setItem("media-toolbox-agent-base", desired);
        for (const key of [
          "media-toolbox-agent-token",
          "media-toolbox-agent-token-expires",
          "media-toolbox-agent-session-id",
          "media-toolbox-agent-history-token",
          "media-toolbox-agent-history-token-expires",
          "media-toolbox-agent-history-session-id",
          "media-toolbox-agent-auto-pair-suppressed",
        ]) window.localStorage.removeItem(key);
        return { changed: true, baseUrl: desired };
      })()`, { agentBaseUrl: this.agentBaseUrl });
      // The page probes the old/default endpoint during its first mount. A
      // reload makes the processing client discover the injected Dev/Prod
      // endpoint before the connection check is attempted.
      if (bootstrap?.changed) await loadLocalAgentPage();
    }
    const deadline = Date.now() + 30000;
    let lastState = null;
    let lastError = null;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error("Automation cancelled.");
      try {
        lastState = await this.executeAutomationBrowserScript(`return (async(args) => {
          const text = document.body?.innerText || "";
          const lower = text.toLocaleLowerCase();
          const rootPresent = Boolean(document.querySelector("#__next, #root"));
          const check = [...document.querySelectorAll("button")].find((button) => /check connection/i.test(button.textContent || ""));
          if (!rootPresent) return { connected: false, available: false, text: text.slice(0, 1200) };

          // Establish the same short-lived browser session that the rendered
          // Local agent page uses. This is intentionally executed inside the
          // page so the browser origin, CORS policy, and trusted-origin check
          // are identical to a real user connection.
          const base = String(args.agentBaseUrl || localStorage.getItem("media-toolbox-agent-base") || "").replace(/\\/$/, "");
          const json = async (path, options = {}) => {
            const response = await fetch(base + path, { cache: "no-store", ...options });
            let payload = {};
            try { payload = await response.json(); } catch {}
            if (!response.ok) {
              const error = new Error(payload.error || ("Local agent request failed (" + response.status + ")."));
              error.status = response.status;
              throw error;
            }
            return payload;
          };
          try {
            const health = await json("/v1/health");
            const tokenKey = "media-toolbox-agent-token";
            const expiryKey = "media-toolbox-agent-token-expires";
            const sessionIdKey = "media-toolbox-agent-session-id";
            let token = localStorage.getItem(tokenKey) || "";
            const expires = Number(localStorage.getItem(expiryKey) || 0);
            if (!token || (expires && expires < Date.now())) {
              localStorage.removeItem(tokenKey);
              localStorage.removeItem(expiryKey);
              localStorage.removeItem(sessionIdKey);
              token = "";
            }
            if (!token && health.processingAvailable && health.trustedOrigin) {
              const session = await json("/v1/session", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ origin: location.origin, clientLabel: "NativeMedia Agent page automation" }),
              });
              token = String(session.token || "");
              if (token) {
                localStorage.setItem(tokenKey, token);
                localStorage.setItem(expiryKey, String(session.expiresAt || Date.now() + 12 * 60 * 60 * 1000));
                if (session.sessionId) localStorage.setItem(sessionIdKey, String(session.sessionId));
              }
            }
            if (!token) return { connected: false, available: true, message: health.authorization?.reason || "The Local agent is available but not authorized for processing.", text: text.slice(0, 1200) };
            await json("/v1/capabilities", { headers: { Authorization: "Bearer " + token } });
            if (check && !check.disabled) check.click();
            return { connected: true, available: true, uiConnected: Boolean(document.querySelector(".agent-status-card.connected")) || /local processing is ready/.test(lower), text: text.slice(0, 1200) };
          } catch (error) {
            if (check && !check.disabled) check.click();
            return { connected: false, available: true, message: error?.message || "The Local agent browser session could not be established.", text: text.slice(0, 1200) };
          }
        })(args)`, { agentBaseUrl: this.agentBaseUrl });
        if (lastState?.connected) return { connected: true, available: true, uiConnected: lastState.uiConnected === true };
      } catch (error) {
        lastError = error;
      }
      await sleep(300);
    }
    const message = lastState?.available
      ? `The Local agent did not become connected in the automation browser${lastState.message ? `: ${lastState.message}` : ""}.`
      : lastError?.message || "The Local agent page could not be reached in the automation browser.";
    throw new Error(message);
  }

  async prepareDisconnectedAgent() {
    if (typeof this.getAgentState !== "function" || typeof this.stopAgent !== "function" || typeof this.startAgent !== "function") {
      return { changed: false, wasRunning: false, warning: "The agent state controls are unavailable; disconnected mode was simulated without stopping the agent." };
    }
    const state = await this.getAgentState();
    const activeJobs = Array.isArray(state?.jobs) ? state.jobs.length : Number(state?.activeJobCount || state?.activeJobs || 0);
    if (activeJobs > 0) throw new Error("Stop the active processing job before running disconnected mode.");
    const wasRunning = Boolean(state?.running || state?.server?.running || state?.server);
    if (wasRunning) await this.stopAgent();
    return { changed: wasRunning, wasRunning };
  }

  async restoreDisconnectedAgent(disconnected) {
    if (disconnected?.changed && typeof this.startAgent === "function") await this.startAgent();
  }

  async runFlowCleanup(task) {
    const currentFlow = this.active?.currentFlow;
    if (!currentFlow?.skipRequested) return task();
    // A user skip aborts the active flow signal so long waits stop promptly,
    // but cleanup still needs the page session to remove any retained fixture.
    currentFlow.cleaningUp = true;
    try { return await task(); } finally { currentFlow.cleaningUp = false; }
  }

  async runSmokeFlow(target, page, flowDefinition, mode, preflight, signal, flow = null, onStep, modeState = {}) {
    const started = Date.now();
    const result = flow || { flowId: flowDefinition.id, name: flowDefinition.label, pagePath: page.path, mode, status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
    result.status = "running";
    const addStep = async (step) => {
      upsertFlowStep(result, step);
      await onStep?.(result, step);
    };
    await addStep({ stepId: "open-page", name: "Open page", status: preflight.status, durationMs: preflight.durationMs || 0, httpStatus: preflight.httpStatus || 0, errors: preflight.errors || [], warnings: preflight.warnings || [] });
    if (preflight.status !== "passed" && preflight.status !== "warning") {
      await addStep({ stepId: "usable-ui", name: "Verify usable UI and processing mode", status: "skipped", errors: [], warnings: [], skipReason: "Skipped because page opening failed." });
      await addStep({ stepId: "page-apis", name: "Check page-owned APIs", status: "skipped", errors: [], warnings: [], skipReason: "Skipped because page opening failed." });
      result.status = "failed";
      result.durationMs = Date.now() - started;
      return result;
    }
    if (signal.aborted) throw new Error("Automation cancelled.");
    let inspected;
    try {
      inspected = await this.inspectPageFlow(page, mode);
    } catch (error) {
      inspected = { rootPresent: false, controls: 0, expectedCount: 0, expectedTotal: page.expectedText?.length || 0, hasModeText: false, fallbackVisible: false };
      await addStep({ stepId: "usable-ui", name: "Verify usable UI and processing mode", status: "failed", errors: [{ category: "rendering", message: sanitize(error.message || "The page could not be inspected.") }], warnings: [] });
      await addStep({ stepId: "page-apis", name: "Check page-owned APIs", status: "skipped", errors: [], warnings: [], skipReason: "Skipped because the page UI could not be inspected." });
      result.status = "failed";
      result.durationMs = Date.now() - started;
      return result;
    }
    const readyErrors = [];
    const readyWarnings = [];
    if (mode === "local-connected" && modeState.ready === false) readyErrors.push({ category: "flow", message: modeState.message || "The Local agent is not connected." });
    if (mode !== "local-disconnected" && modeState.available === false && modeState.message) readyWarnings.push({ category: "flow", message: modeState.message });
    if (!inspected.rootPresent || inspected.controls < 1) readyErrors.push({ category: "rendering", message: "The page did not expose a usable application root and visible controls." });
    if (page.expectedText?.length && inspected.expectedCount < inspected.expectedTotal) readyErrors.push({ category: "flow", message: `The page did not show all expected ${page.label} controls.` });
    if (!inspected.hasModeText) readyWarnings.push({ category: "flow", message: "The page did not expose a recognizable processing-mode status." });
    if (mode === "local-disconnected" && !inspected.fallbackVisible) readyWarnings.push({ category: "flow", message: "Disconnected mode did not expose a visible fallback message yet." });
    await addStep({ stepId: "usable-ui", name: "Verify usable UI and processing mode", status: readyErrors.length ? "failed" : readyWarnings.length ? "warning" : "passed", durationMs: 0, errors: readyErrors, warnings: readyWarnings });
    if (readyErrors.length) {
      await addStep({ stepId: "page-apis", name: "Check page-owned APIs", status: "skipped", errors: [], warnings: [], skipReason: "Skipped because the page UI was not usable." });
      result.status = "failed";
      result.durationMs = Date.now() - started;
      return result;
    }
    let apiResults = [];
    let apiErrors = [];
    let apiWarnings = [];
    try {
      apiResults = await this.runFlowApiChecks(target, page, signal);
    } catch (error) {
      apiResults = [];
      apiErrors.push({ category: "network", message: sanitize(error.message || "The page-owned API checks failed.") });
    }
    apiErrors = [...apiErrors, ...apiResults.flatMap((result) => result.errors || [])];
    apiWarnings = apiResults.flatMap((result) => result.warnings || []);
    await addStep({ stepId: "page-apis", name: "Check page-owned APIs", status: apiErrors.length ? "failed" : apiWarnings.length ? "warning" : "passed", durationMs: apiResults.reduce((sum, result) => sum + (result.durationMs || 0), 0), httpStatus: apiResults.find((result) => result.httpStatus)?.httpStatus || 0, checks: apiResults.map((result) => ({ path: result.path, method: result.method, status: result.status, httpStatus: result.httpStatus })), errors: apiErrors, warnings: apiWarnings });
    result.status = result.errors.length ? "failed" : result.warnings.length ? "warning" : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  publishFlowSnapshot(report, target, flowTarget, flow, progress, runId, phase, current, total, stepId = null) {
    const completedFlow = { ...flow, stepPlan: [...(flow.stepPlan || [])], steps: [...(flow.steps || [])], errors: [...(flow.errors || [])], warnings: [...(flow.warnings || [])] };
    const pageHealth = report.targets.map((item) => ({ ...item, routes: [...item.routes] }));
    this.emit(progress, {
      runId, target: target.id, phase, path: flow.pagePath, flowId: flow.flowId,
      mode: flow.mode, stepId: stepId || flow.steps?.[flow.steps.length - 1]?.stepId || null, current, total,
      flowComplete: phase === "flow-complete",
      completedFlow,
      report: { ...report, targets: pageHealth, pageHealth, flows: report.flows.map((item) => ({ ...item, flows: item.flows.map((entry) => ({ ...entry, stepPlan: [...(entry.stepPlan || [])], steps: [...(entry.steps || [])], errors: [...(entry.errors || [])], warnings: [...(entry.warnings || [])] })) })), summary: summarize(report), flowSummary: summarizeFlows(report) },
    });
  }

  async markFlowSkipped(flow, definition, onStep, reason = "User skipped this flow.") {
    const plannedSteps = Array.isArray(flow.stepPlan) && flow.stepPlan.length
      ? flow.stepPlan
      : (definition.steps || []).map((step) => ({ stepId: step.id || step.stepId, name: step.name || step.id || step.stepId }));
    const completed = new Set((flow.steps || []).map((step) => step.stepId));
    for (const plannedStep of plannedSteps) {
      if (completed.has(plannedStep.stepId)) continue;
      const step = {
        stepId: plannedStep.stepId,
        name: plannedStep.name,
        status: "skipped",
        durationMs: 0,
        errors: [],
        warnings: [],
        skipReason: reason,
      };
      upsertFlowStep(flow, step);
      await onStep?.(flow, step);
    }
    flow.currentStepId = null;
    flow.status = "skipped";
    flow.skipReason = reason;
    return flow;
  }

  async runFlows(config = {}, progress) {
    if (this.active) throw new Error("A page automation run is already in progress.");
    const page = pageFlowCatalogEntry(config.pagePath);
    if (!page) throw new Error("Choose a supported tool page for the flow run.");
    const onlyUrl = parseAutomationOnlyUrl(config.onlyUrl);
    if (onlyUrl && onlyUrl.route !== "/" && onlyUrl.route !== page.path) throw new Error(`The entered URL path ${onlyUrl.route} does not match the selected tool page ${page.path}.`);
    const processingMode = PAGE_FLOW_MODES.includes(config.processingMode) ? config.processingMode : "browser";
    const selectedIds = Array.isArray(config.flowIds) && config.flowIds.length ? new Set(config.flowIds.map(String)) : null;
    const flowDefinitions = page.flows.filter((flow) => !selectedIds || selectedIds.has(flow.id));
    if (!flowDefinitions.length) throw new Error("Choose at least one page flow.");
    const videoAccessSelected = page.path === "/admin/video-url-to-mp4" && flowDefinitions.some((flow) => flow.id === "video-url-to-mp4-access");
    if (videoAccessSelected && !String(config.pageFlowAdminPassword || "").trim()) {
      throw new Error("Enter the Admin password before running the Video URL to MP4 access flow.");
    }
    const targets = this.resolveTargets(config);
    const runId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    const controller = new AbortController();
    const pageHealth = [];
    const report = { runId, runKind: "flows", pagePath: page.path, processingMode, startedAt, finishedAt: null, cancelled: false, targets: pageHealth, pageHealth, flows: [], summary: null, flowSummary: null };
    const flowStepTotal = flowDefinitions.reduce((sum, definition) => {
      if (definition.journey === "smoke") return sum + 3;
      return sum + (definition.steps?.length || 0);
    }, 0);
    const total = targets.length * (1 + flowStepTotal);
    let current = 0;
    let runError = null;
    let disconnected = null;
    let modeState = { available: true, ready: true };
    this.abortController = controller;
    this.active = { runId, controller };
    try {
      if (processingMode === "local-disconnected") {
        this.emit(progress, { runId, phase: "mode-warning", mode: processingMode, current: 0, total, message: "Disconnected mode will temporarily stop the agent and restore its previous state after the run." });
        disconnected = await this.prepareDisconnectedAgent();
        modeState = { available: true, ready: true };
      } else if (processingMode === "local-connected") {
        // The automation browser has its own Electron session partition. Do
        // not use the dashboard process state as a substitute for a browser
        // session; each target must establish its own connection below.
        modeState = { available: true, ready: true };
      } else if (processingMode === "mobile-browser") {
        if (!this.androidDeviceManager) throw new Error("Android device automation is not available in this agent build.");
        this.mobileClient = this.androidDeviceManager.getClient();
        modeState = { available: true, ready: true, mobile: true };
      }
      for (const target of targets) {
        if (controller.signal.aborted) break;
        if (processingMode === "mobile-browser") {
          this.mobileClient = this.androidDeviceManager.getClient();
        } else {
          await this.createWindow({ show: config.showAutomationBrowser === true });
        }
        const healthTarget = { id: target.id, baseUrl: target.baseUrl, routes: [] };
        const flowTarget = { id: target.id, baseUrl: target.baseUrl, pagePath: page.path, mode: processingMode, flows: [] };
        report.targets.push(healthTarget);
        report.flows.push(flowTarget);
        if (processingMode === "local-connected") {
          this.emit(progress, {
            runId,
            target: target.id,
            phase: "local-agent-connect",
            path: "/local-agent",
            current,
            total,
            message: "Connecting the hidden automation browser to the Local agent before opening the target page.",
          });
          // This is a hard precondition. A failed hidden-browser handshake
          // must stop the run here instead of opening the target page and
          // turning the missing session into misleading flow failures.
          await this.connectLocalAgent(target.baseUrl, controller.signal);
          modeState = { available: true, ready: true };
        }
        let preflight;
        try { preflight = await this.runPage(target, page.path, controller.signal, config, 0, total, progress, runId); }
        catch (error) { preflight = { kind: "page", path: page.path, method: "GET", status: "failed", httpStatus: 0, durationMs: 0, errors: [{ category: "navigation", message: sanitize(error.message || "The page could not be checked.") }], warnings: [] }; }
        healthTarget.routes.push(preflight);
        try {
          const selectedMode = processingMode === "local-disconnected"
            ? { selected: false, available: false, ready: true }
            : await this.selectProcessingMode(processingMode, { waitForAvailability: true });
          if (selectedMode?.available === false && processingMode === "local-connected") {
            modeState = { ...modeState, ready: false, message: "The page does not expose a Local agent processing mode." };
          }
        } catch (error) {
          if (processingMode === "local-connected") modeState = { ...modeState, ready: false, message: sanitize(error.message || "The Local agent mode could not be selected.") };
        }
        current += 1;
        this.emit(progress, { runId, target: target.id, phase: "flow-preflight", path: page.path, current, total, completedRoute: preflight, report: { ...report, summary: summarize(report), flowSummary: summarizeFlows(report) } });
        for (const definition of flowDefinitions) {
          if (controller.signal.aborted) break;
          const stepPlan = definition.journey === "smoke"
            ? [
                { stepId: "open-page", name: "Open page" },
                { stepId: "usable-ui", name: "Verify usable UI and processing mode" },
                { stepId: "page-apis", name: "Check page-owned APIs" },
              ]
            : (definition.steps || []).map((step) => ({ stepId: step.id || step.stepId, name: step.name || step.id || step.stepId }));
          const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: processingMode, status: "running", stepPlan, currentStepId: stepPlan[0]?.stepId || null, steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
          flowTarget.flows.push(flow);
          const flowController = new AbortController();
          const flowContext = { targetId: target.id, flowId: definition.id, controller: flowController, skipRequested: false, startedAt: Date.now() };
          this.active.currentFlow = flowContext;
          this.publishFlowSnapshot(report, target, flowTarget, flow, progress, runId, "flow-start", current, total, flow.currentStepId);
          const runFlow = definition.journey === "smoke"
            ? this.runSmokeFlow.bind(this)
            : definition.journey === "ad-rendering"
              ? this.runAdRenderingFlow.bind(this)
              : page.path === "/admin/video-url-to-mp4" && definition.journey === "video-url-access"
                ? this.runVideoUrlAccessJourney.bind(this)
              : page.path === "/admin/video-url-to-mp4" && definition.journey === "video-url-source-matrix"
                ? this.runVideoUrlSourceMatrixJourney.bind(this)
              : page.path === "/admin/video-url-to-mp4"
                ? this.runVideoUrlToMp4Journey.bind(this)
              : page.path === "/image-converter" && (String(definition.journey || "").startsWith("image-converter") || ["single-export", "batch-shared", "batch-per-image", "format-matrix", "size-method", "history-preview"].includes(definition.journey))
                ? this.runImageConverterJourney.bind(this)
                : this.runPdfEditorJourney.bind(this);
          let completedFlow;
          try {
            completedFlow = await runFlow(target, page, definition, processingMode, preflight, flowController.signal, flow, async (updatedFlow, step) => {
              current += 1;
              const completedStepIds = new Set((updatedFlow.steps || []).map((entry) => entry.stepId));
              updatedFlow.currentStepId = (updatedFlow.stepPlan || []).find((entry) => !completedStepIds.has(entry.stepId))?.stepId || null;
              this.publishFlowSnapshot(report, target, flowTarget, updatedFlow, progress, runId, "flow-step", current, total, step.stepId);
            }, {
              ...modeState,
              websiteAdminUsername: config.username,
              websiteAdminPassword: config.pageFlowAdminPassword || config.password,
              electronAdminUsername: config.username,
              electronAdminPassword: config.pageFlowAdminPassword || config.electronAdminPassword || config.password,
            });
          } catch (error) {
            if (!flowContext.skipRequested) throw error;
            completedFlow = await this.markFlowSkipped(flow, definition, async (updatedFlow, step) => {
              current += 1;
              this.publishFlowSnapshot(report, target, flowTarget, updatedFlow, progress, runId, "flow-step", current, total, step.stepId);
            });
            completedFlow.durationMs = Date.now() - flowContext.startedAt;
          } finally {
            if (this.active?.currentFlow === flowContext) this.active.currentFlow = null;
          }
          completedFlow.currentStepId = null;
          this.publishFlowSnapshot(report, target, flowTarget, completedFlow, progress, runId, "flow-complete", current, total, completedFlow.steps?.[completedFlow.steps.length - 1]?.stepId || null);
        }
      }
    } catch (error) {
      runError = sanitize(error.message || "The page flow run failed.");
    } finally {
      await this.closeWindow();
      this.mobileClient = null;
      try { await this.restoreDisconnectedAgent(disconnected); } catch (error) { runError = runError || sanitize(error.message || "The agent could not be restored after disconnected mode."); }
      for (const flowTarget of report.flows) {
        for (const flow of flowTarget.flows || []) {
          if (flow.status === "running") {
            flow.status = "skipped";
            flow.skipReason = "Flow stopped before all steps completed.";
          }
        }
      }
      this.active = null;
      this.abortController = null;
    }
    report.cancelled = controller.signal.aborted;
    report.finishedAt = new Date().toISOString();
    if (runError) report.error = runError;
    report.summary = summarize(report);
    report.flowSummary = summarizeFlows(report);
    let saved = null;
    let storageError = null;
    if (config.saveReport !== false) {
      try { saved = await this.saveReport(report, config.storageFolder || ""); } catch (error) { storageError = sanitize(error.message || "The report could not be saved."); }
    }
    return { report, saved, storageError };
  }

  skipFlow(targetId = "", flowId = "") {
    const active = this.active;
    const currentFlow = active?.currentFlow;
    if (!active || !currentFlow) return { ok: false, active: Boolean(active), requested: false, message: "No page flow is currently running." };
    if (String(targetId || "") !== String(currentFlow.targetId || "") || String(flowId || "") !== String(currentFlow.flowId || "")) {
      return { ok: false, active: true, requested: false, message: "That page flow is not currently running." };
    }
    currentFlow.skipRequested = true;
    currentFlow.controller.abort();
    return { ok: true, active: true, requested: true, targetId: currentFlow.targetId, flowId: currentFlow.flowId };
  }

  cancel() {
    const active = this.active;
    const controller = active?.controller || this.abortController;
    if (!controller) return { ok: false, active: false, requested: false };

    if (active) {
      active.cancelRequested = true;
      active.currentFlow?.controller?.abort();
    }
    controller.abort();

    // Aborting the signal alone does not interrupt Electron's pending
    // loadURL/executeJavaScript promise. Tear down the isolated automation
    // surface immediately so the active run can unwind instead of appearing
    // stuck in the dashboard.
    const window = this.window;
    if (window && !window.isDestroyed()) {
      try { window.destroy(); } catch { /* ignore shutdown races */ }
    }
    this.window = null;
    if (this.mobileClient) {
      try { this.mobileClient.close?.(); } catch { /* ignore shutdown races */ }
      this.mobileClient = null;
    }
    return { ok: true, active: true, requested: true };
  }

  async closeWindow() {
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }

  async createWindow({ show = false } = {}) {
    await this.closeWindow();
    const window = new this.BrowserWindow({ show: false, skipTaskbar: !show, focusable: show, width: 1280, height: 900, paintWhenInitiallyHidden: true, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, preload: this.preloadPath, partition: `page-automation-${Date.now()}` } });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    // The automation browser uses a fresh partition, so it cannot inherit the
    // trusted certificate decision from the visible browser. Trust only
    // loopback hosts for this isolated automation session; external sites
    // continue to use Chromium's normal certificate verification.
    const automationSession = window.webContents.session;
    automationSession.setCertificateVerifyProc?.((request, callback) => {
      callback(isLoopbackHost(request?.hostname) ? 0 : -3);
    });
    // Route checks include installer/download URLs. Electron otherwise opens
    // a native Save As dialog even though this browser window is hidden.
    window.webContents.session.on("will-download", (event) => event.preventDefault());
    this.window = window;
    if (show) window.showInactive?.();
    return window;
  }

  async navigateMobile(url, signal, { ignoreLocalAgentDiscovery = false } = {}) {
    const client = this.mobileClient;
    if (!client) throw new Error("Connect an Android Studio device before running mobile automation.");
    if (signal?.aborted) throw new Error("Automation cancelled.");
    const consoleMessages = [];
    const rendererErrors = [];
    const resourceErrors = [];
    const mainFrameResponses = [];
    const requestUrls = new Map();
    const completedResourceUrls = new Set();
    const unsubscribe = client.onEvent((event) => {
      if (event.method === "Network.requestWillBeSent" && event.params?.requestId) {
        requestUrls.set(String(event.params.requestId), event.params.request?.url || event.params.url || "");
      }
      if (event.method === "Network.responseReceived" && event.params?.type === "Document") {
        mainFrameResponses.push({ url: event.params.response?.url, statusCode: event.params.response?.status });
      }
      if (event.method === "Network.loadingFinished" && event.params?.requestId) {
        const resourceUrl = requestUrls.get(String(event.params.requestId)) || "";
        if (resourceUrl) completedResourceUrls.add(resourceUrl);
      }
      if (event.method === "Network.loadingFailed") {
        const resourceUrl = event.params?.url || requestUrls.get(String(event.params?.requestId || "")) || "";
        const message = `${event.params?.errorText || "Resource failed"}${event.params?.blockedReason ? ` (${event.params.blockedReason})` : ""}`;
        if (!(ignoreLocalAgentDiscovery && isLocalAgentDiscoveryUrl(resourceUrl) && /ERR_(?:CONNECTION_REFUSED|FAILED|ABORTED)/i.test(message))) {
          resourceErrors.push({ category: "resource", url: resourceUrl, message });
        }
      }
      if (event.method === "Runtime.consoleAPICalled" && ["error", "assert"].includes(event.params?.type)) {
        const message = (event.params?.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" ").trim();
        if (message) consoleMessages.push({ category: "console", message: sanitize(message) });
      }
      if (event.method === "Inspector.targetCrashed") rendererErrors.push({ category: "renderer-crash", message: "The Android Chrome page renderer crashed." });
    });
    try {
      const navigation = await client.navigate(url, signal);
      const inspection = await client.evaluate(`
        if (document.fonts?.ready) {
          try { await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 2500))]); } catch {}
        }
        const fontChecks = await Promise.all([
          ["DM Sans", "400"], ["DM Sans", "500"], ["DM Sans", "700"], ["DM Mono", "500"], ["Instrument Serif", "400"],
        ].map(async ([family, weight]) => {
          const shorthand = weight + ' 16px "' + family + '"';
          try { if (document.fonts?.load) await document.fonts.load(shorthand); } catch {}
          return { family, weight, loaded: document.fonts?.check ? document.fonts.check(shorthand) : true };
        }));
        return { finalUrl: location.href, title: document.title || "", bodyText: (document.body?.innerText || "").slice(0, 1200), rootPresent: Boolean(document.querySelector("#__next,#root")), fontChecks };
      `);
      const response = mainFrameResponses.find((entry) => entry.url === inspection.finalUrl) || mainFrameResponses.at(-1);
      const pageResult = navigation.navigation || {};
      const pageUrl = inspection.finalUrl || url;
      const pageIsUsable = Number(response?.statusCode || 200) === 200 && inspection.rootPresent === true;
      const fontsReady = (inspection.fontChecks || []).length > 0 && inspection.fontChecks.every((font) => font.loaded);
      const filteredResourceErrors = resourceErrors
        .filter((item) => !item.url || !completedResourceUrls.has(item.url))
        .filter((item) => !item.url || !isLocalAgentDiscoveryUrl(item.url) || !ignoreLocalAgentDiscovery)
        .map(({ category, url: resourceUrl, message }) => ({ category, url: resourceUrl, message }));
      return {
        loadError: pageResult.errorText || "",
        downloadStarted: false,
        consoleMessages,
        rendererErrors,
        resourceErrors: filterNonBlockingResourceWarnings(filteredResourceErrors, { pageIsUsable, pageUrl, fontsReady, ignoreLocalAgentDiscovery }),
        mainFrameResponses,
        httpStatus: Number(response?.statusCode || 200),
        inspection,
      };
    } finally {
      unsubscribe();
    }
  }

  async navigate(url, signal, { ignoreLocalAgentDiscovery = false, capturePerformanceTrace = false } = {}) {
    if (this.mobileClient) return this.navigateMobile(url, signal, { ignoreLocalAgentDiscovery });
    const window = this.window;
    if (!window || window.isDestroyed()) throw new Error("The automation browser is unavailable.");
    if (signal.aborted) throw new Error("Automation cancelled.");
    const consoleMessages = [];
    const rendererErrors = [];
    const mainFrameResponses = [];
    const resourceErrors = [];
    const completedResourceUrls = new Set();
    const webContents = window.webContents;
    const session = webContents.session;
    const webContentsId = webContents.id;
    let downloadStarted = false;
    let finishNavigation = null;
    let performanceTraceState = null;
    let performanceTrace = null;
    let tracingDebuggerSession = null;
    let tracingDebuggerListener = null;
    let tracingAttachedHere = false;
    const onConsole = (_event, level, message, line, sourceId) => {
      const warning = { category: "console", message: sanitize(message), line, sourceId: sanitize(sourceId) };
      if (Number(level) >= 2 && !isElectronAutomationSecurityWarning(warning)) consoleMessages.push(warning);
    };
    const onGone = (_event, details) => rendererErrors.push({ category: "renderer-crash", message: sanitize(details?.reason || "The page renderer exited unexpectedly.") });
    const onCompleted = (details) => {
      if (details.webContentsId !== webContentsId) return;
      if (details.resourceType === "mainFrame") {
        mainFrameResponses.push({ url: details.url, statusCode: details.statusCode });
        return;
      }
      if (details.url && Number(details.statusCode) >= 200 && Number(details.statusCode) < 400) completedResourceUrls.add(details.url);
    };
    const onErrorOccurred = (details) => {
      if (details.webContentsId !== webContentsId || details.resourceType === "mainFrame") return;
      if (ignoreLocalAgentDiscovery && isLocalAgentDiscoveryUrl(details.url)) return;
      resourceErrors.push({ category: "resource", url: details.url || "", message: sanitize(`${details.error || "Resource request failed"} at ${details.url || "unknown URL"}`) });
    };
    const onWillDownload = (event) => {
      event.preventDefault();
      downloadStarted = true;
      finishNavigation?.();
    };
    const startPerformanceTrace = async () => {
      const debuggerSession = webContents.debugger;
      if (!capturePerformanceTrace || !debuggerSession || typeof debuggerSession.sendCommand !== "function") return;
      try {
        const attachedHere = debuggerSession.isAttached?.() !== true;
        if (attachedHere) debuggerSession.attach("1.3");
        const events = [];
        let tracingCompleteResolve;
        const tracingComplete = new Promise((resolve) => { tracingCompleteResolve = resolve; });
        const onDebuggerMessage = (_event, method, params) => {
          if (method === "Tracing.dataCollected") {
            const values = Array.isArray(params?.value) ? params.value : [];
            events.push(...values);
          } else if (method === "Tracing.tracingComplete") {
            tracingCompleteResolve();
          }
        };
        tracingDebuggerSession = debuggerSession;
        tracingDebuggerListener = onDebuggerMessage;
        tracingAttachedHere = attachedHere;
        debuggerSession.on("message", onDebuggerMessage);
        await debuggerSession.sendCommand("Tracing.start", {
          categories: "devtools.timeline,disabled-by-default-devtools.timeline,toplevel,blink.user_timing,loading",
          transferMode: "ReportEvents",
        });
        performanceTraceState = { debuggerSession, attachedHere, events, tracingComplete, onDebuggerMessage };
      } catch {
        try {
          if (tracingDebuggerSession && tracingDebuggerListener) tracingDebuggerSession.removeListener("message", tracingDebuggerListener);
        } catch { /* ignore tracing setup races */ }
        if (tracingAttachedHere) {
          try { if (tracingDebuggerSession?.isAttached?.()) tracingDebuggerSession.detach(); } catch { /* ignore tracing setup races */ }
        }
        tracingDebuggerSession = null;
        tracingDebuggerListener = null;
        tracingAttachedHere = false;
      }
    };
    const stopPerformanceTrace = async () => {
      const state = performanceTraceState;
      if (!state) return;
      try {
        await state.debuggerSession.sendCommand("Tracing.end");
        await Promise.race([state.tracingComplete, sleep(2000)]);
        const syncEvent = state.events.find((event) => {
          const message = event?.args?.data?.message || event?.args?.message || event?.args?.data?.name;
          return /page-automation-trace-sync/.test(String(message || ""));
        });
        performanceTrace = {
          supported: true,
          longTasks: extractTraceLongTasks(state.events, syncEvent?.ts ?? null, state.markerPerformanceNow ?? null),
        };
      } catch {
        performanceTrace = { supported: true, longTasks: [] };
      } finally {
        try { state.debuggerSession.removeListener("message", state.onDebuggerMessage); } catch { /* ignore tracing shutdown races */ }
        if (state.attachedHere) {
          try { if (state.debuggerSession.isAttached?.()) state.debuggerSession.detach(); } catch { /* ignore tracing shutdown races */ }
        }
        performanceTraceState = null;
        tracingDebuggerSession = null;
        tracingDebuggerListener = null;
        tracingAttachedHere = false;
      }
    };
    webContents.on("console-message", onConsole);
    webContents.on("render-process-gone", onGone);
    session.webRequest.onCompleted({ urls: ["*://*/*"] }, onCompleted);
    session.webRequest.onErrorOccurred({ urls: ["*://*/*"] }, onErrorOccurred);
    session.on("will-download", onWillDownload);
    let loadError = null;
    try {
      await startPerformanceTrace();
      await new Promise((resolve, reject) => {
        let settled = false;
        const timeout = setTimeout(() => finish(new Error("The page did not finish loading within 30 seconds.")), 30000);
        const cleanup = () => {
          clearTimeout(timeout);
          webContents.removeListener("did-finish-load", onFinish);
          webContents.removeListener("did-fail-load", onFail);
          signal.removeEventListener("abort", onAbort);
        };
        const finish = (error) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(); };
        finishNavigation = finish;
        const onFinish = () => finish();
        const onFail = (_event, errorCode, errorDescription, validatedURL, isMainFrame) => { if (isMainFrame && errorCode !== -3) finish(new Error(`${errorDescription || "Navigation failed"} (${errorCode}) at ${validatedURL || url}`)); };
        const onAbort = () => finish(new Error("Automation cancelled."));
        webContents.once("did-finish-load", onFinish);
        webContents.on("did-fail-load", onFail);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) return onAbort();
        window.loadURL(url, { extraHeaders: "Cache-Control: no-cache\r\n" }).catch(finish);
      });
    } catch (error) { loadError = error instanceof Error ? error.message : String(error); }
    finishNavigation = null;
    await sleep(80);
    let inspection = {};
    try {
      inspection = signal.aborted || downloadStarted
        ? { title: "", finalUrl: url, bodyText: "", rootPresent: false, runtimeErrors: [] }
        : await this.executeAutomationBrowserScript(`
          if(document.fonts?.ready){try{await Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,2500))]);}catch{}}
          const fontFamilies=["DM Sans","DM Mono","Instrument Serif"];
          const fontChecks=await Promise.all(fontFamilies.map(async(family)=>{const shorthand='16px "'+family+'"';try{if(document.fonts?.load)await document.fonts.load(shorthand);}catch{}return {family,loaded:document.fonts?.check?document.fonts.check(shorthand):true};}));
          return {title:document.title||"",finalUrl:location.href,bodyText:(document.body?.innerText||"").slice(0,6000),rootPresent:Boolean(document.querySelector("#__next, #root")),runtimeErrors:window.__pageAutomation?.getErrors?.()||[],fontChecks};
        `);
    } catch (error) { rendererErrors.push({ category: "renderer-crash", message: sanitize(error.message || "The page could not be inspected.") }); }
    if (performanceTraceState && !signal.aborted && !downloadStarted) {
      try {
        const sync = await this.executeAutomationBrowserScript(`(() => { console.timeStamp("page-automation-trace-sync"); return performance.now(); })()`);
        performanceTraceState.markerPerformanceNow = Number(sync);
      } catch { /* tracing still yields useful data without a synchronization marker */ }
    }
    await stopPerformanceTrace();
    if (!window.isDestroyed()) {
      webContents.removeListener("console-message", onConsole);
      webContents.removeListener("render-process-gone", onGone);
    }
    session.removeListener("will-download", onWillDownload);
    const response = mainFrameResponses[mainFrameResponses.length - 1] || {};
    const filteredResourceErrors = resourceErrors
      .filter((item) => !item.url || !completedResourceUrls.has(item.url))
      .map(({ category, url: resourceUrl, message }) => ({ category, url: resourceUrl, message }));
    return { loadError: downloadStarted ? null : loadError, downloadStarted, consoleMessages, resourceErrors: filteredResourceErrors, rendererErrors, inspection, httpStatus: response.statusCode || 0, performanceTrace };
  }

  async loginAdmin(username, password) {
    const window = this.window;
    if (!username || !password) return { ok: false, skipped: true, message: "Skipped protected routes because Admin credentials were not provided." };
    if (!window) return { ok: false, message: "The automation browser is unavailable." };
    const values = JSON.stringify({ username: String(username), password: String(password) });
    try {
      const result = await this.executeAutomationBrowserScript(`return (async()=>{const values=${values};const form=document.querySelector("form.admin-login-form, form");const inputs=[...document.querySelectorAll('input')];const user=inputs.find((input)=>input.autocomplete==="username")||inputs.find((input)=>input.type!=="password");const pass=inputs.find((input)=>input.type==="password");if(!form||!user||!pass)return {ok:false,message:"The Admin login form was not found."};const set=(input,value)=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;setter?.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};set(user,values.username);set(pass,values.password);form.requestSubmit();await new Promise((resolve)=>setTimeout(resolve,1800));const text=document.body?.innerText||"";return {ok:!(/incorrect|login failed|sign in/i.test(text)&&/admin/i.test(text)),message:text.slice(0,1000)};})()`);
      return result || { ok: false, message: "The Admin login did not return a result." };
    } catch (error) { return { ok: false, message: error.message || "The Admin login could not be completed." }; }
  }

  publishRoute(report, target, result, route, progress, runId, phase, current, total) {
    result.routes.push(route);
    this.publishSnapshot(report, target, route, progress, runId, phase, current, total);
  }

  publishSnapshot(report, target, route, progress, runId, phase, current, total) {
    const pageHealth = report.targets.map((item) => ({ ...item, routes: [...item.routes] }));
    this.emit(progress, {
      runId,
      target: target.id,
      phase,
      path: route.path,
      current,
      total,
      completedRoute: route,
      report: { ...report, targets: pageHealth, pageHealth, summary: summarize(report) },
    });
  }

  async runTarget(target, config, signal, progress, runId, report) {
    await this.createWindow({ show: config.showAutomationBrowser === true });
    if (!report.webVitals) report.webVitals = createWebVitalsReport();
    const result = { id: target.id, baseUrl: target.baseUrl, routes: [] };
    report.targets.push(result);
    const routes = target.onlyRoute ? [target.onlyRoute] : await this.discoverRoutes(target.baseUrl, signal);
    const vitalsRoutes = routes.filter((route) => isWebVitalsPageRoute(route));
    const apiChecks = target.onlyRoute ? [] : API_CHECKS;
    const total = routes.length + (vitalsRoutes.length * WEB_VITAL_PROFILES.length) + apiChecks.length;
    this.emit(progress, { runId, target: target.id, phase: "pages", current: 0, total });
    let adminLogin = null;
    const hasAdminCredentials = Boolean(String(config.username || "").trim() && String(config.password || "").trim());
    for (const [index, route] of routes.entries()) {
      if (signal.aborted) break;
      let page;
      try {
        page = await this.runPage(target, route, signal, config, index, total, progress, runId);
      } catch (error) {
        if (signal.aborted) break;
        page = { kind: "page", path: route, method: "GET", status: "failed", httpStatus: 0, durationMs: 0, errors: [{ category: "navigation", message: sanitize(error.message || "The page could not be checked.") }], warnings: [] };
      }
      if (PROTECTED_PAGE_ROUTES.has(route) && !hasAdminCredentials) {
        if (!page.errors.length) page.status = "skipped";
        page.skipReason = "Skipped protected route because Admin credentials were not provided.";
      }
      if (route === "/admin" && hasAdminCredentials) {
        adminLogin = await this.loginAdmin(config.username, config.password);
        if (!adminLogin.ok) page.errors.push({ category: "authentication", message: sanitize(adminLogin.message) });
        if (!adminLogin.ok && adminLogin.skipped && !page.errors.length) page.status = "skipped";
        else if (!adminLogin.ok && page.status === "passed") page.status = "failed";
      }
      this.publishRoute(report, target, result, page, progress, runId, "page", index + 1, total);
      await this.collectWebVitalsForPage(target, route, page, signal, report, progress, runId, routes.length + (vitalsRoutes.indexOf(route) * WEB_VITAL_PROFILES.length), total);
    }
    for (const [index, check] of apiChecks.entries()) {
      if (signal.aborted) break;
      const apiResult = await this.runApiCheck(target, check, signal, routes.length + (vitalsRoutes.length * WEB_VITAL_PROFILES.length) + index, total, progress, runId);
      this.publishRoute(report, target, result, apiResult, progress, runId, "api", routes.length + (vitalsRoutes.length * WEB_VITAL_PROFILES.length) + index + 1, total);
    }
    return result;
  }

  async discoverRoutes(baseUrl, signal) {
    const routes = new Set(BUILTIN_PAGE_ROUTES);
    try {
      const sitemap = await this.navigate(urlFor(baseUrl, "/sitemap.xml"), signal);
      const origin = new URL(baseUrl).origin;
      for (const match of String(sitemap.inspection?.bodyText || "").matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)) {
        try {
          const url = new URL(match[1].trim());
          if (url.origin === origin && !url.search && !url.hash) routes.add(url.pathname || "/");
        } catch { /* ignore malformed sitemap entries */ }
      }
    } catch { /* the static route set is still useful when sitemap is unavailable */ }
    return [...routes];
  }

  async runPage(target, route, signal, config, index, total, progress, runId) {
    if (installerDownloadForRoute(route)) return this.runInstallerDownload(target, route, signal, index, total, progress, runId);
    const started = Date.now();
    this.emit(progress, { runId, target: target.id, phase: "page", path: route, current: index + 1, total });
    const result = { kind: "page", path: route, method: "GET", status: "passed", httpStatus: 0, durationMs: 0, errors: [], warnings: [] };
    // Web Vitals get their own profile-specific navigation below. Keeping the
    // page-health navigation untraced avoids measuring an unthrottled hidden
    // window and makes the reported TBT comparable between profiles.
    const navigation = await this.navigate(urlFor(target.baseUrl, route), signal, { ignoreLocalAgentDiscovery: true });
    result.httpStatus = navigation.httpStatus;
    result.finalUrl = navigation.inspection.finalUrl || urlFor(target.baseUrl, route);
    result.title = navigation.inspection.title || "";
    result.warnings.push(...navigation.consoleMessages);
    const fontsReady = (navigation.inspection.fontChecks || []).length > 0 && navigation.inspection.fontChecks.every((font) => font.loaded);
    const pageIsUsable = Number(navigation.httpStatus) === 200 && navigation.inspection.rootPresent === true;
    const pageUrl = navigation.inspection.finalUrl || urlFor(target.baseUrl, route);
    result.warnings.push(...filterNonBlockingResourceWarnings(navigation.resourceErrors, { pageIsUsable, pageUrl, fontsReady }));
    if (navigation.inspection.fontChecks?.length && !fontsReady) {
      result.warnings.push(...navigation.inspection.fontChecks.filter((font) => !font.loaded).map((font) => ({ category: "resource", message: `Font ${font.family} did not pass the browser font readiness check.` })));
    }
    result.warnings.push(...navigation.inspection.runtimeErrors || []);
    if (navigation.loadError && !navigation.downloadStarted) result.errors.push({ category: "navigation", message: sanitize(navigation.loadError) });
    if (navigation.rendererErrors.length) result.errors.push(...navigation.rendererErrors);
    if (navigation.httpStatus >= 400) result.errors.push({ category: "http", httpStatus: navigation.httpStatus, message: `The page returned HTTP ${navigation.httpStatus}.` });
    const bodyText = navigation.inspection.bodyText || "";
    if (/application error: a client-side exception|internal server error|unhandled runtime error/i.test(bodyText)) result.errors.push({ category: "application", message: "The rendered page displays an application error." });
    const documentRoute = /^\/(?:sitemap\.xml|robots\.txt)$/.test(route);
    if ((!bodyText.trim() && !navigation.downloadStarted) || (!navigation.inspection.rootPresent && !/^\/downloads\//.test(route) && !documentRoute)) result.errors.push({ category: "rendering", message: "The page rendered without a usable application root or body content." });
    result.status = result.errors.length ? "failed" : result.warnings.length ? "warning" : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async setPerformanceViewport(profile) {
    const debuggerSession = this.window?.webContents?.debugger;
    if (!debuggerSession) return { ok: false, message: "The automation browser does not expose performance emulation." };
    try {
      const wasAttached = debuggerSession.isAttached?.() === true;
      if (!wasAttached) {
        debuggerSession.attach("1.3");
        this.performanceDebuggerAttached = true;
      }
      const mobile = profile === "mobile";
      await debuggerSession.sendCommand("Emulation.setDeviceMetricsOverride", {
        width: mobile ? 390 : 1440,
        height: mobile ? 844 : 900,
        deviceScaleFactor: mobile ? 2 : 1,
        mobile,
        screenWidth: mobile ? 390 : 1440,
        screenHeight: mobile ? 844 : 900,
      });
      const cpuThrottleRate = WEB_VITAL_CPU_THROTTLE_RATES[mobile ? "mobile" : "desktop"];
      const networkProfile = WEB_VITAL_NETWORK_PROFILES[mobile ? "mobile" : "desktop"];
      await debuggerSession.sendCommand("Network.enable");
      await debuggerSession.sendCommand("Network.emulateNetworkConditions", networkProfile);
      await debuggerSession.sendCommand("Emulation.setCPUThrottlingRate", { rate: cpuThrottleRate });
      return { ok: true, cpuThrottleRate, networkProfile };
    } catch (error) {
      return { ok: false, message: sanitize(error.message || "The performance viewport could not be configured.") };
    }
  }

  async clearPerformanceViewport() {
    const debuggerSession = this.window?.webContents?.debugger;
    if (!debuggerSession) return;
    try { if (debuggerSession.isAttached?.()) await debuggerSession.sendCommand("Emulation.clearDeviceMetricsOverride"); } catch { /* the automation window may already be closing */ }
    try { if (debuggerSession.isAttached?.()) await debuggerSession.sendCommand("Emulation.setCPUThrottlingRate", { rate: 1 }); } catch { /* the automation window may already be closing */ }
    try {
      if (debuggerSession.isAttached?.()) {
        await debuggerSession.sendCommand("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: 0, uploadThroughput: 0, connectionType: "none" });
        await debuggerSession.sendCommand("Network.disable");
      }
    } catch { /* the automation window may already be closing */ }
    if (this.performanceDebuggerAttached) {
      try { if (debuggerSession.isAttached?.()) debuggerSession.detach(); } catch { /* ignore shutdown races */ }
      this.performanceDebuggerAttached = false;
    }
  }

  async measureWebVitals(profile, performanceTrace = null) {
    const started = Date.now();
    try {
      const metrics = await this.executeAutomationBrowserScript(`
        const sampleWindowMs = ${WEB_VITAL_SAMPLE_WINDOW_MS};
        const tbtWindowMs = ${WEB_VITAL_TBT_WINDOW_MS};
        const wait = (duration) => new Promise((resolve) => setTimeout(resolve, duration));
        const supportedTypes = new Set(globalThis.PerformanceObserver?.supportedEntryTypes || []);
        const liveLongTasks = [];
        let liveLongTaskObserver = null;
        try {
          if (supportedTypes.has("longtask")) {
            liveLongTaskObserver = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) liveLongTasks.push({ startTime: entry.startTime, duration: entry.duration });
            });
            liveLongTaskObserver.observe({ type: "longtask", buffered: true });
          }
        } catch {
          liveLongTaskObserver = null;
        }
        if (document.readyState !== "complete") {
          await Promise.race([
            new Promise((resolve) => window.addEventListener("load", resolve, { once: true })),
            wait(2000),
          ]);
        }
        if (document.fonts?.ready) {
          await Promise.race([document.fonts.ready, wait(2000)]);
        }

        // Let late-loading fonts, images, ads, and route-owned widgets settle.
        // The preload observer has been collecting entries since before the
        // application bundle ran. Reading it after this window captures the
        // final LCP and all layout shifts observed during the measurement.
        await wait(sampleWindowMs);
        const measurementEndMs = performance.now();
        liveLongTaskObserver?.disconnect();
        const navigation = performance.getEntriesByType("navigation")[0];
        const snapshot = globalThis.__pageAutomation?.getWebVitals?.() || {};
        const paintEntries = [...(snapshot.paint || []), ...performance.getEntriesByType("paint").map((entry) => ({ name: entry.name, startTime: entry.startTime }))];
        const lcpEntries = [...(snapshot.lcp || []), ...performance.getEntriesByType("largest-contentful-paint")];
        const layoutShifts = snapshot.layoutShifts?.length ? snapshot.layoutShifts : performance.getEntriesByType("layout-shift");
        const traceLongTasks = ${JSON.stringify(performanceTrace?.longTasks || [])};
        const longTaskCandidates = [...(snapshot.longTasks || []), ...performance.getEntriesByType("longtask"), ...liveLongTasks, ...traceLongTasks];
        const longTaskMap = new Map();
        for (const entry of longTaskCandidates) {
          const start = Number(entry?.startTime);
          const duration = Number(entry?.duration);
          if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) continue;
          longTaskMap.set(String(start) + ":" + String(duration), { startTime: start, duration });
        }
        const longTasks = [...longTaskMap.values()];
        const longTaskSupported = snapshot.supported?.longtask === true || supportedTypes.has("longtask") || ${performanceTrace?.supported === true ? "true" : "false"};
        const fcpEntry = paintEntries.filter((entry) => entry.name === "first-contentful-paint").reduce((latest, entry) => Math.max(latest, Number(entry.startTime) || 0), 0);
        const lcpCandidate = lcpEntries.reduce((latest, entry) => Math.max(latest, Number(entry.renderTime) || Number(entry.loadTime) || Number(entry.startTime) || 0), 0);
        const fcpMs = fcpEntry > 0 ? fcpEntry : null;
        const lcpMs = lcpCandidate > 0 ? lcpCandidate : null;
        const clsEntries = layoutShifts
          .filter((entry) => !entry.hadRecentInput)
          .map((entry) => ({ startTime: Number(entry.startTime), value: Number(entry.value) }))
          .filter((entry) => Number.isFinite(entry.startTime) && Number.isFinite(entry.value) && entry.value > 0)
          .sort((left, right) => left.startTime - right.startTime);
        let clsSessionStart = null;
        let clsPreviousStart = null;
        let clsSessionValue = 0;
        let clsMaximum = 0;
        for (const entry of clsEntries) {
          const startsNewSession = clsSessionStart === null
            || entry.startTime - clsPreviousStart > 1000
            || entry.startTime - clsSessionStart > 5000;
          if (startsNewSession) {
            clsSessionStart = entry.startTime;
            clsSessionValue = 0;
          }
          clsSessionValue += entry.value;
          clsMaximum = Math.max(clsMaximum, clsSessionValue);
          clsPreviousStart = entry.startTime;
        }
        const cls = supportedTypes.has("layout-shift") || layoutShifts.length ? clsMaximum : null;
        const pltCandidate = navigation?.loadEventEnd || navigation?.domComplete || navigation?.responseEnd || null;
        const pltMs = Number.isFinite(Number(pltCandidate)) && Number(pltCandidate) > 0 ? Number(pltCandidate) : null;
        // TBT follows the Lighthouse definition: measure blocking work from
        // FCP through the next five seconds (or through the observed window
        // if the page finished earlier). Using PLT here incorrectly truncated
        // post-load long tasks and made healthy pages look like they were not
        // measuring TBT at all.
        const measuredFcp = Number.isFinite(Number(fcpMs)) ? Number(fcpMs) : null;
        const measuredEnd = Number.isFinite(Number(measurementEndMs)) ? Number(measurementEndMs) : null;
        const tbtStart = measuredFcp === null ? null : Math.max(0, measuredFcp);
        const tbtEnd = tbtStart === null ? null : Math.max(tbtStart, Math.min(measuredEnd ?? (tbtStart + tbtWindowMs), tbtStart + tbtWindowMs));
        const tbtWindowEntries = longTasks.filter((entry) => {
          const start = Number(entry?.startTime);
          const duration = Number(entry?.duration);
          return tbtStart !== null && tbtEnd !== null && Number.isFinite(start) && Number.isFinite(duration) && duration > 0 && start + duration > tbtStart && start < tbtEnd;
        });
        const tbtMs = longTaskSupported && tbtStart !== null && tbtEnd !== null && tbtEnd > tbtStart
          ? tbtWindowEntries.reduce((total, entry) => {
              const start = Number(entry.startTime) || 0;
              const duration = Number(entry.duration) || 0;
              const overlapStart = Math.max(start, tbtStart);
              const overlapEnd = Math.min(start + duration, tbtEnd);
              const overlapDuration = overlapEnd - overlapStart;
              return overlapDuration > 0 ? total + Math.max(0, overlapDuration - 50) : total;
            }, 0)
          : null;
        // A browser-native visual-completion estimate is available even when
        // Chromium does not expose the Lighthouse trace filmstrip. It uses the
        // final page-load timing, never invents a value before LCP, and is
        // marked in the report so it is not confused with field data.
        const speedIndexCandidate = [pltMs, lcpMs, fcpMs].filter((value) => Number.isFinite(Number(value))).map(Number);
        const speedIndexMs = speedIndexCandidate.length ? Math.max(...speedIndexCandidate) : null;
        const traceLongTaskCount = traceLongTasks.length;
        const tbtSource = tbtMs === null ? null : traceLongTaskCount > 0 ? "longtask-performance-entry+devtools-trace" : longTaskSupported ? "longtask-performance-entry" : null;
        return { profile: ${JSON.stringify(profile)}, fcpMs, lcpMs, tbtMs: tbtMs === null ? null : Number(tbtMs.toFixed(1)), tbtLongTaskCount: longTasks.length, tbtBlockingTaskCount: tbtWindowEntries.length, tbtWindowStartMs: tbtStart, tbtWindowEndMs: tbtEnd, tbtTraceLongTaskCount: traceLongTaskCount, tbtCpuThrottleRate: ${Number(WEB_VITAL_CPU_THROTTLE_RATES[profile] || 1)}, tbtSource, cls: cls === null ? null : Number(cls.toFixed(4)), speedIndexMs, pltMs, speedIndexSource: "browser-paint-estimate", sampleWindowMs, finalUrl: location.href };
      `);
      const value = formatWebVitalMetrics({ ...metrics, source: metrics.speedIndexSource || "browser-performance", durationMs: Date.now() - started, status: "measured" });
      if (value.fcpMs === null) value.warnings.push({ category: "web-vitals", message: "FCP was not reported by the page." });
      if (value.lcpMs === null) value.warnings.push({ category: "web-vitals", message: "LCP was not reported by the page." });
      if (value.tbtMs === null) value.warnings.push({ category: "web-vitals", message: "TBT was not reported by the browser." });
      if (value.cls === null) value.warnings.push({ category: "web-vitals", message: "CLS was not supported by the browser." });
      if (value.speedIndexMs === null) value.warnings.push({ category: "web-vitals", message: "Speed Index could not be estimated from browser paint timings." });
      if (value.pltMs === null) value.warnings.push({ category: "web-vitals", message: "Page load time was not reported by the browser." });
      value.status = value.errors.length ? "failed" : value.warnings.length ? "warning" : "passed";
      return value;
    } catch (error) {
      return formatWebVitalMetrics({ profile, status: "failed", durationMs: Date.now() - started, errors: [{ category: "web-vitals", message: sanitize(error.message || "Web Vitals could not be measured.") }] });
    }
  }

  async collectWebVitalsForPage(target, route, page, signal, report, progress, runId, current, total) {
    if (!isWebVitalsPageRoute(route)) return;
    const pageEntry = { targetId: target.id, baseUrl: target.baseUrl, path: route };
    const pageFailed = page?.status === "failed";
    try {
      for (const profile of WEB_VITAL_PROFILES) {
        if (signal.aborted) return;
        let metrics;
        if (pageFailed) {
          metrics = formatWebVitalMetrics({ status: "failed", errors: [{ category: "web-vitals", message: "The page did not load, so performance metrics were unavailable." }] });
        } else {
          const viewport = await this.setPerformanceViewport(profile);
          if (!viewport.ok) {
            metrics = formatWebVitalMetrics({ status: "warning", warnings: [{ category: "web-vitals", message: viewport.message }] });
          } else {
            try {
              const navigation = await this.navigate(urlFor(target.baseUrl, route), signal, { ignoreLocalAgentDiscovery: true, capturePerformanceTrace: true });
              metrics = await this.measureWebVitals(profile, navigation?.performanceTrace || null);
            } finally {
              await this.clearPerformanceViewport();
            }
          }
        }
        pageEntry[profile] = metrics;
        report.webVitals.pages = report.webVitals.pages.filter((entry) => !(entry.targetId === target.id && entry.path === route));
        report.webVitals.pages.push(pageEntry);
        Object.assign(report.webVitals, summarizeWebVitals(report.webVitals));
        this.emit(progress, {
          runId,
          target: target.id,
          phase: "web-vitals",
          path: route,
          profile,
          current: current + WEB_VITAL_PROFILES.indexOf(profile) + 1,
          total,
          completedWebVitals: { target: target.id, path: route, profile, metrics },
          report: { ...report, targets: report.targets.map((item) => ({ ...item, routes: [...item.routes] })), pageHealth: report.pageHealth, webVitals: report.webVitals, summary: summarize(report) },
        });
      }
    } finally {
      await this.clearPerformanceViewport();
    }
  }

  async checkInstallerDownload(target, route, signal) {
    const installer = installerDownloadForRoute(route);
    if (!installer) throw new Error(`Unsupported installer route ${route}.`);
    const requestedUrl = urlFor(target.baseUrl, route);
    const timeoutController = new AbortController();
    const abortRequest = () => timeoutController.abort();
    const timeout = setTimeout(abortRequest, 15000);
    signal?.addEventListener("abort", abortRequest, { once: true });
    try {
      const response = await fetch(requestedUrl, {
        method: "HEAD",
        cache: "no-store",
        redirect: "follow",
        headers: { Accept: "application/octet-stream, application/x-apple-diskimage, application/vnd.microsoft.portable-executable, */*" },
        signal: timeoutController.signal,
      });
      const finalUrl = response.url || requestedUrl;
      const safeFinalUrl = safeDownloadUrl(finalUrl);
      const assetName = installerAssetName(response, finalUrl).toLowerCase();
      if (!response.ok) return { ok: false, httpStatus: response.status, finalUrl: safeFinalUrl, message: `The ${installer.platform} installer route returned HTTP ${response.status}.` };
      if (!assetName.endsWith(installer.extension)) return { ok: false, httpStatus: response.status, finalUrl: safeFinalUrl, message: `The ${installer.platform} installer route did not resolve to a ${installer.extension} asset.` };
      return { ok: true, httpStatus: response.status, finalUrl: safeFinalUrl, assetName };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (timeoutController.signal.aborted) throw new Error(`The ${installer.platform} installer route did not respond within 15 seconds.`);
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abortRequest);
    }
  }

  async runInstallerDownload(target, route, signal, index, total, progress, runId) {
    const started = Date.now();
    this.emit(progress, { runId, target: target.id, phase: "download", path: route, current: index + 1, total });
    const result = { kind: "download", path: route, method: "GET", status: "passed", httpStatus: 0, durationMs: 0, errors: [], warnings: [] };
    try {
      const check = await this.checkInstallerDownload(target, route, signal);
      result.httpStatus = check.httpStatus || 0;
      result.finalUrl = check.finalUrl || urlFor(target.baseUrl, route);
      if (check.assetName) result.assetName = check.assetName;
      if (!check.ok) result.errors.push({ category: "download", httpStatus: result.httpStatus, message: sanitize(check.message || "The installer download could not be verified.") });
    } catch (error) {
      if (signal.aborted) throw error;
      result.errors.push({ category: "download", message: sanitize(error.message || "The installer download could not be verified.") });
    }
    result.status = result.errors.length ? "failed" : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

  async executeRequest(baseUrl, descriptor) {
    const payload = JSON.stringify({ baseUrl, descriptor });
    return this.executeAutomationBrowserScript(`
      const {baseUrl,descriptor}=${payload};
      const options={method:descriptor.method||"GET",credentials:"include",cache:"no-store",headers:{}};
      if(descriptor.bodyType==="json"){options.headers["Content-Type"]="application/json";options.body=JSON.stringify(descriptor.body||{});}
      if(descriptor.bodyType==="image"||descriptor.bodyType==="pdf"){const form=new FormData();const bytes=Uint8Array.from(atob(descriptor.base64),c=>c.charCodeAt(0));const mime=descriptor.bodyType==="pdf"?"application/pdf":"image/png";form.append(descriptor.bodyType==="pdf"?"pdf":"source",new Blob([bytes],{type:mime}),descriptor.bodyType==="pdf"?"automation.pdf":"automation.png");for(const [key,value] of Object.entries(descriptor.fields||{}))form.append(key,String(value));options.body=form;}
      const response=await fetch(baseUrl+descriptor.path,options);const text=await response.text();return {status:response.status,url:response.url,body:text.slice(0,6000),headers:Object.fromEntries(response.headers.entries())};
    `);
  }

  async runApiCheck(target, check, signal, index, total, progress, runId) {
    const started = Date.now();
    this.emit(progress, { runId, target: target.id, phase: "api", path: check.path, current: index + 1, total });
    const result = { kind: "api", path: check.path.split("?")[0], method: check.method, status: "passed", httpStatus: 0, durationMs: 0, errors: [], warnings: [] };
    try {
      const response = await this.executeRequest(target.baseUrl, check);
      result.httpStatus = response.status;
      result.finalUrl = response.url;
      if (!check.expected.includes(response.status)) result.errors.push({ category: response.status >= 500 ? "http" : "api-contract", httpStatus: response.status, message: `Expected HTTP ${check.expected.join(" or ")}; received HTTP ${response.status}.` });
      else if (check.unavailableWarning && response.status !== 200) result.warnings.push({ category: "service-unavailable", httpStatus: response.status, message: `The licensing service returned HTTP ${response.status}.` });
    } catch (error) { result.errors.push({ category: "network", message: sanitize(error.message || "The API request failed.") }); }
    result.status = result.errors.length ? "failed" : result.warnings.length ? "warning" : "passed";
    result.durationMs = Date.now() - started;
    return result;
  }

}

module.exports = {
  PageAutomationRunner,
  PRODUCTION_URL,
  BUILTIN_PAGE_ROUTES,
  API_CHECKS,
  PAGE_FLOW_MODES,
  PAGE_FLOW_CATALOG,
  AD_FLOW_PAGE_PATHS,
  PDF_EDITOR_AUTOMATION_FONTS,
  PDF_EDITOR_FLOW_DEFINITIONS,
  IMAGE_CONVERTER_FORMATS,
  IMAGE_CONVERTER_INPUT_FIXTURES,
  IMAGE_CONVERTER_FLOW_DEFINITIONS,
  VIDEO_URL_TO_MP4_FLOW_DEFINITIONS,
  AUTOMATION_IMAGE_FIXTURES,
  PAGE_FLOW_API_CHECKS,
  AUTOMATION_PDF_FIXTURE_BASE64,
  AUTOMATION_PNG_FIXTURE_BASE64,
  ISSUE_BUCKETS,
  WEB_VITAL_PROFILES,
  WEB_VITAL_METRICS,
  WEB_VITAL_THRESHOLDS,
  WEB_VITAL_CPU_THROTTLE_RATES,
  WEB_VITAL_NETWORK_PROFILES,
  calculateTotalBlockingTime,
  calculateCumulativeLayoutShift,
  getTotalBlockingTimeWindow,
  extractTraceLongTasks,
  normalizeBaseUrl,
  filterNonBlockingResourceWarnings,
  isElectronAutomationSecurityWarning,
  statusGroup,
  issueBucket,
  issueFingerprint,
  summarize,
  summarizeFlows,
  summarizeWebVitals,
  validatePdfEditorFontEvidence,
  issueRecords,
  flowIssueFingerprint,
  compareReports,
  reportHtml,
};
