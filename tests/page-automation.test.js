import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  PageAutomationRunner,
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
  AUTOMATION_PDF_FIXTURE_BASE64,
  AUTOMATION_PNG_FIXTURE_BASE64,
  compareReports,
  calculateTotalBlockingTime,
  calculateCumulativeLayoutShift,
  getTotalBlockingTimeWindow,
  extractTraceLongTasks,
  WEB_VITAL_CPU_THROTTLE_RATES,
  WEB_VITAL_NETWORK_PROFILES,
  flowIssueFingerprint,
  filterNonBlockingResourceWarnings,
  isElectronAutomationSecurityWarning,
  issueRecords,
  issueBucket,
  issueFingerprint,
  reportHtml,
  statusGroup,
  summarize,
  summarizeWebVitals,
  validatePdfEditorFontEvidence,
} = require("../agent/page-automation.cjs");

function failedReport(runId, includeIssue = true) {
  return {
    runId,
    startedAt: "2026-12-18T00:00:00.000Z",
    finishedAt: "2026-12-18T00:00:01.000Z",
    targets: [{
      id: "local",
      baseUrl: "http://localhost:3000",
      routes: [
        {
          kind: "page",
          path: "/pdf-editor",
          method: "GET",
          status: includeIssue ? "failed" : "passed",
          httpStatus: includeIssue ? 500 : 200,
          durationMs: 20,
          errors: includeIssue ? [{ category: "application", message: "Application error" }] : [],
          warnings: [],
        },
      ],
    }],
  };
}

test("page automation keeps all required route classes and groups statuses", () => {
  assert.ok(BUILTIN_PAGE_ROUTES.includes("/admin"));
  assert.ok(BUILTIN_PAGE_ROUTES.includes("/license-admin"));
  assert.ok(BUILTIN_PAGE_ROUTES.includes("/sitemap.xml"));
  assert.ok(BUILTIN_PAGE_ROUTES.includes("/robots.txt"));
  assert.equal(statusGroup(200), "2xx");
  assert.equal(statusGroup(302), "3xx");
  assert.equal(statusGroup(404), "4xx");
  assert.equal(statusGroup(503), "5xx");
});

test("page automation uses the same page and API checks for every target", async () => {
  assert.equal(BUILTIN_PAGE_ROUTES.length, 33);
  assert.equal(API_CHECKS.length, 17);
  const source = await fs.readFile(new URL("../agent/page-automation.cjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /runFixtures|phase:\s*[\"']fixtures[\"']/);
  assert.doesNotMatch(source, /\+\s*13/);
});

test("page flow catalog registers the PDF editor journeys and ad rendering checks", () => {
  assert.equal(PAGE_FLOW_CATALOG.length, 12);
  assert.deepEqual(PAGE_FLOW_CATALOG.map((page) => page.path), [
    "/pdf-editor",
    "/pdf-text-editor",
    "/pdf-compressor",
    "/pdf-to-images",
    "/image-converter",
    "/svg-to-png",
    "/video-repair",
    "/video-compressor",
    "/audio-extractor",
    "/admin/video-url-to-mp4",
    "/sign-pdf-online",
    "/mock-api",
  ]);
  const pdfEditor = PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor");
  assert.deepEqual(pdfEditor.flows.map((flow) => flow.id), [
    "pdf-editor-smoke",
    "pdf-editor-blank-page-export",
    "pdf-editor-upload-export",
    "pdf-editor-page-operations",
    "pdf-editor-image-text-export",
    "pdf-editor-save-reopen",
    "pdf-editor-copy-paste",
    "pdf-editor-history-preview",
    "pdf-editor-history-pin-edit",
    "pdf-editor-font-export",
    "pdf-editor-ad-rendering",
  ]);
  assert.equal(PDF_EDITOR_FLOW_DEFINITIONS.length, 10);
  assert.ok(PDF_EDITOR_FLOW_DEFINITIONS.every((flow) => flow.journey === "smoke" || flow.steps.length > 0));
  assert.ok(PAGE_FLOW_CATALOG.filter((page) => page.path !== "/pdf-editor").every((page) => {
    if (page.path === "/image-converter") return page.flows.length === 8 && page.flows[0].id === "image-converter-smoke" && page.flows.some((flow) => flow.journey === "history-preview");
    if (page.path === "/admin/video-url-to-mp4") return page.flows.length === 5
      && page.flows.find((flow) => flow.id === "video-url-to-mp4-access")?.modes.join(",") === "browser,local-connected"
      && page.flows.filter((flow) => flow.id !== "video-url-to-mp4-access").every((flow) => flow.modes.join(",") === "local-connected");
    if (AD_FLOW_PAGE_PATHS.has(page.path)) return page.flows.length === 2 && page.flows[0].id.endsWith("-smoke") && page.flows[1].journey === "ad-rendering";
    return page.flows.length === 1 && page.flows[0].id.endsWith("-smoke");
  }));
  assert.deepEqual([...AD_FLOW_PAGE_PATHS].sort(), [
    "/audio-extractor",
    "/image-converter",
    "/mock-api",
    "/pdf-compressor",
    "/pdf-editor",
    "/pdf-text-editor",
    "/pdf-to-images",
    "/svg-to-png",
    "/video-compressor",
    "/video-repair",
  ]);
  assert.ok(PAGE_FLOW_CATALOG.every((page) => page.flows.every((flow) => flow.modes.every((mode) => PAGE_FLOW_MODES.includes(mode)))));
  const adminVideo = PAGE_FLOW_CATALOG.find((page) => page.path === "/admin/video-url-to-mp4");
  assert.deepEqual(adminVideo.flows.map((flow) => flow.id), [
    "video-url-to-mp4-access",
    "video-url-to-mp4-smoke",
    "video-url-to-mp4-validation",
    "video-url-to-mp4-controls",
    "video-url-to-mp4-source-matrix",
  ]);
  assert.equal(VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.length, 5);
  assert.ok(VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.every((flow) => flow.journey !== "smoke" && flow.steps.length > 0));
  const accessFlow = VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.find((flow) => flow.id === "video-url-to-mp4-access");
  assert.deepEqual(accessFlow?.steps.map((step) => step.id), [
    "logout-admin",
    "check-normal-user",
    "activate-license-check",
    "electron-admin-check",
    "website-admin-check",
    "both-admins-check",
  ]);
  assert.deepEqual(accessFlow?.steps.map((step) => step.name), [
    "Log out of Admin",
    "Check as normal user",
    "Activate the license and check the URL",
    "Log in as Admin in the Electron app and check the URL",
    "Log out of Electron Admin, log in to website Admin, and check the URL",
    "Log in as Admin in both the app and website and check the URL",
  ]);
  const controlsFlow = VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.find((flow) => flow.id === "video-url-to-mp4-controls");
  assert.deepEqual(controlsFlow?.steps.map((step) => step.id), [
    "open-video-tool",
    "read-video-url",
    "read-mp4-filename",
    "check-format-detection",
    "verify-processing-options",
    "verify-source-check",
    "confirm-permission",
    "verify-history-controls",
  ]);
  assert.deepEqual(controlsFlow?.steps.map((step) => step.name), [
    "Open Video URL to MP4",
    "Read video URL field",
    "Read MP4 filename field",
    "Check optional format detection",
    "Choose Local Agent processing",
    "Check automatic embedded-player capture",
    "Confirm download permission gate",
    "Open saved MP4 history",
  ]);
  const matrixFlow = VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.find((flow) => flow.id === "video-url-to-mp4-source-matrix");
  assert.equal(matrixFlow?.steps.length, 32);
  assert.deepEqual(matrixFlow?.steps.filter((step) => /resolution sizes/.test(step.name)).map((step) => step.id), [
    "compare-youtube-resolution-sizes",
    "compare-direct-video-resolution-sizes",
    "compare-hls-resolution-sizes",
    "compare-dash-resolution-sizes",
    "compare-embedded-no-drm-resolution-sizes",
  ]);
  assert.deepEqual(matrixFlow?.steps.filter((step) => /Download and convert/.test(step.name)).map((step) => step.id), [
    "download-youtube-mp4",
    "download-direct-video-mp4",
    "download-hls-mp4",
    "download-dash-mp4",
    "download-embedded-no-drm-mp4",
  ]);
  assert.ok(matrixFlow?.steps.some((step) => step.id === "open-embedded-no-drm-preview"));
  assert.ok(matrixFlow?.steps.some((step) => step.id === "open-embedded-drm-preview"));
  assert.ok(matrixFlow?.steps.some((step) => step.id === "report-drm-unsupported"));
  assert.ok(matrixFlow?.steps.some((step) => step.id === "verify-embedded-drm-job-rejected"));
});

test("Video URL to MP4 access flow checks normal, activated, Electron Admin, website Admin, and combined states", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-video-url-access", dialog: {} });
  const page = PAGE_FLOW_CATALOG.find((entry) => entry.path === "/admin/video-url-to-mp4");
  const definition = VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.find((entry) => entry.id === "video-url-to-mp4-access");
  const target = { id: "local", baseUrl: "http://localhost:3000" };
  let localMode = "admin";
  let websiteAdmin = false;
  runner.logoutAgentAdmin = async () => { localMode = "locked"; return { mode: localMode, authorized: false }; };
  runner.loginAgentActivation = async () => { localMode = "activation"; return { mode: localMode, authorized: true }; };
  runner.activateAgentLicense = async (code) => { assert.equal(code, "iamatester"); localMode = "activation"; return { mode: localMode, authorized: true }; };
  runner.loginAgentAdmin = async () => { localMode = "admin"; return { mode: localMode, authorized: true }; };
  runner.navigate = async () => ({ httpStatus: localMode === "admin" || websiteAdmin ? 200 : 404, loadError: null, resourceErrors: [], inspection: { finalUrl: `${target.baseUrl}${page.path}` } });
  runner.executeAutomationBrowserScript = async (script) => {
    if (script.includes('method:"DELETE"')) { websiteAdmin = false; return { ok: true, httpStatus: 200 }; }
    if (script.includes('method:"POST"')) { websiteAdmin = true; return { ok: true, httpStatus: 200, authenticated: true }; }
    if (script.includes("toolVisible")) return { ok: true, body: localMode === "admin" || websiteAdmin ? "Private administrator tool Video URL to MP4 Admin access" : "Page not found", notFound: !(localMode === "admin" || websiteAdmin), toolVisible: localMode === "admin" || websiteAdmin };
    return { ok: true };
  };
  const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: "browser", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const result = await runner.runVideoUrlAccessJourney(target, page, definition, "browser", { status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] }, new AbortController().signal, flow, async () => {}, { websiteAdminUsername: "Admin", websiteAdminPassword: "Aman" });
  assert.equal(result.status, "passed");
  assert.deepEqual(result.steps.map((step) => [step.stepId, step.status]), definition.steps.map((step) => [step.id, "passed"]));
  assert.equal(localMode, "admin");
  assert.equal(websiteAdmin, true);
});

test("Video URL to MP4 admin flows validate local UI and security without starting media work", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-video-url-ui", dialog: {} });
  const page = PAGE_FLOW_CATALOG.find((entry) => entry.path === "/admin/video-url-to-mp4");
  const target = { id: "local", baseUrl: "http://localhost:3000" };
  const controls = [];
  runner.navigate = async () => ({ httpStatus: 200, loadError: null, resourceErrors: [], inspection: { finalUrl: `${target.baseUrl}${page.path}` } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 14, expectedCount: 3, expectedTotal: 3 });
  runner.executeAutomationBrowserScript = async (script) => {
    if (script.includes("const consent")) return { ok: true, consentPresent: true, submitDisabled: true };
    return { ok: true, missing: [] };
  };
  runner.waitForAutomationCondition = async () => ({ ok: true, selected: true, radioCount: 3, historyReady: "empty" });
  runner.clickAutomationControl = async ({ text }) => { controls.push(text); return { ok: true }; };
  for (const definition of VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.filter((entry) => !["video-url-to-mp4-access", "video-url-to-mp4-source-matrix"].includes(entry.id))) {
    const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
    const result = await runner.runVideoUrlToMp4Journey(target, page, definition, "local-connected", { status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] }, new AbortController().signal, flow, async () => {});
    assert.equal(result.status, "passed");
    assert.deepEqual(result.steps.map((step) => step.stepId), definition.steps.map((step) => step.id));
  }
  assert.ok(controls.includes("Processing options"));
  assert.ok(controls.includes("Tool"));
  assert.ok(controls.includes("History"));
});

test("Video URL source-matrix cleanup removes retained automation MP4 history", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-video-url-history-cleanup", dialog: {} });
  let items = [
    { id: "youtube-1", result: { filename: "automation-youtube.mp4" } },
    { id: "embedded-9", result: { filename: "automation-embeddednodrm(9).mp4" } },
    { id: "user-file", result: { filename: "my-video.mp4" } },
  ];
  const requests = [];
  const requestAgent = async (requestPath, options = {}) => {
    requests.push({ requestPath, method: options.method || "GET" });
    if (requestPath === "/v1/history?tool=video-url-to-mp4" && (options.method || "GET") === "GET") return { items };
    if (requestPath.startsWith("/v1/history/") && options.method === "DELETE") {
      items = items.filter((item) => `/v1/history/${encodeURIComponent(item.id)}` !== requestPath);
      return { ok: true };
    }
    throw new Error(`Unexpected request ${options.method || "GET"} ${requestPath}`);
  };

  const result = await runner.cleanupVideoUrlAutomationHistory(requestAgent);
  assert.deepEqual(result, { ok: true, deletedCount: 2 });
  assert.deepEqual(items.map((item) => item.id), ["user-file"]);
  assert.deepEqual(requests.map((request) => request.method), ["GET", "DELETE", "DELETE", "GET"]);
});

test("Video URL to MP4 security flow fails at the unsafe URL check and skips only remaining checks", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-video-url-security", dialog: {} });
  const page = PAGE_FLOW_CATALOG.find((entry) => entry.path === "/admin/video-url-to-mp4");
  const definition = VIDEO_URL_TO_MP4_FLOW_DEFINITIONS.find((entry) => entry.id === "video-url-to-mp4-validation");
  const target = { id: "local", baseUrl: "http://localhost:3000" };
  runner.navigate = async () => ({ httpStatus: 200, loadError: null, resourceErrors: [], inspection: { finalUrl: `${target.baseUrl}${page.path}` } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 14, expectedCount: 3, expectedTotal: 3 });
  runner.executeAutomationBrowserScript = async () => ({ ok: true, missing: [] });
  let validationWait = false;
  runner.waitForAutomationCondition = async (script) => {
    if (script.includes('[role="alert"]')) {
      validationWait = true;
      return { ok: false, last: { message: "The private-network URL was not rejected by the page." } };
    }
    return { ok: true, selected: true };
  };
  runner.clickAutomationControl = async () => ({ ok: true });
  const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const result = await runner.runVideoUrlToMp4Journey(target, page, definition, "local-connected", { status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] }, new AbortController().signal, flow, async () => {});
  assert.equal(validationWait, true);
  assert.equal(result.status, "failed");
  assert.equal(result.steps.find((step) => step.stepId === "reject-private-url").status, "failed");
  assert.equal(result.steps.find((step) => step.stepId === "reject-playlist-url").status, "skipped");
  assert.equal(result.steps.find((step) => step.stepId === "require-permission").status, "skipped");
  assert.equal(result.steps.filter((step) => step.stepId === "reject-private-url").length, 1);
});

test("image converter journeys cover browser, mobile, Local agent, and explicit capability skips", async () => {
  assert.equal(IMAGE_CONVERTER_FLOW_DEFINITIONS.length, 7);
  assert.deepEqual(IMAGE_CONVERTER_FLOW_DEFINITIONS.map((flow) => flow.id), [
    "image-converter-smoke",
    "image-converter-single-export",
    "image-converter-batch-shared",
    "image-converter-batch-per-image",
    "image-converter-format-matrix",
    "image-converter-size-and-method",
    "image-converter-history-preview",
  ]);
  const matrix = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-format-matrix");
  const sharedBatch = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-batch-shared");
  const perImageBatch = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-batch-per-image");
  const historyPreview = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-history-preview");
  assert.deepEqual(sharedBatch.steps.slice(-3).map((step) => step.id), ["verify-result-1", "verify-result-2", "verify-result-3"]);
  assert.deepEqual(perImageBatch.steps.slice(-3).map((step) => step.id), ["verify-result-1", "verify-result-2", "verify-result-3"]);
  assert.equal(matrix.steps.length, 1 + IMAGE_CONVERTER_INPUT_FIXTURES.length * IMAGE_CONVERTER_FORMATS.length);
  assert.ok(matrix.steps.some((step) => step.inputFormat === "heif" && step.outputFormat === "heic"));
  assert.deepEqual(historyPreview.steps.filter((step) => step.outputFormat).map((step) => step.outputFormat), IMAGE_CONVERTER_FORMATS.map((format) => format.value));
  assert.ok(IMAGE_CONVERTER_FLOW_DEFINITIONS.filter((flow) => flow.id !== "image-converter-history-preview").every((flow) => flow.modes.includes("mobile-browser")));
  assert.deepEqual(IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-history-preview").modes, ["local-connected"]);
  const jpeg = Buffer.from(AUTOMATION_IMAGE_FIXTURES.jpeg.base64, "base64");
  assert.equal(jpeg.subarray(0, 2).toString("hex"), "ffd8");
  const sharp = require("sharp");
  const jpegMetadata = await sharp(jpeg).metadata();
  assert.deepEqual([jpegMetadata.format, jpegMetadata.width, jpegMetadata.height], ["jpeg", 32, 24]);
  assert.equal(Buffer.from(AUTOMATION_IMAGE_FIXTURES.png.base64, "base64").subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(Buffer.from(AUTOMATION_IMAGE_FIXTURES.gif.base64, "base64").subarray(0, 3).toString("ascii"), "GIF");
  assert.equal(Buffer.from(AUTOMATION_IMAGE_FIXTURES.bmp.base64, "base64").subarray(0, 2).toString("ascii"), "BM");
  assert.equal(Buffer.from(AUTOMATION_IMAGE_FIXTURES.tiff.base64, "base64").subarray(0, 4).toString("hex"), "49492a00");
  const tiffMetadata = await sharp(Buffer.from(AUTOMATION_IMAGE_FIXTURES.tiff.base64, "base64")).metadata();
  assert.deepEqual([tiffMetadata.format, tiffMetadata.width, tiffMetadata.height], ["tiff", 1, 1]);
  const heif = Buffer.from(AUTOMATION_IMAGE_FIXTURES.heif.base64, "base64");
  assert.equal(heif.subarray(4, 8).toString("ascii"), "ftyp");
  assert.equal(AUTOMATION_IMAGE_FIXTURES.heif.unavailable, undefined);
  const automationSource = await fs.readFile(new URL("../agent/page-automation.cjs", import.meta.url), "utf8");
  assert.match(automationSource, /const input = definitionStep\.inputFormat === "heif" \? "heic" : definitionStep\.inputFormat/);
  assert.match(automationSource, /historyPreviewFormatsChecked\.has\(previewKey\)/);
  assert.match(automationSource, /continueFormatMatrix/);
  assert.match(automationSource, /\.preview-unavailable, \.history-preview-error/);
  assert.match(automationSource, /verifyImageConverterResultWithRetry/);
  assert.match(automationSource, /requestedIndex!==null\|\|rows\.length\)return \{ok:true,resultCount:links\.length,results,preview:\[\],downloadVerified:true\}/);
  assert.doesNotMatch(automationSource, /\}, 120000\);/);
});

test("browser-supported PDF editor flows are available in Android mobile mode", () => {
  const pdfEditor = PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor");
  const browserFlows = pdfEditor.flows.filter((flow) => flow.modes.includes("browser"));
  assert.ok(browserFlows.length > 0);
  assert.ok(browserFlows.every((flow) => flow.modes.includes("mobile-browser")));
  assert.ok(pdfEditor.flows.filter((flow) => !flow.modes.includes("browser")).every((flow) => !flow.modes.includes("mobile-browser")));
});

test("ad rendering flow reports provider document and creative state", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-ads", dialog: {} });
  const observations = [
    { ok: true, slotCount: 1 },
    { ok: true, slots: [{ type: "responsive", state: "loaded", hasFrame: true, hasDocument: true, providerDocumentReceived: true, providerNodeCount: 1, textLength: 0 }], errors: [], warnings: [] },
  ];
  runner.waitForAutomationCondition = async () => observations.shift();
  const flow = { flowId: "pdf-editor-ad-rendering", name: "Advertisement rendering", pagePath: "/pdf-editor", mode: "browser", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const definition = PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor").flows.find((entry) => entry.id === flow.flowId);
  const result = await runner.runAdRenderingFlow(
    { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
    PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor"),
    definition,
    "browser",
    { status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] },
    new AbortController().signal,
    flow,
    async () => {},
  );
  assert.equal(result.status, "passed");
  assert.deepEqual(result.steps.map((step) => step.stepId), ["open-page", "load-ad-slots", "verify-ad-documents"]);
  assert.equal(result.steps.at(-1).slots[0].providerDocumentReceived, true);
});

test("ad rendering flow flags a missing provider document instead of hiding it as a resource warning", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-ads-missing-document", dialog: {} });
  const observations = [
    { ok: true, slotCount: 1 },
    { ok: true, slots: [{ type: "responsive", state: "loaded", hasFrame: true, hasDocument: false, providerDocumentReceived: false, providerNodeCount: 0, textLength: 0 }], errors: [{ category: "ad", message: "The ad provider document was not received." }], warnings: [] },
  ];
  runner.waitForAutomationCondition = async () => observations.shift();
  const flow = { flowId: "pdf-editor-ad-rendering", name: "Advertisement rendering", pagePath: "/pdf-editor", mode: "browser", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const definition = PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor").flows.find((entry) => entry.id === flow.flowId);
  const result = await runner.runAdRenderingFlow(
    { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
    PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor"),
    definition,
    "browser",
    { status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] },
    new AbortController().signal,
    flow,
    async () => {},
  );
  assert.equal(result.status, "failed");
  assert.match(result.errors[0].message, /provider document was not received/i);
});

test("ad rendering flow treats a final empty creative as a real failure", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-ads-empty", dialog: {} });
  const observations = [
    { ok: true, slotCount: 1 },
    {
      ok: true,
      slots: [{ type: "native", placement: "native", state: "empty", hasFrame: false, hasDocument: false, providerDocumentReceived: false, providerNodeCount: 0, textLength: 0 }],
      errors: [{ category: "ad-empty", message: "The ad provider returned an empty slot after all configured placements were tried; no creative was rendered." }],
      warnings: [],
    },
  ];
  runner.waitForAutomationCondition = async () => observations.shift();
  const flow = { flowId: "pdf-editor-ad-rendering", name: "Advertisement rendering", pagePath: "/pdf-editor", mode: "browser", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const definition = PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor").flows.find((entry) => entry.id === flow.flowId);
  const result = await runner.runAdRenderingFlow(
    { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
    PAGE_FLOW_CATALOG.find((page) => page.path === "/pdf-editor"),
    definition,
    "browser",
    { status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] },
    new AbortController().signal,
    flow,
    async () => {},
  );
  assert.equal(result.status, "failed");
  assert.equal(result.warnings.length, 0);
  assert.equal(result.errors[0].category, "ad-empty");
  assert.match(result.errors[0].message, /after all configured placements/i);
});

test("PDF editor journeys expose ordered steps and deterministic in-memory fixtures", () => {
  const byId = Object.fromEntries(PDF_EDITOR_FLOW_DEFINITIONS.map((flow) => [flow.id, flow]));
  assert.deepEqual(byId["pdf-editor-blank-page-export"].steps.map((step) => step.id), ["open-editor", "start-blank-page", "verify-one-page", "export-pdf", "verify-export"]);
  assert.equal(byId["pdf-editor-save-reopen"].modes.join(","), "local-connected");
  assert.equal(byId["pdf-editor-history-preview"].modes.join(","), "local-connected");
  assert.deepEqual(byId["pdf-editor-history-preview"].steps.map((step) => step.id), ["open-editor", "start-blank-page", "save-history", "open-history", "check-open-results-folder", "check-refresh-history", "search-history", "filter-history-status", "filter-history-size", "sort-history", "view-history-preview", "verify-history-preview", "check-delete-file", "check-download-file", "check-edit-file"]);
  assert.equal(byId["pdf-editor-history-pin-edit"].modes.join(","), "local-connected");
  assert.deepEqual(byId["pdf-editor-history-pin-edit"].steps.map((step) => step.id), ["open-editor", "start-blank-page", "save-initial-history", "open-history", "pin-history", "reopen-history", "edit-document", "save-edited-history", "verify-pinned-history"]);
  assert.equal(byId["pdf-editor-copy-paste"].steps.at(-1).id, "verify-export");
  const fontExport = byId["pdf-editor-font-export"];
  assert.equal(fontExport.modes.join(","), "local-connected");
  assert.equal(fontExport.steps.length, 18);
  assert.deepEqual(fontExport.steps.slice(2, 14).map((step) => step.fontFamily), PDF_EDITOR_AUTOMATION_FONTS.map((font) => font.value));
  assert.equal(fontExport.steps.at(-1).id, "verify-font-preview");
  assert.ok(fontExport.steps.every((step) => step.localOnly));
  assert.equal(new Set(PDF_EDITOR_AUTOMATION_FONTS.map((font) => font.value)).size, PDF_EDITOR_AUTOMATION_FONTS.length);
  assert.equal(Buffer.from(AUTOMATION_PDF_FIXTURE_BASE64, "base64").subarray(0, 5).toString(), "%PDF-");
  assert.equal(Buffer.from(AUTOMATION_PNG_FIXTURE_BASE64, "base64").subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});

test("page flow fingerprints include page, flow, mode, and step", () => {
  const base = { target: "http://localhost:3000", pagePath: "/pdf-editor", flowId: "pdf-editor-smoke", mode: "browser", stepId: "usable-ui", category: "flow", httpStatus: 0, message: "The page could not be used" };
  assert.notEqual(flowIssueFingerprint(base), flowIssueFingerprint({ ...base, mode: "local-connected" }));
  assert.notEqual(flowIssueFingerprint(base), flowIssueFingerprint({ ...base, stepId: "page-apis" }));
});

test("page flows publish each completed smoke step and produce a separate flow report", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-progress", dialog: {} });
  runner.createWindow = async () => {};
  runner.closeWindow = async () => {};
  runner.runPage = async (_target, route) => ({ kind: "page", path: route, method: "GET", status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 3, expectedCount: 2, expectedTotal: 2, hasModeText: true, fallbackVisible: true });
  runner.runFlowApiChecks = async () => [];
  const progress = [];
  const result = await runner.run({ runKind: "flows", targetMode: "local", localUrl: "http://localhost:3000", pagePath: "/pdf-editor", flowIds: ["pdf-editor-smoke"], processingMode: "browser", saveReport: false }, (value) => progress.push(value));
  assert.equal(result.report.runKind, "flows");
  assert.ok(Array.isArray(result.report.pageHealth));
  assert.equal(result.report.pageHealth[0].routes[0].path, "/pdf-editor");
  assert.equal(result.report.flowSummary.total, 1);
  assert.equal(result.report.flowSummary.passed, 1);
  assert.equal(result.report.flowSummary.skipped, 0);
  assert.equal(result.report.flowSummary.running, 0);
  assert.deepEqual(result.report.flows[0].flows[0].steps.map((step) => step.stepId), ["open-page", "usable-ui", "page-apis"]);
  assert.deepEqual(progress.filter((value) => value.phase === "flow-step").map((value) => value.stepId), ["open-page", "usable-ui", "page-apis"]);
  assert.ok(progress.some((value) => value.phase === "flow-step" && value.report.flows[0].flows[0].steps.length === 2));
  const live = progress.find((value) => value.phase === "flow-step" && value.report.flows[0].flows[0].steps.length === 1);
  assert.equal(live.report.flowSummary.skipped, 0);
  assert.equal(live.report.flowSummary.running, 1);
  assert.ok(progress.some((value) => value.phase === "flow-complete" && value.report.flows[0].flows[0].status === "passed"));
  assert.ok(progress.filter((value) => value.phase === "flow-step").every((value) => value.flowComplete === false));
  assert.ok(progress.filter((value) => value.phase === "flow-complete").every((value) => value.flowComplete === true));
});

test("specialized PDF editor flows publish every step with an exact live total", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-specialized-progress", dialog: {} });
  runner.createWindow = async () => {};
  runner.closeWindow = async () => {};
  runner.runPage = async (_target, route) => ({ kind: "page", path: route, method: "GET", status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] });
  runner.selectProcessingMode = async () => ({ selected: true, available: true, ready: true });
  runner.runPdfEditorJourney = async (_target, _page, definition, _mode, _preflight, _signal, flow, onStep) => {
    for (const definitionStep of definition.steps) {
      const step = { stepId: definitionStep.id, name: definitionStep.name, status: "passed", durationMs: 1, errors: [], warnings: [] };
      flow.steps.push(step);
      await onStep(flow, step);
    }
    flow.status = "passed";
    return flow;
  };
  const progress = [];
  const result = await runner.run({ runKind: "flows", targetMode: "local", localUrl: "http://localhost:3000", pagePath: "/pdf-editor", flowIds: ["pdf-editor-blank-page-export"], processingMode: "browser", saveReport: false }, (value) => progress.push(value));
  const steps = PDF_EDITOR_FLOW_DEFINITIONS.find((flow) => flow.id === "pdf-editor-blank-page-export").steps;
  const completed = progress.findLast((value) => value.phase === "flow-complete");
  assert.equal(steps.length, 5);
  assert.equal(completed.current, 6);
  assert.equal(completed.total, 6);
  assert.equal(completed.flowComplete, true);
  assert.equal(result.report.flows[0].flows[0].steps.length, steps.length);
  assert.deepEqual(progress.filter((value) => value.phase === "flow-step").map((value) => value.stepId), steps.map((step) => step.id));
});

test("PDF editor history flow verifies the preview and history actions", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-history-preview", dialog: {} });
  runner.navigate = async () => ({ loadError: null, httpStatus: 200, resourceErrors: [], inspection: { finalUrl: "https://native-media-agent.vercel.app/pdf-editor" } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 5, expectedCount: 2, expectedTotal: 2, hasModeText: true, fallbackVisible: true });
  runner.runApiCheck = async () => ({ status: "passed", httpStatus: 200, errors: [], warnings: [] });
  runner.selectProcessingMode = async () => ({ selected: true, available: true, ready: true });
  runner.setPdfEditorFilename = async () => ({ ok: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  runner.waitForAutomationCondition = async (script) => {
    if (script.includes("history-preview-pdf")) return { ok: true, pdfHeader: true, previewSrc: "blob:automation" };
    if (script.includes("History actions are missing")) return { ok: true, actions: { preview: true, download: true, edit: true, delete: true } };
    return { ok: true, historyItemVisible: true };
  };
  let cleaned = false;
  runner.cleanupPdfEditorHistory = async () => { cleaned = true; return { ok: true }; };
  const flow = { flowId: "pdf-editor-history-preview", name: "History preview and actions", pagePath: "/pdf-editor", mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const definition = PDF_EDITOR_FLOW_DEFINITIONS.find((entry) => entry.id === flow.flowId);
  const page = PAGE_FLOW_CATALOG.find((entry) => entry.path === "/pdf-editor");
  const result = await runner.runPdfEditorJourney(
    { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
    page,
    definition,
    "local-connected",
    null,
    new AbortController().signal,
    flow,
    async () => {},
  );
  assert.equal(result.status, "passed");
  assert.equal(cleaned, true);
  assert.deepEqual(result.steps.map((step) => step.stepId), definition.steps.map((step) => step.id));
  assert.equal(result.steps.find((step) => step.stepId === "verify-history-preview").pdfHeader, true);
  assert.equal(result.steps.find((step) => step.stepId === "check-delete-file").status, "passed");
  assert.equal(result.steps.find((step) => step.stepId === "check-download-file").status, "passed");
  assert.equal(result.steps.find((step) => step.stepId === "check-edit-file").status, "passed");
});

test("PDF editor history pin-edit flow verifies pin state after replacement save", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-history-pin-edit", dialog: {} });
  runner.navigate = async () => ({ loadError: null, httpStatus: 200, resourceErrors: [], inspection: { finalUrl: "https://native-media-agent.vercel.app/pdf-editor" } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 5, expectedCount: 2, expectedTotal: 2, hasModeText: true, fallbackVisible: true });
  runner.runApiCheck = async () => ({ status: "passed", httpStatus: 200, errors: [], warnings: [] });
  runner.selectProcessingMode = async () => ({ selected: true, available: true, ready: true });
  runner.setPdfEditorFilename = async () => ({ ok: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  let finalPinWaitScript = "";
  runner.waitForAutomationCondition = async (script) => {
    if (script.includes("pageCount>1")) return { ok: true, pageCount: 2 };
    if (script.includes("pageCount>=1")) return { ok: true, pageCount: 1 };
    if (script.includes("hasPinnedBadge")) {
      finalPinWaitScript = script;
      return { ok: true, historyItemVisible: true, isPinned: true, hasPinnedBadge: true };
    }
    if (script.includes("aria-pressed")) return { ok: true, pinned: true };
    if (script.includes("saved .*results folder")) return { ok: true, message: "Saved to the Local agent Results folder." };
    return { ok: true, historyItemVisible: true };
  };
  runner.executeAutomationBrowserScript = async (script) => script.includes("isPinned") ? { ok: true, isPinned: true, hasPinnedBadge: true } : { ok: true };
  let cleaned = false;
  runner.cleanupPdfEditorHistory = async () => { cleaned = true; return { ok: true }; };
  const flow = { flowId: "pdf-editor-history-pin-edit", name: "Pin, edit, save, and verify PDF history", pagePath: "/pdf-editor", mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const definition = PDF_EDITOR_FLOW_DEFINITIONS.find((entry) => entry.id === flow.flowId);
  const page = PAGE_FLOW_CATALOG.find((entry) => entry.path === "/pdf-editor");
  const result = await runner.runPdfEditorJourney(
    { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
    page,
    definition,
    "local-connected",
    null,
    new AbortController().signal,
    flow,
    async () => {},
  );
  assert.equal(result.status, "passed");
  assert.equal(cleaned, true);
  assert.deepEqual(result.steps.map((step) => step.stepId), definition.steps.map((step) => step.id));
  assert.equal(result.steps.find((step) => step.stepId === "pin-history").pinned, true);
  assert.equal(result.steps.find((step) => step.stepId === "edit-document").pageCount, 2);
  assert.equal(result.steps.find((step) => step.stepId === "verify-pinned-history").isPinned, true);
  assert.match(finalPinWaitScript, /aria-pressed/);
  assert.match(finalPinWaitScript, /pinned state is still updating/);
});

test("PDF editor history pin flow cleans up when pinning fails", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-history-pin-failure", dialog: {} });
  runner.navigate = async () => ({ loadError: null, httpStatus: 200, resourceErrors: [], inspection: { finalUrl: "https://native-media-agent.vercel.app/pdf-editor" } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 5, expectedCount: 2, expectedTotal: 2, hasModeText: true, fallbackVisible: true });
  runner.runApiCheck = async () => ({ status: "passed", httpStatus: 200, errors: [], warnings: [] });
  runner.selectProcessingMode = async () => ({ selected: true, available: true, ready: true });
  runner.setPdfEditorFilename = async () => ({ ok: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  runner.waitForAutomationCondition = async (script) => {
    if (script.includes("aria-pressed")) return { ok: false, last: { message: "The saved PDF could not be pinned in History." } };
    if (script.includes("saved .*results folder")) return { ok: true, message: "Saved to the Local agent Results folder." };
    if (script.includes("pageCount>=1")) return { ok: true, pageCount: 1 };
    return { ok: true, historyItemVisible: true };
  };
  let cleaned = false;
  runner.cleanupPdfEditorHistory = async () => { cleaned = true; return { ok: true }; };
  const flow = { flowId: "pdf-editor-history-pin-edit", name: "Pin, edit, save, and verify PDF history", pagePath: "/pdf-editor", mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const definition = PDF_EDITOR_FLOW_DEFINITIONS.find((entry) => entry.id === flow.flowId);
  const page = PAGE_FLOW_CATALOG.find((entry) => entry.path === "/pdf-editor");
  const result = await runner.runPdfEditorJourney(
    { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
    page,
    definition,
    "local-connected",
    null,
    new AbortController().signal,
    flow,
    async () => {},
  );
  assert.equal(result.status, "failed");
  assert.equal(cleaned, true);
  assert.equal(result.cleanup, "passed");
  assert.equal(result.steps.find((step) => step.stepId === "pin-history").status, "failed");
  assert.equal(result.steps.find((step) => step.stepId === "reopen-history").status, "skipped");
});

test("browser and mobile PDF editor flows keep Local-agent-only steps skipped instead of failing", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-flow-browser-capability", dialog: {} });
  runner.navigate = async () => ({
    loadError: null,
    httpStatus: 200,
    resourceErrors: [{ category: "resource", url: "https://native-media-agent.vercel.app/api/pdf/worker", message: "net::ERR_FAILED at https://native-media-agent.vercel.app/api/pdf/worker" }],
    inspection: { finalUrl: "https://native-media-agent.vercel.app/pdf-editor", rootPresent: true },
  });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 5, expectedCount: 1, expectedTotal: 1, hasModeText: true, fallbackVisible: true });
  runner.runApiCheck = async () => ({ status: "passed", httpStatus: 200, errors: [], warnings: [] });
  runner.selectProcessingMode = async () => ({ selected: true, available: true, ready: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  runner.injectAutomationFile = async () => ({ ok: true });
  runner.waitForAutomationCondition = async () => ({ ok: true, pageCount: 1, imageCount: 1, textCount: 0 });
  runner.inspectPdfEditorObjects = async () => ({ pageCount: 1, imageCount: 1, textCount: 0 });
  runner.exportPdfAndVerify = async () => ({ ok: true, pdfHeader: true, pageCount: 1 });
  const definition = PDF_EDITOR_FLOW_DEFINITIONS.find((entry) => entry.id === "pdf-editor-image-text-export");
  const page = PAGE_FLOW_CATALOG.find((entry) => entry.path === "/pdf-editor");
  for (const mode of ["browser", "mobile-browser"]) {
    const flow = { flowId: "pdf-editor-image-text-export", name: "Image and text editing", pagePath: "/pdf-editor", mode, status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
    const result = await runner.runPdfEditorJourney(
      { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
      page,
      definition,
      mode,
      null,
      new AbortController().signal,
      flow,
      async () => {},
    );
    const addText = result.steps.find((step) => step.stepId === "add-text");
    assert.equal(addText.status, "skipped");
    assert.equal(addText.warnings.length, 0);
    assert.match(addText.skipReason, /requires Local agent processing/);
    assert.equal(result.steps.find((step) => step.stepId === "verify-objects").status, "passed");
    assert.equal(result.steps.find((step) => step.stepId === "export-pdf").status, "passed");
    assert.equal(result.status, "passed");
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.steps.find((step) => step.stepId === "open-editor").warnings, []);
  }
});

test("automation waits for the rendered processing widget before selecting a mode", async () => {
  let selectionScript = "";
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-processing-mode", dialog: {} });
  runner.window = {
    isDestroyed: () => false,
    webContents: {
      executeJavaScript: async (script) => {
        selectionScript = script;
        return { selected: true, available: true, ready: true };
      },
    },
  };
  const result = await runner.selectProcessingMode("local");
  assert.equal(result.ready, true);
  assert.match(selectionScript, /button\[aria-pressed\]/);
  assert.match(selectionScript, /while \(\(!button \|\| button\.disabled\)/);
  assert.match(selectionScript, /waitForAvailability \? 15000 : 0/);
});

test("Android mobile flows select the rendered Browser mode instead of assuming it", async () => {
  let selectionScript = "";
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-mobile-mode", dialog: {} });
  runner.mobileClient = {
    evaluate: async (script) => {
      selectionScript = script;
      return { selected: true, available: true, ready: true };
    },
  };
  const result = await runner.selectProcessingMode("mobile-browser");
  assert.equal(result.selected, true);
  assert.equal(result.available, true);
  assert.equal(result.mobile, true);
  assert.match(selectionScript, /requested === 'browser'/);
  assert.match(selectionScript, /text\.includes\('browser mode'\)/);
  assert.doesNotMatch(selectionScript, /mobile-browser/);
});

test("image converter output selection waits for the requested rendered image tab", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-output", dialog: {} });
  const conditions = [];
  const scripts = [];
  runner.waitForAutomationCondition = async (script, args) => {
    conditions.push({ script, args });
    return { ok: true, label: "PNG" };
  };
  runner.executeAutomationBrowserScript = async (script) => {
    scripts.push(script);
    return { ok: true };
  };
  const result = await runner.selectImageConverterOutput("png", 1);
  assert.equal(result.ok, true);
  assert.ok(conditions[0].script.includes(".image-batch-settings-card"));
  assert.ok(conditions[0].script.includes("aria-selected"));
  assert.ok(conditions[0].script.includes('summary.includes("Image "+(expectedIndex+1)+" of ")'));
  assert.ok(conditions.some(({ script }) => script.includes(".format-option.selected")));
  assert.ok(scripts.some((script) => script.includes("__pageAutomationImageTabRequested")));
});

test("image converter method selection waits for a selected rendered Local agent method", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-method", dialog: {} });
  let conditionScript = "";
  runner.waitForAutomationCondition = async (script) => { conditionScript = script; return { ok: true, method: "Auto", selected: true }; };
  runner.executeAutomationBrowserScript = async () => ({ ok: true });
  const result = await runner.chooseImageConverterMethod();
  assert.equal(result.method, "Auto");
  assert.match(conditionScript, /\.image-batch-settings-card \.method-list/);
  assert.match(conditionScript, /classList\.contains\("selected"\)/);
  assert.match(conditionScript, /pageAutomationImageMethodRequested/);
});

test("image converter confirms the JPEG transparency warning after selecting JPG", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-jpeg-confirmation", dialog: {} });
  let conditionScript = "";
  runner.waitForAutomationCondition = async (script) => { conditionScript = script; return { ok: true, checked: true }; };
  const result = await runner.confirmImageConverterJpegTransparency();
  assert.equal(result.checked, true);
  assert.match(conditionScript, /\.format-option\.selected/);
  assert.match(conditionScript, /warning-check input\[type="checkbox"\]/);
});

test("image conversion reports terminal job failures immediately with the worker error", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-failure", dialog: {} });
  let conditionScript = "";
  runner.waitForAutomationCondition = async (script) => {
    conditionScript = script;
    return { ok: true, terminalError: "The image dimensions could not be read." };
  };
  await assert.rejects(runner.waitForImageConverterResults(["png"], ["jpeg"]), /dimensions could not be read/);
  assert.match(conditionScript, /\.batch-job-row-copy span/);
  assert.match(conditionScript, /\.job-card\.failed/);
});

test("image conversion verification reports visible preview limitations", async () => {
  const source = await fs.readFile(new URL("../agent/page-automation.cjs", import.meta.url), "utf8");
  const start = source.indexOf("async waitForImageConverterResults");
  const end = source.indexOf("\n  async cleanupImageConverterHistory", start);
  assert.ok(start >= 0);
  assert.ok(end > start);
  const verification = source.slice(start, end);
  assert.match(verification, /\.result-image-preview/);
  assert.match(verification, /\.preview-unavailable/);
  assert.match(verification, /category:\"preview\"/);
  assert.match(verification, /preview error/);
  assert.match(verification, /if\(previewErrors\.length\)return \{ok:true/);
  assert.match(verification, /result\?\.previewErrors\?\.length && !allowPreviewErrors/);
  assert.match(source, /async verifyImageConverterHistoryPreview\(filename\)/);
  assert.match(source, /historyPreviewFormatsChecked\.has\(previewKey\)/);
  assert.match(verification, /requestedIndex!==null\|\|rows\.length/);
  assert.match(verification, /downloadVerified:true/);
});

test("image preview errors fail fast instead of waiting for the full result timeout", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-preview-fast-fail", dialog: {} });
  let timeout = 0;
  runner.waitForAutomationCondition = async (_script, _args, waitMs) => {
    timeout = waitMs;
    return { ok: true, message: "Image 1 (heic) preview error: This browser cannot preview HEIC.", previewErrors: [{ category: "preview", message: "Image 1 (heic) preview error: This browser cannot preview HEIC." }] };
  };
  await assert.rejects(runner.waitForImageConverterResults(["heic"], ["png"]), /cannot preview HEIC/);
  const allowed = await runner.waitForImageConverterResults(["heic"], ["png"], { allowPreviewErrors: true });
  assert.equal(timeout, 15000);
  assert.equal(allowed.previewErrors.length, 1);
});

test("image history preview flow checks every output and fails a visible BMP preview error", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-history-all-formats", dialog: {} });
  const definition = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-history-preview");
  const page = { path: "/image-converter" };
  const target = { id: "production", baseUrl: "https://native-media-agent.vercel.app" };
  const selectedOutputs = [];
  const resultChecks = [];
  let cleaned = false;
  runner.navigate = async () => ({ httpStatus: 200, loadError: null, resourceErrors: [], inspection: { finalUrl: target.baseUrl } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 5, fallbackVisible: false });
  runner.selectProcessingMode = async () => ({ available: true, selected: true, ready: true });
  runner.injectImageConverterFiles = async (value) => ({ names: [`fixture-${value}.png`], count: 1 });
  runner.selectImageConverterOutput = async (format) => { selectedOutputs.push(format); return { ok: true, label: format }; };
  runner.confirmImageConverterJpegTransparency = async () => ({ ok: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  runner.waitForImageConverterResults = async (expected, inputs, options) => {
    resultChecks.push({ expected, inputs, options });
    const format = expected[0];
    const extension = format === "original" ? "png" : format === "jpeg" ? "jpg" : format;
    const filename = `fixture-${format}_converted.${extension}`;
    if (format === "bmp") {
      return {
        ok: false,
        resultCount: 1,
        results: [{ format, filename, bytes: 58, contentType: "image/bmp" }],
        preview: [{ status: "unavailable" }],
        previewErrors: [{ category: "preview", message: "Image 1 (bmp) preview error: This browser cannot preview the converted BMP." }],
        errors: [{ category: "preview", message: "Image 1 (bmp) preview error: This browser cannot preview the converted BMP." }],
      };
    }
    return { ok: true, resultCount: 1, results: [{ format, filename, bytes: 100, contentType: `image/${extension}` }], preview: [{ status: "rendered", width: 1, height: 1 }] };
  };
  runner.verifyImageConverterHistoryPreview = async (filename) => {
    if (/\.bmp$/i.test(filename)) throw new Error(`Saved image preview error for ${filename}: This image cannot be previewed in this browser.`);
    return { previewStatus: "rendered", previewWidth: 1, previewHeight: 1 };
  };
  runner.waitForAutomationCondition = async () => ({ ok: true, historyItemVisible: true, width: 1, height: 1, actions: { preview: true, download: true, edit: true, delete: true } });
  runner.cleanupImageConverterAutomationHistory = async () => { cleaned = true; return { ok: true }; };
  const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
  const result = await runner.runImageConverterJourney(target, page, definition, "local-connected", null, new AbortController().signal, flow, async () => {});
  const expectedFormats = IMAGE_CONVERTER_FORMATS.map((format) => format.value);
  assert.equal(result.status, "failed");
  assert.equal(cleaned, true);
  assert.deepEqual(selectedOutputs.slice(-expectedFormats.length), expectedFormats);
  assert.ok(resultChecks.every((check) => check.options?.allowPreviewErrors === true));
  assert.match(result.errors.map((error) => error.message).join(" "), /BMP.*preview error/i);
  assert.equal(result.steps.find((step) => step.stepId === "history-preview-bmp").status, "failed");
});

test("Local-agent per-image verification resolves Original to the uploaded GIF", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-per-image-original", dialog: {} });
  const definition = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-batch-per-image");
  const page = { path: "/image-converter" };
  const target = { id: "production", baseUrl: "https://native-media-agent.vercel.app" };
  const verified = [];
  runner.navigate = async () => ({ httpStatus: 200, loadError: null, resourceErrors: [], inspection: { finalUrl: target.baseUrl } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 1, fallbackVisible: false });
  runner.selectProcessingMode = async () => ({ available: true, selected: true, ready: true });
  runner.injectImageConverterFiles = async (formats) => ({ names: formats.map((format, index) => `fixture-${index}.${format}`), count: formats.length });
  runner.selectImageConverterOutput = async () => ({ ok: true });
  runner.confirmImageConverterJpegTransparency = async () => ({ ok: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  runner.inspectImageConverter = async () => ({ ok: true });
  runner.waitForImageConverterResults = async (expected, inputs, options) => { verified.push({ expected, inputs, options }); return { ok: true, resultCount: 1 }; };
  const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };

  const result = await runner.runImageConverterJourney(target, page, definition, "local-connected", { status: "passed", httpStatus: 200, errors: [], warnings: [] }, new AbortController().signal, flow, async () => {});

  assert.equal(result.status, "passed");
  assert.deepEqual(verified, [
    { expected: ["jpeg"], inputs: ["jpeg"], options: { resultIndex: 0, timeoutMs: 10000 } },
    { expected: ["png"], inputs: ["png"], options: { resultIndex: 1, timeoutMs: 10000 } },
    { expected: ["original"], inputs: ["gif"], options: { resultIndex: 2, timeoutMs: 10000 } },
  ]);
});

test("batch verification uses separate dots, retries once, and continues after a failed result", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-batch-retry", dialog: {} });
  const definition = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-batch-shared");
  const page = { path: "/image-converter" };
  const target = { id: "production", baseUrl: "https://native-media-agent.vercel.app" };
  const attempts = [];
  runner.navigate = async () => ({ httpStatus: 200, loadError: null, resourceErrors: [], inspection: { finalUrl: target.baseUrl } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 1, fallbackVisible: false });
  runner.selectProcessingMode = async () => ({ available: true, selected: true, ready: true });
  runner.injectImageConverterFiles = async () => ({ names: ["fixture-1.jpeg", "fixture-2.png", "fixture-3.gif"], count: 3 });
  runner.selectImageConverterOutput = async () => ({ ok: true });
  runner.enableSharedImageSetting = async () => ({ ok: true });
  runner.setImageConverterTarget = async () => ({ ok: true });
  runner.inspectImageConverter = async () => ({ ok: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  runner.cleanupImageConverterAutomationHistory = async () => ({ ok: true });
  runner.waitForImageConverterResults = async (expected, inputs, options) => {
    attempts.push({ expected, inputs, options });
    if (options.resultIndex === 1) throw new Error("Downloadable image result 2 was not ready.");
    return { ok: true, resultCount: 3, results: [{ format: expected[0] }] };
  };
  const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };

  const result = await runner.runImageConverterJourney(target, page, definition, "local-connected", { status: "passed", httpStatus: 200, errors: [], warnings: [] }, new AbortController().signal, flow, async () => {});

  assert.equal(result.status, "failed");
  assert.deepEqual(result.steps.slice(-3).map((step) => [step.stepId, step.status]), [
    ["verify-result-1", "passed"],
    ["verify-result-2", "failed"],
    ["verify-result-3", "passed"],
  ]);
  assert.deepEqual(attempts.map((attempt) => attempt.options.resultIndex), [0, 1, 1, 2]);
  assert.ok(result.steps.every((step) => step.status !== "skipped"));
});

test("a successful retry updates only the failed result step and records one warning", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-image-batch-retry-warning", dialog: {} });
  const definition = IMAGE_CONVERTER_FLOW_DEFINITIONS.find((flow) => flow.id === "image-converter-batch-shared");
  const page = { path: "/image-converter" };
  const target = { id: "production", baseUrl: "https://native-media-agent.vercel.app" };
  const attempts = [];
  let failedResultAttempts = 0;
  runner.navigate = async () => ({ httpStatus: 200, loadError: null, resourceErrors: [], inspection: { finalUrl: target.baseUrl } });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 1, fallbackVisible: false });
  runner.selectProcessingMode = async () => ({ available: true, selected: true, ready: true });
  runner.injectImageConverterFiles = async () => ({ names: ["fixture-1.jpeg", "fixture-2.png", "fixture-3.gif"], count: 3 });
  runner.selectImageConverterOutput = async () => ({ ok: true });
  runner.enableSharedImageSetting = async () => ({ ok: true });
  runner.setImageConverterTarget = async () => ({ ok: true });
  runner.inspectImageConverter = async () => ({ ok: true });
  runner.clickAutomationControl = async () => ({ ok: true });
  runner.cleanupImageConverterAutomationHistory = async () => ({ ok: true });
  runner.waitForImageConverterResults = async (expected, inputs, options) => {
    attempts.push({ expected, inputs, options });
    if (options.resultIndex === 1 && failedResultAttempts++ === 0) throw new Error("Downloadable image result 2 was not ready.");
    return { ok: true, resultCount: 3, results: [{ format: expected[0] }] };
  };
  const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: "local-connected", status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };

  const result = await runner.runImageConverterJourney(target, page, definition, "local-connected", { status: "passed", httpStatus: 200, errors: [], warnings: [] }, new AbortController().signal, flow, async () => {});

  assert.equal(result.status, "warning");
  assert.deepEqual(result.steps.slice(-3).map((step) => [step.stepId, step.status]), [
    ["verify-result-1", "passed"],
    ["verify-result-2", "warning"],
    ["verify-result-3", "passed"],
  ]);
  assert.equal(result.steps.filter((step) => step.stepId === "verify-result-2").length, 1);
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0].message, /succeeded after one retry/i);
  assert.deepEqual(attempts.map((attempt) => attempt.options.resultIndex), [0, 1, 1, 2]);
});

test("usable pages ignore same-origin app.css aborts after a successful render", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-app-css", dialog: {} });
  runner.navigate = async () => ({
    loadError: null,
    downloadStarted: false,
    httpStatus: 200,
    consoleMessages: [],
    rendererErrors: [],
    resourceErrors: [{ category: "resource", url: "https://native-media-agent.vercel.app/app.css", message: "net::ERR_ABORTED at https://native-media-agent.vercel.app/app.css" }],
    inspection: { finalUrl: "https://native-media-agent.vercel.app/pdf-editor", title: "PDF editor", rootPresent: true, bodyText: "PDF editor", fontChecks: [] },
  });
  const result = await runner.runPage({ id: "production", baseUrl: "https://native-media-agent.vercel.app" }, "/pdf-editor", new AbortController().signal, {}, 0, 1, () => {}, "app-css");
  assert.equal(result.status, "passed");
  assert.deepEqual(result.warnings, []);
});

test("page automation ignores Electron host CSP diagnostics", () => {
  assert.equal(isElectronAutomationSecurityWarning({
    sourceId: "node:electron/js2c/sandbox_bundle",
    message: "%cElectron Security Warning (Insecure Content-Security-Policy) font-weight: bold;",
  }), true);
  assert.equal(isElectronAutomationSecurityWarning({
    sourceId: "https://native-media-agent.vercel.app/_next/static/chunk.js",
    message: "Electron Security Warning (Insecure Content-Security-Policy)",
  }), false);
});

test("usable flows ignore aborted external ad resources", () => {
  const warnings = filterNonBlockingResourceWarnings([
    { category: "resource", url: "https://bauval.org/ad.js", message: "net::ERR_ABORTED at https://bauval.org/ad.js" },
    { category: "resource", url: "https://native-media-agent.vercel.app/app.css", message: "net::ERR_ABORTED at https://native-media-agent.vercel.app/app.css" },
    { category: "resource", url: "https://native-media-agent.vercel.app/api/capabilities", message: "net::ERR_FAILED at https://native-media-agent.vercel.app/api/capabilities" },
  ], { pageIsUsable: true, pageUrl: "https://native-media-agent.vercel.app/pdf-editor" });
  assert.deepEqual(warnings, [{ category: "resource", url: "https://native-media-agent.vercel.app/api/capabilities", message: "net::ERR_FAILED at https://native-media-agent.vercel.app/api/capabilities" }]);
});

test("usable pages ignore cancelled resource requests even when Chromium omits the URL", () => {
  const warnings = filterNonBlockingResourceWarnings([
    { category: "resource", url: "", message: "net::ERR_ABORTED" },
  ], { pageIsUsable: true, pageUrl: "https://native-media-agent.vercel.app/pdf-editor" });
  assert.deepEqual(warnings, []);
});

test("PDF worker resource noise is ignored only after the endpoint is verified", () => {
  const resource = [{ category: "resource", url: "https://native-media-agent.vercel.app/api/pdf/worker", message: "net::ERR_FAILED at https://native-media-agent.vercel.app/api/pdf/worker" }];
  assert.equal(filterNonBlockingResourceWarnings(resource, { pageIsUsable: true, pageUrl: "https://native-media-agent.vercel.app/pdf-editor", pdfWorkerReady: false }).length, 1);
  assert.deepEqual(filterNonBlockingResourceWarnings(resource, { pageIsUsable: true, pageUrl: "https://native-media-agent.vercel.app/pdf-editor", pdfWorkerReady: true }), []);
});

test("mobile navigation compiles the post-navigation font inspection script", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-mobile-inspection", dialog: {} });
  let evaluatedScript = "";
  runner.mobileClient = {
    onEvent() { return () => {}; },
    async navigate() { return { navigation: {} }; },
    async evaluate(script) {
      evaluatedScript = script;
      new Function(`return (async()=>{${script}})()`);
      return { finalUrl: "https://native-media-agent.vercel.app/pdf-editor", title: "PDF editor", bodyText: "PDF editor", rootPresent: true, fontChecks: [{ family: "DM Sans", loaded: true }] };
    },
  };
  const result = await runner.navigate("https://native-media-agent.vercel.app/pdf-editor", new AbortController().signal, { ignoreLocalAgentDiscovery: true });
  assert.equal(result.loadError, "");
  assert.match(evaluatedScript, /const shorthand = weight \+ ' 16px \"' \+ family \+ '\"'/);
});

test("mobile navigation filters cancelled resources and expected Local-agent discovery failures after a usable page loads", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-mobile-resources", dialog: {} });
  let listener;
  runner.mobileClient = {
    onEvent(callback) { listener = callback; return () => { listener = null; }; },
    async navigate() {
      listener?.({ method: "Network.requestWillBeSent", params: { requestId: "agent", request: { url: "http://127.0.0.1:4789/v1/health" } } });
      listener?.({ method: "Network.loadingFailed", params: { requestId: "agent", errorText: "net::ERR_CONNECTION_REFUSED" } });
      listener?.({ method: "Network.requestWillBeSent", params: { requestId: "history", request: { url: "http://127.0.0.1:4789/v1/history?tool=image-converter" } } });
      listener?.({ method: "Network.loadingFailed", params: { requestId: "history", errorText: "net::ERR_FAILED" } });
      listener?.({ method: "Network.requestWillBeSent", params: { requestId: "ad", request: { url: "https://ads.example.test/ad.js" } } });
      listener?.({ method: "Network.loadingFailed", params: { requestId: "ad", errorText: "net::ERR_ABORTED" } });
      listener?.({ method: "Network.requestWillBeSent", params: { requestId: "real", request: { url: "https://native-media-agent.vercel.app/_next/static/chunk.js" } } });
      listener?.({ method: "Network.loadingFailed", params: { requestId: "real", errorText: "net::ERR_FAILED" } });
      listener?.({ method: "Network.responseReceived", params: { type: "Document", response: { url: "https://native-media-agent.vercel.app/pdf-editor", status: 200 } } });
      return { navigation: {} };
    },
    async evaluate() {
      return { finalUrl: "https://native-media-agent.vercel.app/pdf-editor", title: "PDF editor", bodyText: "PDF editor", rootPresent: true, fontChecks: [{ family: "DM Sans", loaded: true }] };
    },
  };
  const result = await runner.navigate("https://native-media-agent.vercel.app/pdf-editor", new AbortController().signal, { ignoreLocalAgentDiscovery: true });
  assert.deepEqual(result.resourceErrors, [{ category: "resource", url: "https://native-media-agent.vercel.app/_next/static/chunk.js", message: "net::ERR_FAILED" }]);
});

test("automation control lookup includes accessible names for icon-only controls", async () => {
  let script = "";
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-accessible-controls", dialog: {} });
  runner.window = {
    isDestroyed: () => false,
    webContents: {
      executeJavaScript: async (value) => { script = value; return { ok: true }; },
    },
  };
  await runner.clickAutomationControl({ text: "Open other PDF tools", selector: 'button[aria-label="Open other PDF tools"]' });
  assert.match(script, /getAttribute\("aria-label"\)/);
  assert.match(script, /getAttribute\("title"\)/);
});

test("PDF object automation uses the rendered copy and paste menu controls", async () => {
  const calls = [];
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-object-clipboard", dialog: {} });
  runner.selectPdfEditorObject = async (type) => { calls.push(["select", type]); return { ok: true, type }; };
  runner.clickAutomationControl = async ({ text }) => { calls.push(["click", text]); return { ok: true }; };

  await runner.copyPdfEditorObject("image");
  await runner.pastePdfEditorObject("text");

  assert.deepEqual(calls, [
    ["select", "image"],
    ["click", "Open other PDF tools"],
    ["click", "Copy selected image"],
    ["click", "Open other PDF tools"],
    ["click", "Paste text box"],
  ]);
  const source = await fs.readFile(new URL("../agent/page-automation.cjs", import.meta.url), "utf8");
  assert.match(source, /objectsByPage\|\|\[\]\)\.find\(\(page\)=>page\.pageIndex===2\)/);
});

test("font automation focuses the new text box before waiting for its font selector", async () => {
  const source = await fs.readFile(new URL("../agent/page-automation.cjs", import.meta.url), "utf8");
  const activation = source.indexOf("The new text box editor was not found.");
  const selector = source.indexOf("select[aria-label^=\"Font for text\"]");
  assert.ok(activation >= 0);
  assert.ok(source.indexOf("box.dispatchEvent(new PointerEvent(\"pointerdown\"", activation) > activation);
  assert.ok(selector > activation);
  assert.match(source, /could not be focused for editing/);
});

test("font preview verification uses pre-export font evidence instead of removed editor text boxes", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-font-preview", dialog: {} });
  runner.pdfEditorFontEvidence = {
    observedFonts: PDF_EDITOR_AUTOMATION_FONTS.map((font) => `"${font.cssNeedle}"`),
  };
  let script = "";
  runner.waitForAutomationCondition = async (value) => {
    script = value;
    return { ok: true, renderedPages: 1 };
  };
  const result = await runner.verifyPdfEditorFontPreview();
  assert.equal(result.verification, "pre-export font evidence and rendered PDF preview");
  assert.equal(result.renderedPages, 1);
  assert.deepEqual(result.expectedFonts, PDF_EDITOR_AUTOMATION_FONTS.map((font) => font.value));
  assert.doesNotMatch(script, /textObjects|inspectPdfEditorObjects/);
});

test("font evidence reports incomplete or mismatched selections", () => {
  const result = validatePdfEditorFontEvidence(PDF_EDITOR_AUTOMATION_FONTS, ["arial, helvetica, sans-serif"]);
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, PDF_EDITOR_AUTOMATION_FONTS.length - 1);
});

test("PDF export verification reads the result summary page count", async () => {
  let script = "";
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-pdf-count", dialog: {} });
  runner.window = {
    isDestroyed: () => false,
    webContents: {
      executeJavaScript: async (value) => {
        script = value;
        return { ok: true, pdfHeader: true, downloadUrl: "blob:automation", pageCount: 2 };
      },
    },
  };
  const result = await runner.exportPdfAndVerify(new AbortController().signal, 2);
  assert.equal(result.pageCount, 2);
  assert.match(script, /result-summary/);
  assert.match(script, /explicitPageCount/);
  assert.doesNotMatch(script, /body\.match\(\/Pages\?/);
});

test("disconnected page flows stop and restore a running agent", async () => {
  let stopped = false;
  let started = false;
  const runner = new PageAutomationRunner({
    BrowserWindow: null,
    preloadPath: "",
    userDataPath: "/tmp/page-flow-disconnected",
    dialog: {},
    getAgentState: async () => ({ running: true, jobs: [] }),
    stopAgent: async () => { stopped = true; },
    startAgent: async () => { started = true; },
  });
  runner.createWindow = async () => {};
  runner.closeWindow = async () => {};
  runner.runPage = async (_target, route) => ({ kind: "page", path: route, method: "GET", status: "warning", httpStatus: 200, durationMs: 1, errors: [], warnings: [{ category: "resource", message: "A non-blocking resource warning" }] });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 3, expectedCount: 2, expectedTotal: 2, hasModeText: true, fallbackVisible: true });
  runner.runFlowApiChecks = async () => [];
  const result = await runner.run({ runKind: "flows", targetMode: "local", localUrl: "http://localhost:3000", pagePath: "/pdf-editor", flowIds: ["pdf-editor-smoke"], processingMode: "local-disconnected", saveReport: false });
  assert.equal(result.report.flowSummary.warnings, 1);
  assert.equal(stopped, true);
  assert.equal(started, true);
  assert.deepEqual(result.report.flows[0].flows[0].steps.map((step) => step.stepId), ["open-page", "usable-ui", "page-apis"]);
});

test("page automation fingerprints normalize equivalent issue messages", () => {
  const first = issueFingerprint({ target: "http://localhost:3000", method: "GET", path: "/x", category: "http", httpStatus: 500, message: "Job 123456789 failed" });
  const second = issueFingerprint({ target: "http://localhost:3000", method: "GET", path: "/x", category: "http", httpStatus: 500, message: "Job abcdef012 failed" });
  assert.equal(first, second);
});

test("page automation assigns active issues to stable severity buckets", () => {
  assert.equal(issueBucket({ severity: "failed", category: "application" }), "critical");
  assert.equal(issueBucket({ severity: "failed", category: "fixture" }), "error");
  assert.equal(issueBucket({ severity: "warning", category: "resource" }), "warning");
});

test("page automation compares the latest two runs by stable issue fingerprint", () => {
  const previous = failedReport("previous");
  previous.targets[0].routes.push({
    kind: "page",
    path: "/warning-only",
    method: "GET",
    status: "warning",
    httpStatus: 200,
    errors: [],
    warnings: [{ category: "resource", message: "A resource warning" }],
  });
  const current = failedReport("current", false);
  current.targets[0].routes.push({
    kind: "page",
    path: "/new-route",
    method: "GET",
    status: "failed",
    httpStatus: 503,
    errors: [{ category: "http", message: "Service unavailable" }],
    warnings: [],
  });
  const comparison = compareReports(current, previous);
  assert.equal(comparison.summary.newIssues, 1);
  assert.equal(comparison.summary.fixedIssues, 1);
  assert.equal(comparison.summary.unchangedIssues, 0);
  assert.equal(comparison.newIssues[0].path, "/new-route");
  assert.equal(comparison.fixedIssues[0].path, "/pdf-editor");
  assert.equal(comparison.fixedIssues.some((issue) => issue.path === "/warning-only"), false);
});

test("page automation publishes a partial report after each completed route", () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-progress", dialog: {} });
  const report = { runId: "live", startedAt: "2026-12-18T00:00:00.000Z", finishedAt: null, targets: [], summary: null };
  const target = { id: "local", baseUrl: "http://localhost:3000" };
  const targetResult = { ...target, routes: [] };
  report.targets.push(targetResult);
  const progress = [];
  runner.publishRoute(report, target, targetResult, { path: "/", method: "GET", status: "passed", httpStatus: 200, errors: [], warnings: [] }, (value) => progress.push(value), "live", "page", 1, 2);
  assert.equal(progress.length, 1);
  assert.equal(progress[0].report.targets[0].routes.length, 1);
  assert.equal(progress[0].report.summary.passed, 1);
  assert.equal(progress[0].completedRoute.path, "/");
});

test("protected routes are skipped when Admin credentials are omitted", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-protected-skip", dialog: {} });
  runner.createWindow = async () => {};
  runner.discoverRoutes = async () => ["/admin", "/license-admin"];
  runner.runPage = async (_target, route) => ({ kind: "page", path: route, method: "GET", status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] });
  const report = { runId: "protected-skip", startedAt: "2026-12-18T00:00:00.000Z", finishedAt: null, targets: [], summary: null };
  await runner.runTarget({ id: "production", baseUrl: "https://native-media-agent.vercel.app" }, {}, new AbortController().signal, () => {}, "protected-skip", report);
  const protectedRoutes = report.targets[0].routes.filter((route) => ["/admin", "/license-admin"].includes(route.path));
  assert.equal(protectedRoutes.length, 2);
  assert.deepEqual(protectedRoutes.map((route) => route.status), ["skipped", "skipped"]);
  assert.ok(protectedRoutes.every((route) => !route.errors.length));
  assert.ok(protectedRoutes.every((route) => /credentials were not provided/i.test(route.skipReason)));
});

test("page automation keeps the browser hidden and cancels downloads", async () => {
  let options;
  let downloadHandler;
  const session = {
    on(name, handler) { if (name === "will-download") downloadHandler = handler; },
    webRequest: { onCompleted() {}, onErrorOccurred() {}, removeListener() {} },
  };
  class FakeBrowserWindow {
    constructor(value) {
      options = value;
      this.webContents = { session, setWindowOpenHandler() {} };
    }

    isDestroyed() { return false; }
    destroy() {}
  }
  const runner = new PageAutomationRunner({ BrowserWindow: FakeBrowserWindow, preloadPath: "", userDataPath: "/tmp/page-automation-hidden", dialog: {} });
  await runner.createWindow();
  assert.equal(options.show, false);
  assert.equal(options.skipTaskbar, true);
  assert.equal(options.focusable, false);
  let prevented = false;
  downloadHandler({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  await runner.createWindow({ show: true });
  assert.equal(options.skipTaskbar, false);
  assert.equal(options.focusable, true);
});

test("cancelling an active run aborts it and closes the automation surface immediately", () => {
  let destroyed = false;
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-cancel", dialog: {} });
  const controller = new AbortController();
  runner.active = { runId: "cancel-test", controller };
  runner.abortController = controller;
  runner.window = {
    isDestroyed: () => destroyed,
    destroy() { destroyed = true; },
  };

  assert.deepEqual(runner.cancel(), { ok: true, active: true, requested: true });
  assert.equal(controller.signal.aborted, true);
  assert.equal(destroyed, true);
  assert.equal(runner.window, null);
});

test("cancelling a pending browser script lets the active run finish", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-cancel-pending-script", dialog: {} });
  let destroyed = false;
  runner.createWindow = async () => {
    runner.window = {
      isDestroyed: () => destroyed,
      destroy() { destroyed = true; },
      webContents: { executeJavaScript: () => new Promise(() => {}) },
    };
  };
  runner.runTarget = async () => {
    await runner.createWindow();
    await runner.executeAutomationBrowserScript("return new Promise(() => {})");
  };

  const runPromise = runner.run({ targetMode: "production", saveReport: false });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(runner.active);
  runner.cancel();

  const result = await Promise.race([
    runPromise,
    new Promise((resolve) => setTimeout(() => resolve(null), 1000)),
  ]);
  assert.ok(result, "the cancelled run should resolve instead of hanging");
  assert.equal(result.report.cancelled, true);
  assert.match(result.report.error, /Automation cancelled/);
  assert.equal(destroyed, true);
});

test("cancelling without an active run is a no-op", () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-cancel-idle", dialog: {} });
  assert.deepEqual(runner.cancel(), { ok: false, active: false, requested: false });
});

test("skipping an active flow aborts only that flow and records user-skipped steps", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-skip-flow", dialog: {} });
  const runController = new AbortController();
  const flowController = new AbortController();
  const flow = {
    flowId: "flow-a",
    stepPlan: [
      { stepId: "first", name: "First step" },
      { stepId: "second", name: "Second step" },
    ],
    steps: [{ stepId: "first", name: "First step", status: "passed", errors: [], warnings: [] }],
    errors: [],
    warnings: [],
    status: "running",
  };
  runner.active = {
    runId: "skip-test",
    controller: runController,
    currentFlow: { targetId: "production", flowId: "flow-a", controller: flowController, skipRequested: false },
  };

  assert.deepEqual(runner.skipFlow("production", "flow-a"), {
    ok: true,
    active: true,
    requested: true,
    targetId: "production",
    flowId: "flow-a",
  });
  assert.equal(flowController.signal.aborted, true);
  assert.equal(runController.signal.aborted, false);
  assert.equal(runner.active.currentFlow.skipRequested, true);

  const emitted = [];
  await runner.markFlowSkipped(flow, { steps: flow.stepPlan }, async (_updatedFlow, step) => emitted.push(step));
  assert.equal(flow.status, "skipped");
  assert.equal(flow.skipReason, "User skipped this flow.");
  assert.deepEqual(emitted.map((step) => step.stepId), ["second"]);
  assert.equal(emitted[0].status, "skipped");
  assert.equal(emitted[0].skipReason, "User skipped this flow.");
});

test("skipping one flow lets the following selected flow continue", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-skip-continue", dialog: {} });
  runner.createWindow = async () => { runner.window = { isDestroyed: () => false }; };
  runner.closeWindow = async () => { runner.window = null; };
  runner.runPage = async () => ({ kind: "page", path: "/pdf-editor", method: "GET", status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] });
  runner.selectProcessingMode = async () => ({ selected: true, available: true, ready: true });
  runner.runSmokeFlow = async (_target, _page, _definition, _mode, _preflight, signal, flow, onStep) => {
    const step = { stepId: "open-page", name: "Open page", status: "passed", errors: [], warnings: [] };
    flow.steps.push(step);
    await onStep(flow, step);
    if (signal.aborted) throw new Error("Automation flow skipped.");
    flow.status = "passed";
    return flow;
  };
  runner.runPdfEditorJourney = async (_target, _page, definition, _mode, _preflight, _signal, flow, onStep) => {
    for (const definitionStep of definition.steps) {
      const step = { stepId: definitionStep.id, name: definitionStep.name, status: "passed", errors: [], warnings: [] };
      flow.steps.push(step);
      await onStep(flow, step);
    }
    flow.status = "passed";
    return flow;
  };
  let skipRequested = false;
  const result = await runner.run({
    runKind: "flows",
    pagePath: "/pdf-editor",
    flowIds: ["pdf-editor-smoke", "pdf-editor-blank-page-export"],
    processingMode: "browser",
    targetMode: "production",
    saveReport: false,
  }, (value) => {
    if (!skipRequested && value.phase === "flow-step" && value.flowId === "pdf-editor-smoke") {
      skipRequested = true;
      runner.skipFlow("production", "pdf-editor-smoke");
    }
  });
  const flows = result.report.flows[0].flows;
  assert.deepEqual(flows.map((flow) => flow.status), ["skipped", "passed"]);
  assert.equal(result.report.cancelled, false);
  assert.equal(result.report.flowSummary.skipped, 1);
  assert.equal(result.report.flowSummary.passed, 1);
  assert.match(flows[0].skipReason, /User skipped this flow/);
  assert.equal(flows[1].steps.length, flows[1].stepPlan.length);
});

test("local-connected flows establish the agent session inside the automation browser", async () => {
  const runner = new PageAutomationRunner({
    BrowserWindow: null,
    preloadPath: "",
    userDataPath: "/tmp/page-automation-local-connect",
    dialog: {},
    agentBaseUrl: "https://127.0.0.1:4799",
  });
  const navigations = [];
  const scripts = [];
  let scriptCall = 0;
  runner.window = {
    isDestroyed: () => false,
    webContents: {
      executeJavaScript: async (script) => {
        scripts.push(script);
        scriptCall += 1;
        return scriptCall === 1 ? { changed: true } : { connected: true, available: true };
      },
    },
  };
  runner.navigate = async (url) => { navigations.push(url); };
  const result = await runner.connectLocalAgent("http://localhost:3000", new AbortController().signal);
  assert.equal(result.connected, true);
  assert.deepEqual(navigations, ["http://localhost:3000/local-agent", "http://localhost:3000/local-agent"]);
  assert.equal(scripts.length, 2);
  assert.match(scripts[0], /media-toolbox-agent-base/);
  assert.ok(scripts[0].includes("https://127.0.0.1:4799"));
});

test("local-connected flows stop before target navigation when the hidden-agent handshake fails", async () => {
  const order = [];
  const runner = new PageAutomationRunner({
    BrowserWindow: null,
    preloadPath: "",
    userDataPath: "/tmp/page-automation-local-connect-gate",
    dialog: {},
  });
  runner.createWindow = async () => { order.push("create-window"); };
  runner.closeWindow = async () => { order.push("close-window"); };
  runner.connectLocalAgent = async () => {
    order.push("connect-local-agent");
    throw new Error("The Local agent did not become connected in the automation browser.");
  };
  runner.runPage = async () => {
    order.push("run-page");
    throw new Error("Target navigation must not start before Local agent connection.");
  };

  const result = await runner.run({
    runKind: "flows",
    targetMode: "production",
    pagePath: "/image-converter",
    flowIds: ["image-converter-smoke"],
    processingMode: "local-connected",
    saveReport: false,
  });

  assert.deepEqual(order, ["create-window", "connect-local-agent", "close-window"]);
  assert.match(result.report.error, /Local agent did not become connected/);
  assert.equal(result.report.targets.length, 1);
  assert.equal(result.report.targets[0].routes.length, 0);
  assert.equal(result.report.flows[0].flows.length, 0);
});

test("page automation treats intercepted installer downloads as successful routes", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-download-route", dialog: {} });
  let checked = false;
  runner.navigate = async () => { throw new Error("download routes should not be inspected as HTML pages"); };
  runner.checkInstallerDownload = async () => {
    checked = true;
    return { ok: true, httpStatus: 200, finalUrl: "https://github.com/example/NativeMedia-Agent.AppImage", assetName: "NativeMedia-Agent.AppImage" };
  };
  const result = await runner.runPage({ id: "production", baseUrl: "https://native-media-agent.vercel.app" }, "/downloads/linux", new AbortController().signal, {}, 0, 1, () => {}, "download-route");
  assert.equal(checked, true);
  assert.equal(result.status, "passed");
  assert.equal(result.httpStatus, 200);
  assert.equal(result.finalUrl, "https://github.com/example/NativeMedia-Agent.AppImage");
  assert.equal(result.assetName, "NativeMedia-Agent.AppImage");
  assert.equal(result.errors.length, 0);
});

test("installer download checks follow redirects with HEAD without downloading the asset", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-download-head", dialog: {} });
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (_url, options) => {
    request = options;
    return new Response(null, {
      status: 200,
      headers: { "content-disposition": "attachment; filename=NativeMedia-Agent-1.6.1-arm64.dmg" },
    });
  };
  try {
    const result = await runner.checkInstallerDownload({ id: "production", baseUrl: "https://native-media-agent.vercel.app" }, "/downloads/macos", new AbortController().signal);
    assert.equal(request.method, "HEAD");
    assert.equal(request.redirect, "follow");
    assert.equal(result.status, undefined);
    assert.equal(result.ok, true);
    assert.equal(result.assetName, "nativemedia-agent-1.6.1-arm64.dmg");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("page automation atomically saves reports and removes resolved issues", async () => {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), "page-automation-test-"));
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath, dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) } });
  const first = await runner.saveReport(failedReport("first"));
  assert.equal(first.activeIssues.length, 1);
  assert.equal(first.resolvedCount, 0);
  const issueId = first.activeIssues[0].id;
  assert.match(await fs.readFile(path.join(first.folder, "issues", "critical", `${issueId}.json`), "utf8"), /application/);
  assert.match(await fs.readFile(first.reportFile, "utf8"), /application/);
  assert.match(await fs.readFile(first.htmlFile, "utf8"), /HTTP status groups/);
  const movedReport = failedReport("moved");
  movedReport.targets[0].routes[0].status = "warning";
  movedReport.targets[0].routes[0].errors = [];
  movedReport.targets[0].routes[0].warnings = [{ category: "application", message: "Application error" }];
  const moved = await runner.saveReport(movedReport);
  assert.equal(moved.activeIssues.length, 1);
  assert.match(await fs.readFile(path.join(moved.folder, "issues", "warning", `${issueId}.json`), "utf8"), /application/);
  await assert.rejects(fs.readFile(path.join(moved.folder, "issues", "critical", `${issueId}.json`), "utf8"));
  const second = await runner.saveReport(failedReport("second", false));
  assert.equal(second.activeIssues.length, 0);
  assert.equal(second.resolvedCount, 1);
  await assert.rejects(fs.readFile(path.join(second.folder, "issues", "warning", `${issueId}.json`), "utf8"));
  assert.deepEqual((await runner.getStoredState()).activeIssues, []);
  await fs.rm(userDataPath, { recursive: true, force: true });
});

test("cancelled automation does not create active shutdown issues or resolve existing issues", async () => {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), "page-automation-cancelled-save-"));
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath, dialog: {} });
  const existing = await runner.saveReport(failedReport("existing"));
  const cancelled = failedReport("cancelled");
  cancelled.cancelled = true;
  cancelled.targets[0].routes[0].errors = [
    { category: "navigation", message: "Automation cancelled." },
    { category: "renderer-crash", message: "Object has been destroyed" },
  ];
  const saved = await runner.saveReport(cancelled);
  assert.equal(saved.activeIssues.length, existing.activeIssues.length);
  assert.equal(saved.resolvedCount, 0);
  assert.deepEqual(issueRecords(cancelled), []);
  assert.equal((await runner.getStoredState()).activeIssues.length, 1);
  await fs.rm(userDataPath, { recursive: true, force: true });
});

test("stored cancellation artifacts are removed from the active issue index", async () => {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), "page-automation-cancelled-cleanup-"));
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath, dialog: {} });
  const folder = runner.defaultFolder();
  const issue = { id: "cancelled-artifact", bucket: "critical", message: "Object has been destroyed" };
  await runner.atomicWrite(path.join(folder, "active-issues.json"), JSON.stringify({ issues: [issue] }));
  await runner.atomicWrite(path.join(folder, "issues", "critical", `${issue.id}.json`), JSON.stringify(issue));
  const state = await runner.getStoredState();
  assert.deepEqual(state.activeIssues, []);
  await assert.rejects(fs.access(path.join(folder, "issues", "critical", `${issue.id}.json`)));
  await fs.rm(userDataPath, { recursive: true, force: true });
});

test("page automation loads a comparison from the two newest saved runs", async () => {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), "page-automation-comparison-"));
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath, dialog: {} });
  const previous = failedReport("previous");
  previous.startedAt = "2026-12-18T00:00:00.000Z";
  const current = failedReport("current", false);
  current.startedAt = "2026-12-18T01:00:00.000Z";
  current.targets[0].routes.push({ path: "/new-route", method: "GET", status: "failed", httpStatus: 500, errors: [{ category: "http", message: "New failure" }], warnings: [] });
  await runner.saveReport(previous);
  await runner.saveReport(current);
  const value = await runner.getComparison();
  assert.equal(value.reports.length, 2);
  assert.equal(value.comparison.current.runId, "current");
  assert.equal(value.comparison.previous.runId, "previous");
  assert.equal(value.comparison.summary.newIssues, 1);
  assert.equal(value.comparison.summary.fixedIssues, 1);
  await fs.rm(userDataPath, { recursive: true, force: true });
});

test("page automation HTML includes accessible graphical buckets and no credentials", () => {
  const report = failedReport("visual");
  report.targets[0].routes[0].errors[0].message = "Authorization password=secret-token failed";
  const summary = summarize(report);
  const html = reportHtml({ ...report, summary }, [], 0);
  assert.match(html, /2xx/);
  assert.match(html, /5xx/);
  assert.match(html, /Production versus local/);
  assert.doesNotMatch(html, /secret-token/);
});

test("page health summarizes desktop and mobile web vitals separately", () => {
  const webVitals = {
    pages: [
      { targetId: "production", path: "/", desktop: { fcpMs: 900, lcpMs: 1200, tbtMs: 80, cls: 0.04, speedIndexMs: 2100, pltMs: 1400 }, mobile: { fcpMs: 300, lcpMs: 2600, tbtMs: 220, cls: 0.12, speedIndexMs: 3100, pltMs: 3100 } },
      { targetId: "production", path: "/pdf-editor", desktop: { fcpMs: 1100, lcpMs: 1800, tbtMs: 120, cls: 0.06, speedIndexMs: 2600, pltMs: 2000 }, mobile: { fcpMs: 500, lcpMs: 3000, tbtMs: 280, cls: 0.18, speedIndexMs: 3600, pltMs: 3600 } },
    ],
  };
  const summary = summarizeWebVitals(webVitals);
  assert.equal(summary.pages.length, 2);
  assert.equal(summary.averages.desktop.lcpMs, 1500);
  assert.equal(summary.averages.mobile.cls, 0.15);
  assert.equal(summary.averages.desktop.fcpMs, 1000);
  assert.equal(summary.averages.desktop.tbtMs, 100);
  assert.equal(summary.averages.mobile.speedIndexMs, 3350);
  assert.equal(summary.targetAverages[0].targetId, "production");
  assert.equal(summary.averages.desktop.lcpMsRating, "good");
  assert.equal(summary.averages.mobile.lcpMsRating, "needs-improvement");
});

test("missing web vitals remain unavailable instead of becoming zero", () => {
  const summary = summarizeWebVitals({
    pages: [{ targetId: "production", path: "/pdf-editor", desktop: { fcpMs: null, lcpMs: null, tbtMs: null, cls: null, speedIndexMs: null, pltMs: 535 }, mobile: { fcpMs: null, lcpMs: null, tbtMs: null, cls: null, speedIndexMs: null, pltMs: 371 } }],
  });
  assert.equal(summary.averages.desktop.lcpMs, null);
  assert.equal(summary.averages.desktop.cls, null);
  assert.equal(summary.averages.desktop.pltMs, 535);
  assert.equal(summary.averages.desktop.lcpMsRating, "unavailable");
  assert.equal(summary.averages.desktop.clsRating, "unavailable");
  assert.equal(summary.averages.desktop.fcpMsRating, "unavailable");
  assert.equal(summary.averages.desktop.speedIndexMsRating, "unavailable");
});

test("TBT calculates blocking time from long-task overlap in the load window", () => {
  assert.equal(calculateTotalBlockingTime([
    { startTime: 100, duration: 140 },
    { startTime: 500, duration: 40 },
    { startTime: 900, duration: 120 },
    { startTime: 950, duration: 80 },
  ], 150, 1000), 90);
  assert.equal(calculateTotalBlockingTime([{ startTime: 1000, duration: 500 }], 0, 900), 0);
});

test("TBT uses the five-second post-FCP window instead of page-load time", () => {
  assert.deepEqual(getTotalBlockingTimeWindow(1200, 10000), { startTime: 1200, endTime: 6200 });
  assert.equal(getTotalBlockingTimeWindow(null, 3000), null);
  assert.deepEqual(getTotalBlockingTimeWindow(1200, 2000), { startTime: 1200, endTime: 2000 });
  assert.equal(calculateTotalBlockingTime([{ startTime: 4500, duration: 200 }], 1200, 6200), 150);
});

test("TBT can recover long tasks from the Chromium performance trace", () => {
  const entries = extractTraceLongTasks([
    { name: "RunTask", ts: 1_000_000, dur: 140_000 },
    { name: "Paint", ts: 1_100_000, dur: 300_000 },
    { name: "ThreadControllerImpl::RunTask", ts: 1_500_000, dur: 40_000 },
  ], 1_050_000, 50);
  assert.deepEqual(entries, [{ startTime: 0, duration: 140 }]);
});

test("CLS uses the largest five-second session window", () => {
  assert.equal(calculateCumulativeLayoutShift([
    { startTime: 100, value: 0.06 },
    { startTime: 900, value: 0.04 },
    { startTime: 2100, value: 0.08 },
  ]), 0.1);
  assert.ok(Math.abs(calculateCumulativeLayoutShift([
    { startTime: 100, value: 0.06 },
    { startTime: 900, value: 0.04 },
    { startTime: 1800, value: 0.08 },
    { startTime: 2700, value: 0.01 },
    { startTime: 3600, value: 0.01 },
    { startTime: 4500, value: 0.01 },
    { startTime: 5101, value: 0.02 },
  ]) - 0.21) < 1e-9);
  assert.equal(calculateCumulativeLayoutShift([{ startTime: 100, value: 0.4, hadRecentInput: true }]), 0);
});

test("Web Vitals profiles use deterministic Lighthouse-style lab conditions", () => {
  assert.deepEqual(WEB_VITAL_CPU_THROTTLE_RATES, { desktop: 1, mobile: 4 });
  assert.deepEqual(WEB_VITAL_NETWORK_PROFILES.desktop, {
    offline: false,
    latency: 40,
    downloadThroughput: 1250000,
    uploadThroughput: 187500,
    connectionType: "wifi",
  });
  assert.deepEqual(WEB_VITAL_NETWORK_PROFILES.mobile, {
    offline: false,
    latency: 150,
    downloadThroughput: 200000,
    uploadThroughput: 93750,
    connectionType: "cellular3g",
  });
});

test("page health collects desktop and mobile measurements per page and publishes both", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-health-vitals", dialog: {} });
  const configuredProfiles = [];
  runner.setPerformanceViewport = async (profile) => {
    configuredProfiles.push(profile);
    return { ok: true };
  };
  runner.clearPerformanceViewport = async () => {};
  runner.navigate = async () => ({ inspection: { finalUrl: "https://native-media-agent.vercel.app/pdf-editor" }, httpStatus: 200 });
  runner.measureWebVitals = async (profile) => profile === "desktop"
    ? { fcpMs: 900, lcpMs: 1200, tbtMs: 80, cls: 0.04, speedIndexMs: 2100, pltMs: 1400, status: "passed", errors: [], warnings: [] }
    : { fcpMs: 500, lcpMs: 2800, tbtMs: 240, cls: 0.13, speedIndexMs: 3200, pltMs: 3200, status: "passed", errors: [], warnings: [] };
  const report = { targets: [], webVitals: { profiles: ["desktop", "mobile"], pages: [], averages: {}, targetAverages: [] } };
  const progress = [];
  await runner.collectWebVitalsForPage(
    { id: "production", baseUrl: "https://native-media-agent.vercel.app" },
    "/pdf-editor",
    { status: "passed", httpStatus: 200 },
    new AbortController().signal,
    report,
    (value) => progress.push(value),
    "vitals-run",
    33,
    100,
  );
  assert.deepEqual(configuredProfiles, ["desktop", "mobile"]);
  assert.equal(report.webVitals.pages.length, 1);
  assert.equal(report.webVitals.pages[0].desktop.lcpMs, 1200);
  assert.equal(report.webVitals.pages[0].desktop.fcpMs, 900);
  assert.equal(report.webVitals.pages[0].mobile.cls, 0.13);
  assert.equal(report.webVitals.averages.desktop.pltMs, 1400);
  assert.equal(report.webVitals.averages.mobile.pltMs, 3200);
  assert.deepEqual(progress.map((value) => value.profile), ["desktop", "mobile"]);
  assert.ok(progress.every((value) => value.phase === "web-vitals" && value.completedWebVitals));
});

test("page automation HTML includes independent web vitals graphs", () => {
  const report = failedReport("vitals");
  report.webVitals = {
    pages: [{ targetId: "production", path: "/pdf-editor", desktop: { fcpMs: 900, lcpMs: 1200, tbtMs: 80, cls: 0.04, speedIndexMs: 2100, pltMs: 1400 }, mobile: { fcpMs: 500, lcpMs: 2800, tbtMs: 240, cls: 0.13, speedIndexMs: 3200, pltMs: 3200 } }],
  };
  const html = reportHtml({ ...report, summary: summarize(report) }, [], 0);
  assert.match(html, /Web Vitals and performance/);
  assert.match(html, /Desktop/);
  assert.match(html, /Mobile/);
  assert.match(html, /LCP/);
  assert.match(html, /FCP/);
  assert.match(html, /TBT/);
  assert.match(html, /CLS/);
  assert.match(html, /Speed Index/);
  assert.match(html, /PLT/);
  assert.match(html, /vitals-track/);
  assert.doesNotMatch(html, /automation-web-vitals-target-axis/);
});

test("Web Vitals graph axes use metric units instead of percentages", async () => {
  const source = await fs.readFile(new URL("../agent/dashboard-renderer.js", import.meta.url), "utf8");
  assert.match(source, /function formatAutomationVitalAxis\(value, key\)/);
  assert.match(source, /formatAutomationVitalAxis\(value, metric\.key\)/);
  assert.match(source, /Y-axis: auto scale/);
  assert.match(source, /automatically scaled vertical axis/);
  assert.match(source, /automationVitalRating/);
  assert.match(source, /automation-web-vitals-bar \$\{rating\}/);
  assert.doesNotMatch(source, /\$\{tick\}%/);
});

test("Web Vitals graph controls survive report rerenders and automation tab switches", async () => {
  const source = await fs.readFile(new URL("../agent/dashboard-renderer.js", import.meta.url), "utf8");
  assert.match(source, /container\.addEventListener\("click"/);
  assert.match(source, /container\.__automationReport \|\| automationReport/);
  assert.match(source, /target\.__automationReport = report/);
  assert.match(source, /data-web-vitals-profile/);
  assert.match(source, /data-web-vitals-metric/);
});
