import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { fileURLToPath } from "node:url";
import test, { after, before } from "node:test";
import { firstAvailable, runCommand } from "../lib/command.js";
import { AGENT_DOWNLOAD_PATHS } from "../lib/agent-downloads.js";

const require = createRequire(import.meta.url);
const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-agent-test-"));
process.env.DATA_DIR = path.join(testRoot, "data");
process.env.MEDIA_TOOLBOX_DOWNLOADS_DIR = path.join(testRoot, "Downloads");
process.env.AGENT_PORT = "0";
const licenseKeys = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
process.env.AGENT_LICENSE_PUBLIC_KEY = licenseKeys.publicKey;
const agent = await import("../agent/server.js");
let server;
let port;
let sessionToken;

before(async () => {
  server = await agent.startAgentServer({ port: 0 });
  port = server.address().port;
});

after(async () => {
  await agent.stopAgentServer();
  await fs.rm(testRoot, { recursive: true, force: true });
});

const url = (pathName) => `http://127.0.0.1:${port}${pathName}`;
const encodeLicensePart = (value) => Buffer.from(value).toString("base64").replace(/=+$/g, "");
const makeActivationCode = ({ deviceId = agent.getDeviceId(), origins = ["http://localhost:3000", "http://127.0.0.1:3000"], issuedAt = Date.now(), durationMs = 10 * 60 * 1000 } = {}) => {
  const payload = { v: 1, licenseId: randomUUID(), origins, issuedAt, durationMs };
  if (deviceId) payload.deviceId = deviceId;
  const payloadText = encodeLicensePart(JSON.stringify(payload));
  const signature = encodeLicensePart(sign(null, Buffer.from(payloadText), licenseKeys.privateKey));
  return `MT1-${`${payloadText}.${signature}`.match(/.{1,4}/g).join("-")}`;
};

test("agent starts a persistent five-minute trial without login or activation", async () => {
  const initialHealth = await fetch(url("/v1/health"), { headers: { Origin: "http://localhost:3000" } });
  const initialState = await initialHealth.json();
  assert.equal(initialState.authorization.mode, "locked");
  assert.equal(initialState.authorization.authorized, false);
  assert.equal(initialState.authorization.legalAccepted, false);
  assert.equal(initialState.authorization.reason, "legal_consent_required");
  assert.equal(initialState.authorization.trialAvailable, true);
  assert.equal(initialState.authorization.trialStartedAt, null);
  assert.equal(initialState.trialAvailable, false);
  assert.throws(() => agent.loginAdmin("Admin", "Aman"), /Privacy Policy|Terms/i);

  const blockedSession = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Before consent" }),
  });
  assert.equal(blockedSession.status, 402);
  assert.equal((await blockedSession.json()).code, "legal_consent_required");

  const accepted = agent.acceptLegal();
  assert.equal(accepted.legalAccepted, true);
  assert.equal(accepted.legalVersion, "1.0.0");
  assert.equal(accepted.mode, "locked");

  // Repeated health checks are discovery only. They must never consume the
  // installation trial or create a browser session.
  const secondHealth = await fetch(url("/v1/health"), { headers: { Origin: "http://localhost:3000" } });
  const secondState = await secondHealth.json();
  assert.equal(secondState.authorization.legalAccepted, true);
  assert.equal(secondState.authorization.trialStartedAt, null);
  assert.equal(secondState.trialAvailable, true);
  assert.equal(secondState.sessionCount, 0);

  const noSessionCapabilities = await fetch(url("/v1/capabilities"), { headers: { Origin: "http://localhost:3000" } });
  assert.equal(noSessionCapabilities.status, 401);

  const sessionResponse = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Trial browser" }),
  });
  assert.equal(sessionResponse.status, 200);
  const trialSession = await sessionResponse.json();
  assert.equal(trialSession.authorization.mode, "trial");
  assert.equal(trialSession.autoPaired, true);
  assert.ok(trialSession.authorization.trialStartedAt);
  assert.equal(trialSession.authorization.trialExpiresAt - trialSession.authorization.trialStartedAt, 5 * 60 * 1000);

  const trialForm = new FormData();
  trialForm.append("tool", "image-converter");
  trialForm.append("format", "png");
  trialForm.append("method", "imagemagick");
  trialForm.append("jpegConfirmed", "false");
  trialForm.append("retention", "delete");
  trialForm.append("source", new Blob([Buffer.from("not a real image")], { type: "image/png" }), "trial.png");
  const trialJobResponse = await fetch(url("/v1/jobs"), {
    method: "POST",
    headers: { Authorization: `Bearer ${trialSession.token}`, Origin: "http://localhost:3000" },
    body: trialForm,
  });
  assert.equal(trialJobResponse.status, 202);
  const trialJob = await trialJobResponse.json();
  assert.ok(trialJob.jobId);

  let terminalJob;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const statusResponse = await fetch(url(`/v1/jobs/${trialJob.jobId}`), { headers: { Authorization: `Bearer ${trialSession.token}`, Origin: "http://localhost:3000" } });
    terminalJob = await statusResponse.json();
    if (["completed", "failed"].includes(terminalJob.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(["completed", "failed"].includes(terminalJob.status));
  const deletedTrialJob = await fetch(url(`/v1/jobs/${trialJob.jobId}`), { method: "DELETE", headers: { Authorization: `Bearer ${trialSession.token}`, Origin: "http://localhost:3000" } });
  assert.equal(deletedTrialJob.status, 200);

  const startedAt = trialSession.authorization.trialStartedAt;
  await agent.stopAgentServer();
  server = await agent.startAgentServer({ port: 0 });
  port = server.address().port;
  const afterRestart = agent.getAgentState().authorization;
  assert.equal(afterRestart.mode, "trial");
  assert.equal(afterRestart.trialStartedAt, startedAt);

  const expired = (await import("../agent/auth.js")).getAuthorizationState(startedAt + 5 * 60 * 1000 + 1);
  assert.equal(expired.mode, "locked");
  assert.equal(expired.reason, "trial_expired");
  const deniedAfterExpiry = (await import("../agent/auth.js")).authorizeProcessing("http://localhost:3000", startedAt + 5 * 60 * 1000 + 1);
  assert.equal(deniedAfterExpiry.ok, false);
  assert.equal(deniedAfterExpiry.code, "activation_required");
});

test("localhost mock APIs support browser preflight and integration requests", async () => {
  const { deleteMockProject, saveMockProject } = await import("../lib/mock-api-storage.js");
  const project = {
    id: "cors-api",
    name: "CORS API",
    mode: "database",
    collections: [{ name: "users", methods: ["GET", "POST"], records: [{ id: "1", name: "Ada" }] }],
    endpoints: [
      { id: "users-get", mode: "database", collection: "users", method: "GET", path: "/users" },
      { id: "users-post", mode: "database", collection: "users", method: "POST", path: "/users" },
    ],
  };
  await saveMockProject(project);

  try {
    const preflight = await fetch(url("/v1/mock/cors-api/users"), {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type, authorization, x-client-id",
        "Access-Control-Request-Private-Network": "true",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/i);
    assert.match(preflight.headers.get("access-control-allow-headers"), /x-client-id/i);
    assert.equal(preflight.headers.get("access-control-allow-private-network"), "true");

    const getResponse = await fetch(url("/v1/mock/cors-api/users"), { headers: { Origin: "http://localhost:5173" } });
    assert.equal(getResponse.status, 200);
    assert.equal(getResponse.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.equal(getResponse.headers.get("access-control-allow-private-network"), "true");
    assert.deepEqual(await getResponse.json(), [{ id: "1", name: "Ada" }]);

    const postResponse = await fetch(url("/v1/mock/cors-api/users"), {
      method: "POST",
      headers: { Origin: "http://localhost:5173", "Content-Type": "application/json", "X-Client-Id": "frontend" },
      body: JSON.stringify({ id: "2", name: "Grace" }),
    });
    assert.equal(postResponse.status, 201);
    assert.equal(postResponse.headers.get("access-control-allow-origin"), "http://localhost:5173");

    const rejected = await fetch(url("/v1/mock/cors-api/users"), { headers: { Origin: "https://evil.example" } });
    assert.equal(rejected.status, 403);
  } finally {
    await deleteMockProject(project.id);
  }
});

test("native Mock API HTTP companion serves the same runtime routes without TLS", async () => {
  const { deleteMockProject, saveMockProject } = await import("../lib/mock-api-storage.js");
  if (!agent.getAgentState().authorization.authorized) {
    agent.acceptLegal();
    agent.startTrial();
  }
  const project = {
    id: "native-companion-api",
    name: "Native Companion API",
    mode: "database",
    collections: [{ name: "users", methods: ["GET"], records: [{ name: "Ada" }] }],
    endpoints: [{ id: "users-get", mode: "database", collection: "users", method: "GET", path: "/users" }],
  };
  await saveMockProject(project);
  await agent.stopAgentServer();
  server = await agent.startAgentServer({ port: 0, nativeHttpPort: 0 });
  port = server.address().port;
  const nativePort = agent.getAgentState().mockApi.nativeHttpPort;
  assert.ok(nativePort > 0);

  try {
    const response = await fetch(`http://127.0.0.1:${nativePort}/v1/mock/${project.id}/users`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [{ name: "Ada" }]);
    const websiteRoute = await fetch(`http://127.0.0.1:${nativePort}/v1/health`);
    assert.equal(websiteRoute.status, 404);
  } finally {
    await deleteMockProject(project.id);
  }
});

test("Local Agent serves guided POST consent mutations over multi-segment routes", async () => {
  const { deleteMockProject, saveMockProject } = await import("../lib/mock-api-storage.js");
  const project = {
    id: "guided-http-api",
    name: "Guided HTTP API",
    mode: "database",
    collections: [{ name: "consents", methods: ["GET", "POST"], records: [{ id: "one", clientid: "client-1", consentData: { data: { purposeDetails: [{ id: "email", hasUserProvidedConsent: false }] } } }] }],
    endpoints: [
      { id: "consents-get", mode: "database", collection: "consents", method: "GET", path: "/sso/api/v1/consent/config" },
      { id: "consents-post", mode: "database", collection: "consents", method: "POST", path: "/sso/api/v1/consent/submit-user-consent", postAction: { type: "update", recordMatch: [{ recordPath: "clientid", source: "header.clientId", operator: "equals" }], nestedUpdates: [{ arrayPath: "consentData.data.purposeDetails", matchPath: "id", source: "body.purpose_ids", operator: "in", set: { hasUserProvidedConsent: true } }] }, responses: { success: { status: 202, headers: { "X-Consent": "updated" }, body: { success: true } } } },
    ],
  };
  await saveMockProject(project);
  try {
    const postResponse = await fetch(url("/v1/mock/guided-http-api/sso/api/v1/consent/submit-user-consent"), { method: "POST", headers: { "Content-Type": "application/json", "clientId": "client-1" }, body: JSON.stringify({ purpose_ids: ["email"] }) });
    assert.equal(postResponse.status, 202);
    assert.equal(postResponse.headers.get("x-consent"), "updated");
    assert.deepEqual(await postResponse.json(), { success: true });
    const getResponse = await fetch(url("/v1/mock/guided-http-api/sso/api/v1/consent/config"));
    assert.equal(getResponse.status, 200);
    assert.equal((await getResponse.json())[0].consentData.data.purposeDetails[0].hasUserProvidedConsent, true);
    const noMatchResponse = await fetch(url("/v1/mock/guided-http-api/sso/api/v1/consent/submit-user-consent"), { method: "POST", headers: { "Content-Type": "application/json", "clientId": "missing" }, body: JSON.stringify({ purpose_ids: ["email"] }) });
    assert.equal(noMatchResponse.status, 404);
  } finally {
    await deleteMockProject(project.id);
  }
});

test("dashboard trial action starts the trial explicitly after legal consent", () => {
  const explicitTrialRoot = path.join(testRoot, "explicit-trial");
  const childScript = `import { acceptLegalConsent, startTrial, getAuthorizationState } from "./agent/auth.js";
acceptLegalConsent();
const state = startTrial();
if (state.mode !== "trial" || !state.trialStartedAt || !state.trialExpiresAt) process.exit(1);
if (getAuthorizationState().trialStartedAt !== state.trialStartedAt) process.exit(1);`;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", childScript], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env: {
      ...process.env,
      DATA_DIR: path.join(explicitTrialRoot, "data"),
      MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(explicitTrialRoot, "Downloads"),
    },
    encoding: "utf8",
  });
  assert.equal(child.status, 0, `The explicit dashboard trial action failed: ${child.stdout}${child.stderr}`);
});

test("agent resumes queued jobs after an authorized restart", async () => {
  const { createJob, deleteJob, getJob } = await import("../lib/db.js");
  const id = randomUUID();
  createJob({ id, tool: "test-unknown-tool", sourcePath: path.join(testRoot, "missing-input"), sourceName: "missing-input.bin", options: {} });

  await agent.stopAgentServer();
  server = await agent.startAgentServer({ port: 0 });
  port = server.address().port;

  let job = getJob(id);
  for (let attempt = 0; attempt < 30 && job?.status === "queued"; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    job = getJob(id);
  }
  assert.equal(job?.status, "failed");
  deleteJob(id);
});

test("dashboard exposes the trial, update, and admin actions in the bottom bar", async () => {
  const dashboardHtml = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "dashboard.html"), "utf8");
  const dashboardCss = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "dashboard.css"), "utf8");
  const dashboardInteractionsCss = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "dashboard-interactions.css"), "utf8");
  const dashboardLogo = await fs.stat(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "media-toolbox-logo-128.png"));
  const dashboardRenderer = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "dashboard-renderer.js"), "utf8");
  const dashboardPreload = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "preload.cjs"), "utf8");
  const releaseBuilder = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "release-builder.cjs"), "utf8");
  const automationPreload = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "page-automation-preload.cjs"), "utf8");
  const agentAuth = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "auth.js"), "utf8");
  const electronMain = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "electron-main.cjs"), "utf8");
  const agentPackage = JSON.parse(await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "package.json"), "utf8"));
  const agentLock = JSON.parse(await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "package-lock.json"), "utf8"));
  const rootPackage = JSON.parse(await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
  const builderConfig = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "electron-builder.yml"), "utf8");
  const updateConfig = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "build", "app-update.yml"), "utf8");
  const releaseWorkflow = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows", "agent-release.yml"), "utf8");
  const cachePrimeWorkflow = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows", "agent-cache-prime.yml"), "utf8");
  const macPackageScript = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "package-agent-macos.mjs"), "utf8");
  assert.match(dashboardHtml, /id="start-trial-button"/);
  assert.match(dashboardHtml, /<a class="brand" href="https:\/\/native-media-agent\.vercel\.app\/" target="_blank" rel="noreferrer" aria-label="Open NativeMedia Agent home page">/);
  assert.match(dashboardHtml, /class="brand-mark"><img src="media-toolbox-logo-128\.png"/);
  assert.ok(dashboardLogo.isFile());
  assert.match(dashboardCss, /\.brand-main\{display:flex;align-items:center;gap:12px\}/);
  assert.match(dashboardCss, /\.brand-mark img\{display:block;width:100%;height:100%;object-fit:contain\}/);
  assert.doesNotMatch(dashboardHtml, /Your browser interface\. Your computer does the work\./);
  assert.match(dashboardHtml, /id="authorization-panel" class="panel authorization-panel"/);
  assert.doesNotMatch(dashboardHtml, /Authorize processing/);
  assert.doesNotMatch(dashboardHtml, /class="divider"/);
  assert.match(dashboardHtml, /id="device-info"/);
  assert.match(dashboardHtml, /id="device-id"/);
  assert.match(dashboardHtml, /id="agent-version"/);
  assert.match(dashboardHtml, /id="locked-help" class="locked-help hidden"/);
  assert.match(dashboardHtml, /id="admin-control-button"/);
  assert.match(dashboardHtml, /id="dashboard-tabs"/);
  assert.match(dashboardHtml, /id="automation-tab"/);
  assert.match(dashboardHtml, /id="release-builder-tab"/);
  assert.match(dashboardHtml, /id="release-builder-panel"/);
  assert.match(dashboardHtml, /id="release-builder-upload"/);
  assert.match(dashboardHtml, /id="release-builder-update-type"/);
  assert.match(dashboardHtml, /Full installer \(recommended\)/);
  assert.match(dashboardHtml, /In-app installer/);
  assert.match(dashboardRenderer, /data-release-step/);
  assert.match(dashboardRenderer, /releaseBuilderExpandedStep/);
  assert.match(dashboardRenderer, /release-builder-step-details/);
  assert.match(dashboardCss, /\.release-builder-step-details/);
  assert.match(dashboardHtml, /id="page-automation-panel"/);
  assert.ok(dashboardHtml.indexOf('class="dashboard-actions"') > dashboardHtml.indexOf('id="page-automation-panel"'), "the bottom actions must wrap the automation screen as well");
  assert.match(dashboardHtml, /id="automation-issue-tabs"/);
  assert.match(dashboardHtml, /id="copy-automation-issues"/);
  assert.match(dashboardHtml, /Compare last two runs/);
  assert.match(dashboardHtml, /id="automation-health-tab"/);
  assert.match(dashboardHtml, /id="automation-flows-tab"/);
  assert.match(dashboardHtml, /id="page-flow-page"/);
  assert.match(dashboardHtml, /id="page-flow-target"/);
  assert.match(dashboardHtml, /id="page-flow-mode"/);
  assert.match(dashboardHtml, /id="page-flow-show-browser"/);
  assert.match(dashboardHtml, /id="android-device-progress"/);
  assert.match(dashboardHtml, /id="refresh-android-device"/);
  assert.match(dashboardRenderer, /refreshAndroidDeviceState\(\{ manual: true \}\)/);
  assert.match(dashboardRenderer, /Refreshing…/);
  assert.match(dashboardRenderer, /api\.refreshAndroidDeviceState/);
  assert.match(dashboardPreload, /refreshAndroidDeviceState/);
  assert.match(electronMain, /agent:refresh-android-device-state/);
  assert.match(dashboardHtml, /Android Studio connection progress/);
  assert.match(dashboardHtml, /id="automation-show-browser"/);
  assert.match(dashboardHtml, /id="select-all-page-flows"/);
  assert.match(dashboardRenderer, /Deselect all flows/);
  assert.match(dashboardRenderer, /aria-pressed/);
  assert.match(dashboardRenderer, /allSelected/);
  assert.match(dashboardHtml, /id="run-all-page-flows"/);
  assert.match(dashboardHtml, /id="start-page-flow-automation"/);
  assert.match(dashboardHtml, /id="save-automation-flow-report"/);
  assert.match(dashboardRenderer, /data-skip-flow-target/);
  assert.match(dashboardRenderer, /Skip flow/);
  assert.match(dashboardRenderer, /api\.skipPageAutomationFlow/);
  assert.match(dashboardPreload, /skipPageAutomationFlow/);
  assert.match(electronMain, /agent:skip-page-automation-flow/);
  assert.match(dashboardRenderer, /scrollToPageFlowResults/);
  assert.match(dashboardRenderer, /widget\?\.scrollIntoView\?\.\(\{ behavior: "smooth", block: "start" \}\)/);
  assert.match(dashboardRenderer, /requestAnimationFrame\(\(\) => scrollToPageFlowResults\(\)\)/);
  assert.match(dashboardRenderer, /getPageFlowCatalog/);
  assert.match(dashboardRenderer, /connectionStage/);
  assert.match(dashboardRenderer, /Open Android Studio/);
  assert.match(dashboardRenderer, /Check for devices/);
  assert.match(dashboardRenderer, /Open selected device/);
  assert.doesNotMatch(dashboardRenderer, /androidDeviceMonitorTimer|syncAndroidDeviceMonitor|1500/);
  assert.match(dashboardRenderer, /androidDeviceCheckInFlight/);
  assert.match(dashboardCss, /\.automation-android-device-step\.running:not\(:first-child\)::before\{background:#9ed6bd\}/);
  assert.match(dashboardRenderer, /pageFlowTarget/);
  assert.match(dashboardRenderer, /sharedControls = document\.querySelector\("\.automation-controls"\)/);
  assert.match(dashboardRenderer, /sharedControls\?\.classList\.toggle\("hidden", showingFlows\)/);
  assert.match(dashboardRenderer, /flow-step/);
  assert.match(dashboardRenderer, /value\.phase === "flow-complete"\) automationReport = value\.report/);
  assert.match(dashboardRenderer, /automation-flow-status-tabs/);
  assert.match(dashboardRenderer, /automation-flow-target-tabs/);
  assert.match(dashboardRenderer, /automationFlowStatus = "running";/);
  assert.match(dashboardRenderer, /automationFlowStatus = "all";/);
  assert.doesNotMatch(dashboardRenderer, /flowOptions/);
  assert.doesNotMatch(dashboardRenderer, /automation-flow-jump/);
  assert.match(dashboardRenderer, /automation-flow-timeline/);
  assert.match(dashboardRenderer, /displayFlow\.status === "running" && displayFlow\.currentStepId === plannedStep\.stepId/);
  assert.match(dashboardRenderer, /data-tooltip=/);
  assert.match(dashboardRenderer, /data-check-id=/);
  assert.match(dashboardRenderer, /class="automation-flow-timeline-dot" data-check-label=/);
  assert.doesNotMatch(dashboardRenderer, /automation-flow-timeline-dots/);
  assert.doesNotMatch(dashboardRenderer, /automation-flow-action-dot/);
  assert.doesNotMatch(dashboardRenderer, /automation-flow-step-check/);
  assert.doesNotMatch(dashboardRenderer, /automation-flow-step-issue[^>]*\stitle=/);
  assert.match(dashboardRenderer, /showRunningTimeline/);
  assert.match(dashboardRenderer, /gridColumn/);
  assert.match(dashboardRenderer, /--flow-columns/);
  assert.match(dashboardRenderer, /data-flow-target/);
  assert.match(dashboardRenderer, /automation-copy-flow/);
  assert.match(dashboardRenderer, /automation-copy-flows/);
  assert.match(dashboardRenderer, /Copy visible JSON/);
assert.match(dashboardRenderer, /const flowForActiveStatus = \(flow\) => flow;/);
assert.match(dashboardRenderer, /\.\.\.\(step\.warnings \|\| \[\]\)\.map/);
  assert.match(dashboardRenderer, /const pageHealthPreflight = \[\.\.\.target\.querySelectorAll\("\.automation-chart"\)\]/);
  assert.match(dashboardRenderer, /pageHealthPreflight\?\.remove\(\)/);
  assert.match(dashboardRenderer, /function renderAutomationDetailMarkup\(details\)/);
  assert.match(dashboardRenderer, /function syncAutomationDetailToggles\(container\)/);
  assert.match(dashboardRenderer, /const fullHeight = text\.scrollHeight/);
  assert.match(dashboardRenderer, /button\.hidden = !expanded && !overflows/);
  assert.match(dashboardRenderer, /renderAutomationDetailMarkup\(\[\.\.\.\(route\.errors \|\| \[\]\)/);
  assert.match(dashboardRenderer, /bindAutomationDetailToggles\(target\)/);
  assert.match(dashboardCss, /\.automation-route-detail-text\{display:-webkit-box[^}]*-webkit-line-clamp:3/);
  assert.match(dashboardPreload, /getPageFlowCatalog/);
  assert.match(electronMain, /agent:get-page-flow-catalog/);
  assert.match(dashboardRenderer, /automation-copy-issue/);
  assert.match(dashboardRenderer, /JSON\.stringify\(visibleIssues, null, 2\)/);
  assert.match(dashboardRenderer, /navigator\.clipboard\.writeText\(JSON\.stringify\(issue, null, 2\)\)/);
  assert.match(dashboardCss, /\.automation-issue-meta\{display:flex/);
  assert.match(dashboardCss, /\.automation-flow-target-grid\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(dashboardCss, /\.automation-flow-target-grid\.has-multiple\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
  assert.match(dashboardCss, /\.automation-flow-card-heading \.automation-flow-card-actions\{display:flex/);
  assert.match(dashboardCss, /\.automation-flow-step-detail-text\{display:-webkit-box/);
  assert.match(dashboardCss, /-webkit-line-clamp:2/);
  assert.match(dashboardCss, /\.automation-flow-timeline\{display:grid;grid-template-columns:repeat\(var\(--flow-columns,5\)/);
  assert.match(dashboardCss, /grid-template-columns:repeat\(var\(--flow-columns,4\),minmax\(0,1fr\)\);overflow:visible/);
  assert.match(dashboardCss, /\.automation-flow-timeline-item\.turn-down-center::after/);
  assert.match(dashboardCss, /\.automation-flow-step-issue::after\{content:attr\(data-tooltip\)/);
  assert.match(dashboardCss, /\.automation-flow-step-issue\{[^}]*cursor:pointer/);
  assert.doesNotMatch(dashboardCss, /\.automation-flow-timeline-dots/);
  assert.doesNotMatch(dashboardCss, /\.automation-flow-action-dot/);
  assert.doesNotMatch(dashboardCss, /\.automation-flow-step-check/);
  assert.match(dashboardCss, /\.automation-flow-step-label,\.automation-flow-timeline-item>small\{position:relative;z-index:2/);
  assert.match(dashboardHtml, /id="check-updates-bottom"/);
  assert.match(dashboardHtml, /id="start-license-server"/);
  assert.match(dashboardHtml, /id="check-license-server"/);
  assert.match(dashboardHtml, /id="repair-license-proxy"/);
  assert.match(dashboardHtml, /id="license-server-panel" class="panel license-server-panel hidden"/);
  assert.match(dashboardHtml, /id="license-server-notice"/);
  assert.match(dashboardHtml, /id="license-server-command"/);
  assert.match(dashboardHtml, /id="copy-license-server-command"/);
  assert.match(dashboardHtml, /id="license-server-tailscale-status"/);
  assert.match(dashboardHtml, /id="license-server-database-status"/);
  assert.match(dashboardHtml, /id="license-server-public-database-status"/);
  assert.match(dashboardHtml, /id="license-server-proxy-status"/);
  assert.match(dashboardHtml, /id="recover-license-database"/);
  assert.match(dashboardHtml, /Copy this command only when using a source checkout/);
  assert.doesNotMatch(dashboardHtml, /bottom-left/);
  assert.match(dashboardRenderer, /el\("authorization-panel"\)\.classList\.toggle\("hidden", mode === "admin"\)/);
  assert.match(dashboardRenderer, /status-running/);
  assert.match(dashboardRenderer, /status-stopped/);
  assert.match(dashboardRenderer, /if \(days\) parts\.push\(`\$\{days\}d`\)/);
  assert.match(dashboardRenderer, /String\(seconds\)\.padStart\(2, "0"\)/);
  assert.match(dashboardCss, /\.dashboard-actions\{position:fixed;left:0;right:0;bottom:0/);
  assert.match(dashboardCss, /\.authorization-panel\{grid-column:1 \/ -1\}/);
  assert.match(dashboardCss, /\.license-owner-panel\{margin-top:18px\}/);
  assert.match(dashboardCss, /\.pill\.status-running::before/);
  assert.match(dashboardCss, /@keyframes agent-status-live/);
  assert.match(dashboardCss, /@keyframes agent-status-alert/);
  assert.match(dashboardCss, /prefers-reduced-motion:reduce/);
  assert.match(dashboardCss, /\.admin-action\{background:#1d211e;border:1px solid/);
  assert.match(dashboardCss, /\.brand\{[^}]*color:inherit;text-decoration:none/);
  assert.match(dashboardCss, /\.eyebrow\{color:#d8b46f\}/);
  assert.match(dashboardCss, /\.countdown strong\{color:#f4efe4;font-variant-numeric:tabular-nums;white-space:nowrap\}/);
  assert.match(dashboardCss, /\.license-server-details span\{color:#d8b46f\}/);
  assert.match(dashboardCss, /\.license-server-details code\{color:#bbb8ad\}/);
  assert.match(dashboardCss, /\.admin-action\.active\{color:#f4efe4;border-color:#efff59\}/);
  assert.match(dashboardPreload, /agent:start-license-server/);
  assert.match(dashboardPreload, /agent:get-license-server-state/);
  assert.match(dashboardPreload, /agent:recover-license-database/);
  assert.match(dashboardPreload, /agent:repair-license-proxy/);
  assert.match(electronMain, /agent:repair-license-proxy/);
  assert.match(electronMain, /licenseServerManager\.watchForStorage/);
  assert.match(electronMain, /agent:recover-license-database/);
  assert.match(electronMain, /ensureOwnerLicenseServer/);
  assert.match(electronMain, /withDesktopMetadata/);
  assert.match(electronMain, /watchForInstalledBundleReplacement/);
  assert.match(electronMain, /app\.relaunch\(\{ execPath: process\.execPath/);
  assert.match(electronMain, /The installed app bundle changed; restarting NativeMedia Agent/);
  assert.match(electronMain, /publicHealthStatusCheck: checkPublicLicenseServerStatus/);
  assert.match(electronMain, /publicProxyHealthStatusCheck: checkPublicLicenseServerStatus/);
  assert.match(electronMain, /state\.ownerConfigured && !state\.healthy/);
  assert.match(electronMain, /licenseServerManager\?\.stopWatching/);
  assert.match(dashboardPreload, /agent:login-activation/);
  assert.match(dashboardPreload, /agent:logout-activation/);
  assert.match(dashboardPreload, /agent:run-diagnostics/);
  assert.match(dashboardPreload, /agent:open-results-folder/);
  assert.match(dashboardPreload, /agent:start-page-automation/);
  assert.match(dashboardPreload, /agent:get-page-automation-reports/);
  assert.match(dashboardPreload, /agent:get-page-automation-comparison/);
  assert.match(dashboardPreload, /agent:get-page-automation-issues/);
  assert.match(dashboardPreload, /agent:get-release-builder-state/);
  assert.match(dashboardPreload, /agent:start-release-builder/);
  assert.match(dashboardPreload, /startReleaseBuilder: \(tag, projectDirectory, upload, updateType\)/);
  assert.match(dashboardPreload, /agent:release-builder-progress/);
  assert.match(automationPreload, /exposeInMainWorld\("__pageAutomation"/);
  assert.match(automationPreload, /largest-contentful-paint/);
  assert.match(automationPreload, /getWebVitals/);
  assert.match(electronMain, /requireAdminAutomation/);
  assert.match(electronMain, /agent:start-page-automation/);
  assert.match(electronMain, /agent:get-page-automation-comparison/);
  assert.match(electronMain, /agent:delete-page-automation-issues/);
  assert.match(electronMain, /agent:start-release-builder/);
  assert.match(electronMain, /updateType = "full"/);
  assert.match(electronMain, /requireAdminReleaseBuilder/);
  assert.match(releaseBuilder, /TAG_PATTERN/);
  assert.match(releaseBuilder, /scripts.*package-agent-macos\.mjs/);
  assert.match(releaseBuilder, /Update type: \$\{selectedUpdateType\}/);
  assert.match(releaseBuilder, /--update-type/);
  assert.match(releaseBuilder, /--upload/);
  assert.match(dashboardPreload, /agent:get-update-state/);
  assert.match(dashboardPreload, /agent:check-for-updates/);
  assert.match(dashboardPreload, /agent:download-update/);
  assert.match(dashboardPreload, /agent:install-update/);
  assert.match(dashboardPreload, /agent:open-release-page/);
  assert.match(dashboardPreload, /agent:download-full-installer/);
  assert.match(dashboardPreload, /openReleaseVersion/);
  assert.match(dashboardPreload, /agent:open-website-home/);
  assert.match(dashboardRenderer, /api\.openWebsiteHome/);
  assert.match(electronMain, /const websiteHomeUrl = "https:\/\/native-media-agent\.vercel\.app\/"/);
  assert.match(electronMain, /agent:open-website-home/);
  assert.match(dashboardRenderer, /currentState\?\.authorization\?\.mode === "admin"/);
  assert.match(dashboardRenderer, /value\.report/);
  assert.match(dashboardRenderer, /live results/);
  assert.match(dashboardRenderer, /automation-route-details-toggle/);
  assert.match(dashboardRenderer, /automationRouteDetailsExpanded/);
  assert.match(dashboardHtml, /dashboard-interactions\.css/);
  assert.match(dashboardInteractionsCss, /\.button:active:not\(:disabled\)/);
  assert.match(dashboardInteractionsCss, /\.button:focus-visible:not\(:disabled\)/);
  assert.match(dashboardInteractionsCss, /\.copy-button:hover/);
  assert.match(dashboardInteractionsCss, /\.automation-route-details-toggle:active:not\(:disabled\)/);
  assert.match(dashboardRenderer, /authorization\.deviceId/);
  assert.match(dashboardRenderer, /currentState\.appVersion/);
  assert.match(dashboardRenderer, /el\("locked-help"\)\.classList\.toggle\("hidden"/);
  assert.doesNotMatch(dashboardRenderer, /copyDeviceId/);
  assert.doesNotMatch(dashboardPreload, /copy-device-id/);
  assert.match(dashboardRenderer, /el\("run-self-test"\)/);
  assert.match(dashboardHtml, /id="agent-update-panel"/);
  assert.match(dashboardHtml, /id="mandatory-update-overlay"/);
  assert.match(dashboardHtml, /id="mandatory-update-check"/);
  assert.match(dashboardHtml, /<\/div>\s*<section id="mandatory-update-overlay"/);
  assert.match(dashboardRenderer, /renderMandatoryUpdate/);
  assert.match(dashboardRenderer, /mandatory-update-active/);
  assert.match(dashboardRenderer, /api\.downloadUpdate/);
  assert.match(agentAuth, /MANDATORY_UPDATE_GRACE_MS/);
  assert.match(dashboardRenderer, /Restart and install/);
  assert.match(dashboardRenderer, /status === "up-to-date"/);
  assert.match(dashboardRenderer, /Agent is up to date/);
  assert.doesNotMatch(dashboardRenderer, /showNotice\([^\n]*up to date/);
  assert.match(dashboardRenderer, /updateDismissTimer/);
  assert.match(dashboardRenderer, /window\.setTimeout\(\(\) => \{[\s\S]*panel\.classList\.add\("hidden"\)[\s\S]*\}, 10000\)/);
  assert.match(dashboardRenderer, /full-required/);
  assert.match(dashboardRenderer, /Full agent update required/);
  assert.match(dashboardRenderer, /update-full-required/);
  assert.match(dashboardRenderer, /downloadUpdate/);
  assert.match(dashboardRenderer, /open-release/);
  assert.match(dashboardRenderer, /download-installer/);
  assert.match(dashboardRenderer, /api\.downloadFullInstaller/);
  assert.match(dashboardRenderer, /renderUpdateReleaseList/);
  assert.match(dashboardRenderer, /data-release-version/);
  assert.match(dashboardRenderer, /Update manually from GitHub Releases/);
  assert.match(electronMain, /hasDeveloperIdSignature/);
  assert.match(electronMain, /net\.fetch/);
  assert.match(electronMain, /const desktopAgentProtocol = developmentInstance \? "http" : process\.platform === "darwin" \? "https" : "http"/);
  assert.match(electronMain, /const automationAgentProtocol = BUILD_CONFIG\.mode === "dev" \? "http" : process\.platform === "darwin" \? "https" : "http"/);
  assert.match(electronMain, /agentBaseUrl: `\$\{automationAgentProtocol\}:\/\/127\.0\.0\.1:\$\{BUILD_CONFIG\.agentPort\}`/);
  assert.match(electronMain, /if \(desktopAgentProtocol === "https"\)/);
  assert.match(electronMain, /process\.env\.AGENT_PROTOCOL = desktopAgentProtocol/);
  assert.match(electronMain, /checkPublicLicenseServer/);
  assert.match(electronMain, /globalThis\.fetch = net\.fetch\.bind\(net\)/);
  assert.match(electronMain, /setLicenseServerFetchImplementation/);
  assert.match(electronMain, /checkForRuntimeUpdates/);
  assert.match(electronMain, /fullInstallerMessage/);
  assert.match(electronMain, /const installerPlatform = \{ darwin: "macos", win32: "windows", linux: "linux" \}\[process\.platform\]/);
  assert.match(electronMain, /const installerDownloadUrl = installerPlatform \? `\$\{websiteHomeUrl\}downloads\/\$\{installerPlatform\}` : latestReleaseUrl/);
  assert.match(electronMain, /agent:download-full-installer/);
  assert.match(electronMain, /agent:open-release-version/);
  assert.match(electronMain, /fullBoundaryRequiresInstaller/);
  assert.match(electronMain, /updateType: "full"/);
  assert.match(electronMain, /readInstalledRuntime/);
  assert.match(electronMain, /compareVersions\(app\.getVersion\(\), installedRuntime\.manifest\.version\)/);
  assert.match(electronMain, /let activeAgentVersion = app\.getVersion\(\)/);
  assert.match(electronMain, /appVersion: activeAgentVersion/);
  assert.match(electronMain, /activeAgentVersion = installedRuntime\.manifest\.version/);
  assert.match(electronMain, /pathToFileURL/);
  assert.match(dashboardRenderer, /check-updates-bottom/);
  assert.match(builderConfig, /provider: github/);
  assert.match(agentAuth, /from "\.\/free-access\.js"/);
  assert.doesNotMatch(agentAuth, /from "\.\.\/lib\/free-access\.js"/);
  assert.match(builderConfig, /to: app-update\.yml/);
  assert.match(updateConfig, /repo: media-toolbox/);
  assert.match(releaseWorkflow, /-name 'latest\*\.yml'/);
  assert.match(releaseWorkflow, /-name '\*\.blockmap'/);
  assert.match(releaseWorkflow, /Cache Electron packaging downloads/);
  assert.match(releaseWorkflow, /Windows and Linux start immediately while the local Release Builder prepares the macOS DMG/);
  assert.doesNotMatch(releaseWorkflow, /Waiting up to 15 minutes for the local Release Builder/);
  assert.match(releaseWorkflow, /Restore latest local macOS build cache/);
  assert.match(releaseWorkflow, /Create updated local Mac build cache asset/);
  assert.match(releaseWorkflow, /Wait for local macOS DMG/);
  assert.match(releaseWorkflow, /GitHub release remains draft/);
  assert.match(releaseWorkflow, /needs: release-init/);
  assert.match(releaseWorkflow, /electron-builder-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-node22-/);
  assert.match(releaseWorkflow, /~\/\.cache\/electron-builder/);
  assert.match(releaseWorkflow, /cache-dependency-path: \.agent-dependency-cache\.json/);
  assert.match(releaseWorkflow, /hashFiles\('\.agent-dependency-cache\.json', 'electron-builder\.yml'\)/);
  assert.match(releaseWorkflow, /Stage agent-only packaging directory/);
  assert.match(releaseWorkflow, /node scripts\/stage-agent-package\.mjs/);
  assert.match(releaseWorkflow, /Verify packaged app version/);
  assert.match(releaseWorkflow, /expected_version="\$\{RELEASE_TAG#agent-v\}"/);
  assert.match(releaseWorkflow, /without a release tag/);
  assert.match(releaseWorkflow, /Verify embedded licensing configuration/);
  assert.match(builderConfig, /agent\/license-server-url\.txt/);
  assert.match(builderConfig, /- agent\/free-access\.js/);
  assert.match(releaseWorkflow, /grep -Fx '\/agent\/free-access\.js'/);
  assert.match(releaseWorkflow, /working-directory: \.agent-build/);
  assert.match(releaseWorkflow, /npm ci --prefer-offline --no-audit --no-fund/);
  assert.doesNotMatch(releaseWorkflow, /npm ci --legacy-peer-deps --prefer-offline --no-audit --no-fund/);
  assert.match(releaseWorkflow, /Cache rebuilt agent-only dependencies/);
  assert.match(releaseWorkflow, /agent-deps-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-node22-electron37\.10\.3-abi136-/);
  assert.match(releaseWorkflow, /electron-rebuild --version 37\.10\.3 --parallel/);
  assert.match(releaseBuilder, /Desktop.*MediaToolbox/);
  assert.match(releaseBuilder, /discoverProjectDirectory/);
  assert.match(electronMain, /Choose the MediaToolbox source project folder to continue/);
  assert.match(macPackageScript, /macos-build-cache/);
  assert.match(macPackageScript, /scripts\/prepare-untrunc\.sh/);
  assert.match(macPackageScript, /scripts\/package-agent\.mjs/);
  assert.match(macPackageScript, /AGENT_UPDATE_TYPE: updateType/);
  assert.match(macPackageScript, /package-agent-runtime\.mjs/);
  assert.match(macPackageScript, /agent-runtime-update-private\.pem/);
  assert.match(macPackageScript, /AGENT_RUNTIME_UPDATE_PRIVATE_KEY/);
  assert.match(macPackageScript, /--update-type/);
  assert.match(macPackageScript, /githubVariable\("AGENT_UPDATE_TYPE"\)/);
  assert.match(macPackageScript, /Priming local macOS packaging inputs/);
  assert.match(macPackageScript, /Windows and Linux\s+GitHub jobs start in parallel/);
  assert.match(cachePrimeWorkflow, /os: windows-latest/);
  assert.match(cachePrimeWorkflow, /os: ubuntu-latest/);
  assert.doesNotMatch(cachePrimeWorkflow, /macos-latest/);
  assert.match(rootPackage.scripts["agent:package"], /package-agent\.mjs/);
  assert.match(builderConfig, /nativeRebuilder: parallel/);
  assert.match(builderConfig, /npmRebuild: false/);
  assert.doesNotMatch(releaseWorkflow, /linux-target:/);
  assert.match(releaseWorkflow, /--linux AppImage deb --publish never/);
  assert.match(releaseWorkflow, /find \.agent-build\/release -maxdepth 1/);
  assert.match(releaseWorkflow, /Embed runtime update public key/);
  assert.match(releaseWorkflow, /Package signed agent runtime update/);
  assert.match(releaseWorkflow, /AGENT_RUNTIME_UPDATE_PUBLIC_KEY/);
  assert.match(releaseWorkflow, /AGENT_RUNTIME_UPDATE_PRIVATE_KEY/);
  assert.match(releaseWorkflow, /AGENT_UPDATE_TYPE: \$\{\{ vars\.AGENT_UPDATE_TYPE \|\| 'full' \}\}/);
  assert.match(releaseWorkflow, /agent-runtime-manifest-\*\.json/);
  assert.match(releaseWorkflow, /name: nativemedia-agent-\$\{\{ matrix\.artifact \}\}/);
  assert.match(await fs.readFile(path.join(projectDirectory, "scripts/package-agent-runtime.mjs"), "utf8"), /public\/fonts/);
  assert.match(await fs.readFile(path.join(projectDirectory, "electron-builder.yml"), "utf8"), /public\/fonts\/\*\*\/\*/);
  assert.deepEqual(Object.keys(agentPackage.dependencies).sort(), ["@ffmpeg-installer/ffmpeg", "@ffprobe-installer/ffprobe", "@napi-rs/canvas", "@pdf-lib/standard-fonts", "@tesseract.js-data/eng", "@tesseract.js-data/hin", "better-sqlite3", "busboy", "electron-updater", "fontkit", "pdf-lib", "pdfjs-dist", "selfsigned", "sharp", "tesseract.js"]);
  assert.equal(agentPackage.dependencies.next, undefined);
  assert.equal(agentPackage.dependencies.react, undefined);
  assert.equal(agentPackage.dependencies["pdfjs-dist"], "^6.3.289");
  assert.equal(agentLock.version, agentPackage.version);
  assert.equal(agentLock.packages[""].version, agentPackage.version);
  assert.match(dashboardRenderer, /setLicenseServerNotice/);
  assert.match(dashboardRenderer, /LICENSE_DATA_DIR=\$\{shellQuote\(dataDir\)\} npm run license-server/);
  assert.match(dashboardRenderer, /copy-license-server-command/);
  assert.match(dashboardRenderer, /Tailscale was closed, so it was opened/);
  assert.match(dashboardRenderer, /value\.ownerConfigured === true/);
  assert.match(dashboardRenderer, /panel\.classList\.toggle\("hidden", !adminAuthenticated\)/);
  assert.match(dashboardRenderer, /state\.authorization\?\.mode === "admin"/);
  assert.match(dashboardRenderer, /stopButton\.textContent = starting \? "Stop starting server" : managedByAgent \? "Stop server" : "Stop unavailable"/);
  assert.match(dashboardRenderer, /started outside this agent/);
  assert.match(electronMain, /installedRuntimeDirectory/);
  assert.match(electronMain, /dashboardDirectory/);
  assert.match(electronMain, /preload: path\.join\(dashboardDirectory, "preload\.cjs"\)/);
  assert.match(electronMain, /loadFile\(path\.join\(dashboardDirectory, "dashboard\.html"\)\)/);
  assert.match(electronMain, /movable: true/);
  assert.match(electronMain, /titleBarStyle: "default"/);
  assert.match(electronMain, /Menu\.setApplicationMenu/);
  assert.match(electronMain, /label: app\.name/);
  assert.doesNotMatch(electronMain, /app\.dock\?\.hide/);
  assert.match(dashboardRenderer, /block\.classList\.toggle\("hidden", mode === "activation"\)/);
  assert.match(dashboardHtml, /id="activation-session-access"/);
  assert.match(dashboardRenderer, /activationReloginAvailable/);
  assert.match(dashboardRenderer, /render\(await api\.logout\(\)\); closeAdminModal\(\); showNotice\(""\);/);
  assert.match(dashboardHtml, /id="timer-info"/);
  assert.match(dashboardHtml, /id="original-countdown"/);
  assert.match(dashboardHtml, /two-thirds of the current original remaining time/);
  assert.match(dashboardRenderer, /activationSessionLimitReached/);
  assert.match(dashboardHtml, /id="refresh-sessions"/);
  assert.match(dashboardRenderer, /Connected sessions refreshed\./);
  assert.match(builderConfig, /from: license-server\n    to: license-server/);
  assert.match(agentAuth, /from "\.\/token\.js"/);
  assert.match(builderConfig, /- agent\/\*\*\/\*/);
  assert.match(builderConfig, /from: lib\/token\.js\n    to: lib\/token\.js/);
  assert.match(builderConfig, /from: node_modules\/better-sqlite3\n    to: node_modules\/better-sqlite3/);
  assert.match(builderConfig, /from: node_modules\/bindings\n    to: node_modules\/bindings/);
  assert.match(builderConfig, /from: node_modules\/file-uri-to-path\n    to: node_modules\/file-uri-to-path/);
  assert.equal((dashboardHtml.match(/data-license-duration=/g) || []).length, 5);
  assert.match(dashboardHtml, /id="license-owner-panel"/);
  assert.match(dashboardHtml, /id="license-audit-panel"/);
  assert.match(dashboardHtml, /id="refresh-license-audit"/);
  assert.match(dashboardHtml, /id="license-audit-controls"/);
  assert.match(dashboardHtml, /id="license-audit-search"/);
  assert.match(dashboardHtml, /id="license-audit-os"/);
  assert.match(dashboardHtml, /id="license-audit-sort"/);
  assert.match(dashboardHtml, /id="license-audit-count"/);
  assert.match(dashboardPreload, /agent:get-license-audit/);
  assert.match(dashboardRenderer, /license-audit-events/);
  assert.match(dashboardRenderer, /api\.getLicenseAudit/);
  assert.match(dashboardRenderer, /groupedAuditItems/);
  assert.match(dashboardRenderer, /licenseAuditSearch/);
  assert.match(dashboardRenderer, /licenseAuditOsFilter/);
  assert.match(dashboardRenderer, /licenseAuditSort/);
  assert.match(dashboardRenderer, /license-audit-group/);
  assert.match(dashboardCss, /\.license-audit-controls/);
  assert.match(dashboardCss, /\.license-audit-group/);
  assert.match(agentAuth, /X-Media-Toolbox-Device-Id/);
  assert.match(agentAuth, /X-Media-Toolbox-Device-Name/);
  assert.match(agentAuth, /X-Media-Toolbox-OS/);
  assert.match(releaseWorkflow, /AGENT_UPDATE_TYPE: \$\{\{ vars\.AGENT_UPDATE_TYPE \|\| 'full' \}\}/);
  assert.doesNotMatch(dashboardHtml, /bottom-left/);
});

test("agent self-test covers connectivity, storage, and every media capability", async () => {
  const diagnostics = await agent.runDiagnostics();
  assert.equal(diagnostics.ok, true);
  assert.ok(diagnostics.checkedAt);
  assert.deepEqual(
    diagnostics.items.map((item) => item.id),
    ["agent", "permissions", "disk", "ffmpeg", "imagemagick", "heic", "mkv", "untrunc"],
  );
  assert.ok(diagnostics.items.every((item) => ["pass", "warn", "fail"].includes(item.status)));
  assert.equal(diagnostics.capabilities.agentVersion, "0.2.1");
});

test("history and protected PDF flows expose the new safe controls", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const history = await fs.readFile(path.join(root, "components", "tool-history.jsx"), "utf8");
  const pdfEditor = await fs.readFile(path.join(root, "components", "pdf-editor.jsx"), "utf8");
  const styles = await fs.readFile(path.join(root, "styles", "globals.css"), "utf8");
  const worker = await fs.readFile(path.join(root, "worker", "index.js"), "utf8");
  assert.match(history, /Open Results folder/);
  assert.match(history, /type="search"/);
  assert.match(history, /File size/);
  assert.match(history, /value="saved">Saved<\/option>/);
  assert.match(history, /value="completed">Completed<\/option>/);
  assert.doesNotMatch(history, /Duration/);
  assert.match(history, /history-status-badge/);
  assert.match(pdfEditor, /task\.onPassword/);
  assert.match(pdfEditor, /window\.prompt/);
  assert.match(pdfEditor, /kind: loaded\.passwordProtected \? "raster" : "source"/);
  assert.match(pdfEditor, /rotateSelectedPage/);
  assert.match(pdfEditor, /duplicateSelectedPage/);
  assert.match(pdfEditor, /previewZoom/);
  assert.match(pdfEditor, /validatePdfProject/);
  assert.match(pdfEditor, /pdf-more-tools/);
  assert.match(pdfEditor, /Export validation failed/);
  assert.match(styles, /\.pdf-image-overlay-layer \{[^}]*overflow: visible/);
  assert.match(styles, /\.pdf-page-canvas-wrap \{[^}]*overflow: auto/);
  assert.match(worker, /referencedPdfIndices/);
  assert.match(worker, /copiedPage\.setRotation/);
});

test("dashboard licensing server manager starts and stops the loopback service", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const temporaryMount = path.join(testRoot, "license-server-manager");
  const dataDirectory = path.join(temporaryMount, "MediaToolboxLicensing");
  let healthy = false;
  let spawned = null;
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    child.exitCode = 0;
    healthy = false;
    child.emit("exit", 0, "SIGTERM");
  };
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath: temporaryMount,
    nodeExecutable: "/node22/bin/node",
    existsSync: (value) => value === temporaryMount || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: (command, args, options) => {
      spawned = { command, args, options };
      healthy = true;
      return child;
    },
    logger: { log() {}, warn() {} },
  });
  const started = await manager.start();
  assert.equal(started.healthy, true);
  assert.equal(started.started, true);
  assert.equal(spawned.command, "/node22/bin/node");
  assert.match(spawned.args[0], /license-server[\\/]index\.js$/);
  assert.equal(spawned.options.env.LICENSE_DATA_DIR, dataDirectory);
  assert.equal(spawned.options.env.LICENSE_SERVER_PORT, "4900");
  const stopped = await manager.stop();
  assert.equal(stopped.healthy, false);
  assert.equal(stopped.managed, false);
});

test("licensing server manager reclaims a stale loopback port before spawning", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "license-server-port-conflict");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let healthy = false;
  let portOccupied = true;
  let spawnCount = 0;
  const killedPids = [];
  const createChild = () => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      child.exitCode = 0;
      healthy = false;
      child.emit("exit", 0, "SIGTERM");
    };
    return child;
  };
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    platform: "darwin",
    existsSync: (value) => value === mountPath || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: () => {
      spawnCount += 1;
      const child = createChild();
      healthy = true;
      return child;
    },
    execFileImpl: (file, args, callback) => {
      if (String(file).includes("lsof")) return callback(null, portOccupied ? "4242\n" : "", "");
      if (String(file).endsWith("/kill")) {
        killedPids.push({ signal: args[0], pid: args[1] });
        portOccupied = false;
        return callback(null, "", "");
      }
      return callback(null, "", "");
    },
    logger: { log() {}, warn() {} },
  });
  try {
    const started = await manager.start();
    assert.equal(started.healthy, true);
    assert.equal(started.started, true);
    assert.equal(spawnCount, 1);
    assert.deepEqual(killedPids, [{ signal: "-TERM", pid: "4242" }]);
  } finally {
    await manager.stop();
  }
});

test("licensing server manager reuses a healthy loopback service already on the port", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "license-server-healthy-port");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let spawnCount = 0;
  let killCount = 0;
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    platform: "darwin",
    existsSync: (value) => value === mountPath || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => true,
    spawnImpl: () => { spawnCount += 1; throw new Error("The manager must not spawn over a healthy service."); },
    execFileImpl: (file, _args, callback) => {
      if (String(file).includes("lsof")) return callback(null, "4242\n", "");
      if (String(file).endsWith("/kill")) killCount += 1;
      return callback(null, "", "");
    },
    logger: { log() {}, warn() {} },
  });
  const state = await manager.start();
  assert.equal(state.healthy, true);
  assert.equal(state.started, false);
  assert.equal(spawnCount, 0);
  assert.equal(killCount, 0);
});

test("licensing server manager recovers when a port conflict races its preflight", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "license-server-port-race");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let healthy = false;
  let portOccupied = false;
  let spawnCount = 0;
  const killedPids = [];
  const createChild = () => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      child.exitCode = 0;
      healthy = false;
      child.emit("exit", 0, "SIGTERM");
    };
    return child;
  };
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    platform: "darwin",
    existsSync: (value) => value === mountPath || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: () => {
      spawnCount += 1;
      const child = createChild();
      if (spawnCount === 1) {
        process.nextTick(() => {
          portOccupied = true;
          const error = Object.assign(new Error("listen EADDRINUSE: address already in use 127.0.0.1:4900"), { code: "EADDRINUSE" });
          child.emit("error", error);
          child.exitCode = 1;
          child.emit("exit", 1);
        });
      } else {
        healthy = true;
      }
      return child;
    },
    execFileImpl: (file, args, callback) => {
      if (String(file).includes("lsof")) return callback(null, portOccupied ? "4242\n" : "", "");
      if (String(file).endsWith("/kill")) {
        killedPids.push({ signal: args[0], pid: args[1] });
        portOccupied = false;
        return callback(null, "", "");
      }
      return callback(null, "", "");
    },
    logger: { log() {}, warn() {} },
  });
  try {
    const started = await manager.start();
    assert.equal(started.healthy, true);
    assert.equal(started.started, true);
    assert.equal(spawnCount, 2);
    assert.deepEqual(killedPids, [{ signal: "-TERM", pid: "4242" }]);
  } finally {
    await manager.stop();
  }
});

test("licensing server manager treats lsof no-match as a free port", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "license-server-free-port");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let healthy = false;
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => { child.killed = true; child.exitCode = 0; healthy = false; child.emit("exit", 0, "SIGTERM"); };
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    platform: "darwin",
    existsSync: (value) => value === mountPath || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: () => { healthy = true; return child; },
    execFileImpl: (file, _args, callback) => {
      if (String(file).includes("lsof")) return callback(Object.assign(new Error("exit 1"), { code: 1 }), "", "");
      return callback(null, "", "");
    },
    logger: { log() {}, warn() {} },
  });
  try {
    const started = await manager.start();
    assert.equal(started.healthy, true);
    assert.equal(started.started, true);
  } finally {
    await manager.stop();
  }
});

test("licensing server manager uses its built-in health probe when starting", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const temporaryMount = path.join(testRoot, "license-server-default-health");
  const dataDirectory = path.join(temporaryMount, "MediaToolboxLicensing");
  let healthy = false;
  const healthServer = http.createServer((request, response) => {
    if (request.url !== "/v1/health") {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: healthy }));
  });
  await new Promise((resolve) => healthServer.listen(0, "127.0.0.1", resolve));
  const port = healthServer.address().port;
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => { child.killed = true; child.exitCode = 0; healthy = false; child.emit("exit", 0, "SIGTERM"); };
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath: temporaryMount,
    port,
    nodeExecutable: "/node22/bin/node",
    existsSync: (value) => value === temporaryMount || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
    spawnImpl: () => { healthy = true; return child; },
    logger: { log() {}, warn() {} },
  });
  try {
    const started = await manager.start();
    assert.equal(started.healthy, true);
    assert.equal(started.started, true);
  } finally {
    await manager.stop();
    healthServer.close();
  }
});

test("dashboard licensing server manager opens Tailscale before starting when the app is closed", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "license-server-tailscale");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let healthy = false;
  let opened = 0;
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    child.exitCode = 0;
    healthy = false;
    child.emit("exit", 0, "SIGTERM");
  };
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    platform: "darwin",
    tailscaleAppPath: "/Applications/Tailscale.app",
    tailscaleRunningCheck: async () => false,
    tailscaleOpen: async () => { opened += 1; },
    existsSync: (value) => value === mountPath || value === dataDirectory || value === "/Applications/Tailscale.app" || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: () => {
      healthy = true;
      return child;
    },
    logger: { log() {}, warn() {} },
  });
  const started = await manager.start();
  assert.equal(opened, 1);
  assert.equal(started.tailscale.opened, true);
  assert.match(started.tailscale.message, /Tailscale was closed/);
  assert.equal(started.started, true);
  await manager.stop();
});

test("owner startup reapplies the Tailscale Funnel route after the local service is ready", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "license-server-funnel-repair");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let healthy = false;
  let configured = 0;
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => { child.killed = true; child.exitCode = 0; healthy = false; child.emit("exit", 0, "SIGTERM"); };
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    platform: "darwin",
    tailscaleRunningCheck: async () => true,
    tailscaleFunnelConfigure: async ({ host, port }) => {
      assert.equal(host, "127.0.0.1");
      assert.equal(port, 4900);
      configured += 1;
      if (configured === 1) throw new Error("Tailscale is still reconnecting");
    },
    existsSync: (value) => value === mountPath || value === dataDirectory || value === "/Applications/Tailscale.app" || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: () => { healthy = true; return child; },
    logger: { log() {}, warn() {} },
  });
  try {
    const started = await manager.start();
    assert.equal(started.started, true);
    assert.equal(configured, 2);
    assert.equal(started.tailscale.funnel.configured, true);
  } finally {
    await manager.stop();
  }
});

test("packaged licensing server manager uses a real cwd and can restart after stopping", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const temporaryMount = path.join(testRoot, "packaged-license-server-manager");
  const resourcesPath = path.join(testRoot, "electron-resources");
  await fs.mkdir(resourcesPath, { recursive: true });
  let healthy = false;
  let spawned = [];
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(resourcesPath, "app.asar", "agent"),
    resourcesPath,
    dataDirectory: path.join(temporaryMount, "MediaToolboxLicensing"),
    mountPath: temporaryMount,
    electronExecutable: "/Applications/NativeMedia Agent.app/Contents/MacOS/NativeMedia Agent",
    useElectronRuntime: true,
    existsSync: (value) => value === temporaryMount || value === resourcesPath || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: (command, args, options) => {
      const child = new EventEmitter();
      child.exitCode = null;
      child.killed = false;
      child.kill = () => {
        child.killed = true;
        child.exitCode = 0;
        healthy = false;
        child.emit("exit", 0, "SIGTERM");
      };
      spawned.push({ command, args, options });
      healthy = true;
      return child;
    },
    logger: { log() {}, warn() {} },
  });
  const first = await manager.start();
  assert.equal(first.started, true);
  assert.equal(spawned[0].args[0], path.join(resourcesPath, "license-server", "index.js"));
  assert.equal(spawned[0].options.cwd, resourcesPath);
  assert.equal(spawned[0].options.env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(
    spawned[0].options.env.NODE_PATH,
    [
      path.join(resourcesPath, "node_modules"),
      path.join(resourcesPath, "app.asar.unpacked", "node_modules"),
    ].join(path.delimiter),
  );
  await manager.stop();
  const second = await manager.start();
  assert.equal(second.started, true);
  assert.equal(spawned.length, 2);
  assert.equal(spawned[1].options.cwd, resourcesPath);
  await manager.stop();
});

test("licensing server manager starts automatically when the SSD is mounted", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "auto-start-mounted-ssd");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let healthy = false;
  let spawned = 0;
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    autoStartIntervalMs: 10,
    existsSync: (value) => value === mountPath || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: () => {
      const child = new EventEmitter();
      child.exitCode = null;
      child.killed = false;
      child.kill = () => { child.killed = true; child.exitCode = 0; healthy = false; child.emit("exit", 0, "SIGTERM"); };
      spawned += 1;
      healthy = true;
      return child;
    },
    logger: { log() {}, warn() {} },
  });
  try {
    const state = await manager.watchForStorage();
    assert.equal(state.healthy, true);
    assert.equal(state.autoStartStatus, "running");
    assert.equal(spawned, 1);
  } finally {
    manager.stopWatching();
    await manager.stop();
  }
});

test("licensing server manager waits for the SSD and starts after it appears", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "auto-start-later-ssd");
  const dataDirectory = path.join(mountPath, "MediaToolboxLicensing");
  let mounted = false;
  let healthy = false;
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath,
    nodeExecutable: "/node22/bin/node",
    autoStartIntervalMs: 10,
    existsSync: (value) => (value === mountPath ? mounted : value === dataDirectory || value.endsWith(path.join("license-server", "index.js"))),
    healthCheck: async () => healthy,
    spawnImpl: () => {
      const child = new EventEmitter();
      child.exitCode = null;
      child.killed = false;
      child.kill = () => { child.killed = true; child.exitCode = 0; healthy = false; child.emit("exit", 0, "SIGTERM"); };
      healthy = true;
      return child;
    },
    logger: { log() {}, warn() {} },
  });
  try {
    const waiting = await manager.watchForStorage();
    assert.equal(waiting.healthy, false);
    assert.equal(waiting.autoStartStatus, "waiting-for-ssd");
    mounted = true;
    for (let attempt = 0; attempt < 20 && !healthy; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(healthy, true);
    assert.equal((await manager.getState()).autoStartStatus, "running");
  } finally {
    manager.stopWatching();
    await manager.stop();
  }
});

test("manual Stop cancels an automatic licensing-server start before it spawns", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "auto-start-cancelled");
  let releaseTailscale;
  let tailscaleChecked = false;
  let spawned = 0;
  const tailscaleReady = new Promise((resolve) => { releaseTailscale = resolve; });
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory: path.join(mountPath, "MediaToolboxLicensing"),
    mountPath,
    nodeExecutable: "/node22/bin/node",
    platform: "darwin",
    tailscaleAppPath: "/Applications/Tailscale.app",
    autoStartIntervalMs: 10,
    existsSync: (value) => value === mountPath || value === "/Applications/Tailscale.app" || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => false,
    tailscaleRunningCheck: async () => { tailscaleChecked = true; return tailscaleReady; },
    spawnImpl: () => { spawned += 1; throw new Error("The automatic start should have been cancelled."); },
    logger: { log() {}, warn() {} },
  });
  try {
    const automaticStart = manager.watchForStorage();
    for (let attempt = 0; attempt < 20 && !tailscaleChecked; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(tailscaleChecked, true);
    const stop = manager.stop();
    releaseTailscale(true);
    await stop;
    await automaticStart.catch(() => {});
    assert.equal(spawned, 0);
    assert.equal((await manager.getState()).autoStartStatus, "stopped");
  } finally {
    manager.stopWatching();
    releaseTailscale(true);
    await manager.stop();
  }
});

test("manual licensing-server stop suppresses automatic restart until explicitly started", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const mountPath = path.join(testRoot, "auto-start-manual-stop");
  let healthy = false;
  let spawned = 0;
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    mountPath,
    nodeExecutable: "/node22/bin/node",
    autoStartIntervalMs: 10,
    existsSync: (value) => value === mountPath || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => healthy,
    spawnImpl: () => {
      const child = new EventEmitter();
      child.exitCode = null;
      child.killed = false;
      child.kill = () => { child.killed = true; child.exitCode = 0; healthy = false; child.emit("exit", 0, "SIGTERM"); };
      spawned += 1;
      healthy = true;
      return child;
    },
    logger: { log() {}, warn() {} },
  });
  try {
    await manager.watchForStorage();
    await manager.stop();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(spawned, 1);
    assert.equal((await manager.getState()).autoStartStatus, "stopped");
    await manager.start();
    assert.equal(spawned, 2);
  } finally {
    manager.stopWatching();
    await manager.stop();
  }
});

test("dashboard licensing server manager reports local and public health separately", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const temporaryMount = path.join(testRoot, "license-server-public-health");
  const dataDirectory = path.join(temporaryMount, "MediaToolboxLicensing");
  const previousPublicUrl = process.env.LICENSE_SERVER_PUBLIC_URL;
  process.env.LICENSE_SERVER_PUBLIC_URL = "https://license.example.test";
  const checkedUrls = [];
  try {
    const manager = createLicenseServerManager({
      moduleDirectory: path.join(root, "agent"),
      dataDirectory,
      mountPath: temporaryMount,
      existsSync: (value) => value === temporaryMount || value === dataDirectory || value.endsWith(path.join("license-server", "index.js")),
      healthCheck: async (value) => {
        checkedUrls.push(value);
        return value === "http://127.0.0.1:4900/v1/health";
      },
      publicHealthCheck: async (value) => {
        checkedUrls.push(value);
        return false;
      },
    });
    const state = await manager.getState();
    assert.equal(state.healthy, true);
    assert.equal(state.publicHealthy, false);
    assert.match(state.error, /public HTTPS endpoint could not be reached/i);
    assert.deepEqual(checkedUrls.sort(), ["http://127.0.0.1:4900/v1/health", "https://license.example.test/v1/health"]);
  } finally {
    if (previousPublicUrl === undefined) delete process.env.LICENSE_SERVER_PUBLIC_URL;
    else process.env.LICENSE_SERVER_PUBLIC_URL = previousPublicUrl;
  }
});

test("dashboard licensing server manager exposes database corruption for recovery", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const temporaryMount = path.join(testRoot, "license-server-malformed-database");
  const dataDirectory = path.join(temporaryMount, "MediaToolboxLicensing");
  await fs.mkdir(dataDirectory, { recursive: true });
  await fs.writeFile(path.join(dataDirectory, "licenses.sqlite3"), "not a sqlite database");
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory,
    mountPath: temporaryMount,
    existsSync: (value) => value === temporaryMount || value === dataDirectory || value === path.join(dataDirectory, "licenses.sqlite3") || value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => false,
    publicHealthCheck: async () => false,
    healthStatusCheck: async () => ({ healthy: false, database: { status: "malformed", healthy: false, error: "database disk image is malformed", recoverable: true } }),
    logger: { log() {}, warn() {} },
  });
  const state = await manager.getState();
  assert.equal(state.database.status, "malformed");
  assert.equal(state.database.healthy, false);
  assert.equal(state.database.recoverable, true);
});

test("client licensing status can use the website fallback when direct HTTPS is unavailable", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory: path.join(testRoot, "client-fallback-data"),
    mountPath: path.join(testRoot, "missing-client-fallback-ssd"),
    publicHealthCheck: async (value) => {
      assert.equal(value, "https://license.example.test/v1/health");
      return false;
    },
    publicProxyUrl: "https://native-media-agent.vercel.app/api/license",
    publicProxyHealthCheck: async (value) => value === "https://native-media-agent.vercel.app/api/license/v1/health",
    publicProxyHealthStatusCheck: async (value) => ({ reachable: true, healthy: value === "https://native-media-agent.vercel.app/api/license/v1/health", statusCode: 200, database: { status: "healthy", healthy: true, error: "" }, error: "" }),
    existsSync: (value) => value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => false,
  });
  const previousPublicUrl = process.env.LICENSE_SERVER_PUBLIC_URL;
  process.env.LICENSE_SERVER_PUBLIC_URL = "https://license.example.test";
  try {
    const state = await manager.getState();
    assert.equal(state.ownerConfigured, false);
    assert.equal(state.publicHealthy, true);
    assert.equal(state.publicProxyHealthy, true);
    assert.equal(state.publicDatabase.healthy, true);
    assert.equal(state.publicHealthSource, "website-proxy");
  } finally {
    if (previousPublicUrl === undefined) delete process.env.LICENSE_SERVER_PUBLIC_URL;
    else process.env.LICENSE_SERVER_PUBLIC_URL = previousPublicUrl;
  }
});

test("owner repair reapplies Funnel and confirms the website proxy", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const temporaryMount = path.join(testRoot, "license-server-proxy-repair");
  const dataDirectory = path.join(temporaryMount, "MediaToolboxLicensing");
  const previousPublicUrl = process.env.LICENSE_SERVER_PUBLIC_URL;
  process.env.LICENSE_SERVER_PUBLIC_URL = "https://license.example.test";
  let proxyHealthy = false;
  let funnelCalls = 0;
  try {
    const manager = createLicenseServerManager({
      moduleDirectory: path.join(root, "agent"),
      dataDirectory,
      mountPath: temporaryMount,
      platform: "darwin",
      tailscaleAppPath: "/Applications/Tailscale.app",
      tailscaleRunningCheck: async () => true,
      tailscaleFunnelConfigure: async ({ host, port }) => {
        assert.equal(host, "127.0.0.1");
        assert.equal(port, 4900);
        funnelCalls += 1;
        proxyHealthy = true;
      },
      existsSync: (value) => value === temporaryMount || value === dataDirectory || value === "/Applications/Tailscale.app" || value.endsWith(path.join("license-server", "index.js")),
      healthCheck: async () => true,
      publicHealthCheck: async () => false,
      healthStatusCheck: async () => ({ reachable: true, healthy: true, statusCode: 200, database: { status: "healthy", healthy: true, error: "" }, error: "" }),
      publicHealthStatusCheck: async () => ({ reachable: false, healthy: false, statusCode: 0, database: null, error: "The public licensing endpoint could not be reached." }),
      publicProxyHealthStatusCheck: async () => ({ reachable: proxyHealthy, healthy: proxyHealthy, statusCode: proxyHealthy ? 200 : 0, database: proxyHealthy ? { status: "healthy", healthy: true, error: "" } : null, error: proxyHealthy ? "" : "The website proxy could not be reached." }),
    });
    const state = await manager.repairPublicConnection();
    assert.equal(funnelCalls, 1);
    assert.equal(state.publicProxyHealthy, true);
    assert.equal(state.publicHealthSource, "website-proxy");
    assert.equal(state.repair.status, "connected");
  } finally {
    if (previousPublicUrl === undefined) delete process.env.LICENSE_SERVER_PUBLIC_URL;
    else process.env.LICENSE_SERVER_PUBLIC_URL = previousPublicUrl;
  }
});

test("client licensing status does not flicker offline after one transient public probe failure", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const previousPublicUrl = process.env.LICENSE_SERVER_PUBLIC_URL;
  process.env.LICENSE_SERVER_PUBLIC_URL = "https://license.example.test";
  let publicProbe = 0;
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory: path.join(testRoot, "client-health-stability"),
    mountPath: path.join(testRoot, "missing-client-health-ssd"),
    existsSync: (value) => value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => false,
    publicHealthCheck: async () => { publicProbe += 1; return publicProbe === 1; },
  });
  try {
    assert.equal((await manager.getState()).publicHealthy, true);
    const transient = await manager.getState();
    assert.equal(transient.publicHealthy, true);
    assert.equal(transient.publicHealthSource, "previous-check");
    const recovered = await manager.getState();
    assert.equal(recovered.publicHealthy, false);
  } finally {
    if (previousPublicUrl === undefined) delete process.env.LICENSE_SERVER_PUBLIC_URL;
    else process.env.LICENSE_SERVER_PUBLIC_URL = previousPublicUrl;
  }
});

test("packaged licensing-server manager reads the embedded public URL", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const moduleDirectory = path.join(testRoot, "packaged-agent");
  const previousPackagedConfig = process.env.AGENT_PACKAGED_CONFIG;
  process.env.AGENT_PACKAGED_CONFIG = "1";
  await fs.mkdir(moduleDirectory, { recursive: true });
  await fs.writeFile(path.join(moduleDirectory, "license-server-url.txt"), "https://media-toolbox-license.example\n");
  try {
    const manager = createLicenseServerManager({
      moduleDirectory,
      dataDirectory: path.join(testRoot, "packaged-license-data"),
      mountPath: path.join(testRoot, "missing-packaged-ssd"),
      existsSync: (value) => value.endsWith(path.join("license-server", "index.js")),
      healthCheck: async () => false,
      publicHealthCheck: async (value) => value === "https://media-toolbox-license.example/v1/health",
    });
    const state = await manager.getState();
    assert.equal(state.publicUrl, "https://media-toolbox-license.example");
    assert.equal(state.publicHealthy, true);
  } finally {
    if (previousPackagedConfig === undefined) delete process.env.AGENT_PACKAGED_CONFIG;
    else process.env.AGENT_PACKAGED_CONFIG = previousPackagedConfig;
  }
});

test("client installations do not advertise the owner-only SSD licensing server", async () => {
  const { createLicenseServerManager } = require("../agent/license-server-manager.cjs");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const manager = createLicenseServerManager({
    moduleDirectory: path.join(root, "agent"),
    dataDirectory: path.join(testRoot, "client-license-data"),
    mountPath: path.join(testRoot, "missing-licensing-ssd"),
    existsSync: (value) => value.endsWith(path.join("license-server", "index.js")),
    healthCheck: async () => false,
  });
  const state = await manager.getState();
  assert.equal(state.ownerConfigured, false);
  assert.equal(state.error, "");
});

test("Admin dashboard shows licensing-server status on non-owner installations without enabling SSD controls", async () => {
  const source = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agent", "dashboard-renderer.js"), "utf8");
  assert.match(source, /panel\.classList\.toggle\("hidden", !visible\)/);
  assert.match(source, /Online licensing connected/);
  assert.match(source, /website fallback/);
  assert.match(source, /Recover database/);
  assert.match(source, /Not applicable/);
  assert.match(source, /!ownerMachine \|\| !mounted/);
  assert.match(source, /stopButton\.disabled = !managedByAgent && !starting/);
  assert.match(source, /isClientLicensingReachable/);
  assert.match(source, /clientInstallation \? isClientLicensingReachable\(value\) : value\.healthy === true/);
  assert.doesNotMatch(source, /setLicenseServerNotice\(value\.healthy \?/);
});

test("website local-agent setup does not expose license-request controls", async () => {
  const source = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "components", "local-agent-setup.jsx"), "utf8");
  assert.doesNotMatch(source, /createLicenseRequest|getLicenseRequest|license-request-box|Request activation/);
  assert.match(source, /request a code.*desktop dashboard|request a code.*desktop/i);
});

test("website local-agent URL copy is hydration-safe", async () => {
  const source = await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "components", "local-agent-setup.jsx"), "utf8");
  assert.match(source, /const localAgentDisplayUrl = String\(/);
  assert.match(source, /The website checks \$\{localAgentDisplayUrl\}/);
  assert.doesNotMatch(source, /The website checks \$\{agentBaseUrl\(\)\}/);
});

test("website local-agent setup exposes installers for all supported desktop platforms", async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const source = await fs.readFile(path.join(root, "components", "local-agent-setup.jsx"), "utf8");
  const workflow = await fs.readFile(path.join(root, ".github", "workflows", "agent-release.yml"), "utf8");
  assert.match(source, /macOS, Windows &amp; Linux/);
  assert.match(source, /These links always redirect to the matching installer in the latest GitHub release/);
  assert.match(source, /AGENT_DOWNLOAD_PATHS/);
  assert.match(source, /href=\{AGENT_DOWNLOAD_PATHS\.macos\}[^>]*>[\s\S]*macOS installer/);
  assert.match(source, /href=\{AGENT_DOWNLOAD_PATHS\.windows\}[^>]*>[\s\S]*Windows installer/);
  assert.match(source, /href=\{AGENT_DOWNLOAD_PATHS\.linux\}[^>]*>[\s\S]*Linux installer/);
  assert.equal(AGENT_DOWNLOAD_PATHS.macos, "/downloads/macos");
  assert.equal(AGENT_DOWNLOAD_PATHS.windows, "/downloads/windows");
  assert.equal(AGENT_DOWNLOAD_PATHS.linux, "/downloads/linux");
  assert.doesNotMatch(source, /agent-platform-disabled|Coming soon/);
  assert.match(workflow, /"os":"windows-latest","platform":"win","artifact":"win"/);
  assert.match(workflow, /"os":"ubuntu-latest","platform":"linux","artifact":"linux"/);
});

test("macOS first-launch guidance is included on the website, in releases, and in the DMG", async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const website = await fs.readFile(path.join(root, "components", "local-agent-setup.jsx"), "utf8");
  const releaseWorkflow = await fs.readFile(path.join(root, ".github", "workflows", "agent-release.yml"), "utf8");
  const builderConfig = await fs.readFile(path.join(root, "electron-builder.yml"), "utf8");
  const dmgGuide = await fs.readFile(path.join(root, "agent", "MACOS-FIRST-LAUNCH.txt"), "utf8");
  const releaseGuide = await fs.readFile(path.join(root, "docs", "macos-first-launch.md"), "utf8");
  for (const source of [website, dmgGuide, releaseGuide]) {
    assert.match(source, /System Settings.*Privacy.*Security/i);
    assert.match(source, /Open Anyway/);
    assert.match(source, /Applications/);
  }
  assert.match(releaseGuide, /Quit NativeMedia Agent/);
  assert.match(releaseGuide, /app-bundle replacement/);
  assert.match(releaseWorkflow, /cat docs\/macos-first-launch\.md/);
  assert.match(releaseWorkflow, /--notes "\$release_notes"/);
  assert.match(builderConfig, /path: agent\/MACOS-FIRST-LAUNCH\.txt/);
  assert.match(builderConfig, /name: First launch\.txt/);
  assert.doesNotMatch(releaseWorkflow + builderConfig, /xattr\s+-[^\n]*quarantine/i);
});

test("web admin panel uses the hidden /admin route and is not in navigation", async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const adminPage = await fs.readFile(path.join(root, "pages", "admin.jsx"), "utf8");
  const shell = await fs.readFile(path.join(root, "components", "app-shell.jsx"), "utf8");
  assert.match(adminPage, /LicenseAdmin/);
  assert.doesNotMatch(shell, /href:\s*["']\/license-admin["']/);
  assert.doesNotMatch(shell, /label:\s*["']Licensing admin["']/);
});

test("desktop dashboard can request and poll an online activation code", async () => {
  const auth = await import("../agent/auth.js");
  const previousServerUrl = process.env.AGENT_LICENSE_SERVER_URL;
  const previousLocalServerUrl = process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
  const requests = [];
  const server = http.createServer(async (request, response) => {
    requests.push({ method: request.method, url: request.url, headers: request.headers });
    if (request.method === "POST" && request.url === "/v1/license-requests") {
      let body = "";
      for await (const chunk of request) body += chunk;
      assert.deepEqual(JSON.parse(body), { origin: "http://localhost:3000", requesterLabel: "Local agent dashboard", durationMs: 7200000 });
      response.writeHead(201, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ requestId: "dashboard-request", requestToken: "request-secret", status: "pending", origin: "http://localhost:3000" }));
      return;
    }
    if (request.method === "GET" && request.url === "/v1/license-requests/dashboard-request") {
      assert.equal(request.headers["x-request-token"], "request-secret");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ id: "dashboard-request", status: "approved", origin: "http://localhost:3000", code: "MT1-approved-dashboard-code" }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/admin/login") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true, token: "dashboard-admin-token" }));
      return;
    }
    if (request.method === "GET" && request.url === "/v1/admin/license-requests") {
      assert.equal(request.headers.authorization, "Bearer dashboard-admin-token");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ items: [{ id: "owner-request", status: "pending", durationMs: 86400000, origin: "http://localhost:3000" }] }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/admin/logout") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    // Local development must prefer the loopback licensing service because a
    // machine cannot always hairpin back through its own public Funnel URL.
    process.env.AGENT_LICENSE_SERVER_URL = "http://127.0.0.1:1";
    process.env.AGENT_LICENSE_SERVER_LOCAL_URL = `http://127.0.0.1:${server.address().port}`;
    const config = auth.getLicenseRequestConfig();
    assert.equal(config.available, true);
    assert.equal(config.localServerUrl, `http://127.0.0.1:${server.address().port}`);
    assert.ok(config.suggestedOrigins.includes("https://native-media-agent.vercel.app"));
    assert.deepEqual(config.allowedDurations.map(({ value }) => value), ["10m", "30m", "2h", "6h", "1d"]);
    const created = await auth.requestActivationCode("http://localhost:3000", "Local agent dashboard", 7200000);
    assert.equal(created.status, "pending");
    const approved = await auth.getActivationRequestStatus(created.requestId, created.requestToken);
    assert.equal(approved.status, "approved");
    assert.equal(approved.code, "MT1-approved-dashboard-code");
    const adminSession = await auth.loginLicenseAdmin("Admin", "Aman");
    assert.deepEqual(adminSession, { authenticated: true });
    const ownerRequests = await auth.getLicenseAdminRequests();
    assert.equal(ownerRequests.items[0].durationMs, 86400000);
    await auth.logoutLicenseAdmin();
    assert.equal(requests.length, 5);
  } finally {
    if (previousServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_URL;
    else process.env.AGENT_LICENSE_SERVER_URL = previousServerUrl;
    if (previousLocalServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    else process.env.AGENT_LICENSE_SERVER_LOCAL_URL = previousLocalServerUrl;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("desktop dashboard restores its licensing Admin session after a runtime restart", async () => {
  const auth = await import("../agent/auth.js");
  const restartedAuth = await import(`../agent/auth.js?restart=${randomUUID()}`);
  const previousServerUrl = process.env.AGENT_LICENSE_SERVER_URL;
  const previousLocalServerUrl = process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
  const requests = [];
  const server = http.createServer(async (request, response) => {
    requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization || "" });
    response.setHeader("Content-Type", "application/json");
    if (request.method === "POST" && request.url === "/v1/admin/login") {
      response.writeHead(200);
      response.end(JSON.stringify({ ok: true, token: "persisted-dashboard-admin-token", expiresAt: Date.now() + 60 * 60 * 1000 }));
      return;
    }
    if (request.method === "GET" && request.url === "/v1/admin/license-requests") {
      assert.equal(request.headers.authorization, "Bearer persisted-dashboard-admin-token");
      response.writeHead(200);
      response.end(JSON.stringify({ items: [{ id: "persisted-request", status: "pending" }] }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/admin/logout") {
      assert.equal(request.headers.authorization, "Bearer persisted-dashboard-admin-token");
      response.writeHead(200);
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    response.writeHead(404);
    response.end(JSON.stringify({ error: "Not found" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    process.env.AGENT_LICENSE_SERVER_URL = `http://127.0.0.1:${server.address().port}`;
    delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    await auth.loginLicenseAdmin("Admin", "Aman");
    assert.deepEqual(restartedAuth.getLicenseAdminState(), { authenticated: true });
    const ownerRequests = await restartedAuth.getLicenseAdminRequests();
    assert.equal(ownerRequests.items[0].id, "persisted-request");
    await restartedAuth.logoutLicenseAdmin();
    // The first module represents the pre-restart process. Clear its in-memory
    // copy too so the shared test process cannot retain a stale bearer token.
    await auth.logoutLicenseAdmin();
    assert.deepEqual(restartedAuth.getLicenseAdminState(), { authenticated: false });
    assert.deepEqual(requests.map(({ method, url }) => ({ method, url })), [
      { method: "POST", url: "/v1/admin/login" },
      { method: "GET", url: "/v1/admin/license-requests" },
      { method: "POST", url: "/v1/admin/logout" },
      { method: "POST", url: "/v1/admin/logout" },
    ]);
  } finally {
    if (previousServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_URL;
    else process.env.AGENT_LICENSE_SERVER_URL = previousServerUrl;
    if (previousLocalServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    else process.env.AGENT_LICENSE_SERVER_LOCAL_URL = previousLocalServerUrl;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("online licensing configuration supports a local-first fallback", async () => {
  const auth = await import("../agent/auth.js");
  const previousServerUrl = process.env.AGENT_LICENSE_SERVER_URL;
  const previousLocalServerUrl = process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
  try {
    process.env.AGENT_LICENSE_SERVER_URL = "https://media-toolbox-license.tailf9a730.ts.net";
    process.env.AGENT_LICENSE_SERVER_LOCAL_URL = "http://127.0.0.1:4900";
    const config = auth.getLicenseRequestConfig();
    assert.equal(config.available, true);
    assert.equal(config.localServerUrl, "http://127.0.0.1:4900");
    assert.equal(config.serverUrl, "https://media-toolbox-license.tailf9a730.ts.net");
  } finally {
    if (previousServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_URL;
    else process.env.AGENT_LICENSE_SERVER_URL = previousServerUrl;
    if (previousLocalServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    else process.env.AGENT_LICENSE_SERVER_LOCAL_URL = previousLocalServerUrl;
  }
});

test("licensing requests can use Electron's browser-compatible network client", async () => {
  const auth = await import("../agent/auth.js");
  const previousServerUrl = process.env.AGENT_LICENSE_SERVER_URL;
  const previousLocalServerUrl = process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
  let calls = 0;
  try {
    process.env.AGENT_LICENSE_SERVER_URL = "https://media-toolbox-license.tailf9a730.ts.net";
    delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    auth.setLicenseServerFetchImplementation(async (requestUrl, options) => {
      calls += 1;
      assert.equal(requestUrl, "https://media-toolbox-license.tailf9a730.ts.net/v1/license-requests/request-1");
      assert.equal(options.headers["X-Request-Token"], "request-token");
      return new Response(JSON.stringify({ status: "pending" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await auth.getActivationRequestStatus("request-1", "request-token");
    assert.deepEqual(result, { status: "pending" });
    assert.equal(calls, 1);
  } finally {
    auth.setLicenseServerFetchImplementation(globalThis.fetch.bind(globalThis));
    if (previousServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_URL;
    else process.env.AGENT_LICENSE_SERVER_URL = previousServerUrl;
    if (previousLocalServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    else process.env.AGENT_LICENSE_SERVER_LOCAL_URL = previousLocalServerUrl;
  }
});

test("online licensing falls back to the website proxy on a client laptop", async () => {
  const auth = await import("../agent/auth.js");
  const previousServerUrl = process.env.AGENT_LICENSE_SERVER_URL;
  const previousLocalServerUrl = process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
  const previousProxyUrl = process.env.AGENT_LICENSE_SERVER_PROXY_URL;
  const server = http.createServer((request, response) => {
    assert.equal(request.url, "/v1/license-requests/fallback-request");
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ status: "pending" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    process.env.AGENT_LICENSE_SERVER_URL = "https://license-unreachable.invalid";
    delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    process.env.AGENT_LICENSE_SERVER_PROXY_URL = `http://127.0.0.1:${server.address().port}`;
    const result = await auth.getActivationRequestStatus("fallback-request", "fallback-token");
    assert.deepEqual(result, { status: "pending" });
  } finally {
    if (previousServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_URL;
    else process.env.AGENT_LICENSE_SERVER_URL = previousServerUrl;
    if (previousLocalServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    else process.env.AGENT_LICENSE_SERVER_LOCAL_URL = previousLocalServerUrl;
    if (previousProxyUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_PROXY_URL;
    else process.env.AGENT_LICENSE_SERVER_PROXY_URL = previousProxyUrl;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("dashboard reports a useful error when the public licensing server cannot be reached", async () => {
  const auth = await import("../agent/auth.js");
  const previousServerUrl = process.env.AGENT_LICENSE_SERVER_URL;
  const previousLocalServerUrl = process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
  try {
    process.env.AGENT_LICENSE_SERVER_URL = "http://127.0.0.1:1";
    delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    await assert.rejects(
      () => auth.requestActivationCode("http://localhost:3000", "Local agent dashboard", 600000),
      /licensing server could not be reached.*127\.0\.0\.1:1/i,
    );
  } finally {
    if (previousServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_URL;
    else process.env.AGENT_LICENSE_SERVER_URL = previousServerUrl;
    if (previousLocalServerUrl === undefined) delete process.env.AGENT_LICENSE_SERVER_LOCAL_URL;
    else process.env.AGENT_LICENSE_SERVER_LOCAL_URL = previousLocalServerUrl;
  }
});

test("agent persists Admin authorization across restarts and rejects bad credentials", async () => {
  assert.throws(() => agent.loginAdmin("Admin", "wrong"), /incorrect/i);
  assert.throws(() => agent.loginAdmin("Admin", "12345"), /incorrect/i);
  agent.loginAdmin("Admin", "Aman");
  assert.equal(agent.getAgentState().authorization.mode, "admin");

  const adminSessionResponse = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Admin browser" }),
  });
  assert.equal(adminSessionResponse.status, 200);
  const adminSession = await adminSessionResponse.json();
  agent.logoutAdmin();
  const revokedAdminAccess = await fetch(url("/v1/capabilities"), { headers: { Authorization: `Bearer ${adminSession.token}`, Origin: "http://localhost:3000" } });
  assert.equal(revokedAdminAccess.status, 401);
  agent.loginAdmin("Admin", "Aman");

  await agent.stopAgentServer();
  server = await agent.startAgentServer({ port: 0 });
  port = server.address().port;
  assert.equal(agent.getAgentState().authorization.mode, "admin");
  agent.logoutAdmin();
  // Logging out removes the Admin override and returns to the still-running
  // installation trial; it must not reset or silently extend that trial.
  assert.equal(agent.getAgentState().authorization.mode, "trial");
});

test("mandatory updates lock every agent mode after the grace period", async () => {
  const auth = await import("../agent/auth.js");
  auth.clearMandatoryUpdateIfSatisfied("99.0.0");
  const now = Date.now();
  const extension = 2 * 24 * 60 * 60 * 1000;
  const observed = auth.observeMandatoryUpdate({
    available: true,
    targetVersion: "9.9.9",
    licenseRemainingMs: extension,
    currentVersion: "1.0.0",
    now,
  });
  assert.equal(observed.required, false);
  assert.equal(observed.graceMs, 5 * 60 * 1000 + extension);
  assert.equal(observed.licenseExtensionMs, extension);

  const expiredAt = now + observed.graceMs + 1;
  const expired = auth.getAuthorizationState(expiredAt);
  assert.equal(expired.mode, "locked");
  assert.equal(expired.reason, "mandatory_update");
  assert.equal(expired.mandatoryUpdateRequired, true);
  assert.deepEqual(expired.trustedOrigins, []);
  assert.equal(auth.authorizeProcessing("http://localhost:3000", expiredAt).code, "mandatory_update");

  auth.clearMandatoryUpdateIfSatisfied("99.0.0");
  auth.observeMandatoryUpdate({
    available: true,
    targetVersion: "9.9.9",
    licenseRemainingMs: extension,
    currentVersion: "1.0.0",
    now: Date.now() - observed.graceMs - 1,
  });
  assert.throws(() => auth.loginAdmin("Admin", "Aman"), /Update the app to continue/);

  const cleared = auth.clearMandatoryUpdateIfSatisfied("9.9.9", Date.now() + 1);
  assert.equal(cleared.required, false);
  auth.loginAdmin("Admin", "Aman");
  assert.equal(auth.getAuthorizationState().reason, "authorized");
  auth.logoutAdmin();
});

test("agent accepts only a signed, device-bound, one-use activation code", () => {
  assert.throws(() => agent.activateLicense(makeActivationCode({ deviceId: "different-device" })), /different device/i);
  assert.throws(() => agent.activateLicense(makeActivationCode({ deviceId: null })), /not bound to a device/i);
  const code = makeActivationCode();
  const compactCode = code.slice(4).replace(/-/g, "");
  const payload = JSON.parse(Buffer.from(compactCode.slice(0, compactCode.indexOf(".")), "base64url").toString("utf8"));
  assert.equal(payload.deviceId, agent.getDeviceId());
  const signatureStart = compactCode.indexOf(".") + 1;
  const signatureChar = compactCode[signatureStart];
  const tamperedCompact = `${compactCode.slice(0, signatureStart)}${signatureChar === "A" ? "B" : "A"}${compactCode.slice(signatureStart + 1)}`;
  const tampered = `MT1-${tamperedCompact.match(/.{1,4}/g).join("-")}`;
  assert.throws(() => agent.activateLicense(tampered), /signature is invalid/i);

  // The used-license table is local to an installation, so this regression
  // uses a fresh process and data directory to prove device binding prevents
  // the same signed token being accepted somewhere else.
  const otherRoot = path.join(testRoot, "other-installation");
  const childScript = `import { acceptLegalConsent, activate } from "./agent/auth.js";
acceptLegalConsent();
try { activate(process.env.ACTIVATION_CODE); process.exit(0); }
catch (error) { console.error(error.message); process.exit(1); }`;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", childScript], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env: {
      ...process.env,
      DATA_DIR: path.join(otherRoot, "data"),
      MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(otherRoot, "Downloads"),
      AGENT_LICENSE_PUBLIC_KEY: licenseKeys.publicKey,
      ACTIVATION_CODE: code,
    },
    encoding: "utf8",
  });
  assert.notEqual(child.status, 0, `A device-bound activation code was accepted by a second installation: ${child.stdout}${child.stderr}`);
  assert.match(`${child.stdout}\n${child.stderr}`, /different device/i);

  agent.activateLicense(code);
  assert.equal(agent.getAgentState().authorization.mode, "activation");
  assert.throws(() => agent.activateLicense(code), /already been used/i);
});

test("offline tester activation is reusable for ten minutes without a licensing server", () => {
  const childRoot = path.join(testRoot, "offline-tester-installation");
  const childScript = `import { acceptLegalConsent, getAuthorizationState } from "./agent/auth.js";
import { activateLicense } from "./agent/server.js";
acceptLegalConsent();
const first = activateLicense("iamatester");
const second = activateLicense("iamatester");
if (first.mode !== "activation" || second.mode !== "activation") throw new Error("Tester activation did not authorize processing.");
if (first.activationExpiresAt - first.activationStartedAt !== 10 * 60 * 1000) throw new Error("Tester activation did not last ten minutes.");
if (first.activationId === second.activationId) throw new Error("Tester activation was not reusable.");
if (getAuthorizationState().activationExpiresAt - getAuthorizationState().activationStartedAt !== 10 * 60 * 1000) throw new Error("Tester activation duration changed.");`;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", childScript], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env: {
      ...process.env,
      DATA_DIR: path.join(childRoot, "data"),
      MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(childRoot, "Downloads"),
      AGENT_LICENSE_SERVER_URL: "http://127.0.0.1:1",
      AGENT_LICENSE_SERVER_LOCAL_URL: "",
    },
    encoding: "utf8",
  });
  assert.equal(child.status, 0, `Reusable offline tester activation failed: ${child.stdout}\n${child.stderr}`);
});

test("scheduled promotional activations are local, reusable, and expire on their offer dates", () => {
  const childRoot = path.join(testRoot, "offline-freeforall-installation");
  const childScript = `import { acceptLegalConsent } from "./agent/auth.js";
import { activateLicense } from "./agent/server.js";
acceptLegalConsent();
const beforeExpiry = Date.parse("2026-12-20T12:00:00.000Z");
const first = activateLicense("FreeForAll", beforeExpiry);
const second = activateLicense("freeforall", beforeExpiry + 1000);
if (first.mode !== "activation" || second.mode !== "activation") throw new Error("FreeForAll activation did not authorize processing.");
if (first.activationExpiresAt - first.activationStartedAt !== 7 * 24 * 60 * 60 * 1000) throw new Error("FreeForAll activation did not last seven days.");
if (first.activationId === second.activationId) throw new Error("FreeForAll activation was not reusable.");
const nearExpiry = activateLicense("FreeForAll", Date.parse("2026-12-31T12:00:00.000Z"));
if (nearExpiry.activationExpiresAt !== Date.parse("2027-01-01T00:00:00.000Z")) throw new Error("FreeForAll activation was not capped at the promotional expiry.");
try { activateLicense("FreeForAll", Date.parse("2027-01-01T00:00:00.000Z")); throw new Error("Expired FreeForAll code was accepted."); }
catch (error) { if (!/no longer active/i.test(error.message)) throw error; }`;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", childScript], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env: {
      ...process.env,
      DATA_DIR: path.join(childRoot, "data"),
      MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(childRoot, "Downloads"),
      AGENT_LICENSE_SERVER_URL: "http://127.0.0.1:1",
      AGENT_LICENSE_SERVER_LOCAL_URL: "",
    },
    encoding: "utf8",
  });
  assert.equal(child.status, 0, `Reusable offline FreeForAll activation failed: ${child.stdout}\n${child.stderr}`);

  const newYearRoot = path.join(testRoot, "offline-newyear27-installation");
  const newYearScript = `import { acceptLegalConsent } from "./agent/auth.js";
import { activateLicense } from "./agent/server.js";
acceptLegalConsent();
const start = Date.parse("2027-01-01T00:00:00.000Z");
const first = activateLicense("NewYear27", start);
const second = activateLicense("newyear27", start + 1000);
if (first.mode !== "activation" || second.mode !== "activation") throw new Error("NewYear27 activation did not authorize processing.");
if (first.activationExpiresAt - first.activationStartedAt !== 24 * 60 * 60 * 1000) throw new Error("NewYear27 activation did not last one day.");
if (first.activationId === second.activationId) throw new Error("NewYear27 activation was not reusable.");
try { activateLicense("NewYear27", Date.parse("2027-02-16T00:00:00.000Z")); throw new Error("Expired NewYear27 code was accepted."); }
catch (error) { if (!/no longer active/i.test(error.message)) throw error; }`;
  const newYearChild = spawnSync(process.execPath, ["--input-type=module", "--eval", newYearScript], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env: {
      ...process.env,
      DATA_DIR: path.join(newYearRoot, "data"),
      MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(newYearRoot, "Downloads"),
      AGENT_LICENSE_SERVER_URL: "http://127.0.0.1:1",
      AGENT_LICENSE_SERVER_LOCAL_URL: "",
    },
    encoding: "utf8",
  });
  assert.equal(newYearChild.status, 0, `Reusable offline NewYear27 activation failed: ${newYearChild.stdout}\n${newYearChild.stderr}`);
});

test("agent reports health, rejects unauthenticated jobs, and pairs with a one-time code", async () => {
  const healthResponse = await fetch(url("/v1/health"), { headers: { Origin: "http://localhost:3000" } });
  assert.equal(healthResponse.status, 200);
  assert.equal((await healthResponse.json()).ok, true);

  const unauthorized = await fetch(url("/v1/capabilities"), { headers: { Origin: "http://localhost:3000" } });
  assert.equal(unauthorized.status, 401);

  const badPair = await fetch(url("/v1/pair"), { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" }, body: JSON.stringify({ code: "000000", origin: "http://localhost:3000" }) });
  assert.equal(badPair.status, 401);

  const goodPair = await fetch(url("/v1/pair"), { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" }, body: JSON.stringify({ code: agent.getAgentState().pairingCode, origin: "http://localhost:3000" }) });
  assert.equal(goodPair.status, 200);
  const paired = await goodPair.json();
  assert.ok(paired.token);
  sessionToken = paired.token;

  const capabilities = await fetch(url("/v1/capabilities"), { headers: { Authorization: `Bearer ${paired.token}`, Origin: "http://localhost:3000" } });
  assert.equal(capabilities.status, 200);

  // Native/non-browser callers may omit Origin. A valid paired token must
  // still authorize the request; this also covers the browser pairing race.
  const capabilitiesWithoutOrigin = await fetch(url("/v1/capabilities"), { headers: { Authorization: `Bearer ${paired.token}` } });
  assert.equal(capabilitiesWithoutOrigin.status, 200);

  // The OCR route must be present in the packaged/source agent. An older
  // installed runtime returns the catch-all 404 "Agent route not found", so
  // this protects the route contract used by the PDF text editor.
  const emptyOcrForm = new FormData();
  const ocrRoute = await fetch(url("/v1/pdf/ocr"), {
    method: "POST",
    headers: { Authorization: `Bearer ${paired.token}`, Origin: "http://localhost:3000" },
    body: emptyOcrForm,
  });
  assert.equal(ocrRoute.status, 400);
  assert.match((await ocrRoute.json()).error, /exactly one PDF/i);
});

test("secure website preflight is allowed for the Windows/Linux HTTP loopback transport", async () => {
  const response = await fetch(url("/v1/health"), {
    method: "OPTIONS",
    headers: {
      Origin: "https://native-media-agent.vercel.app",
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Private-Network": "true",
    },
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://native-media-agent.vercel.app");
  assert.equal(response.headers.get("access-control-allow-private-network"), "true");
});

test("secure website health responses include the private-network permission", async () => {
  const response = await fetch(url("/v1/health"), {
    headers: { Origin: "https://native-media-agent.vercel.app" },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://native-media-agent.vercel.app");
  assert.equal(response.headers.get("access-control-allow-private-network"), "true");
});

test("secure website session preflight exposes authorization responses to the browser", async () => {
  const response = await fetch(url("/v1/session"), {
    method: "OPTIONS",
    headers: {
      Origin: "https://native-media-agent.vercel.app",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
      "Access-Control-Request-Private-Network": "true",
    },
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://native-media-agent.vercel.app");
  assert.equal(response.headers.get("access-control-allow-headers"), "Authorization, Content-Type, Accept, Range, X-Requested-With, X-Media-Toolbox-Admin-Grant, X-Media-Toolbox-Admin-Token");
  assert.equal(response.headers.get("access-control-allow-private-network"), "true");
});

test("secure website capability preflight allows the complete browser request contract", async () => {
  const response = await fetch(url("/v1/capabilities"), {
    method: "OPTIONS",
    headers: {
      Origin: "https://native-media-agent.vercel.app",
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization,accept,range",
      "Access-Control-Request-Private-Network": "true",
    },
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://native-media-agent.vercel.app");
  assert.equal(response.headers.get("access-control-allow-headers"), "Authorization, Content-Type, Accept, Range, X-Requested-With, X-Media-Toolbox-Admin-Grant, X-Media-Toolbox-Admin-Token");
  assert.equal(response.headers.get("access-control-allow-methods"), "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD");
  assert.equal(response.headers.get("access-control-expose-headers"), "Accept-Ranges, Content-Disposition, Content-Length, Content-Range");
  assert.equal(response.headers.get("access-control-allow-private-network"), "true");
});

test("agent rejects a different origin after pairing", async () => {
  const response = await fetch(url("/v1/capabilities"), { headers: { Authorization: "Bearer invalid", Origin: "http://evil.example" } });
  assert.equal(response.status, 401);
});

test("agent deletes a named downloaded server result only inside Downloads", async () => {
  const downloadsDirectory = path.join(testRoot, "Downloads");
  const resultName = "server-result.pdf";
  await fs.mkdir(downloadsDirectory, { recursive: true });
  await fs.writeFile(path.join(downloadsDirectory, resultName), "downloaded result");

  const unauthorized = await fetch(url("/v1/files/delete"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ folderPath: downloadsDirectory, filename: resultName }),
  });
  assert.equal(unauthorized.status, 401);

  const deleted = await fetch(url("/v1/files/delete"), {
    method: "POST",
    headers: { "Authorization": `Bearer ${sessionToken}`, "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ folderPath: downloadsDirectory, filename: resultName }),
  });
  assert.equal(deleted.status, 200);
  assert.equal((await fs.stat(path.join(downloadsDirectory, resultName)).catch(() => null)), null);

  const outsideDirectory = path.join(testRoot, "outside");
  await fs.mkdir(outsideDirectory, { recursive: true });
  await fs.writeFile(path.join(outsideDirectory, resultName), "must stay");
  const rejected = await fetch(url("/v1/files/delete"), {
    method: "POST",
    headers: { "Authorization": `Bearer ${sessionToken}`, "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ folderPath: outsideDirectory, filename: resultName }),
  });
  assert.equal(rejected.status, 400);
  assert.equal((await fs.stat(path.join(outsideDirectory, resultName))).isFile(), true);
});

test("agent accepts an authenticated image job and returns a local result", async (t) => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) {
    t.skip("ImageMagick is required for the local-agent image fixture.");
    return;
  }
  const sourcePath = path.join(testRoot, "agent-source.png");
  const command = imageTool === "magick" ? "magick" : "convert";
  const created = await runCommand(command, ["-size", "80x50", "xc:skyblue", sourcePath]);
  assert.equal(created.code, 0, created.stderr);
  const form = new FormData();
  form.append("tool", "image-converter");
  form.append("format", "png");
  form.append("method", "imagemagick");
  form.append("jpegConfirmed", "false");
  form.append("retention", "keep");
  form.append("source", new Blob([await fs.readFile(sourcePath)], { type: "image/png" }), "agent-source.png");
  const response = await fetch(url("/v1/jobs"), {
    method: "POST",
    headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
    body: form,
  });
  assert.equal(response.status, 202);
  const createdJob = await response.json();
  assert.ok(createdJob.jobId);

  let completed;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const statusResponse = await fetch(url(`/v1/jobs/${createdJob.jobId}`), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
    completed = await statusResponse.json();
    if (["completed", "failed"].includes(completed.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(completed.status, "completed", completed.error || completed.message);
  assert.match(completed.result.filename, /agent-source_converted\.png$/);
  const download = await fetch(completed.result.downloadUrl, { headers: { Origin: "http://localhost:3000" } });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "image/png");
  assert.equal((await download.arrayBuffer()).byteLength > 0, true);

  const historyResponse = await fetch(url("/v1/history?tool=image-converter"), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
  assert.equal(historyResponse.status, 200);
  const history = await historyResponse.json();
  const retained = history.items.find((item) => item.id === createdJob.jobId);
  assert.ok(retained);
  assert.equal(retained.storedLocally, true);
  assert.match(retained.location, /Results folder/);

  const deleted = await fetch(url(`/v1/history/${createdJob.jobId}`), { method: "DELETE", headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
  assert.equal(deleted.status, 200);
  const missing = await fetch(url(`/v1/jobs/${createdJob.jobId}`), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
  assert.equal(missing.status, 404);
});

test("agent rasterizes HEIC previews when the bundled image engine cannot decode HEIC", async (t) => {
  const sips = await firstAvailable(["sips"]);
  if (!sips) {
    t.skip("A native HEIC image tool is required for the preview fallback test.");
    return;
  }
  const form = new FormData();
  form.append("tool", "image-converter");
  form.append("format", "heic");
  form.append("method", "auto");
  form.append("jpegConfirmed", "false");
  form.append("retention", "keep");
  form.append("source", new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")], { type: "image/png" }), "agent-preview.png");
  const response = await fetch(url("/v1/jobs"), {
    method: "POST",
    headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
    body: form,
  });
  assert.equal(response.status, 202);
  const created = await response.json();
  let completed;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const statusResponse = await fetch(url(`/v1/jobs/${created.jobId}`), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
    completed = await statusResponse.json();
    if (["completed", "failed"].includes(completed.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  try {
    assert.equal(completed.status, "completed", completed.error || completed.message);
    assert.equal(completed.result.outputFormat, "heic");
    const preview = await fetch(completed.result.previewUrl, { headers: { Origin: "http://localhost:3000" } });
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get("content-type"), "image/png");
    const bytes = new Uint8Array(await preview.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  } finally {
    await fetch(url(`/v1/history/${created.jobId}`), { method: "DELETE", headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
  }
});

test("agent saves a custom PDF-editor name in Results history", async () => {
  const form = new FormData();
  form.append("tool", "pdf-editor");
  form.append("filename", "Client presentation.pdf");
  form.append("retention", "keep");
  form.append("historyStatus", "saved");
  form.append("operations", JSON.stringify([{ kind: "blank", width: 300, height: 400, rotation: 0, images: [] }]));
  const response = await fetch(url("/v1/jobs"), {
    method: "POST",
    headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
    body: form,
  });
  assert.equal(response.status, 202);
  const createdJob = await response.json();
  assert.ok(createdJob.jobId);

  let completed;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const statusResponse = await fetch(url(`/v1/jobs/${createdJob.jobId}`), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
    completed = await statusResponse.json();
    if (["completed", "failed"].includes(completed.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(completed.status, "completed", completed.error || completed.message);
  assert.equal(completed.historyStatus, "saved");
  assert.equal(completed.result.filename, "Client presentation.pdf");

  const resultsDirectory = path.join(process.env.DATA_DIR, "Results");
  const resultFiles = await fs.readdir(resultsDirectory);
  assert.ok(resultFiles.some((filename) => filename.endsWith("-Client presentation.pdf")));

  const historyResponse = await fetch(url("/v1/history?tool=pdf-editor"), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
  assert.equal(historyResponse.status, 200);
  const history = await historyResponse.json();
  const retained = history.items.find((item) => item.id === createdJob.jobId);
  assert.ok(retained);
  assert.equal(retained.result.filename, "Client presentation.pdf");
  assert.equal(retained.historyStatus, "saved");
  assert.match(retained.location, /Results folder/);

  // Recovered installations may retain the old absolute runtime path in the
  // database even though the file has been moved into the active Results
  // directory. History must reconcile that path and keep the file usable.
  const { getJob, updateJob } = await import("../lib/db.js");
  const storedJob = getJob(createdJob.jobId);
  const storedResult = JSON.parse(storedJob.result_json);
  updateJob(createdJob.jobId, { result: { ...storedResult, path: path.join(testRoot, "legacy-runtime", path.basename(storedResult.path)) } });
  const recoveredHistoryResponse = await fetch(url("/v1/history?tool=pdf-editor"), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
  assert.equal(recoveredHistoryResponse.status, 200);
  const recoveredHistory = await recoveredHistoryResponse.json();
  const recovered = recoveredHistory.items.find((item) => item.id === createdJob.jobId);
  assert.ok(recovered);
  const recoveredDownload = await fetch(recovered.result.downloadUrl, { headers: { Origin: "http://localhost:3000" } });
  assert.equal(recoveredDownload.status, 200);
  assert.equal((await recoveredDownload.arrayBuffer()).byteLength > 0, true);
  const pdfViewerOrigin = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai";
  const previewPreflight = await fetch(recovered.result.previewUrl, {
    method: "OPTIONS",
    headers: {
      Origin: pdfViewerOrigin,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "range",
    },
  });
  assert.equal(previewPreflight.status, 204);
  assert.equal(previewPreflight.headers.get("access-control-allow-origin"), pdfViewerOrigin);
  const pdfPreview = await fetch(recovered.result.previewUrl, { headers: { Origin: pdfViewerOrigin } });
  assert.equal(pdfPreview.status, 200);
  assert.equal(pdfPreview.headers.get("content-type"), "application/pdf");
  assert.match(pdfPreview.headers.get("content-disposition") || "", /^inline;/);
  assert.equal(pdfPreview.headers.get("access-control-allow-origin"), pdfViewerOrigin);
  assert.equal((await pdfPreview.arrayBuffer()).byteLength > 0, true);

  const deleted = await fetch(url(`/v1/history/${createdJob.jobId}`), { method: "DELETE", headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
  assert.equal(deleted.status, 200);
  assert.equal((await fs.readdir(resultsDirectory)).some((filename) => filename.endsWith("-Client_presentation.pdf")), false);
});

test("agent adds a numeric suffix when a new retained result reuses an existing name", async () => {
  const submitBlankPdf = async () => {
    const form = new FormData();
    form.append("tool", "pdf-editor");
    form.append("filename", "new-pdf-name.pdf");
    form.append("retention", "keep");
    form.append("operations", JSON.stringify([{ kind: "blank", width: 300, height: 400, rotation: 0, images: [] }]));
    const response = await fetch(url("/v1/jobs"), {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
      body: form,
    });
    assert.equal(response.status, 202);
    return (await response.json()).jobId;
  };

  const waitForRetainedHistory = async (jobIds) => {
    let history;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const response = await fetch(url("/v1/history?tool=pdf-editor"), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
      history = await response.json();
      if (jobIds.every((id) => history.items.some((item) => item.id === id))) return history.items;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return history.items;
  };

  const firstJobId = await submitBlankPdf();
  const firstHistory = await waitForRetainedHistory([firstJobId]);
  const first = firstHistory.find((item) => item.id === firstJobId);
  assert.equal(first?.result?.filename, "new-pdf-name.pdf");

  const secondJobId = await submitBlankPdf();
  const history = await waitForRetainedHistory([firstJobId, secondJobId]);
  const second = history.find((item) => item.id === secondJobId);
  assert.equal(second?.result?.filename, "new-pdf-name(1).pdf");

  for (const jobId of [firstJobId, secondJobId]) {
    const deleted = await fetch(url(`/v1/history/${jobId}`), { method: "DELETE", headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
    assert.equal(deleted.status, 200);
  }
});

test("agent replaces a retained PDF-editor result when exporting the same editing session", async () => {
  const submitBlankPdf = async ({ filename, replaceJobId = "" }) => {
    const form = new FormData();
    form.append("tool", "pdf-editor");
    form.append("filename", filename);
    form.append("retention", "keep");
    form.append("historyStatus", "completed");
    form.append("operations", JSON.stringify([{ kind: "blank", width: 300, height: 400, rotation: 0, images: [] }]));
    if (replaceJobId) form.append("replaceJobId", replaceJobId);
    const response = await fetch(url("/v1/jobs"), {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
      body: form,
    });
    assert.equal(response.status, 202);
    return (await response.json()).jobId;
  };

  const waitForCompletion = async (jobId) => {
    let completed;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const statusResponse = await fetch(url(`/v1/jobs/${jobId}`), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
      completed = await statusResponse.json();
      if (["completed", "failed"].includes(completed.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(completed.status, "completed", completed.error || completed.message);
    return completed;
  };

  const firstJobId = await submitBlankPdf({ filename: "saved-original.pdf" });
  const firstCompleted = await waitForCompletion(firstJobId);
  const firstResultFiles = await fs.readdir(path.join(process.env.DATA_DIR, "Results"));
  assert.ok(firstResultFiles.includes(`${firstJobId.slice(0, 8)}-saved-original.pdf`));

  const newerJobId = await submitBlankPdf({ filename: "newer-pdf.pdf" });
  await waitForCompletion(newerJobId);

  const replacementJobId = await submitBlankPdf({ filename: "renamed-export.pdf", replaceJobId: firstJobId });
  await waitForCompletion(replacementJobId);
  const resultsDirectory = path.join(process.env.DATA_DIR, "Results");
  let resultFiles;
  let history;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    resultFiles = await fs.readdir(resultsDirectory);
    const historyResponse = await fetch(url("/v1/history?tool=pdf-editor"), { headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
    history = await historyResponse.json();
    if (resultFiles.includes(`${firstJobId.slice(0, 8)}-renamed-export.pdf`) && !resultFiles.includes(`${firstJobId.slice(0, 8)}-saved-original.pdf`) && history.items.some((item) => item.id === replacementJobId) && !history.items.some((item) => item.id === firstJobId)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(resultFiles.includes(`${firstJobId.slice(0, 8)}-renamed-export.pdf`));
  assert.equal(resultFiles.includes(`${firstJobId.slice(0, 8)}-saved-original.pdf`), false);
  assert.ok(history.items.some((item) => item.id === replacementJobId));
  assert.equal(history.items.some((item) => item.id === firstJobId), false);
  assert.equal(history.items.find((item) => item.id === replacementJobId)?.historyStatus, "completed");
  assert.equal(history.items[0]?.id, newerJobId);
  assert.equal(history.items.find((item) => item.id === replacementJobId)?.createdAt, firstCompleted.createdAt);

  for (const jobId of [replacementJobId, newerJobId]) {
    const deleted = await fetch(url(`/v1/history/${jobId}`), { method: "DELETE", headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" } });
    assert.equal(deleted.status, 200);
  }
});

test("agent supports automatic browser sessions and ending one or all sessions", async () => {
  const automatic = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Safari on macOS" }),
  });
  assert.equal(automatic.status, 200);
  const automaticSession = await automatic.json();
  assert.ok(automaticSession.token);
  assert.ok(automaticSession.sessionId);
  assert.equal(automaticSession.autoPaired, true);

  const secondBrowser = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:3000" },
    body: JSON.stringify({ origin: "http://127.0.0.1:3000", clientLabel: "Chrome private window" }),
  });
  assert.equal(secondBrowser.status, 200);
  const secondBrowserSession = await secondBrowser.json();
  assert.equal(secondBrowserSession.autoPaired, true);

  const differentOrigin = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://another.example" },
    body: JSON.stringify({ origin: "https://another.example", clientLabel: "Chrome" }),
  });
  assert.equal(differentOrigin.status, 403);

  const sessionsResponse = await fetch(url("/v1/sessions"), {
    headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
  });
  assert.equal(sessionsResponse.status, 200);
  const sessions = await sessionsResponse.json();
  assert.ok(sessions.items.some((item) => item.id === automaticSession.sessionId && item.clientLabel === "Safari on macOS"));
  assert.ok(sessions.items.some((item) => item.id === secondBrowserSession.sessionId && item.clientLabel === "Chrome private window"));
  assert.ok(sessions.items.some((item) => item.current));

  const ended = await fetch(url(`/v1/sessions/${automaticSession.sessionId}`), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
  });
  assert.equal(ended.status, 200);
  assert.equal((await ended.json()).current, false);
  const endedAccess = await fetch(url("/v1/capabilities"), {
    headers: { Authorization: `Bearer ${automaticSession.token}`, Origin: "http://localhost:3000" },
  });
  assert.equal(endedAccess.status, 401);

  const endedAll = await fetch(url("/v1/sessions/revoke-all"), {
    method: "POST",
    headers: { Authorization: `Bearer ${sessionToken}`, Origin: "http://localhost:3000" },
  });
  assert.equal(endedAll.status, 200);
  assert.ok((await endedAll.json()).revokedCount >= 1);
  const healthAfterRevoke = await fetch(url("/v1/health"), { headers: { Origin: "http://localhost:3000" } });
  assert.equal((await healthAfterRevoke.json()).paired, false);
});

test("activation authorization expires after exactly ten minutes", async () => {
  const auth = await import("../agent/auth.js");
  const active = auth.activate(makeActivationCode({ durationMs: 10 * 60 * 1000 }));
  assert.equal(active.mode, "activation");
  assert.equal(active.activationExpiresAt - active.activationStartedAt, 10 * 60 * 1000);
  assert.ok(active.remainingMs > 0 && active.remainingMs <= 10 * 60 * 1000);

  const expired = auth.getAuthorizationState(active.activationStartedAt + 10 * 60 * 1000 + 1);
  assert.equal(expired.mode, "locked");
  assert.equal(expired.authorized, false);
  const denied = auth.authorizeProcessing("http://localhost:3000", active.activationStartedAt + 10 * 60 * 1000 + 1);
  assert.equal(denied.ok, false);
  assert.equal(denied.code, "activation_required");
});

test("activation logout and re-login preserve the original expiry deadline", async () => {
  const auth = await import("../agent/auth.js");
  const code = makeActivationCode({ durationMs: 30 * 60 * 1000 });
  const activated = auth.activate(code);
  const startedAt = activated.activationStartedAt;
  const loggedOut = auth.logoutActivation(startedAt + 10 * 60 * 1000);
  assert.equal(loggedOut.mode, "locked");
  assert.equal(loggedOut.reason, "activation_logged_out");
  assert.equal(loggedOut.activationReloginAvailable, true);
  assert.equal(loggedOut.activationExpiresAt, startedAt + 30 * 60 * 1000);
  assert.equal(loggedOut.remainingMs, 20 * 60 * 1000);

  const loggedInAgain = auth.loginActivation(startedAt + 15 * 60 * 1000);
  assert.equal(loggedInAgain.mode, "activation");
  assert.equal(loggedInAgain.activationSessionActive, true);
  assert.equal(loggedInAgain.activationStartedAt, startedAt);
  assert.equal(loggedInAgain.activationExpiresAt, startedAt + 30 * 60 * 1000);
  assert.equal(loggedInAgain.remainingMs, 15 * 60 * 1000);
  assert.throws(() => auth.activate(code), /already been used/i);

  const browserSessionResponse = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Activation logout test" }),
  });
  assert.equal(browserSessionResponse.status, 200);
  const browserSession = await browserSessionResponse.json();
  agent.logoutActivation();
  assert.equal(agent.getAgentState().authorization.mode, "locked");
  assert.equal(agent.getAgentState().authorization.activationReloginAvailable, true);
  const revokedResponse = await fetch(url("/v1/capabilities"), { headers: { Authorization: `Bearer ${browserSession.token}`, Origin: "http://localhost:3000" } });
  assert.equal(revokedResponse.status, 402);
  assert.equal((await revokedResponse.json()).code, "activation_required");
  agent.loginActivation();
  assert.equal(agent.getAgentState().authorization.mode, "activation");
});

test("activation session limits recalculate real time after the second session", async () => {
  const auth = await import("../agent/auth.js");
  const active = auth.getAuthorizationState();
  assert.equal(active.mode, "activation");
  const now = active.activationStartedAt + 10 * 60 * 1000;
  const original = auth.getAuthorizationState(now, 2);
  const secondSession = auth.getAuthorizationState(now, 2);
  assert.equal(secondSession.activationSessionPenaltyCount, 0);
  assert.equal(secondSession.activationEffectiveRemainingMs, original.activationOriginalRemainingMs);

  const thirdAuthorization = auth.getAuthorizationState(now, 3);
  const expectedAfterThird = Math.floor(original.activationOriginalRemainingMs * 2 / 3);
  assert.equal(thirdAuthorization.activationSessionPenaltyCount, 1);
  assert.equal(thirdAuthorization.activationEffectiveRemainingMs, expectedAfterThird);

  const fourthSession = auth.getAuthorizationState(now, 4);
  const expectedAfterFourth = Math.floor(original.activationOriginalRemainingMs * (2 / 3) ** 2);
  assert.equal(fourthSession.activationSessionPenaltyCount, 2);
  assert.equal(fourthSession.activationEffectiveRemainingMs, expectedAfterFourth);
  assert.ok(fourthSession.activationEffectiveRemainingMs < thirdAuthorization.activationEffectiveRemainingMs);

  const session1Response = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Session one" }),
  });
  const session2Response = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Session two" }),
  });
  assert.equal(session1Response.status, 200);
  assert.equal(session2Response.status, 200);
  const session1 = await session1Response.json();
  const session2 = await session2Response.json();
  const thirdResponse = await fetch(url("/v1/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ origin: "http://localhost:3000", clientLabel: "Session three" }),
  });
  assert.equal(thirdResponse.status, 200);
  const beforeRemoval = agent.getAgentState().authorization;
  assert.equal(beforeRemoval.activationSessionPenaltyCount, 1);
  const thirdBrowserSession = await thirdResponse.json();
  const removed = await fetch(url(`/v1/sessions/${thirdBrowserSession.sessionId}`), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${session1.token}`, Origin: "http://localhost:3000" },
  });
  assert.equal(removed.status, 200);
  const afterRemoval = agent.getAgentState().authorization;
  assert.equal(afterRemoval.activationSessionPenaltyCount, 0);
  assert.ok(afterRemoval.activationEffectiveRemainingMs > beforeRemoval.activationEffectiveRemainingMs);
  await fetch(url(`/v1/sessions/${session1.sessionId}`), { method: "DELETE", headers: { Authorization: `Bearer ${session2.token}`, Origin: "http://localhost:3000" } });
  agent.revokeAllSessions();
});
