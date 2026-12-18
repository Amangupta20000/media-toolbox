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

const ONE_PIXEL_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const ONE_PAGE_PDF = "JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCAzMDAgMzAwXT4+CmVuZG9iago0IDAgb2JqCjw8L1R5cGUvQ2F0YWxvZz4+CmVuZG9iagp4cmVmCjAgNQowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAxOTggMDAwMDAgbiAKdHJhaWxlcgo8PC9Sb290IDEgMCBSPj4Kc3RhcnR4cmVmCjI2NQolJUVPRgo=";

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
  const results = (report.targets || []).flatMap((target) => target.routes || []);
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

function issueRecords(report, now = new Date().toISOString()) {
  const issues = [];
  for (const target of report.targets || []) {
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
        };
        normalized.id = issueFingerprint(normalized);
        normalized.bucket = issueBucket(normalized);
        issues.push(normalized);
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
  const fixedIssues = previousIssues.filter((issue) => !currentById.has(issue.id)).map(comparisonIssue);
  const unchangedIssues = currentIssues.filter((issue) => previousById.has(issue.id)).map(comparisonIssue);
  return {
    current: current ? { runId: current.runId || null, startedAt: current.startedAt || null, finishedAt: current.finishedAt || null, summary: current.summary || summarize(current) } : null,
    previous: previous ? { runId: previous.runId || null, startedAt: previous.startedAt || null, finishedAt: previous.finishedAt || null, summary: previous.summary || summarize(previous) } : null,
    newIssues,
    fixedIssues,
    unchangedIssues,
    summary: { newIssues: newIssues.length, fixedIssues: fixedIssues.length, unchangedIssues: unchangedIssues.length },
  };
}

function reportHtml(report, activeIssues = [], resolvedCount = 0) {
  const summary = report.summary || summarize(report);
  const maxStatus = Math.max(1, ...Object.values(summary.statusBuckets));
  const maxCategory = Math.max(1, ...Object.values(summary.categories));
  const statusRows = Object.entries(summary.statusBuckets).map(([label, count]) => `<div class="bar-row"><span>${htmlEscape(label)}</span><div class="bar"><i style="width:${Math.round((count / maxStatus) * 100)}%"></i></div><strong>${count}</strong></div>`).join("");
  const categoryRows = Object.entries(summary.categories).map(([label, count]) => `<div class="bar-row"><span>${htmlEscape(label)}</span><div class="bar warning"><i style="width:${Math.round((count / maxCategory) * 100)}%"></i></div><strong>${count}</strong></div>`).join("");
  const targetRows = (report.targets || []).map((target) => {
    const targetSummary = summarize({ targets: [target] });
    return `<tr><td>${htmlEscape(target.id || target.baseUrl)}</td><td>${targetSummary.total}</td><td>${targetSummary.passed}</td><td>${targetSummary.failed}</td><td>${targetSummary.warnings}</td><td>${targetSummary.cleanupFailures}</td></tr>`;
  }).join("");
  const routeRows = (report.targets || []).flatMap((target) => (target.routes || []).map((route) => `<tr><td>${htmlEscape(target.baseUrl)}</td><td>${htmlEscape(route.method || "GET")}</td><td>${htmlEscape(route.path)}</td><td class="${htmlEscape(route.status)}">${htmlEscape(route.status)}</td><td>${route.httpStatus || "—"}</td><td>${htmlEscape([...(route.errors || []), ...(route.warnings || [])].map((issue) => sanitize(issue.message)).join(" · ") || route.skipReason || "—")}</td></tr>`)).join("");
  const issueRows = activeIssues.map((issue) => `<li><strong>${htmlEscape(issue.bucket || issue.severity)}</strong> ${htmlEscape(issue.target)} ${htmlEscape(issue.method)} ${htmlEscape(issue.path)} — ${htmlEscape(issue.message)}</li>`).join("") || "<li>No active issues.</li>";
  return `<!doctype html><html><head><meta charset="utf-8"><title>NativeMedia Agent automation report</title><style>body{font:15px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;margin:32px;color:#d9d4c8;background:#101513}h1,h2{color:#f4efe4}main{max-width:1200px;margin:auto}.cards{display:grid;grid-template-columns:repeat(6,1fr);gap:10px}.card{padding:14px;border:1px solid #6e6045;border-radius:10px;background:#1d211e}.card strong{display:block;font-size:24px}.chart{padding:18px;border:1px solid #6e6045;border-radius:12px;background:#1d211e;margin-top:18px}.bar-row{display:grid;grid-template-columns:180px 1fr 50px;align-items:center;gap:10px;margin:10px 0}.bar{height:12px;border-radius:20px;background:#101513;overflow:hidden}.bar i{display:block;height:100%;border-radius:inherit;background:#9ed6bd}.bar.warning i{background:#d8b46f}table{border-collapse:collapse;width:100%;margin-top:18px}td,th{border-bottom:1px solid #6e6045;padding:9px;text-align:left;vertical-align:top}.failed{color:#ff9f94}.warning{color:#ffe39b}.passed{color:#9ed6bd}li{margin:8px 0}</style></head><body><main><h1>Page health automation report</h1><p>Started ${htmlEscape(report.startedAt)} · Finished ${htmlEscape(report.finishedAt || "in progress")} · Resolved automatically: ${resolvedCount}</p><div class="cards"><div class="card"><small>Total</small><strong>${summary.total}</strong></div><div class="card"><small>Passed</small><strong>${summary.passed}</strong></div><div class="card"><small>Failed</small><strong>${summary.failed}</strong></div><div class="card"><small>Warnings</small><strong>${summary.warnings}</strong></div><div class="card"><small>Skipped</small><strong>${summary.skipped}</strong></div><div class="card"><small>Cleanup failures</small><strong>${summary.cleanupFailures}</strong></div></div><section class="chart"><h2>HTTP status groups</h2>${statusRows || "<p>No HTTP responses recorded.</p>"}<h2>Runtime and issue categories</h2>${categoryRows || "<p>No runtime issues recorded.</p>"}</section><section class="chart"><h2>Production versus local</h2><table><thead><tr><th>Target</th><th>Total</th><th>Passed</th><th>Failed</th><th>Warnings</th><th>Cleanup failures</th></tr></thead><tbody>${targetRows || "<tr><td colspan=\"6\">No target results.</td></tr>"}</tbody></table></section><section class="chart"><h2>Active issues</h2><ul>${issueRows}</ul></section><section class="chart"><h2>Route details</h2><table><thead><tr><th>Target</th><th>Method</th><th>Path</th><th>Status</th><th>HTTP</th><th>Details</th></tr></thead><tbody>${routeRows}</tbody></table></section></main></body></html>`;
}

class PageAutomationRunner {
  constructor({ BrowserWindow, preloadPath, userDataPath, dialog }) {
    this.BrowserWindow = BrowserWindow;
    this.preloadPath = preloadPath;
    this.userDataPath = userDataPath;
    this.dialog = dialog;
    this.active = null;
    this.window = null;
    this.abortController = null;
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

  emit(progress, value) { try { progress?.(value); } catch { /* renderer may have closed */ } }

  async run(config = {}, progress) {
    if (this.active) throw new Error("A page automation run is already in progress.");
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
    const report = { runId, startedAt, finishedAt: null, cancelled: false, targets: [], summary: null };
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

  cancel() { if (this.abortController) this.abortController.abort(); return { ok: true }; }

  async closeWindow() {
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }

  async createWindow() {
    await this.closeWindow();
    const window = new this.BrowserWindow({ show: false, skipTaskbar: true, focusable: false, width: 1280, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: this.preloadPath, partition: `page-automation-${Date.now()}` } });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    // Route checks include installer/download URLs. Electron otherwise opens
    // a native Save As dialog even though this browser window is hidden.
    window.webContents.session.on("will-download", (event) => event.preventDefault());
    this.window = window;
    return window;
  }

  async navigate(url, signal) {
    const window = this.window;
    if (!window || window.isDestroyed()) throw new Error("The automation browser is unavailable.");
    if (signal.aborted) throw new Error("Automation cancelled.");
    const consoleMessages = [];
    const rendererErrors = [];
    const mainFrameResponses = [];
    const resourceErrors = [];
    const webContents = window.webContents;
    const session = webContents.session;
    const webContentsId = webContents.id;
    let downloadStarted = false;
    let finishNavigation = null;
    const onConsole = (_event, level, message, line, sourceId) => { if (Number(level) >= 2) consoleMessages.push({ category: "console", message: sanitize(message), line, sourceId: sanitize(sourceId) }); };
    const onGone = (_event, details) => rendererErrors.push({ category: "renderer-crash", message: sanitize(details?.reason || "The page renderer exited unexpectedly.") });
    const onCompleted = (details) => { if (details.webContentsId === webContentsId && details.resourceType === "mainFrame") mainFrameResponses.push({ url: details.url, statusCode: details.statusCode }); };
    const onErrorOccurred = (details) => {
      if (details.webContentsId === webContentsId && details.resourceType !== "mainFrame") resourceErrors.push({ category: "resource", message: sanitize(`${details.error || "Resource request failed"} at ${details.url || "unknown URL"}`) });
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
        : await webContents.executeJavaScript(`(() => ({ title: document.title || "", finalUrl: location.href, bodyText: (document.body?.innerText || "").slice(0, 6000), rootPresent: Boolean(document.querySelector("#__next, #root")), runtimeErrors: window.__pageAutomation?.getErrors?.() || [] }))()`, true);
    } catch (error) { rendererErrors.push({ category: "renderer-crash", message: sanitize(error.message || "The page could not be inspected.") }); }
    if (!window.isDestroyed()) {
      webContents.removeListener("console-message", onConsole);
      webContents.removeListener("render-process-gone", onGone);
    }
    session.removeListener("will-download", onWillDownload);
    const response = mainFrameResponses[mainFrameResponses.length - 1] || {};
    return { loadError: downloadStarted ? null : loadError, downloadStarted, consoleMessages, resourceErrors, rendererErrors, inspection, httpStatus: response.statusCode || 0 };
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
    this.emit(progress, {
      runId,
      target: target.id,
      phase,
      path: route.path,
      current,
      total,
      completedRoute: route,
      report: { ...report, targets: report.targets.map((item) => ({ ...item, routes: [...item.routes] })), summary: summarize(report) },
    });
  }

  async runTarget(target, config, signal, progress, runId, report) {
    await this.createWindow();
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
      this.publishRoute(report, target, result, page, progress, runId, "page", index + 1, routes.length + API_CHECKS.length + 13);
    }
    for (const [index, check] of API_CHECKS.entries()) {
      if (signal.aborted) break;
      const apiResult = await this.runApiCheck(target, check, signal, routes.length + index, routes.length + API_CHECKS.length, progress, runId);
      this.publishRoute(report, target, result, apiResult, progress, runId, "api", routes.length + index + 1, routes.length + API_CHECKS.length + 13);
    }
    await this.runFixtures(target, signal, routes.length + API_CHECKS.length, routes.length + API_CHECKS.length + 13, progress, runId, (route, fixtureIndex) => {
      this.publishRoute(report, target, result, route, progress, runId, "fixtures", routes.length + API_CHECKS.length + fixtureIndex, routes.length + API_CHECKS.length + 13);
    });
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
    const navigation = await this.navigate(urlFor(target.baseUrl, route), signal);
    result.httpStatus = navigation.httpStatus;
    result.finalUrl = navigation.inspection.finalUrl || urlFor(target.baseUrl, route);
    result.title = navigation.inspection.title || "";
    result.warnings.push(...navigation.consoleMessages);
    result.warnings.push(...navigation.resourceErrors);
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

  async runFixtures(target, signal, startIndex, total, progress, runId, onRoute) {
    const routes = [];
    if (signal.aborted) return routes;
    const fixtureId = `automation-${runId.slice(0, 8)}`;
    const started = Date.now();
    this.emit(progress, { runId, target: target.id, phase: "fixtures", path: "/api/mock-apis", current: startIndex + 1, total });
    let projectCreated = false;
    let jobId = "";
    const add = (pathName, method, status, httpStatus, errors = [], warnings = [], cleanup = "not-required", skipReason = "") => {
      const route = { kind: "api", path: pathName, method, status, httpStatus, durationMs: Date.now() - started, errors, warnings, cleanup, ...(skipReason ? { skipReason } : {}) };
      routes.push(route);
      onRoute?.(route, routes.length);
    };
    try {
      const project = {
        id: fixtureId,
        name: `Automation ${fixtureId}`,
        mode: "database",
        collections: [{ name: "items", methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], records: [{ id: "seed", value: "ok" }] }],
        endpoints: [
          { id: "items-get", mode: "database", method: "GET", path: "/items", collection: "items" },
          { id: "items-post", mode: "database", method: "POST", path: "/items", collection: "items" },
          { id: "items-put", mode: "database", method: "PUT", path: "/items/:id", collection: "items" },
          { id: "items-patch", mode: "database", method: "PATCH", path: "/items/:id", collection: "items" },
          { id: "items-delete", mode: "database", method: "DELETE", path: "/items/:id", collection: "items" },
        ],
      };
      const created = await this.executeRequest(target.baseUrl, { path: "/api/mock-apis", method: "POST", bodyType: "json", body: project });
      projectCreated = created.status >= 200 && created.status < 300;
      add("/api/mock-apis", "POST", projectCreated ? "passed" : "failed", created.status, projectCreated ? [] : [{ category: "fixture", message: `Mock project fixture creation returned HTTP ${created.status}.` }]);
      if (projectCreated) {
        const read = await this.executeRequest(target.baseUrl, { path: `/api/mock-apis/${fixtureId}`, method: "GET" });
        add(`/api/mock-apis/${fixtureId}`, "GET", read.status === 200 ? "passed" : "failed", read.status, read.status === 200 ? [] : [{ category: "fixture", message: `Mock project fixture read returned HTTP ${read.status}.` }]);
        const updated = await this.executeRequest(target.baseUrl, { path: `/api/mock-apis/${fixtureId}`, method: "PUT", bodyType: "json", body: { ...project, name: `${project.name} updated` } });
        add(`/api/mock-apis/${fixtureId}`, "PUT", updated.status === 200 ? "passed" : "failed", updated.status, updated.status === 200 ? [] : [{ category: "fixture", message: `Mock project fixture update returned HTTP ${updated.status}.` }]);
        const endpoint = await this.executeRequest(target.baseUrl, { path: `/api/mock/${fixtureId}/items`, method: "GET" });
        add(`/api/mock/${fixtureId}/items`, "GET", endpoint.status === 200 ? "passed" : "failed", endpoint.status, endpoint.status === 200 ? [] : [{ category: "fixture", message: `Mock endpoint fixture returned HTTP ${endpoint.status}.` }]);
        const recordId = `${fixtureId}-record`;
        const createdRecord = await this.executeRequest(target.baseUrl, { path: `/api/mock/${fixtureId}/items`, method: "POST", bodyType: "json", body: { id: recordId, value: "created" } });
        add(`/api/mock/${fixtureId}/items`, "POST", createdRecord.status === 201 ? "passed" : "failed", createdRecord.status, createdRecord.status === 201 ? [] : [{ category: "fixture", message: `Mock record creation returned HTTP ${createdRecord.status}.` }]);
        const replacedRecord = await this.executeRequest(target.baseUrl, { path: `/api/mock/${fixtureId}/items/${recordId}`, method: "PUT", bodyType: "json", body: { id: recordId, value: "replaced" } });
        add(`/api/mock/${fixtureId}/items/${recordId}`, "PUT", replacedRecord.status === 200 ? "passed" : "failed", replacedRecord.status, replacedRecord.status === 200 ? [] : [{ category: "fixture", message: `Mock record replacement returned HTTP ${replacedRecord.status}.` }]);
        const patchedRecord = await this.executeRequest(target.baseUrl, { path: `/api/mock/${fixtureId}/items/${recordId}`, method: "PATCH", bodyType: "json", body: { value: "patched" } });
        add(`/api/mock/${fixtureId}/items/${recordId}`, "PATCH", patchedRecord.status === 200 ? "passed" : "failed", patchedRecord.status, patchedRecord.status === 200 ? [] : [{ category: "fixture", message: `Mock record patch returned HTTP ${patchedRecord.status}.` }]);
        const deletedRecord = await this.executeRequest(target.baseUrl, { path: `/api/mock/${fixtureId}/items/${recordId}`, method: "DELETE" });
        add(`/api/mock/${fixtureId}/items/${recordId}`, "DELETE", deletedRecord.status === 204 ? "passed" : "failed", deletedRecord.status, deletedRecord.status === 204 ? [] : [{ category: "fixture", message: `Mock record deletion returned HTTP ${deletedRecord.status}.` }]);
      }
      let mediaWorkerAvailable = true;
      let mediaWorkerReason = "";
      let mediaWorkerStatus = 0;
      if (target.id === "production") {
        try {
          const capabilities = await this.executeRequest(target.baseUrl, { path: "/api/capabilities", method: "GET" });
          mediaWorkerStatus = capabilities.status || 0;
          let body = {};
          try { body = JSON.parse(capabilities.body || "{}"); } catch { /* use the HTTP status */ }
          mediaWorkerAvailable = capabilities.status === 200 && body.status === "ready";
          mediaWorkerReason = body.error || "The production media worker is not ready.";
        } catch (error) {
          mediaWorkerAvailable = false;
          mediaWorkerReason = sanitize(error.message || "The production media worker could not be checked.");
        }
      }
      if (!mediaWorkerAvailable) {
        add("/api/jobs", "POST", "skipped", mediaWorkerStatus, [], [], "not-required", `Skipped media fixture: ${sanitize(mediaWorkerReason)}`);
      } else {
        const image = await this.executeRequest(target.baseUrl, { path: "/api/jobs", method: "POST", bodyType: "image", base64: ONE_PIXEL_PNG, fields: { tool: "image-converter", format: "png", method: "auto", retention: "delete", jpegConfirmed: "false" } });
        if (image.status === 202) {
          try { jobId = JSON.parse(image.body || "{}").jobId || ""; } catch { jobId = ""; }
        }
        add("/api/jobs", "POST", image.status === 202 && jobId ? "passed" : "failed", image.status, image.status === 202 && jobId ? [] : [{ category: "fixture", message: `Media job fixture returned HTTP ${image.status}.` }]);
        if (jobId) {
          let terminal = null;
          for (let attempt = 0; attempt < 30 && !signal.aborted; attempt += 1) {
            terminal = await this.executeRequest(target.baseUrl, { path: `/api/jobs/${encodeURIComponent(jobId)}`, method: "GET" });
            let body = {}; try { body = JSON.parse(terminal.body || "{}"); } catch { /* keep polling */ }
            if (["completed", "failed"].includes(body.status)) break;
            await sleep(1000);
          }
          const body = (() => { try { return JSON.parse(terminal?.body || "{}"); } catch { return {}; } })();
          add(`/api/jobs/${jobId}`, "GET", body.status === "completed" ? "passed" : "failed", terminal?.status || 0, body.status === "completed" ? [] : [{ category: "fixture", message: `Media job fixture ended with status ${body.status || "unknown"}.` }]);
          if (body.status === "completed") {
            const download = await this.executeRequest(target.baseUrl, { path: `/api/jobs/${jobId}/download`, method: "GET" });
            add(`/api/jobs/${jobId}/download`, "GET", download.status === 200 ? "passed" : "failed", download.status, download.status === 200 ? [] : [{ category: "fixture", message: `Fixture download returned HTTP ${download.status}.` }]);
          }
        }
      }
    } catch (error) {
      add("/api/fixtures", "POST", "failed", 0, [{ category: "fixture", message: sanitize(error.message || "The fixture workflow failed.") }]);
    } finally {
      if (projectCreated) {
        try {
          const removed = await this.executeRequest(target.baseUrl, { path: `/api/mock-apis/${fixtureId}`, method: "DELETE" });
          add(`/api/mock-apis/${fixtureId}`, "DELETE", [200, 204].includes(removed.status) ? "passed" : "warning", removed.status, [200, 204].includes(removed.status) ? [] : [], [200, 204].includes(removed.status) ? [] : [{ category: "cleanup", message: `Mock project cleanup returned HTTP ${removed.status}.` }], [200, 204].includes(removed.status) ? "passed" : "failed");
        } catch (error) { add(`/api/mock-apis/${fixtureId}`, "DELETE", "warning", 0, [], [{ category: "cleanup", message: sanitize(error.message || "Mock project cleanup failed.") }], "failed"); }
      }
      if (jobId) {
        try {
          const removed = await this.executeRequest(target.baseUrl, { path: `/api/jobs/${encodeURIComponent(jobId)}`, method: "DELETE" });
          add(`/api/jobs/${jobId}`, "DELETE", removed.status === 200 ? "passed" : "warning", removed.status, [], removed.status === 200 ? [] : [{ category: "cleanup", message: `Media job cleanup returned HTTP ${removed.status}.` }], removed.status === 200 ? "passed" : "failed");
        } catch (error) { add(`/api/jobs/${jobId}`, "DELETE", "warning", 0, [], [{ category: "cleanup", message: sanitize(error.message || "Media job cleanup failed.") }], "failed"); }
      }
    }
    return routes;
  }
}

module.exports = {
  PageAutomationRunner,
  PRODUCTION_URL,
  BUILTIN_PAGE_ROUTES,
  API_CHECKS,
  ISSUE_BUCKETS,
  normalizeBaseUrl,
  statusGroup,
  issueBucket,
  issueFingerprint,
  summarize,
  issueRecords,
  compareReports,
  reportHtml,
};
