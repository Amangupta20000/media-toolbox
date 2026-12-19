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
  compareReports,
  flowIssueFingerprint,
  issueBucket,
  issueFingerprint,
  reportHtml,
  statusGroup,
  summarize,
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

test("page flow catalog registers one smoke flow for every tool page and mode", () => {
  assert.equal(PAGE_FLOW_CATALOG.length, 11);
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
    "/sign-pdf-online",
    "/mock-api",
  ]);
  assert.ok(PAGE_FLOW_CATALOG.every((page) => page.flows.length === 1 && page.flows[0].id.endsWith("-smoke")));
  assert.ok(PAGE_FLOW_CATALOG.every((page) => PAGE_FLOW_MODES.every((mode) => page.flows[0].modes.includes(mode))));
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
  assert.deepEqual(result.report.flows[0].flows[0].steps.map((step) => step.stepId), ["open-page", "usable-ui", "page-apis"]);
  assert.deepEqual(progress.filter((value) => value.phase === "flow-step").map((value) => value.stepId), ["open-page", "usable-ui", "page-apis"]);
  assert.ok(progress.some((value) => value.phase === "flow-step" && value.report.flows[0].flows[0].steps.length === 2));
  assert.ok(progress.some((value) => value.phase === "flow-complete" && value.report.flows[0].flows[0].status === "passed"));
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
  runner.runPage = async (_target, route) => ({ kind: "page", path: route, method: "GET", status: "passed", httpStatus: 200, durationMs: 1, errors: [], warnings: [] });
  runner.inspectPageFlow = async () => ({ rootPresent: true, controls: 3, expectedCount: 2, expectedTotal: 2, hasModeText: true, fallbackVisible: true });
  runner.runFlowApiChecks = async () => [];
  const result = await runner.run({ runKind: "flows", targetMode: "local", localUrl: "http://localhost:3000", pagePath: "/pdf-editor", flowIds: ["pdf-editor-smoke"], processingMode: "local-disconnected", saveReport: false });
  assert.equal(result.report.flowSummary.passed, 1);
  assert.equal(stopped, true);
  assert.equal(started, true);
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

test("local-connected flows establish the agent session inside the automation browser", async () => {
  const runner = new PageAutomationRunner({ BrowserWindow: null, preloadPath: "", userDataPath: "/tmp/page-automation-local-connect", dialog: {} });
  let navigatedTo = "";
  runner.window = { isDestroyed: () => false, webContents: { executeJavaScript: async () => ({ connected: true, available: true }) } };
  runner.navigate = async (url) => { navigatedTo = url; };
  const result = await runner.connectLocalAgent("http://localhost:3000", new AbortController().signal);
  assert.equal(result.connected, true);
  assert.equal(navigatedTo, "http://localhost:3000/local-agent");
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
