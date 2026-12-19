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

const PAGE_FLOW_MODES = Object.freeze(["browser", "local-connected", "local-disconnected"]);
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
  { path: "/sign-pdf-online", label: "Sign PDFs and images", expectedText: ["Sign PDFs and images"] },
  { path: "/mock-api", label: "Mock API", expectedText: ["Mock API"] },
]);

const PAGE_FLOW_CATALOG = Object.freeze(PAGE_FLOW_PAGES.map((page) => ({
  ...page,
  flows: [{
    id: `${page.path.slice(1).replace(/[^a-z0-9]+/gi, "-")}-smoke`,
    label: `${page.label} smoke check`,
    description: "Open the page, verify the application is usable, and check its visible mode state.",
    modes: PAGE_FLOW_MODES,
  }],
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
    return isLoopbackHost(parsed.hostname) && /^\/v1\/(?:health|session|capabilities)$/.test(parsed.pathname);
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
  const summary = { total: results.length, passed: 0, failed: 0, warnings: 0, skipped: 0, cleanupFailures: 0, steps: 0 };
  for (const flow of results) {
    if (flow.status === "passed") summary.passed += 1;
    else if (flow.status === "failed") summary.failed += 1;
    else if (flow.status === "warning") summary.warnings += 1;
    else summary.skipped += 1;
    if (flow.cleanup === "failed") summary.cleanupFailures += 1;
    summary.steps += (flow.steps || []).length;
  }
  return summary;
}

function issueRecords(report, now = new Date().toISOString()) {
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
  return `<!doctype html><html><head><meta charset="utf-8"><title>NativeMedia Agent automation report</title><style>body{font:15px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;margin:32px;color:#d9d4c8;background:#101513}h1,h2{color:#f4efe4}main{max-width:1200px;margin:auto}.cards{display:grid;grid-template-columns:repeat(6,1fr);gap:10px}.card{padding:14px;border:1px solid #6e6045;border-radius:10px;background:#1d211e}.card strong{display:block;font-size:24px}.chart{padding:18px;border:1px solid #6e6045;border-radius:12px;background:#1d211e;margin-top:18px}.bar-row{display:grid;grid-template-columns:180px 1fr 50px;align-items:center;gap:10px;margin:10px 0}.bar{height:12px;border-radius:20px;background:#101513;overflow:hidden}.bar i{display:block;height:100%;border-radius:inherit;background:#9ed6bd}.bar.warning i{background:#d8b46f}table{border-collapse:collapse;width:100%;margin-top:18px}td,th{border-bottom:1px solid #6e6045;padding:9px;text-align:left;vertical-align:top}.failed{color:#ff9f94}.warning{color:#ffe39b}.passed{color:#9ed6bd}li{margin:8px 0}</style></head><body><main><h1>${report.runKind === "flows" ? "Page flow automation report" : "Page health automation report"}</h1><p>Started ${htmlEscape(report.startedAt)} · Finished ${htmlEscape(report.finishedAt || "in progress")} · Resolved automatically: ${resolvedCount}</p><div class="cards"><div class="card"><small>Total</small><strong>${summary.total}</strong></div><div class="card"><small>Passed</small><strong>${summary.passed}</strong></div><div class="card"><small>Failed</small><strong>${summary.failed}</strong></div><div class="card"><small>Warnings</small><strong>${summary.warnings}</strong></div><div class="card"><small>Skipped</small><strong>${summary.skipped}</strong></div><div class="card"><small>Cleanup failures</small><strong>${summary.cleanupFailures}</strong></div></div><section class="chart"><h2>HTTP status groups</h2>${statusRows || "<p>No HTTP responses recorded.</p>"}<h2>Runtime and issue categories</h2>${categoryRows || "<p>No runtime issues recorded.</p>"}</section><section class="chart"><h2>Production versus local</h2><table><thead><tr><th>Target</th><th>Total</th><th>Passed</th><th>Failed</th><th>Warnings</th><th>Cleanup failures</th></tr></thead><tbody>${targetRows || "<tr><td colspan=\"6\">No target results.</td></tr>"}</tbody></table></section>${flowSection}<section class="chart"><h2>Active issues</h2><ul>${issueRows}</ul></section><section class="chart"><h2>Route details</h2><table><thead><tr><th>Target</th><th>Method</th><th>Path</th><th>Status</th><th>HTTP</th><th>Details</th></tr></thead><tbody>${routeRows}</tbody></table></section></main></body></html>`;
}

class PageAutomationRunner {
  constructor({ BrowserWindow, preloadPath, userDataPath, dialog, getAgentState, stopAgent, startAgent }) {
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
    const currentIssues = issueRecords(safeReport, now);
    const previousById = new Map(previousIssues.map((issue) => [issue.id, issue]));
    const activeIssues = currentIssues.map((issue) => {
      const previous = previousById.get(issue.id);
      return { ...issue, firstSeen: previous?.firstSeen || issue.firstSeen, occurrences: Number(previous?.occurrences || 0) + 1 };
    });
    const currentIds = new Set(activeIssues.map((issue) => issue.id));
    const resolvedCount = previousIssues.filter((issue) => !currentIds.has(issue.id)).length;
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

  emit(progress, value) { try { progress?.(value); } catch { /* renderer may have closed */ } }

  async run(config = {}, progress) {
    if (this.active) throw new Error("A page automation run is already in progress.");
    if (config.runKind === "flows") return this.runFlows(config, progress);
    const runId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    const controller = new AbortController();
    const targetMode = config.targetMode || "production";
    const targets = [];
    if (["production", "both"].includes(targetMode)) targets.push({ id: "production", baseUrl: PRODUCTION_URL });
    if (["local", "both"].includes(targetMode)) targets.push({ id: "local", baseUrl: normalizeBaseUrl(config.localUrl || "http://localhost:3000") });
    if (!targets.length) throw new Error("Choose at least one automation target.");
    this.abortController = controller;
    this.active = { runId, controller };
    const pageHealth = [];
    const report = { runId, startedAt, finishedAt: null, cancelled: false, targets: pageHealth, pageHealth, summary: null };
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
    const targets = [];
    if (["production", "both"].includes(targetMode)) targets.push({ id: "production", baseUrl: PRODUCTION_URL });
    if (["local", "both"].includes(targetMode)) targets.push({ id: "local", baseUrl: normalizeBaseUrl(config.localUrl || "http://localhost:3000") });
    if (!targets.length) throw new Error("Choose at least one automation target.");
    return targets;
  }

  async inspectPageFlow(page, mode) {
    if (!this.window || this.window.isDestroyed()) throw new Error("The automation browser is unavailable.");
    const payload = JSON.stringify({ expectedText: page.expectedText || [], mode });
    return this.window.webContents.executeJavaScript(`(() => {
      const {expectedText, mode} = ${payload};
      const bodyText = document.body?.innerText || "";
      const lower = bodyText.toLocaleLowerCase();
      const visible = (node) => { if (!node) return false; const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0; };
      const controls = [...document.querySelectorAll("button, input, select, textarea, a")].filter(visible).length;
      const hasModeText = /browser mode|local agent|processing location|local processing|agent connected|agent unavailable|not available|checking/i.test(lower);
      const expected = expectedText.filter((value) => lower.includes(String(value).toLocaleLowerCase()));
      const fallbackVisible = /browser mode|agent unavailable|not available|browser processing|checking browser support|processing location/i.test(lower);
      return { rootPresent: Boolean(document.querySelector("#__next, #root")), bodyText: bodyText.slice(0, 1200), controls, expectedCount: expected.length, expectedTotal: expectedText.length, hasModeText, fallbackVisible, mode };
    })()`, true);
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

  async selectProcessingMode(mode) {
    if (!this.window || this.window.isDestroyed()) return { selected: false, available: false };
    const requested = mode === "browser" ? "browser" : "local";
    const payload = JSON.stringify({ requested });
    const result = await this.window.webContents.executeJavaScript(`(() => {
      const {requested} = ${payload};
      const matches = [...document.querySelectorAll('button[aria-pressed]')].filter((button) => {
        const text = (button.textContent || '').toLocaleLowerCase();
        return requested === 'browser' ? text.includes('browser mode') : text.includes('local agent');
      });
      const button = matches.find((candidate) => !candidate.disabled) || matches[0];
      if (!button) return {selected: false, available: false};
      const selected = button.getAttribute('aria-pressed') === 'true';
      if (!selected && !button.disabled) button.click();
      return {selected: true, available: !button.disabled};
    })()`, true);
    await sleep(40);
    return result || { selected: false, available: false };
  }

  async connectLocalAgent(baseUrl, signal) {
    if (!this.window || this.window.isDestroyed()) throw new Error("The automation browser is unavailable.");
    await this.navigate(urlFor(baseUrl, "/local-agent"), signal, { ignoreLocalAgentDiscovery: true });
    const deadline = Date.now() + 15000;
    let lastState = null;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error("Automation cancelled.");
      lastState = await this.window.webContents.executeJavaScript(`(() => {
        const text = document.body?.innerText || "";
        const lower = text.toLocaleLowerCase();
        const connected = /local processing is ready|agent connected/.test(lower) && !/disconnected|not ready|authorization needed|consent required/.test(lower);
        const check = [...document.querySelectorAll('button')].find((button) => /check connection/i.test(button.textContent || ""));
        if (!connected && check && !check.disabled) check.click();
        return { connected, available: !/start the local agent application/i.test(lower), text: text.slice(0, 1200) };
      })()`, true);
      if (lastState?.connected) return { connected: true, available: true };
      await sleep(300);
    }
    const message = lastState?.available
      ? "The Local agent did not become connected in the automation browser."
      : "The Local agent page could not be reached in the automation browser.";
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

  async runSmokeFlow(target, page, flowDefinition, mode, preflight, signal, flow = null, onStep, modeState = {}) {
    const started = Date.now();
    const result = flow || { flowId: flowDefinition.id, name: flowDefinition.label, pagePath: page.path, mode, status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
    result.status = "running";
    const addStep = async (step) => {
      result.steps.push(step);
      result.errors.push(...(step.errors || []));
      result.warnings.push(...(step.warnings || []));
      await onStep?.(result, step);
    };
    await addStep({ stepId: "open-page", name: "Open page", status: preflight.status, durationMs: preflight.durationMs || 0, httpStatus: preflight.httpStatus || 0, errors: preflight.errors || [], warnings: preflight.warnings || [] });
    if (preflight.status !== "passed" && preflight.status !== "warning") {
      await addStep({ stepId: "usable-ui", name: "Verify usable UI and processing mode", status: "skipped", errors: [], warnings: [{ category: "flow", message: "Skipped because page opening failed." }] });
      await addStep({ stepId: "page-apis", name: "Check page-owned APIs", status: "skipped", errors: [], warnings: [{ category: "flow", message: "Skipped because page opening failed." }] });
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
      await addStep({ stepId: "page-apis", name: "Check page-owned APIs", status: "skipped", errors: [], warnings: [{ category: "flow", message: "Skipped because the page UI could not be inspected." }] });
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
      await addStep({ stepId: "page-apis", name: "Check page-owned APIs", status: "skipped", errors: [], warnings: [{ category: "flow", message: "Skipped because the page UI was not usable." }] });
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
    const completedFlow = { ...flow, steps: [...(flow.steps || [])], errors: [...(flow.errors || [])], warnings: [...(flow.warnings || [])] };
    const pageHealth = report.targets.map((item) => ({ ...item, routes: [...item.routes] }));
    this.emit(progress, {
      runId, target: target.id, phase, path: flow.pagePath, flowId: flow.flowId,
      mode: flow.mode, stepId: stepId || flow.steps?.[flow.steps.length - 1]?.stepId || null, current, total,
      completedFlow,
      report: { ...report, targets: pageHealth, pageHealth, flows: report.flows.map((item) => ({ ...item, flows: item.flows.map((entry) => ({ ...entry, steps: [...(entry.steps || [])], errors: [...(entry.errors || [])], warnings: [...(entry.warnings || [])] })) })), summary: summarize(report), flowSummary: summarizeFlows(report) },
    });
  }

  async runFlows(config = {}, progress) {
    if (this.active) throw new Error("A page automation run is already in progress.");
    const page = pageFlowCatalogEntry(config.pagePath);
    if (!page) throw new Error("Choose a supported tool page for the flow run.");
    const processingMode = PAGE_FLOW_MODES.includes(config.processingMode) ? config.processingMode : "browser";
    const selectedIds = Array.isArray(config.flowIds) && config.flowIds.length ? new Set(config.flowIds.map(String)) : null;
    const flowDefinitions = page.flows.filter((flow) => !selectedIds || selectedIds.has(flow.id));
    if (!flowDefinitions.length) throw new Error("Choose at least one page flow.");
    const targets = this.resolveTargets(config);
    const runId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    const controller = new AbortController();
    const pageHealth = [];
    const report = { runId, runKind: "flows", pagePath: page.path, processingMode, startedAt, finishedAt: null, cancelled: false, targets: pageHealth, pageHealth, flows: [], summary: null, flowSummary: null };
    const total = targets.length * (1 + (flowDefinitions.length * 3));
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
      }
      for (const target of targets) {
        if (controller.signal.aborted) break;
        await this.createWindow({ show: config.showAutomationBrowser === true });
        const healthTarget = { id: target.id, baseUrl: target.baseUrl, routes: [] };
        const flowTarget = { id: target.id, baseUrl: target.baseUrl, pagePath: page.path, mode: processingMode, flows: [] };
        report.targets.push(healthTarget);
        report.flows.push(flowTarget);
        if (processingMode === "local-connected") {
          try {
            await this.connectLocalAgent(target.baseUrl, controller.signal);
            modeState = { available: true, ready: true };
          } catch (error) {
            modeState = { available: true, ready: false, message: sanitize(error.message || "The Local agent could not be connected in the automation browser.") };
          }
        }
        let preflight;
        try { preflight = await this.runPage(target, page.path, controller.signal, config, 0, total, progress, runId); }
        catch (error) { preflight = { kind: "page", path: page.path, method: "GET", status: "failed", httpStatus: 0, durationMs: 0, errors: [{ category: "navigation", message: sanitize(error.message || "The page could not be checked.") }], warnings: [] }; }
        healthTarget.routes.push(preflight);
        try {
          const selectedMode = await this.selectProcessingMode(processingMode);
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
          const flow = { flowId: definition.id, name: definition.label, pagePath: page.path, mode: processingMode, status: "running", steps: [], errors: [], warnings: [], cleanup: "passed", durationMs: 0 };
          flowTarget.flows.push(flow);
          const completedFlow = await this.runSmokeFlow(target, page, definition, processingMode, preflight, controller.signal, flow, async (updatedFlow, step) => {
            current += 1;
            this.publishFlowSnapshot(report, target, flowTarget, updatedFlow, progress, runId, "flow-step", current, total, step.stepId);
          }, modeState);
          this.publishFlowSnapshot(report, target, flowTarget, completedFlow, progress, runId, "flow-complete", current, total, completedFlow.steps?.[completedFlow.steps.length - 1]?.stepId || null);
        }
      }
    } catch (error) {
      runError = sanitize(error.message || "The page flow run failed.");
    } finally {
      await this.closeWindow();
      try { await this.restoreDisconnectedAgent(disconnected); } catch (error) { runError = runError || sanitize(error.message || "The agent could not be restored after disconnected mode."); }
      for (const flowTarget of report.flows) {
        for (const flow of flowTarget.flows || []) {
          if (flow.status === "running") {
            flow.status = "skipped";
            flow.warnings = [...(flow.warnings || []), { category: "flow", message: "Flow stopped before all steps completed." }];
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

  cancel() { if (this.abortController) this.abortController.abort(); return { ok: true }; }

  async closeWindow() {
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }

  async createWindow({ show = false } = {}) {
    await this.closeWindow();
    const window = new this.BrowserWindow({ show: false, skipTaskbar: !show, focusable: show, width: 1280, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: this.preloadPath, partition: `page-automation-${Date.now()}` } });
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

  async navigate(url, signal, { ignoreLocalAgentDiscovery = false } = {}) {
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
    const onConsole = (_event, level, message, line, sourceId) => { if (Number(level) >= 2) consoleMessages.push({ category: "console", message: sanitize(message), line, sourceId: sanitize(sourceId) }); };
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
    webContents.on("console-message", onConsole);
    webContents.on("render-process-gone", onGone);
    session.webRequest.onCompleted({ urls: ["*://*/*"] }, onCompleted);
    session.webRequest.onErrorOccurred({ urls: ["*://*/*"] }, onErrorOccurred);
    session.on("will-download", onWillDownload);
    let loadError = null;
    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        const timeout = setTimeout(() => finish(new Error("The page did not finish loading within 30 seconds.")), 30000);
        const cleanup = () => { clearTimeout(timeout); webContents.removeListener("did-finish-load", onFinish); webContents.removeListener("did-fail-load", onFail); };
        const finish = (error) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(); };
        finishNavigation = finish;
        const onFinish = () => finish();
        const onFail = (_event, errorCode, errorDescription, validatedURL, isMainFrame) => { if (isMainFrame && errorCode !== -3) finish(new Error(`${errorDescription || "Navigation failed"} (${errorCode}) at ${validatedURL || url}`)); };
        webContents.once("did-finish-load", onFinish);
        webContents.on("did-fail-load", onFail);
        window.loadURL(url, { extraHeaders: "Cache-Control: no-cache\r\n" }).catch(finish);
      });
    } catch (error) { loadError = error instanceof Error ? error.message : String(error); }
    finishNavigation = null;
    await sleep(80);
    let inspection = {};
    try {
      inspection = downloadStarted
        ? { title: "", finalUrl: url, bodyText: "", rootPresent: false, runtimeErrors: [] }
        : await webContents.executeJavaScript(`(async()=>{if(document.fonts?.ready){try{await Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,1200))]);}catch{}}const fontFamilies=["DM Sans","DM Mono","Instrument Serif"];return {title:document.title||"",finalUrl:location.href,bodyText:(document.body?.innerText||"").slice(0,6000),rootPresent:Boolean(document.querySelector("#__next, #root")),runtimeErrors:window.__pageAutomation?.getErrors?.()||[],fontChecks:fontFamilies.map((family)=>({family,loaded:document.fonts?.check?.('16px "'+family+'"')!==false}))};})()`, true);
    } catch (error) { rendererErrors.push({ category: "renderer-crash", message: sanitize(error.message || "The page could not be inspected.") }); }
    if (!window.isDestroyed()) {
      webContents.removeListener("console-message", onConsole);
      webContents.removeListener("render-process-gone", onGone);
    }
    session.removeListener("will-download", onWillDownload);
    const response = mainFrameResponses[mainFrameResponses.length - 1] || {};
    const filteredResourceErrors = resourceErrors
      .filter((item) => !item.url || !completedResourceUrls.has(item.url))
      .map(({ category, url: resourceUrl, message }) => ({ category, url: resourceUrl, message }));
    return { loadError: downloadStarted ? null : loadError, downloadStarted, consoleMessages, resourceErrors: filteredResourceErrors, rendererErrors, inspection, httpStatus: response.statusCode || 0 };
  }

  async loginAdmin(username, password) {
    const window = this.window;
    if (!username || !password) return { ok: false, skipped: true, message: "Skipped protected routes because Admin credentials were not provided." };
    if (!window) return { ok: false, message: "The automation browser is unavailable." };
    const values = JSON.stringify({ username: String(username), password: String(password) });
    try {
      const result = await window.webContents.executeJavaScript(`(async()=>{const values=${values};const form=document.querySelector("form.admin-login-form, form");const inputs=[...document.querySelectorAll('input')];const user=inputs.find((input)=>input.autocomplete==="username")||inputs.find((input)=>input.type!=="password");const pass=inputs.find((input)=>input.type==="password");if(!form||!user||!pass)return {ok:false,message:"The Admin login form was not found."};const set=(input,value)=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set;setter?.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));};set(user,values.username);set(pass,values.password);form.requestSubmit();await new Promise((resolve)=>setTimeout(resolve,1800));const text=document.body?.innerText||"";return {ok:!(/incorrect|login failed|sign in/i.test(text)&&/admin/i.test(text)),message:text.slice(0,1000)};})()`, true);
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
    const result = { id: target.id, baseUrl: target.baseUrl, routes: [] };
    report.targets.push(result);
    const routes = await this.discoverRoutes(target.baseUrl, signal);
    this.emit(progress, { runId, target: target.id, phase: "pages", current: 0, total: routes.length + API_CHECKS.length });
    let adminLogin = null;
    const hasAdminCredentials = Boolean(String(config.username || "").trim() && String(config.password || "").trim());
    for (const [index, route] of routes.entries()) {
      if (signal.aborted) break;
      let page;
      try {
        page = await this.runPage(target, route, signal, config, index, routes.length, progress, runId);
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
      this.publishRoute(report, target, result, page, progress, runId, "page", index + 1, routes.length + API_CHECKS.length);
    }
    for (const [index, check] of API_CHECKS.entries()) {
      if (signal.aborted) break;
      const apiResult = await this.runApiCheck(target, check, signal, routes.length + index, routes.length + API_CHECKS.length, progress, runId);
      this.publishRoute(report, target, result, apiResult, progress, runId, "api", routes.length + index + 1, routes.length + API_CHECKS.length);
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
    const navigation = await this.navigate(urlFor(target.baseUrl, route), signal, { ignoreLocalAgentDiscovery: true });
    result.httpStatus = navigation.httpStatus;
    result.finalUrl = navigation.inspection.finalUrl || urlFor(target.baseUrl, route);
    result.title = navigation.inspection.title || "";
    result.warnings.push(...navigation.consoleMessages);
    const fontsReady = (navigation.inspection.fontChecks || []).length > 0 && navigation.inspection.fontChecks.every((font) => font.loaded);
    result.warnings.push(...navigation.resourceErrors.filter((warning) => !(fontsReady && /ERR_CACHE_MISS/i.test(warning.message || "") && /\.ttf(?:[?#]|$)/i.test(warning.url || warning.message || ""))));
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
    return this.window.webContents.executeJavaScript(`(async()=>{const {baseUrl,descriptor}=${payload};const options={method:descriptor.method||"GET",credentials:"include",cache:"no-store",headers:{}};if(descriptor.bodyType==="json"){options.headers["Content-Type"]="application/json";options.body=JSON.stringify(descriptor.body||{});}if(descriptor.bodyType==="image"||descriptor.bodyType==="pdf"){const form=new FormData();const bytes=Uint8Array.from(atob(descriptor.base64),c=>c.charCodeAt(0));const mime=descriptor.bodyType==="pdf"?"application/pdf":"image/png";form.append(descriptor.bodyType==="pdf"?"pdf":"source",new Blob([bytes],{type:mime}),descriptor.bodyType==="pdf"?"automation.pdf":"automation.png");for(const [key,value] of Object.entries(descriptor.fields||{}))form.append(key,String(value));options.body=form;}const response=await fetch(baseUrl+descriptor.path,options);const text=await response.text();return {status:response.status,url:response.url,body:text.slice(0,6000),headers:Object.fromEntries(response.headers.entries())};})()`, true);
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
  PAGE_FLOW_API_CHECKS,
  ISSUE_BUCKETS,
  normalizeBaseUrl,
  statusGroup,
  issueBucket,
  issueFingerprint,
  summarize,
  summarizeFlows,
  issueRecords,
  flowIssueFingerprint,
  compareReports,
  reportHtml,
};
