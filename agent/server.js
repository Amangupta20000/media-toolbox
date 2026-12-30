import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import buildConfigModule from "./build-config.cjs";
import { getJob, getJobForPublic, claimNextJob, deleteJob, listExpiredJobs, listRetainedJobs, replaceRetainedJob, updateJob, appendJobLog } from "../lib/db.js";
import { config, paths } from "../lib/config.js";
import { createJobFromMultipart, createVideoUrlToMp4Job, likelyFileForTool, parseMultipart, validateVideoUrlSource } from "../lib/job-intake.js";
import { recognizePdfText } from "../lib/pdf-ocr.js";
import { firstAvailable, runCommand } from "../lib/command.js";
import { probeVideoUrl } from "../lib/video-url-probe.js";
import { processJob, writeCapabilities } from "../worker/index.js";
import { applyMockRequest, MOCK_API_LIMITS, MockApiError } from "../lib/mock-api.js";
import { deleteMockProject, getMockProject, listMockProjects, saveMockProject } from "../lib/mock-api-storage.js";
import { deleteSignature, getSignature, listSignatures, saveSignature } from "../lib/signature-library.js";
import { acceptLegalConsent as acceptLegalConsentAgent, activate as activateAgent, activateFreeAccess, activateOnline, activateTester, authorizeProcessing, clearMandatoryUpdateIfSatisfied as clearMandatoryUpdateIfSatisfiedAgent, ensureAgentAuth, getActivationRequestStatus as getActivationRequestStatusAgent, getAuthorizationState as getAuthorizationStateAgent, getDeviceId as getDeviceIdFromAuth, getLicenseAdminAudit as getLicenseAdminAuditAgent, getLicenseAdminRequests as getLicenseAdminRequestsAgent, getLicenseAdminState as getLicenseAdminStateAgent, getLicenseRequestConfig as getLicenseRequestConfigAgent, getMandatoryUpdateState as getMandatoryUpdateStateAgent, hasOnlineLicenseServer, isLicenseAdminTokenValid, loginActivation as loginActivationAgent, loginAdmin as loginAdminAgent, loginLicenseAdmin as loginLicenseAdminAgent, logoutActivation as logoutActivationAgent, logoutAdmin as logoutAdminAgent, logoutLicenseAdmin as logoutLicenseAdminAgent, observeMandatoryUpdate as observeMandatoryUpdateAgent, requestActivationCode as requestActivationCodeAgent, approveLicenseRequest as approveLicenseRequestAgent, declineLicenseRequest as declineLicenseRequestAgent, startTrial as startTrialAgent, ADMIN_PASSWORD, ADMIN_USERNAME, TESTER_ACTIVATION_CODE } from "./auth.js";
import { isFreeAccessCode } from "./free-access.js";

const AGENT_VERSION = process.env.AGENT_VERSION || "0.2.1";
const PROTOCOL_VERSION = 1;
const { resolveAgentBuildConfig } = buildConfigModule;
const BUILD_CONFIG = resolveAgentBuildConfig();
const DEFAULT_PORT = BUILD_CONFIG.agentPort;
const DEFAULT_NATIVE_HTTP_PORT = BUILD_CONFIG.nativeHttpPort;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const HISTORY_TOOLS = new Set(["image-converter", "svg-to-png", "video-repair", "video-compressor", "audio-extractor", "video-url-to-mp4", "pdf-to-images", "pdf-editor", "pdf-text-editor", "pdf-compressor", "sign-images-pdfs"]);
const state = {
  server: null,
  nativeHttpServer: null,
  nativeHttpPort: null,
  port: DEFAULT_PORT,
  protocol: "http",
  pairingCode: String(randomInt(100000, 1000000)),
  sessions: new Map(),
  audioAdminChallenges: new Map(),
  videoUrlAdminChallenges: new Map(),
  videoUrlPrivateData: new Map(),
  allowedOrigins: new Set(),
  queueRunning: false,
  cleanupTimer: null,
  authorizationMode: "locked",
  adminHandoffPassword: "",
};
let videoCaptureHost = null;

export function setVideoCaptureHost(host) {
  if (videoCaptureHost && videoCaptureHost !== host) videoCaptureHost.closeAll?.();
  videoCaptureHost = host || null;
}
const adbReverseState = {
  command: null,
  serials: new Set(),
  timer: null,
  lastLookupAt: 0,
};

function androidAdbCandidates() {
  const executable = process.platform === "win32" ? "adb.exe" : "adb";
  const sdkRoots = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.platform === "darwin" ? path.join(os.homedir(), "Library", "Android", "sdk") : "",
    process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Android", "Sdk") : "",
    process.platform === "linux" ? path.join(os.homedir(), "Android", "Sdk") : "",
  ].filter(Boolean);
  return [...new Set([
    process.env.ADB_PATH,
    executable,
    ...sdkRoots.map((root) => path.join(root, "platform-tools", executable)),
  ].filter(Boolean))];
}

function connectedAndroidSerials(output) {
  return String(output || "")
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([serial, status]) => serial && status === "device")
    .map(([serial]) => serial);
}

async function syncAndroidReverse() {
  if (state.nativeHttpPort !== DEFAULT_NATIVE_HTTP_PORT || process.env.AGENT_DISABLE_ADB_REVERSE === "1") return;
  const now = Date.now();
  if (!adbReverseState.command && now - adbReverseState.lastLookupAt >= 15000) {
    adbReverseState.lastLookupAt = now;
    adbReverseState.command = await firstAvailable(androidAdbCandidates());
  }
  if (!adbReverseState.command) return;
  const listed = await runCommand(adbReverseState.command, ["devices"], { timeoutMs: 4000 });
  if (listed.code !== 0) return;
  const serials = connectedAndroidSerials(listed.stdout);
  const mapped = new Set();
  for (const serial of serials) {
    const result = await runCommand(adbReverseState.command, ["-s", serial, "reverse", `tcp:${DEFAULT_NATIVE_HTTP_PORT}`, `tcp:${DEFAULT_NATIVE_HTTP_PORT}`], { timeoutMs: 4000 });
    if (result.code === 0) mapped.add(serial);
  }
  adbReverseState.serials = mapped;
}

async function stopAndroidReverse() {
  if (adbReverseState.timer) clearInterval(adbReverseState.timer);
  adbReverseState.timer = null;
  if (adbReverseState.command) {
    for (const serial of adbReverseState.serials) {
      await runCommand(adbReverseState.command, ["-s", serial, "reverse", "--remove", `tcp:${DEFAULT_NATIVE_HTTP_PORT}`], { timeoutMs: 4000 }).catch(() => undefined);
    }
  }
  adbReverseState.serials = new Set();
}

function processingSessionCount() {
  return [...state.sessions.values()].filter((session) => session.scope !== "history").length;
}

function currentAuthorization(now = Date.now()) {
  return getAuthorizationStateAgent(now, processingSessionCount());
}

const PDF_VIEWER_ORIGIN = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai";

function isPdfViewerPreview(request, url) {
  const methodAllowed = request.method === "GET"
    || (request.method === "OPTIONS" && String(request.headers["access-control-request-method"] || "GET").toUpperCase() === "GET");
  return methodAllowed
    && url.searchParams.get("preview") === "1"
    && /^\/v1\/jobs\/[^/]+\/download$/.test(url.pathname)
    && request.headers.origin === PDF_VIEWER_ORIGIN;
}

function json(response, status, payload, request, origin = null) {
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(payload));
}

function publicAuthorization(authorization) {
  const { deviceId: _deviceId, username: _username, ...value } = authorization || {};
  return value;
}

function originFor(request, allowAny = false, url = null) {
  const origin = request.headers.origin;
  if (!origin) return null;
  if (allowAny) return origin;
  if (url && isPdfViewerPreview(request, url)) return origin;
  return state.allowedOrigins.has(origin) ? origin : null;
}

function authorizationRequired(response, request, origin, authorization = currentAuthorization()) {
  if (authorization.reason === "mandatory_update") {
    return json(response, 426, {
      error: `Update the app to continue${authorization.mandatoryUpdate?.targetVersion ? ` (v${authorization.mandatoryUpdate.targetVersion})` : ""}.`,
      code: "mandatory_update",
      authorization: publicAuthorization(authorization),
    }, request, origin);
  }
  return json(response, 402, {
    error: "Admin login or activation required.",
    code: "activation_required",
    authorization: publicAuthorization(authorization),
  }, request, origin);
}

function legalConsentRequired(response, request, origin, authorization = currentAuthorization()) {
  return json(response, 402, {
    error: "Accept the Privacy Policy and Terms & Conditions in the local agent dashboard before continuing.",
    code: "legal_consent_required",
    authorization: publicAuthorization(authorization),
  }, request, origin);
}

function addCors(request, response, allowAny = false, url = null) {
  const origin = originFor(request, allowAny, url);
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
    // Chromium sends this preflight when a public HTTPS website accesses a
    // loopback agent. It is harmless for browsers that do not use Private
    // Network Access and prevents the successful local endpoint from being
    // hidden behind a browser-level CORS failure. Include it on the actual
    // response too because Edge/Chromium versions differ in when they check
    // the permission header.
    response.setHeader("Access-Control-Allow-Private-Network", "true");
  }
  response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, Range, X-Requested-With, X-Media-Toolbox-Admin-Grant, X-Media-Toolbox-Admin-Token");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD");
  response.setHeader("Access-Control-Expose-Headers", "Accept-Ranges, Content-Disposition, Content-Length, Content-Range");
  response.setHeader("Access-Control-Max-Age", "600");
  return origin;
}

function tokenFrom(request, url) {
  const header = String(request.headers.authorization || "");
  if (/^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, "").trim();
  return String(url.searchParams.get("access_token") || "");
}

function authorize(request, url) {
  const token = tokenFrom(request, url);
  const session = state.sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token && state.sessions.delete(token)) rebuildAllowedOrigins();
    return null;
  }
  const origin = request.headers.origin;
  if (origin && origin !== session.origin && !isPdfViewerPreview(request, url)) return null;
  return { token, session };
}

function rebuildAllowedOrigins() {
  state.allowedOrigins = new Set(currentAuthorization().trustedOrigins);
}

function refreshAuthorization() {
  const authorization = currentAuthorization();
  state.allowedOrigins = new Set(authorization.trustedOrigins);
  if (!authorization.authorized && state.sessions.size) {
    for (const [token, session] of state.sessions) {
      if (authorization.reason === "mandatory_update" || session.scope !== "history") state.sessions.delete(token);
    }
  }
  state.authorizationMode = authorization.mode;
  return authorization;
}

export function revokeAllSessions() {
  const revokedCount = state.sessions.size;
  state.sessions.clear();
  rebuildAllowedOrigins();
  return revokedCount;
}

export function endSession(sessionId) {
  const entry = [...state.sessions.entries()].find(([, session]) => session.id === String(sessionId || ""));
  if (!entry) throw new Error("Session not found or already ended.");
  state.sessions.delete(entry[0]);
  rebuildAllowedOrigins();
  return { ok: true, revokedSessionId: entry[1].id, sessionCount: state.sessions.size };
}

function pruneExpiredSessions() {
  const now = Date.now();
  let changed = false;
  for (const [token, session] of state.sessions) {
    if (session.expiresAt < now) {
      state.sessions.delete(token);
      changed = true;
    }
  }
  for (const [challenge, entry] of state.audioAdminChallenges) {
    if (entry.expiresAt < now) state.audioAdminChallenges.delete(challenge);
  }
  for (const [challenge, entry] of state.videoUrlAdminChallenges) {
    if (entry.expiresAt < now) state.videoUrlAdminChallenges.delete(challenge);
  }
  if (changed) rebuildAllowedOrigins();
}

function validateWebsiteOrigin(value, requestOrigin = "") {
  const requestedOrigin = String(value || "").trim();
  if (!requestedOrigin || requestedOrigin === "null") throw new Error("The website origin is required for pairing.");
  let parsedOrigin;
  try { parsedOrigin = new URL(requestedOrigin); } catch { throw new Error("The website origin is invalid."); }
  if (!["http:", "https:"].includes(parsedOrigin.protocol) || parsedOrigin.pathname !== "/" || parsedOrigin.search || parsedOrigin.hash) throw new Error("Only an HTTP or HTTPS website origin can be paired.");
  if (requestOrigin && requestOrigin !== requestedOrigin) throw new Error("The pairing origin does not match this browser.");
  return requestedOrigin;
}

async function verifyWebAudioAdminGrant(grant, origin, session) {
  const requestedGrant = String(grant || "").trim();
  const requestedOrigin = String(origin || "").trim();
  if (!requestedGrant || !requestedOrigin || !state.allowedOrigins.has(requestedOrigin) || !session) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(`${requestedOrigin}/api/admin/audio-grant`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant: requestedGrant }),
      signal: controller.signal,
    });
    let body = {};
    try { body = await response.json(); } catch { /* the status still explains the failure */ }
    if (!response.ok || body.authorized !== true || body.origin !== requestedOrigin) return false;
    const challenge = String(body.challenge || "");
    const pending = state.audioAdminChallenges.get(challenge);
    if (!pending || pending.expiresAt <= Date.now() || pending.origin !== requestedOrigin || pending.token !== session.token) return false;
    state.audioAdminChallenges.delete(challenge);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyWebVideoUrlAdminGrant(grant, origin, session) {
  const requestedGrant = String(grant || "").trim();
  const requestedOrigin = String(origin || "").trim();
  if (!requestedGrant || !requestedOrigin || !state.allowedOrigins.has(requestedOrigin) || !session) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(`${requestedOrigin}/api/admin/video-url-grant`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant: requestedGrant }),
      signal: controller.signal,
    });
    let body = {};
    try { body = await response.json(); } catch { /* the status still explains the failure */ }
    if (!response.ok || body.authorized !== true || body.origin !== requestedOrigin) return false;
    const challenge = String(body.challenge || "");
    const pending = state.videoUrlAdminChallenges.get(challenge);
    if (!pending || pending.expiresAt <= Date.now() || pending.origin !== requestedOrigin || pending.token !== session.token) return false;
    state.videoUrlAdminChallenges.delete(challenge);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function issueSession(origin, clientLabel = "", scope = "processing") {
  const now = Date.now();
  const token = randomUUID();
  const session = {
    id: randomUUID(),
    origin,
    scope: scope === "history" ? "history" : "processing",
    clientLabel: String(clientLabel || "Website session").replace(/\s+/g, " ").trim().slice(0, 80) || "Website session",
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  state.sessions.set(token, session);
  return { token, session };
}

function publicSession(session, currentToken = "") {
  return {
    id: session.id,
    origin: session.origin,
    scope: session.scope || "processing",
    clientLabel: session.clientLabel,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    current: false,
    ...(currentToken ? { current: state.sessions.get(currentToken) === session } : {}),
  };
}

function authorizeHistory(origin, now = Date.now()) {
  const authorization = getAuthorizationStateAgent(now, processingSessionCount());
  if (!authorization.legalAccepted) return { ok: false, code: "legal_consent_required", state: authorization };
  if (authorization.reason === "mandatory_update") return { ok: false, code: "mandatory_update", state: authorization };
  if (!authorization.trustedOrigins.includes(origin)) return { ok: false, code: "origin_not_trusted", state: authorization };
  return { ok: true, state: authorization };
}

function isHistoryRequest(request, url) {
  if (url.pathname === "/v1/history" && request.method === "GET") return true;
  if (/^\/v1\/history\/[^/]+$/.test(url.pathname) && request.method === "DELETE") return true;
  if (/^\/v1\/jobs\/[^/]+\/download$/.test(url.pathname) && (request.method === "GET" || request.method === "HEAD")) return true;
  if (/^\/v1\/jobs\/[^/]+\/preview$/.test(url.pathname) && request.method === "GET") return true;
  if (url.pathname === "/v1/results/open" && request.method === "POST") return true;
  return false;
}

function readBody(request, limit = 16384) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
    });
    request.on("end", () => {
      if (size > limit) return reject(new Error("The request is too large."));
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
  });
}

async function readJson(request, limit = 16384) {
  let raw;
  try { raw = await readBody(request, limit); } catch (error) { throw error; }
  try { return JSON.parse(raw || "{}"); } catch { throw new Error("The request body is not valid JSON."); }
}

function contentType(filename) {
  const extension = path.extname(filename || "").slice(1).toLowerCase();
  return {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", heif: "image/heif",
    tiff: "image/tiff", tif: "image/tiff", gif: "image/gif", bmp: "image/bmp", pdf: "application/pdf",
    mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
    mp3: "audio/mpeg", wav: "audio/wav", aac: "audio/aac", flac: "audio/flac", m4a: "audio/mp4", zip: "application/zip",
  }[extension] || "application/octet-stream";
}

function safeDownloadName(name) {
  return String(name || "download")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim() || "download";
}

function requestedDownloadName(requested, original) {
  const fallback = safeDownloadName(original || "download");
  if (!requested) return fallback;
  const extensionMatch = fallback.match(/\.[a-z0-9]{1,8}$/i);
  const extension = extensionMatch ? extensionMatch[0] : "";
  const candidateStem = safeDownloadName(requested).replace(/\.[a-z0-9]{1,8}$/i, "") || "download";
  return `${candidateStem}${extension}`;
}

function isWithinDirectory(candidate, directory) {
  const resolvedCandidate = path.resolve(candidate);
  const resolvedDirectory = path.resolve(directory);
  return resolvedCandidate === resolvedDirectory || resolvedCandidate.startsWith(`${resolvedDirectory}${path.sep}`);
}

function expandHomePath(value) {
  const input = String(value || "").trim();
  if (input === "~") return os.homedir();
  if (input.startsWith("~/") || input.startsWith("~\\")) return path.join(os.homedir(), input.slice(2));
  return input;
}

async function deleteDownloadedResult(folderPath, filename) {
  const requestedFolder = expandHomePath(folderPath);
  if (!requestedFolder || !path.isAbsolute(requestedFolder)) throw new Error("Enter an absolute Downloads folder path, such as ~/Downloads.");

  const downloadRoot = path.resolve(config.downloadsDirectory);
  const folder = path.resolve(requestedFolder);
  if (!isWithinDirectory(folder, downloadRoot)) throw new Error("For safety, choose the Downloads folder or a folder inside it.");

  let realRoot;
  let realFolder;
  try {
    realRoot = await fsp.realpath(downloadRoot);
    realFolder = await fsp.realpath(folder);
  } catch {
    throw new Error("The Downloads folder could not be found on this device.");
  }
  if (!isWithinDirectory(realFolder, realRoot)) throw new Error("The selected folder is not inside the Downloads folder.");

  const requestedName = String(filename || "").trim();
  if (!requestedName || requestedName === "." || requestedName === ".." || requestedName.includes("\0") || requestedName.includes("/") || requestedName.includes("\\") || path.basename(requestedName) !== requestedName) {
    throw new Error("The downloaded filename is invalid.");
  }
  const target = path.resolve(realFolder, requestedName);
  if (!isWithinDirectory(target, realRoot)) throw new Error("The requested file is outside the Downloads folder.");

  let targetStat;
  try { targetStat = await fsp.lstat(target); } catch (error) {
    if (error?.code === "ENOENT") throw new Error(`The downloaded file \"${requestedName}\" was not found in that folder.`);
    throw error;
  }
  if (!targetStat.isFile() || targetStat.isSymbolicLink()) throw new Error("The matching download is not a regular file.");
  await fsp.unlink(target);
  return requestedName;
}

function rawResult(job) {
  if (!job?.result_json) return null;
  try { return JSON.parse(job.result_json); } catch { return null; }
}

function isRetainedJob(job) {
  if (!job || job.status !== "completed") return false;
  try { return JSON.parse(job.options_json || "{}").retention === "keep"; } catch { return false; }
}

function localJob(job, token) {
  const value = getJobForPublic(job.id);
  if (!value?.result) return value;
  const base = `${state.protocol}://127.0.0.1:${state.port}`;
  value.result.downloadUrl = `${base}/v1/jobs/${encodeURIComponent(job.id)}/download?access_token=${encodeURIComponent(token)}`;
  // History previews go through the preview route so the agent can rasterize
  // formats that browsers do not decode consistently (HEIC, TIFF, BMP, ...).
  const imageTool = /^(?:image-converter|svg-to-png|sign-images-pdfs)$/.test(String(job.tool || ""));
  value.result.previewUrl = imageTool
    ? `${base}/v1/jobs/${encodeURIComponent(job.id)}/preview?access_token=${encodeURIComponent(token)}`
    : `${base}/v1/jobs/${encodeURIComponent(job.id)}/download?preview=1&access_token=${encodeURIComponent(token)}`;
  return value;
}

async function cleanupJob(jobId) {
  state.videoUrlPrivateData.delete(jobId);
  const job = getJob(jobId);
  if (!job) return;
  const sourceDirectory = path.dirname(job.source_path);
  const resultPath = resultPathFor(job);
  await fsp.rm(sourceDirectory, { recursive: true, force: true });
  if (resultPath && !isWithinDirectory(resultPath, sourceDirectory)) await fsp.rm(resultPath, { force: true });
  deleteJob(jobId);
}

function retainedResultNames(excludeJobId) {
  const names = new Set();
  for (const tool of HISTORY_TOOLS) {
    for (const row of listRetainedJobs(tool)) {
      if (row.id === excludeJobId) continue;
      const result = rawResult(row);
      const resultPath = resultPathFor(row);
      if (!result?.filename || !resultPath || !fs.existsSync(resultPath)) continue;
      names.add(safeDownloadName(result.filename).toLowerCase());
    }
  }
  return names;
}

function uniqueRetainedResultName(filename, occupiedNames) {
  const candidate = safeDownloadName(filename || "result");
  const extension = path.extname(candidate);
  const stem = path.basename(candidate, extension) || "result";
  let unique = candidate;
  let suffix = 1;
  while (occupiedNames.has(unique.toLowerCase())) {
    unique = `${stem}(${suffix})${extension}`;
    suffix += 1;
  }
  return unique;
}

async function moveKeptResult(job) {
  const result = rawResult(job);
  if (!result?.path || !fs.existsSync(result.path)) return;
  const options = JSON.parse(job.options_json || "{}");
  if (options.retention !== "keep") return;
  const resultsDirectory = path.join(config.dataDir, "Results");
  await fsp.mkdir(resultsDirectory, { recursive: true });
  const previousJob = options.replaceJobId ? getJob(options.replaceJobId) : null;
  const previousPath = previousJob ? resultPathFor(previousJob) : null;
  const previousIsRetained = previousJob?.tool === job.tool && previousJob.status === "completed" && (() => {
    try { return JSON.parse(previousJob.options_json || "{}").retention === "keep"; } catch { return false; }
  })();
  const filenamePrefix = previousIsRetained ? previousJob.id.slice(0, 8) : job.id.slice(0, 8);
  const requestedFilename = safeDownloadName(result.filename || "result");
  const logicalFilename = previousIsRetained ? requestedFilename : uniqueRetainedResultName(requestedFilename, retainedResultNames(job.id));
  const filename = `${filenamePrefix}-${logicalFilename}`;
  const keptPath = path.join(resultsDirectory, filename);
  if (previousIsRetained && previousPath && previousPath !== keptPath) await fsp.rm(previousPath, { force: true });
  await fsp.rm(keptPath, { force: true });
  await fsp.rename(result.path, keptPath);
  result.filename = logicalFilename;
  result.path = keptPath;
  if (previousIsRetained && replaceRetainedJob(previousJob.id, job.id, result)) {
    appendJobLog(job.id, "Updated the existing local Results file instead of creating a duplicate.", "complete");
  } else {
    updateJob(job.id, { result });
  }
  if (logicalFilename !== requestedFilename) appendJobLog(job.id, `The saved result was renamed to ${logicalFilename} because ${requestedFilename} already exists.`, "info");
  appendJobLog(job.id, "Final result kept in the local Results folder.", "complete");
  await fsp.rm(path.dirname(job.source_path), { recursive: true, force: true });
}

function resultsDirectory() {
  return path.join(config.dataDir, "Results");
}

async function openResultsDirectory() {
  const directory = resultsDirectory();
  await fsp.mkdir(directory, { recursive: true });
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open";
  const child = spawn(opener, [directory], { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  return directory;
}

async function directoryWritable(directory) {
  await fsp.mkdir(directory, { recursive: true });
  const probe = path.join(directory, `.media-toolbox-self-test-${randomUUID()}`);
  await fsp.writeFile(probe, "NativeMedia Agent self-test\n", { flag: "wx" });
  await fsp.rm(probe, { force: true });
  return true;
}

function diagnosticItem(id, label, status, detail) {
  return { id, label, status, detail };
}

export async function runDiagnostics() {
  const results = [];
  results.push(diagnosticItem("agent", "Agent connectivity", state.server ? "pass" : "fail", state.server ? `Listening on ${state.protocol}://127.0.0.1:${state.port}` : "The local agent server is not running."));

  const resultsDir = resultsDirectory();
  const writableDirectories = [config.dataDir, paths.jobs, resultsDir];
  try {
    for (const directory of writableDirectories) await directoryWritable(directory);
    results.push(diagnosticItem("permissions", "File permissions", "pass", "The agent can create and remove files in its data, jobs, and Results folders."));
  } catch (error) {
    results.push(diagnosticItem("permissions", "File permissions", "fail", error instanceof Error ? error.message : "The agent cannot write to its data folders."));
  }

  try {
    const stats = await fsp.statfs(config.dataDir);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    const requiredBytes = config.videoMaxBytes;
    const status = freeBytes >= requiredBytes ? "pass" : "warn";
    const freeGb = (freeBytes / 1024 ** 3).toFixed(1);
    results.push(diagnosticItem("disk", "Disk space", status, `${freeGb} GB is available. ${status === "pass" ? "Enough for the configured video limit." : "Low space may prevent large video jobs from completing."}`));
  } catch (error) {
    results.push(diagnosticItem("disk", "Disk space", "warn", error instanceof Error ? error.message : "Free disk space could not be measured."));
  }

  try { await writeCapabilities(); } catch { /* the capability report below still explains missing tools */ }
  let capabilities = {};
  try { capabilities = JSON.parse(await fsp.readFile(paths.capabilities, "utf8")); } catch { /* handled as unavailable */ }
  const toolChecks = [
    ["ffmpeg", "FFmpeg", capabilities.video?.ffmpeg, "Required for video repair and video previews."],
    ["imagemagick", "ImageMagick", capabilities.image?.imagemagick, capabilities.image?.sharp ? "Unavailable, but the bundled image engine can still process common formats." : "Required for ImageMagick image conversion."],
    ["heic", "HEIC support", capabilities.image?.heic, "HEIC can use macOS sips, ImageMagick/libheif, or the bundled HEIF engine."],
    ["mkv", "MKV support", capabilities.video?.mkvmerge || capabilities.video?.mkvFallback, capabilities.video?.mkvmerge ? "MKVToolNix is available for container reconstruction." : "FFmpeg fallback is available; MKVToolNix is not installed."],
    ["untrunc", "Untrunc", capabilities.video?.untrunc, "Optional: required only for reference-based recovery of missing MP4 metadata."],
  ];
  for (const [id, label, available, detail] of toolChecks) results.push(diagnosticItem(id, label, available ? "pass" : "warn", available ? "Available." : detail));
  return { ok: results.every((item) => item.status !== "fail"), checkedAt: new Date().toISOString(), items: results, capabilities: { ...capabilities, agentVersion: AGENT_VERSION, protocolVersion: PROTOCOL_VERSION } };
}

async function cleanupExpired() {
  const cutoff = Date.now() - config.jobRetentionHours * 60 * 60 * 1000;
  for (const row of listExpiredJobs(cutoff)) {
    const job = getJob(row.id);
    if (!job) continue;
    let options = {};
    try { options = JSON.parse(job.options_json || "{}"); } catch { /* use delete-by-default */ }
    // Video URL results are intentionally retained until the user downloads
    // them from the active result card or explicitly deletes them in History.
    if (job.tool === "video-url-to-mp4" || options.retention === "keep") continue;
    await cleanupJob(row.id);
  }
}

async function processQueue() {
  if (state.queueRunning) return;
  const authorization = currentAuthorization();
  // Jobs are only accepted after legal consent and authorization. Requiring
  // the same state during recovery prevents a stale queued job from bypassing
  // the current authorization after an agent restart.
  if (!authorization.legalAccepted || !authorization.authorized) return;
  state.queueRunning = true;
  try {
    while (true) {
      const job = claimNextJob();
      if (!job) break;
      const privateData = state.videoUrlPrivateData.get(job.id);
      try {
        await processJob(privateData ? { ...job, privateRequestHeaders: privateData.headers, privateCookies: privateData.cookies } : job);
      } finally {
        state.videoUrlPrivateData.delete(job.id);
      }
      const completed = getJob(job.id);
      if (completed?.status === "completed") await moveKeptResult(completed);
    }
  } finally {
    state.queueRunning = false;
  }
}

function resultPathFor(job) {
  const result = rawResult(job);
  if (!result?.path) return null;
  const resolved = path.resolve(result.path);
  const dataRoot = `${path.resolve(config.dataDir)}${path.sep}`;
  if (resolved.startsWith(dataRoot) && fs.existsSync(resolved)) return resolved;

  // Results recovered from the pre-1.6 storage layout can still have their
  // old absolute path in result_json. Reconcile those records to the active
  // Results directory by filename, never by trusting the stored directory.
  // This keeps history usable while preserving the path-sandbox boundary.
  const directory = resultsDirectory();
  const resultsRoot = `${path.resolve(directory)}${path.sep}`;
  const names = new Set([
    path.basename(resolved),
    safeDownloadName(result.filename || ""),
  ].filter(Boolean));
  let recoveredPath = null;
  for (const name of names) {
    const candidate = path.resolve(directory, name);
    if (!candidate.startsWith(resultsRoot)) continue;
    try {
      if (fs.statSync(candidate).isFile()) {
        recoveredPath = candidate;
        break;
      }
    } catch {}
  }
  if (!recoveredPath) {
    // A retained result normally has a job-id prefix in its filename, while
    // result.filename stores the logical name. Use a suffix match only when
    // it identifies exactly one file, so duplicate names remain safe.
    const logicalName = safeDownloadName(result.filename || "");
    if (logicalName) {
      try {
        const matches = fs.readdirSync(directory)
          .filter((name) => name.endsWith(`-${logicalName}`))
          .map((name) => path.resolve(directory, name))
          .filter((candidate) => candidate.startsWith(resultsRoot) && fs.statSync(candidate).isFile());
        if (matches.length === 1) recoveredPath = matches[0];
      } catch {}
    }
  }
  if (!recoveredPath) return null;

  // Persist the repaired path so subsequent history, replacement, and delete
  // operations do not need to repeat the legacy-layout lookup.
  try { updateJob(job.id, { result: { ...result, path: recoveredPath } }); } catch {}
  return recoveredPath;
}

function streamResult(request, response, job, preview = false, onComplete = null, requestedFilename = "", corsOrigin = originFor(request)) {
  const result = rawResult(job);
  const resultPath = resultPathFor(job);
  if (!result || !resultPath || !fs.existsSync(resultPath)) {
    json(response, 410, { error: "Result has expired" }, request, corsOrigin);
    return;
  }
  const fileSize = fs.statSync(resultPath).size;
  let start = 0;
  let end = fileSize - 1;
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) {
      response.setHeader("Content-Range", `bytes */${fileSize}`);
      response.statusCode = 416;
      response.end();
      return;
    }
    if (match[1]) start = Number(match[1]);
    if (match[2]) end = Number(match[2]);
    else end = fileSize - 1;
    if (!match[1]) start = Math.max(fileSize - Number(match[2]), 0);
    end = Math.min(end, fileSize - 1);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= fileSize) {
      response.setHeader("Content-Range", `bytes */${fileSize}`);
      response.statusCode = 416;
      response.end();
      return;
    }
    response.statusCode = 206;
    response.setHeader("Content-Range", `bytes ${start}-${end}/${fileSize}`);
  }
  const type = contentType(result.filename || resultPath);
  if (corsOrigin) {
    response.setHeader("Access-Control-Allow-Origin", corsOrigin);
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Content-Type", type);
  const downloadName = requestedDownloadName(requestedFilename, result.filename || "download");
  response.setHeader("Content-Disposition", `${preview ? "inline" : "attachment"}; filename="${downloadName}"`);
  response.setHeader("Accept-Ranges", "bytes");
  response.setHeader("Content-Length", String(end - start + 1));
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  const stream = fs.createReadStream(resultPath, { start, end });
  stream.on("error", () => response.destroy());
  if (onComplete) response.once("finish", onComplete);
  stream.pipe(response);
}

let previewSharpPromise;

async function loadPreviewSharp() {
  if (!previewSharpPromise) previewSharpPromise = import("sharp").then((module) => module.default || module).catch(() => null);
  return previewSharpPromise;
}

async function renderImagePreviewBuffer(resultPath) {
  const errors = [];
  const sharp = await loadPreviewSharp();
  if (sharp) {
    try {
      return await sharp(resultPath, { animated: false }).rotate().png().toBuffer();
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "The bundled image engine could not decode the image.");
    }
  }

  // Sharp does not include HEIC decoding in every packaged build. Use the
  // platform/native image tools as a fallback so a completed HEIC or BMP
  // result still gets the same PNG preview as browser-safe formats.
  const previewDirectory = await fsp.mkdtemp(path.join(os.tmpdir(), "media-toolbox-image-preview-"));
  const previewPath = path.join(previewDirectory, `preview-${randomUUID()}.png`);
  try {
    const attempts = [];
    const sips = await firstAvailable(["sips"]);
    if (sips) attempts.push({ command: sips, args: ["-s", "format", "png", resultPath, "--out", previewPath], timeoutMs: 30000 });
    const imageTool = await firstAvailable(["magick", "convert"]);
    if (imageTool) attempts.push({ command: imageTool, args: [resultPath, "-auto-orient", `png:${previewPath}`], timeoutMs: 30000 });

    for (const attempt of attempts) {
      await fsp.rm(previewPath, { force: true }).catch(() => undefined);
      try {
        const converted = await runCommand(attempt.command, attempt.args, { timeoutMs: attempt.timeoutMs });
        if (converted.code !== 0 || !fs.existsSync(previewPath)) {
          errors.push(converted.stderr.trim() || `${path.basename(attempt.command)} could not render the image.`);
          continue;
        }
        const preview = await fsp.readFile(previewPath);
        if (preview.length) return preview;
        errors.push(`${path.basename(attempt.command)} returned an empty preview.`);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `${path.basename(attempt.command)} could not render the image.`);
      }
    }
  } finally {
    await fsp.rm(previewDirectory, { recursive: true, force: true }).catch(() => undefined);
  }

  throw new Error(errors.filter(Boolean).join("; ") || "No image preview engine could decode this result.");
}

function isBrowserImagePreviewFormat(filename) {
  return /\.(?:png|jpe?g|gif|webp|svg)$/i.test(String(filename || ""));
}

async function renderImagePreview(request, response, job, corsOrigin = originFor(request)) {
  const result = rawResult(job);
  const resultPath = resultPathFor(job);
  if (!result || !resultPath || !fs.existsSync(resultPath)) {
    json(response, 410, { error: "Result has expired" }, request, corsOrigin);
    return;
  }
  if (isBrowserImagePreviewFormat(result.filename || resultPath)) {
    streamResult(request, response, job, true, null, "", corsOrigin);
    return;
  }
  try {
    const preview = await renderImagePreviewBuffer(resultPath);
    if (corsOrigin) {
      response.setHeader("Access-Control-Allow-Origin", corsOrigin);
      response.setHeader("Vary", "Origin");
    }
    response.setHeader("Content-Type", "image/png");
    response.setHeader("Content-Disposition", "inline");
    response.setHeader("Content-Length", String(preview.length));
    response.setHeader("Cache-Control", "no-store");
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    response.end(preview);
  } catch (error) {
    json(response, 415, { error: error instanceof Error ? `This image could not be rendered for preview: ${error.message}` : "This image could not be rendered for preview." }, request, corsOrigin);
  }
}

async function renderPdfPage(request, response, job, page) {
  if (!Number.isInteger(page) || page < 1 || page > 2000) return json(response, 400, { error: "Choose a valid PDF page number." }, request, originFor(request));
  const result = rawResult(job);
  const resultPath = resultPathFor(job);
  if (!result || !resultPath || path.extname(result.filename || resultPath).toLowerCase() !== ".pdf") return json(response, 415, { error: "The result is not a PDF." }, request, originFor(request));
  const pdftoppm = await firstAvailable(["pdftoppm"]);
  if (!pdftoppm) return json(response, 503, { error: "PDF preview is unavailable because Poppler is not installed." }, request, originFor(request));
  const tempDirectory = await fsp.mkdtemp(path.join(os.tmpdir(), "media-toolbox-agent-preview-"));
  const prefix = path.join(tempDirectory, `page-${page}-${randomUUID()}`);
  try {
    const rendered = await runCommand(pdftoppm, ["-f", String(page), "-l", String(page), "-singlefile", "-png", "-r", "110", resultPath, prefix], { timeoutMs: 120000 });
    const outputPath = `${prefix}.png`;
    if (rendered.code !== 0 || !fs.existsSync(outputPath)) return json(response, 400, { error: "This PDF page could not be rendered." }, request, originFor(request));
    const origin = originFor(request);
    if (origin) { response.setHeader("Access-Control-Allow-Origin", origin); response.setHeader("Vary", "Origin"); }
    response.setHeader("Content-Type", "image/png");
    response.setHeader("Content-Disposition", "inline");
    response.setHeader("Cache-Control", "no-store");
    const stream = fs.createReadStream(outputPath);
    const cleanup = () => fsp.rm(tempDirectory, { recursive: true, force: true }).catch(() => undefined);
    stream.on("error", cleanup);
    response.once("finish", cleanup);
    stream.pipe(response);
  } catch {
    await fsp.rm(tempDirectory, { recursive: true, force: true });
    return json(response, 400, { error: "This PDF page could not be rendered." }, request, originFor(request));
  }
}

function isMockRuntimePath(pathname) {
  return /^\/v1\/mock\/[^/]+(?:\/.*)?$/.test(pathname);
}

function isLocalhostOrigin(value) {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname);
  } catch { return false; }
}

function mockOriginFor(request, response) {
  const requested = String(request.headers.origin || "").trim();
  const origin = !requested ? null : (isLocalhostOrigin(requested) || state.allowedOrigins.has(requested) ? requested : null);
  const requestedHeaders = String(request.headers["access-control-request-headers"] || "")
    .split(",")
    .map((header) => header.trim())
    .filter((header) => /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(header));
  const allowedHeaders = [...new Set(["Authorization", "Content-Type", "Accept", "Range", "X-Requested-With", "X-Mock-Scenario", ...requestedHeaders])];
  response.setHeader("Access-Control-Allow-Headers", allowedHeaders.join(", "));
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  response.setHeader("Access-Control-Allow-Private-Network", "true");
  response.setHeader("Access-Control-Expose-Headers", "Allow, Content-Length");
  response.setHeader("Access-Control-Max-Age", "600");
  response.setHeader("Allow", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  if (origin) { response.setHeader("Access-Control-Allow-Origin", origin); response.setHeader("Vary", "Origin"); }
  return origin;
}

async function handleMockRuntime(request, response, url, authorization) {
  const match = url.pathname.match(/^\/v1\/mock\/([^/]+)(\/.*)?$/);
  if (!match) return false;
  const origin = mockOriginFor(request, response);
  if (request.headers.origin && !origin) return json(response, 403, { error: "Mock APIs accept requests only from localhost origins.", code: "origin_not_allowed" }, request, null);
  if (!authorization.legalAccepted) return legalConsentRequired(response, request, origin, authorization);
  if (!authorization.authorized) return authorizationRequired(response, request, origin, authorization);
  try {
    const projectId = decodeURIComponent(match[1]);
    const project = await getMockProject(projectId);
    const write = ["POST", "PUT", "PATCH", "DELETE"].includes(request.method);
    let body;
    if (write && request.method !== "DELETE") body = await readJson(request, MOCK_API_LIMITS.maxRequestBytes);
    const requestHeaders = Object.fromEntries(Object.entries(request.headers || {}).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value || "")]));
    const result = applyMockRequest(project, { method: request.method, pathname: `${match[2] || "/"}${url.search}`, body, headers: requestHeaders });
    if (write && result.project && request.method !== "OPTIONS") await saveMockProject(result.project, { expectedId: projectId });
    Object.entries(result.headers || {}).forEach(([key, value]) => response.setHeader(key, value));
    response.setHeader("Cache-Control", "no-store");
    response.statusCode = result.status;
    if (result.body === null || result.status === 204) return response.end();
    response.end(JSON.stringify(result.body));
  } catch (error) {
    const status = error instanceof MockApiError ? error.status : /request is too large/i.test(error?.message || "") ? 413 : 400;
    if (error?.headers) Object.entries(error.headers).forEach(([key, value]) => response.setHeader(key, value));
    return json(response, status, { error: error instanceof Error ? error.message : "The mock API request failed.", code: error?.code || "mock_api_error" }, request, origin);
  }
  return true;
}

async function handle(request, response) {
  pruneExpiredSessions();
  const authorization = refreshAuthorization();
  const url = new URL(request.url || "/", `${state.protocol}://${request.headers.host || "127.0.0.1"}`);
  const pathParts = url.pathname.split("/").filter(Boolean);
  // CORS negotiation is separate from authorization. Echo the requesting
  // website origin for every agent API so browsers can read a useful 401/402
  // or 403 response during session discovery; each endpoint still validates
  // the origin, pairing, token, and authorization before returning data.
  const mockRuntime = isMockRuntimePath(url.pathname);
  const origin = mockRuntime ? mockOriginFor(request, response) : addCors(request, response, pathParts[0] === "v1", url);
  if (request.method === "OPTIONS") {
    response.statusCode = origin || !request.headers.origin ? 204 : 403;
    response.end();
    return;
  }
  if (url.pathname === "/v1/health" && request.method === "GET") {
    const requestOrigin = String(request.headers.origin || "").trim();
    const sessionCount = requestOrigin
      ? [...state.sessions.values()].filter((session) => session.origin === requestOrigin).length
      : state.sessions.size;
    const paired = sessionCount > 0;
    const trustedOrigin = !requestOrigin || state.allowedOrigins.has(requestOrigin);
    return json(response, 200, {
      ok: true,
      service: "media-toolbox-agent",
      agentVersion: AGENT_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      protocol: state.protocol,
      platform: process.platform,
      arch: process.arch,
      mockApi: { nativeHttpPort: state.nativeHttpPort },
      videoCapture: Boolean(videoCaptureHost),
      paired,
      sessionCount,
      trustedOrigin,
      processingAvailable: authorization.authorized && trustedOrigin,
      trialAvailable: Boolean(authorization.legalAccepted && authorization.trialAvailable && trustedOrigin),
      authorization: publicAuthorization(authorization),
    }, request, origin || request.headers.origin || null);
  }
  if (url.pathname === "/v1/pair" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const requestedOrigin = validateWebsiteOrigin(body.origin || request.headers.origin, request.headers.origin);
      if (String(body.code || "").trim() !== state.pairingCode) throw new Error("The pairing code is incorrect or expired.");
      const access = authorizeProcessing(requestedOrigin, Date.now(), processingSessionCount() + 1);
      if (!access.ok) {
        if (access.code === "origin_not_trusted") return json(response, 403, { error: "This website origin is not trusted by the local agent.", code: access.code, authorization: publicAuthorization(access.state) }, request, origin || request.headers.origin || null);
        if (access.code === "legal_consent_required") return legalConsentRequired(response, request, origin || request.headers.origin || null, access.state);
        return authorizationRequired(response, request, origin || request.headers.origin || null, access.state);
      }
      const { token, session } = issueSession(requestedOrigin, body.clientLabel);
      state.pairingCode = String(randomInt(100000, 1000000));
      console.log(`Browser paired for ${requestedOrigin} (${session.clientLabel}). A new pairing code is ready.`);
      return json(response, 200, { token, sessionId: session.id, expiresAt: session.expiresAt, protocolVersion: PROTOCOL_VERSION, autoPaired: false, authorization: publicAuthorization(access.state) }, request, origin || request.headers.origin || null);
    } catch (error) {
      return json(response, 401, { error: error instanceof Error ? error.message : "Pairing failed." }, request, origin || request.headers.origin || null);
    }
  }

  // A website origin that has already been explicitly trusted may create a
  // separate short-lived session for another browser, profile, or private
  // window without asking the user to copy the pairing code again. New
  // origins still require the one-time code above.
  if (url.pathname === "/v1/session" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const requestedOrigin = validateWebsiteOrigin(body.origin || request.headers.origin, request.headers.origin);
      const historyOnly = body.historyOnly === true;
      const access = historyOnly
        ? authorizeHistory(requestedOrigin)
        : authorizeProcessing(requestedOrigin, Date.now(), processingSessionCount() + 1);
      if (!access.ok) {
        if (access.code === "origin_not_trusted") return json(response, 403, { error: "This website origin is not trusted by the local agent.", code: access.code, authorization: publicAuthorization(access.state) }, request, origin);
        if (access.code === "legal_consent_required") return legalConsentRequired(response, request, origin, access.state);
        return authorizationRequired(response, request, origin, access.state);
      }
      const { token, session } = issueSession(requestedOrigin, body.clientLabel, historyOnly ? "history" : "processing");
      return json(response, 200, { token, sessionId: session.id, expiresAt: session.expiresAt, sessionScope: session.scope, protocolVersion: PROTOCOL_VERSION, autoPaired: true, authorization: publicAuthorization(access.state) }, request, origin);
    } catch (error) {
      return json(response, 400, { error: error instanceof Error ? error.message : "The browser session could not be created." }, request, origin);
    }
  }

  // Runtime mock APIs deliberately do not require a browser pairing token.
  // The agent still enforces legal consent and active authorization, while the
  // server remains bound to loopback by default.
  if (mockRuntime) return handleMockRuntime(request, response, url, authorization);

  const auth = authorize(request, url);
  const historyOnlySession = auth?.session?.scope === "history";
  const historyRequest = isHistoryRequest(request, url);
  if (historyOnlySession && !historyRequest) return json(response, 403, { error: "This session can only access saved history.", code: "history_session_only" }, request, origin);
  if (!authorization.authorized && !(historyOnlySession && historyRequest && authorization.reason !== "mandatory_update")) {
    const hasToken = Boolean(tokenFrom(request, url));
    if (authorization.reason === "legal_consent_required") return legalConsentRequired(response, request, origin, authorization);
    if (authorization.reason === "mandatory_update") return authorizationRequired(response, request, origin, authorization);
    return hasToken
      ? authorizationRequired(response, request, origin, authorization)
      : json(response, 401, { error: "Create a local agent session before accessing this resource.", code: "session_required", authorization: publicAuthorization(authorization) }, request, origin);
  }
  if (!auth) return json(response, 401, { error: "Create a local agent session before accessing this resource.", code: "session_required", authorization: publicAuthorization(authorization) }, request, origin);
  // Native clients may not send an Origin header. If one is present, authorize()
  // has already verified that it matches the origin used during pairing.
  if (origin && origin !== auth.session.origin && !isPdfViewerPreview(request, url)) return json(response, 403, { error: "This website origin is not paired with the local agent." }, request, origin);

  if (url.pathname === "/v1/admin/website-session" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const requestedOrigin = validateWebsiteOrigin(body.origin || request.headers.origin, request.headers.origin);
      if (requestedOrigin !== auth.session.origin || authorization.mode !== "admin") throw new Error("Local Agent Admin mode is required for website Admin access.");
      const password = state.adminHandoffPassword || ADMIN_PASSWORD;
      const responseFromWebsite = await fetch(`${requestedOrigin}/api/admin/session`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", Origin: requestedOrigin },
        body: JSON.stringify({ username: ADMIN_USERNAME, password }),
      });
      const payload = await responseFromWebsite.json().catch(() => ({}));
      const cookieHeader = responseFromWebsite.headers.getSetCookie?.().join(",") || responseFromWebsite.headers.get("set-cookie") || "";
      const cookieMatch = cookieHeader.match(/(?:^|,\s*)media-toolbox-admin-session=([^;,\s]+)/);
      if (!responseFromWebsite.ok || payload.authenticated !== true || !cookieMatch) throw new Error("The website Admin session could not be created. Sign in on the website once to verify the shared Admin password.");
      state.adminHandoffPassword = "";
      return json(response, 200, { handoff: decodeURIComponent(cookieMatch[1]) }, request, origin);
    } catch (error) {
      return json(response, 403, { error: error instanceof Error ? error.message : "The Local Agent Admin handoff could not be completed." }, request, origin);
    }
  }

  if (url.pathname === "/v1/admin/audio-grant/challenge" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const requestedOrigin = validateWebsiteOrigin(body.origin || request.headers.origin, request.headers.origin);
      if (requestedOrigin !== auth.session.origin) throw new Error("The Admin media URL grant must use the paired website origin.");
      const challenge = randomUUID();
      const expiresAt = Date.now() + 90 * 1000;
      state.audioAdminChallenges.set(challenge, { token: auth.token, origin: requestedOrigin, expiresAt });
      return json(response, 200, { challenge, expiresAt }, request, origin);
    } catch (error) {
      return json(response, 400, { error: error instanceof Error ? error.message : "The Admin media URL grant could not be created." }, request, origin);
    }
  }

  if (url.pathname === "/v1/admin/video-url-grant/challenge" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const requestedOrigin = validateWebsiteOrigin(body.origin || request.headers.origin, request.headers.origin);
      if (requestedOrigin !== auth.session.origin || auth.session.scope === "history") throw new Error("The video URL Admin grant must use the paired processing session.");
      const challenge = randomUUID();
      const expiresAt = Date.now() + 90 * 1000;
      state.videoUrlAdminChallenges.set(challenge, { token: auth.token, origin: requestedOrigin, expiresAt });
      return json(response, 200, { challenge, expiresAt }, request, origin);
    } catch (error) {
      return json(response, 400, { error: error instanceof Error ? error.message : "The video URL Admin grant could not be created." }, request, origin);
    }
  }

  if (url.pathname === "/v1/video-url/probe" && request.method === "POST") {
    const grant = String(request.headers["x-media-toolbox-admin-grant"] || "").trim();
    const adminToken = String(request.headers["x-media-toolbox-admin-token"] || "").trim();
    const websiteAdmin = grant ? await verifyWebVideoUrlAdminGrant(grant, auth.session.origin, auth.session) : false;
    const permitted = authorization.mode === "admin" || (adminToken && await isLicenseAdminTokenValid(adminToken)) || websiteAdmin;
    if (!permitted) return json(response, 403, { error: "Website Admin login or Local Agent Admin mode is required for video format checking.", code: "admin_required_for_video_probe" }, request, origin);
    try {
      return json(response, 200, await probeVideoUrl((await readJson(request)).sourceUrl), request, origin);
    } catch (error) {
      return json(response, Number(error?.statusCode) || 422, { error: error instanceof Error ? error.message : "The video formats could not be checked." }, request, origin);
    }
  }

  const videoCaptureMatch = url.pathname.match(/^\/v1\/video-capture\/sessions(?:\/([^/]+)(?:\/(jobs|probe|select))?)?$/);
  if (videoCaptureMatch) {
    if (!videoCaptureHost) return json(response, 503, { error: "Video capture windows are available in the Local Agent desktop app only.", code: "video_capture_unavailable" }, request, origin);
    const grant = String(request.headers["x-media-toolbox-admin-grant"] || "").trim();
    const adminToken = String(request.headers["x-media-toolbox-admin-token"] || "").trim();
    const websiteAdmin = grant ? await verifyWebVideoUrlAdminGrant(grant, auth.session.origin, auth.session) : false;
    const permitted = authorization.mode === "admin" || (adminToken && await isLicenseAdminTokenValid(adminToken)) || websiteAdmin;
    if (!permitted) return json(response, 403, { error: "Website Admin login or Local Agent Admin mode is required for video capture.", code: "admin_required_for_video_capture" }, request, origin);
    const sessionId = videoCaptureMatch[1] ? decodeURIComponent(videoCaptureMatch[1]) : "";
    const action = videoCaptureMatch[2] || "";
    const jobsAction = action === "jobs";
    const probeAction = action === "probe";
    const selectAction = action === "select";
    try {
      if (!sessionId && request.method === "GET") {
        const sessions = await Promise.all(videoCaptureHost.list().map(async (entry) => await videoCaptureHost.describe(entry.id) || entry));
        return json(response, 200, { sessions }, request, origin);
      }
      if (!sessionId && request.method === "POST") {
        const body = await readJson(request);
        const sourceUrl = validateVideoUrlSource(body.sourceUrl);
        return json(response, 201, { session: await videoCaptureHost.open(sourceUrl) }, request, origin);
      }
      if (sessionId && probeAction && request.method === "POST") {
        const body = await readJson(request);
        const source = await videoCaptureHost.source(sessionId, body.mediaId, { preferManifest: false });
        return json(response, 200, await probeVideoUrl(source.url, { headers: source.headers, cookies: source.cookies }), request, origin);
      }
      if (sessionId && selectAction && request.method === "POST") {
        const body = await readJson(request);
        return json(response, 200, await videoCaptureHost.selectVariant(sessionId, body.label), request, origin);
      }
      if (sessionId && jobsAction && request.method === "POST") {
        const body = await readJson(request);
        const captureMode = ["browser-full", "browser-buffered", "browser-stream"].includes(body.captureMode) ? body.captureMode : "browser-stream";
        // The browser has already selected the current media after the user
        // changes language in the embedded player. Keep that exact media ID;
        // replacing it with an older/default manifest can change the language
        // again during the download.
        const source = await videoCaptureHost.source(sessionId, body.mediaId, { preferManifest: false });
        const id = randomUUID();
        const jobDir = path.join(paths.jobs, id);
        await fsp.mkdir(jobDir, { recursive: true });
        try {
          await createVideoUrlToMp4Job({
            id,
            jobDir,
          fields: { tool: "video-url-to-mp4", sourceUrl: source.url, filename: body.filename, videoHeight: body.videoHeight, videoAxis: body.videoAxis, audioLanguage: body.audioLanguage, captureMode, captureSourceKind: source.kind, retention: "keep", historyStatus: "completed" },
            allowRemoteMediaUrl: true,
            captureSource: true,
          });
          state.videoUrlPrivateData.set(id, { headers: source.headers || {}, cookies: source.cookies || [] });
          processQueue().catch((error) => console.error("Local agent video URL queue failed", error));
          return json(response, 202, { jobId: id, status: "queued" }, request, origin);
        } catch (error) {
          await fsp.rm(jobDir, { recursive: true, force: true });
          throw error;
        }
      }
      if (sessionId && !jobsAction && request.method === "GET") {
        const session = await videoCaptureHost.describe(sessionId);
        return session ? json(response, 200, { session }, request, origin) : json(response, 404, { error: "The Local Agent capture window is no longer open." }, request, origin);
      }
      if (sessionId && !jobsAction && request.method === "DELETE") {
        return videoCaptureHost.close(sessionId)
          ? json(response, 200, { ok: true }, request, origin)
          : json(response, 404, { error: "The Local Agent capture window is no longer open." }, request, origin);
      }
      return json(response, 405, { error: "Method not allowed." }, request, origin);
    } catch (error) {
      return json(response, Number(error?.statusCode) || 400, { error: error instanceof Error ? error.message : "The video capture request failed.", ...(error?.code ? { code: error.code } : {}) }, request, origin);
    }
  }

  if (url.pathname === "/v1/mock-apis" && request.method === "GET") {
    const projects = await listMockProjects();
    return json(response, 200, { items: projects }, request, origin);
  }
  if (url.pathname === "/v1/mock-apis" && request.method === "POST") {
    try {
      const project = await saveMockProject(await readJson(request, MOCK_API_LIMITS.maxProjectBytes));
      return json(response, 201, { project }, request, origin);
    } catch (error) {
      return json(response, error instanceof MockApiError ? error.status : 400, { error: error instanceof Error ? error.message : "The mock API project could not be saved.", code: error?.code || "mock_api_error" }, request, origin);
    }
  }
  const mockManagementMatch = url.pathname.match(/^\/v1\/mock-apis\/([^/]+)$/);
  if (mockManagementMatch) {
    const projectId = decodeURIComponent(mockManagementMatch[1]);
    if (request.method === "GET") {
      try { return json(response, 200, { project: await getMockProject(projectId) }, request, origin); }
      catch (error) { return json(response, error instanceof MockApiError ? error.status : 404, { error: error.message }, request, origin); }
    }
    if (request.method === "PUT") {
      try { return json(response, 200, { project: await saveMockProject(await readJson(request, MOCK_API_LIMITS.maxProjectBytes), { expectedId: projectId }) }, request, origin); }
      catch (error) { return json(response, error instanceof MockApiError ? error.status : 400, { error: error.message }, request, origin); }
    }
    if (request.method === "DELETE") {
      try { await deleteMockProject(projectId); return json(response, 200, { ok: true }, request, origin); }
      catch (error) { return json(response, error instanceof MockApiError ? error.status : 404, { error: error.message }, request, origin); }
    }
  }

  if (url.pathname === "/v1/pdf/ocr" && request.method === "POST") {
    const ocrDirectory = path.join(paths.jobs, `ocr-${randomUUID()}`);
    await fsp.mkdir(ocrDirectory, { recursive: true });
    let streamed = false;
    try {
      const { fields, files } = await parseMultipart(request, ocrDirectory, { fileSize: config.pdfMaxBytes });
      const sources = files.filter((file) => file.field === "source");
      if (sources.length !== 1) return json(response, 400, { error: "Add exactly one PDF for OCR." }, request, origin);
      const source = sources[0];
      if (!likelyFileForTool(source, "pdf-text-editor")) return json(response, 400, { error: "The uploaded file is not a PDF." }, request, origin);
      let pageIndexes;
      if (fields.pageIndexes) {
        try { pageIndexes = JSON.parse(fields.pageIndexes); } catch { return json(response, 400, { error: "The OCR page selection is invalid." }, request, origin); }
      }
      response.statusCode = 200;
      response.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      response.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      response.setHeader("X-Accel-Buffering", "no");
      response.flushHeaders?.();
      streamed = true;
      const writeEvent = (payload) => { if (!response.writableEnded) response.write(`${JSON.stringify(payload)}\n`); };
      writeEvent({ type: "progress", progress: 1, status: "starting", message: "Starting OCR…" });
      const result = await recognizePdfText(await fsp.readFile(source.path), {
        password: fields.password || "",
        pageIndexes,
        onProgress: (progress) => writeEvent({ type: "progress", ...progress }),
      });
      writeEvent({ type: "result", result });
      response.end();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The PDF could not be scanned with OCR.";
      if (streamed) {
        response.write(`${JSON.stringify({ type: "error", error: message })}\n`);
        response.end();
        return;
      }
      return json(response, /PasswordException|password/i.test(message) ? 422 : 400, { error: message }, request, origin);
    } finally {
      await fsp.rm(ocrDirectory, { recursive: true, force: true });
    }
  }

  if (url.pathname === "/v1/capabilities" && request.method === "GET") {
    try {
      const value = JSON.parse(await fsp.readFile(paths.capabilities, "utf8"));
      return json(response, 200, { ...value, video: { ...(value.video || {}), videoCapture: Boolean(videoCaptureHost) }, agentVersion: AGENT_VERSION, protocolVersion: PROTOCOL_VERSION, mockApi: { hosting: "localhost", nativeHttpPort: state.nativeHttpPort, postActions: true, methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] } }, request, origin);
    } catch {
      return json(response, 200, { status: "starting", agentVersion: AGENT_VERSION, protocolVersion: PROTOCOL_VERSION, pdf: { signing: true }, image: {}, video: { videoUrlToMp4: false, videoCapture: Boolean(videoCaptureHost) }, mockApi: { hosting: "localhost", nativeHttpPort: state.nativeHttpPort, postActions: true, methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] } }, request, origin);
    }
  }

  if (url.pathname === "/v1/signatures" && request.method === "GET") {
    return json(response, 200, { items: await listSignatures() }, request, origin);
  }
  if (url.pathname === "/v1/signatures" && request.method === "POST") {
    try {
      const signature = await saveSignature(await readJson(request, 8 * 1024 * 1024));
      return json(response, 201, { signature }, request, origin);
    } catch (error) {
      return json(response, 400, { error: error instanceof Error ? error.message : "The signature could not be saved." }, request, origin);
    }
  }
  const signatureMatch = url.pathname.match(/^\/v1\/signatures\/([^/]+)$/);
  if (signatureMatch && request.method === "GET") {
    const signature = await getSignature(decodeURIComponent(signatureMatch[1]));
    return signature ? json(response, 200, { signature }, request, origin) : json(response, 404, { error: "Signature not found." }, request, origin);
  }
  if (signatureMatch && request.method === "DELETE") {
    const deleted = await deleteSignature(decodeURIComponent(signatureMatch[1]));
    return deleted ? json(response, 200, { ok: true }) : json(response, 404, { error: "Signature not found." }, request, origin);
  }

  if (url.pathname === "/v1/results/open" && request.method === "POST") {
    try {
      const directory = await openResultsDirectory();
      return json(response, 200, { ok: true, path: directory }, request, origin);
    } catch (error) {
      return json(response, 500, { error: error instanceof Error ? error.message : "The Results folder could not be opened." }, request, origin);
    }
  }

  if (url.pathname === "/v1/history" && request.method === "GET") {
    const tool = String(url.searchParams.get("tool") || "").trim();
    if (!HISTORY_TOOLS.has(tool)) return json(response, 400, { error: "Choose a supported tool for history." }, request, origin);
    const items = listRetainedJobs(tool)
      .filter((row) => {
        const resultPath = resultPathFor(row);
        return Boolean(resultPath && fs.existsSync(resultPath));
      })
      .map((row) => ({ ...localJob(row, auth.token), storedLocally: true, location: "Local agent Results folder" }));
    return json(response, 200, { items }, request, origin);
  }

  if (url.pathname === "/v1/files/delete" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const deleted = await deleteDownloadedResult(body.folderPath, body.filename);
      return json(response, 200, { ok: true, deleted }, request, origin);
    } catch (error) {
      const status = /not found/i.test(error?.message || "") ? 404 : 400;
      return json(response, status, { error: error instanceof Error ? error.message : "The downloaded file could not be deleted." }, request, origin);
    }
  }

  if (url.pathname === "/v1/sessions" && request.method === "GET") {
    const items = [...state.sessions.values()]
      .sort((left, right) => right.createdAt - left.createdAt)
      .map((session) => publicSession(session, auth.token));
    return json(response, 200, { items, sessionCount: items.length }, request, origin);
  }

  if (url.pathname === "/v1/sessions/revoke-all" && request.method === "POST") {
    const revokedCount = revokeAllSessions();
    return json(response, 200, { ok: true, revokedCount }, request, origin);
  }

  const sessionMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)$/);
  if (sessionMatch && request.method === "DELETE") {
    const sessionId = decodeURIComponent(sessionMatch[1]);
    const entry = [...state.sessions.entries()].find(([, session]) => session.id === sessionId);
    if (!entry) return json(response, 404, { error: "Session not found or already ended." }, request, origin);
    const [token, session] = entry;
    const current = token === auth.token;
    state.sessions.delete(token);
    rebuildAllowedOrigins();
    return json(response, 200, { ok: true, revokedSessionId: session.id, current, sessionCount: state.sessions.size }, request, origin);
  }

  if (url.pathname === "/v1/jobs" && request.method === "POST") {
    const id = randomUUID();
    const jobDir = path.join(paths.jobs, id);
    await fsp.mkdir(jobDir, { recursive: true });
    try {
      const unlimitedPdfEditor = authorization.mode === "admin";
      const { fields, files } = await parseMultipart(request, jobDir, unlimitedPdfEditor ? { fileSize: Number.POSITIVE_INFINITY, maxFiles: Number.POSITIVE_INFINITY } : undefined);
      const remoteMediaRequested = ["audio-extractor", "video-url-to-mp4"].includes(fields.tool) && String(fields.sourceUrl || "").trim();
      const webAdminToken = String(request.headers["x-media-toolbox-admin-token"] || "").trim();
      const webAdminGrant = String(request.headers["x-media-toolbox-admin-grant"] || "").trim();
      const webAdminGrantAuthorized = remoteMediaRequested && webAdminGrant
        ? fields.tool === "video-url-to-mp4"
          ? await verifyWebVideoUrlAdminGrant(webAdminGrant, auth.session.origin, auth.session)
          : await verifyWebAudioAdminGrant(webAdminGrant, auth.session.origin, auth.session)
        : false;
      const allowRemoteMediaUrl = Boolean(!remoteMediaRequested
        || authorization.mode === "admin"
        || (webAdminToken && await isLicenseAdminTokenValid(webAdminToken))
        || webAdminGrantAuthorized);
      if (remoteMediaRequested && !allowRemoteMediaUrl) {
        const error = new Error("Media URL processing is restricted to an authorized Admin session.");
        error.statusCode = 403;
        error.code = "admin_required_for_media_url";
        throw error;
      }
      const result = await createJobFromMultipart({ id, jobDir, fields, files, allowRemoteMediaUrl, unlimitedPdfEditor });
      processQueue().catch((error) => console.error("Local agent queue failed", error));
      const ids = result?.ids || [id];
      return json(response, 202, { ...(ids.length === 1 ? { jobId: ids[0] } : { jobIds: ids }), status: "queued" }, request, origin);
    } catch (error) {
      await fsp.rm(jobDir, { recursive: true, force: true });
      return json(response, Number(error?.statusCode) || 400, { error: error instanceof Error ? error.message : "Upload failed.", ...(error?.code ? { code: error.code } : {}) }, request, origin);
    }
  }

  const jobMatch = url.pathname.match(/^\/v1\/jobs\/([^/]+)(?:\/(download|preview))?$/);
  if (jobMatch) {
    const id = decodeURIComponent(jobMatch[1]);
    const action = jobMatch[2];
    const job = getJob(id);
    if (!job) return json(response, 404, { error: "Job not found" }, request, origin);
    if (historyOnlySession && action && !isRetainedJob(job)) return json(response, 404, { error: "History item not found." }, request, origin);
    if (!action && request.method === "PATCH") {
      if (job.tool !== "video-url-to-mp4") return json(response, 400, { error: "Pause and continue is only available for video URL downloads." }, request, origin);
      let body = {};
      try { body = await readJson(request); } catch (error) { return json(response, 400, { error: error instanceof Error ? error.message : "The pause request was invalid." }, request, origin); }
      const actionName = String(body.action || "").trim().toLowerCase();
      if (!["pause", "resume"].includes(actionName)) return json(response, 400, { error: "Choose pause or resume." }, request, origin);
      if (actionName === "pause" && job.status !== "processing") return json(response, 409, { error: "This download is not currently running." }, request, origin);
      if (actionName === "resume" && job.status !== "paused") return json(response, 409, { error: "This download is not paused." }, request, origin);
      const paused = actionName === "pause";
      updateJob(id, { status: paused ? "paused" : "processing", message: paused ? "Download paused. The partial download is being kept." : "Download resumed from the saved partial source." });
      appendJobLog(id, paused ? "Download paused by the user. Partial source kept for resume." : "Download resumed by the user.", "info");
      return json(response, 200, localJob(getJob(id), auth.token), request, origin);
    }
    if (!action && request.method === "GET") return json(response, 200, localJob(job, auth.token), request, origin);
    if (action === "download" && (request.method === "GET" || request.method === "HEAD")) {
      const preview = url.searchParams.get("preview") === "1";
      return streamResult(request, response, job, preview, () => {
        let options = {};
        try { options = JSON.parse(job.options_json || "{}"); } catch { /* use the safe default */ }
        const deleteAfterCurrentDownload = job.tool === "video-url-to-mp4"
          ? options.deleteAfterCurrentDownload === true && !historyOnlySession
          : options.retention !== "keep";
        // A HEAD request, preview, or History download must never remove the
        // saved result. The callback runs after the actual response finishes.
        if (request.method === "GET" && deleteAfterCurrentDownload && !preview) cleanupJob(id).catch(() => undefined);
      }, url.searchParams.get("filename") || "", origin);
    }
    if (action === "preview" && request.method === "GET") {
      if (path.extname(rawResult(job)?.filename || "").toLowerCase() === ".pdf") return renderPdfPage(request, response, job, Number(url.searchParams.get("page") || 1));
      if (/^image-converter$|^svg-to-png$|^sign-images-pdfs$/.test(String(job.tool || ""))) return renderImagePreview(request, response, job, origin);
      return streamResult(request, response, job, true, null, "", origin);
    }
    if (!action && request.method === "DELETE") {
      await cleanupJob(id);
      return json(response, 200, { ok: true }, request, origin);
    }
  }

  const historyMatch = url.pathname.match(/^\/v1\/history\/([^/]+)$/);
  if (historyMatch && request.method === "DELETE") {
    const id = decodeURIComponent(historyMatch[1]);
    const job = getJob(id);
    if (!job) return json(response, 404, { error: "History item not found." }, request, origin);
    if (!isRetainedJob(job)) return json(response, 404, { error: "This result is not a retained history item." }, request, origin);
    await cleanupJob(id);
    return json(response, 200, { ok: true, deleted: id }, request, origin);
  }

  return json(response, 404, { error: "Agent route not found." }, request, origin);
}

function nativeMockRequestHandler(request, response) {
  const url = new URL(request.url || "/", "http://127.0.0.1");
  if (!isMockRuntimePath(url.pathname)) return json(response, 404, { error: "Native HTTP companion exposes Mock API routes only." }, request, null);
  return handle(request, response).catch((error) => {
    console.error("Native Mock API request failed", error);
    if (!response.headersSent) json(response, 500, { error: "The local Mock API could not complete the request." }, request, null);
    else response.destroy();
  });
}

export function getAgentState() {
  pruneExpiredSessions();
  const authorization = refreshAuthorization();
  return {
    pairingCode: state.pairingCode,
    port: state.port,
    running: Boolean(state.server),
    protocol: state.protocol,
    mockApi: { nativeHttpPort: state.nativeHttpPort },
    agentVersion: AGENT_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    sessionCount: state.sessions.size,
    authorization,
  };
}

export function loginAdmin(username, password) {
  const authorization = loginAdminAgent(username, password);
  state.adminHandoffPassword = String(password || "");
  rebuildAllowedOrigins();
  return authorization;
}

export function acceptLegal() {
  const authorization = acceptLegalConsentAgent();
  rebuildAllowedOrigins();
  return authorization;
}

export function startTrial() {
  const authorization = startTrialAgent();
  rebuildAllowedOrigins();
  return authorization;
}

export function logoutAdmin() {
  state.adminHandoffPassword = "";
  const authorization = logoutAdminAgent();
  revokeAllSessions();
  return authorization;
}

export function logoutActivation() {
  const authorization = logoutActivationAgent();
  revokeAllSessions();
  return authorization;
}

export function loginActivation() {
  const authorization = loginActivationAgent();
  rebuildAllowedOrigins();
  revokeAllSessions();
  return authorization;
}

export function activateLicense(code, now = Date.now()) {
  const normalizedCode = String(code || "").trim();
  if (normalizedCode === TESTER_ACTIVATION_CODE) {
    const authorization = activateTester(normalizedCode, now);
    rebuildAllowedOrigins();
    revokeAllSessions();
    return authorization;
  }
  if (isFreeAccessCode(normalizedCode)) {
    const authorization = activateFreeAccess(normalizedCode, now);
    rebuildAllowedOrigins();
    revokeAllSessions();
    return authorization;
  }
  if (hasOnlineLicenseServer()) {
    return activateOnline(code, now).then((authorization) => {
      rebuildAllowedOrigins();
      revokeAllSessions();
      return authorization;
    });
  }
  const authorization = activateAgent(code, now);
  rebuildAllowedOrigins();
  revokeAllSessions();
  return authorization;
}

export function getLicenseRequestConfig() {
  return getLicenseRequestConfigAgent();
}

export function requestActivationCode(origin, requesterLabel, durationMs) {
  return requestActivationCodeAgent(origin, requesterLabel, durationMs);
}

export function getActivationRequestStatus(requestId, requestToken) {
  return getActivationRequestStatusAgent(requestId, requestToken);
}

export function getLicenseAdminState() {
  return getLicenseAdminStateAgent();
}

export function hasOnlineLicenseServerConfigured() {
  return hasOnlineLicenseServer();
}

export function loginLicenseAdmin(username, password) {
  return loginLicenseAdminAgent(username, password);
}

export function logoutLicenseAdmin() {
  return logoutLicenseAdminAgent();
}

export function getLicenseAdminRequests() {
  return getLicenseAdminRequestsAgent();
}

export function getLicenseAdminAudit(limit) {
  return getLicenseAdminAuditAgent(limit);
}

export function approveLicenseRequest(requestId) {
  return approveLicenseRequestAgent(requestId);
}

export function declineLicenseRequest(requestId, reason) {
  return declineLicenseRequestAgent(requestId, reason);
}

export function getDeviceId() {
  return getDeviceIdFromAuth();
}

export function getMandatoryUpdateState() {
  return getMandatoryUpdateStateAgent();
}

export function observeMandatoryUpdate(options = {}) {
  const value = observeMandatoryUpdateAgent(options);
  rebuildAllowedOrigins();
  if (value.required) revokeAllSessions();
  return value;
}

export function clearMandatoryUpdateIfSatisfied(currentVersion) {
  const value = clearMandatoryUpdateIfSatisfiedAgent(currentVersion);
  rebuildAllowedOrigins();
  return value;
}

export function getManagementState() {
  const authorization = refreshAuthorization();
  const sessions = [...state.sessions.values()]
    .sort((left, right) => right.createdAt - left.createdAt)
    .map((session) => publicSession(session));
  return fsp.readFile(paths.capabilities, "utf8")
    .then((value) => JSON.parse(value))
    .catch(() => ({ status: "starting", image: {}, video: {} }))
    .then((capabilities) => ({
      ...getAgentState(),
      authorization,
      licenseAdmin: hasOnlineLicenseServer() ? getLicenseAdminStateAgent() : { authenticated: false },
      capabilities: { ...capabilities, agentVersion: AGENT_VERSION, protocolVersion: PROTOCOL_VERSION },
      sessions,
    }));
}

export async function startAgentServer({ port = Number(process.env.AGENT_PORT) || DEFAULT_PORT, host = "127.0.0.1", protocol = process.env.AGENT_PROTOCOL || "http", certPath = process.env.AGENT_TLS_CERT || "", keyPath = process.env.AGENT_TLS_KEY || "", nativeHttpPort = port === 0 ? null : (Number(process.env.AGENT_NATIVE_HTTP_PORT) || DEFAULT_NATIVE_HTTP_PORT) } = {}) {
  if (state.server) return state.server;
  state.port = port;
  state.nativeHttpPort = null;
  const tlsEnabled = protocol === "https";
  if (tlsEnabled && (!certPath || !keyPath)) throw new Error("HTTPS agent mode requires a certificate and private key.");
  ensureAgentAuth();
  rebuildAllowedOrigins();
  await fsp.mkdir(paths.jobs, { recursive: true });
  await writeCapabilities();
  state.protocol = tlsEnabled ? "https" : "http";
  console.log(`NativeMedia Agent local agent ${AGENT_VERSION} listening on ${state.protocol}://${host}:${port}`);
  console.log(`Pairing code: ${state.pairingCode}`);
  const requestHandler = (request, response) => {
    handle(request, response).catch((error) => {
      console.error("Local agent request failed", error);
      if (!response.headersSent) json(response, 500, { error: "The local agent could not complete the request." }, request, originFor(request));
      else response.destroy();
    });
  };
  state.server = tlsEnabled
    ? https.createServer({ cert: await fsp.readFile(certPath), key: await fsp.readFile(keyPath) }, requestHandler)
    : http.createServer(requestHandler);
  await new Promise((resolve, reject) => {
    state.server.once("error", reject);
    state.server.listen(port, host, resolve);
  });
  state.port = state.server.address().port;
  // Native clients such as Android do not need the website's transport and do
  // not trust the per-install macOS certificate. Expose only Mock API routes
  // on a separate loopback HTTP port so the same emulator URL works whether
  // the primary agent transport is HTTP or HTTPS. The companion is disabled
  // for ephemeral test servers.
  if (nativeHttpPort !== null) {
    state.nativeHttpServer = http.createServer(nativeMockRequestHandler);
    try {
      await new Promise((resolve, reject) => {
        state.nativeHttpServer.once("error", reject);
        state.nativeHttpServer.listen(nativeHttpPort, host, resolve);
      });
      state.nativeHttpPort = state.nativeHttpServer.address().port;
      console.log(`Native Mock API HTTP companion listening on http://${host}:${state.nativeHttpPort}`);
    } catch (error) {
      console.warn(`Native Mock API HTTP companion is unavailable on port ${nativeHttpPort}: ${error.message}`);
      await new Promise((resolve) => state.nativeHttpServer.listening ? state.nativeHttpServer.close(resolve) : resolve());
      state.nativeHttpServer = null;
    }
  }
  if (state.nativeHttpPort === DEFAULT_NATIVE_HTTP_PORT && process.env.AGENT_DISABLE_ADB_REVERSE !== "1") {
    syncAndroidReverse().catch(() => undefined);
    adbReverseState.timer = setInterval(() => syncAndroidReverse().catch(() => undefined), 5000);
    adbReverseState.timer.unref?.();
  }
  state.cleanupTimer = setInterval(() => cleanupExpired().catch(() => undefined), 60 * 1000);
  state.cleanupTimer.unref?.();
  // Uploads normally start the queue immediately. Recover jobs that were
  // accepted just before a crash or restart as soon as the authorized agent is
  // listening again.
  processQueue().catch((error) => console.error("Local agent queue recovery failed", error));
  return state.server;
}

export async function stopAgentServer() {
  if (state.cleanupTimer) clearInterval(state.cleanupTimer);
  state.cleanupTimer = null;
  await stopAndroidReverse();
  videoCaptureHost?.closeAll?.();
  videoCaptureHost = null;
  state.videoUrlPrivateData.clear();
  if (state.nativeHttpServer) await new Promise((resolve) => state.nativeHttpServer.close(resolve));
  state.nativeHttpServer = null;
  state.nativeHttpPort = null;
  if (!state.server) return;
  await new Promise((resolve) => state.server.close(resolve));
  state.server = null;
  state.protocol = "http";
}

const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedFile && fileURLToPath(import.meta.url) === invokedFile) {
  startAgentServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
