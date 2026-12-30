import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repositoryDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function runAgentChild(script, environment) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "--eval", script], { cwd: repositoryDirectory, env: environment });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (value) => { stdout += value; });
    child.stderr.on("data", (value) => { stderr += value; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("licensing server handles approval, online agent redemption, replay, and wrong-origin requests", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-license-server-test-"));
  const keys = generateKeyPairSync("ed25519", { privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const serverConfig = {
    host: "127.0.0.1",
    port: 0,
    dataDir: root,
    publicOrigins: ["http://localhost:3000"],
    adminUsername: "Admin",
    adminPassword: "Aman",
    adminSessionTtlMs: 60 * 60 * 1000,
    requestTtlMs: 60 * 60 * 1000,
    maxBodyBytes: 32 * 1024,
  };
  process.env.LICENSE_ALLOW_NON_SSD = "true";
  process.env.LICENSE_MASTER_KEY = randomBytes(32).toString("base64");
  const { LicenseService } = await import("../license-server/server.js");
  const { LicenseStore } = await import("../license-server/store.js");
  const { bootstrapEncryptedPrivateKey, loadPrivateKey, publicKeyFor } = await import("../license-server/secrets.js");
  await bootstrapEncryptedPrivateKey(keys.privateKey, root);
  const restoredKey = await loadPrivateKey(root);
  assert.deepEqual(publicKeyFor(restoredKey).export({ type: "spki", format: "der" }), publicKeyFor(keys.privateKey).export({ type: "spki", format: "der" }));
  assert.doesNotMatch(await fs.readFile(path.join(root, "signing-key.enc.json"), "utf8"), /BEGIN PRIVATE KEY/);
  const store = new LicenseStore(root);
  const service = new LicenseService({ config: serverConfig, store, privateKey: keys.privateKey, now: () => Date.parse("2026-12-30T00:00:00.000Z") });
  const server = await (await import("../license-server/server.js")).createLicenseServer({ service });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const jsonRequest = (url, options = {}) => fetch(`${base}${url}`, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });

  try {
    const health = await fetch(`${base}/v1/health`, { headers: { Origin: "http://localhost:3000" } });
    assert.equal(health.status, 200);
    const healthState = await health.json();
    assert.equal(healthState.service, "media-toolbox-license-server");
    assert.deepEqual(healthState.database, { status: "healthy", healthy: true, error: "" });

    const freeAccess = await fetch(`${base}/v1/free-access`, { headers: { Origin: "http://localhost:3000" } });
    assert.equal(freeAccess.status, 200);
    const freeAccessState = await freeAccess.json();
    assert.equal(freeAccessState.active, true);
    assert.equal(freeAccessState.code, "FreeForAll");
    assert.equal(freeAccessState.codeExpiresAt, freeAccessState.redemptionExpiresAt);
    assert.deepEqual(freeAccessState.offers.map(({ code, active }) => ({ code, active })), [
      { code: "FreeForAll", active: true },
      { code: "NewYear27", active: false },
    ]);

    const preflight = await fetch(`${base}/v1/admin/login`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type, x-media-toolbox-device-id, x-media-toolbox-device-name, x-media-toolbox-os",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:3000");
    assert.match(preflight.headers.get("access-control-allow-methods") || "", /POST/);
    assert.match(preflight.headers.get("access-control-allow-headers") || "", /Content-Type/i);
    assert.match(preflight.headers.get("access-control-allow-headers") || "", /X-Media-Toolbox-Device-Id/i);

    const invalidOrigin = await jsonRequest("/v1/license-requests", { method: "POST", headers: { Origin: "https://evil.example" }, body: JSON.stringify({ origin: "https://evil.example" }) });
    assert.equal(invalidOrigin.status, 403);

    const invalidDuration = await jsonRequest("/v1/license-requests", { method: "POST", headers: { Origin: "http://localhost:3000" }, body: JSON.stringify({ origin: "http://localhost:3000", requesterLabel: "Chrome user", durationMs: 60 * 60 * 1000 }) });
    assert.equal(invalidDuration.status, 400);

    const createdResponse = await jsonRequest("/v1/license-requests", { method: "POST", headers: { Origin: "http://localhost:3000" }, body: JSON.stringify({ origin: "http://localhost:3000", requesterLabel: "Chrome user", durationMs: 2 * 60 * 60 * 1000 }) });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.ok(created.requestId);
    assert.ok(created.requestToken);

    const missingToken = await fetch(`${base}/v1/license-requests/${created.requestId}`, { headers: { Origin: "http://localhost:3000" } });
    assert.equal(missingToken.status, 400);

    const badLogin = await jsonRequest("/v1/admin/login", { method: "POST", headers: { Origin: "http://localhost:3000" }, body: JSON.stringify({ username: "Admin", password: "wrong" }) });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.headers.get("access-control-allow-origin"), "http://localhost:3000");
    const login = await jsonRequest("/v1/admin/login", { method: "POST", headers: { Origin: "http://localhost:3000", "X-Media-Toolbox-Device-Id": "owner-device", "X-Media-Toolbox-Device-Name": "Owner Mac", "X-Media-Toolbox-OS": "darwin" }, body: JSON.stringify({ username: "Admin", password: "Aman" }) });
    assert.equal(login.status, 200);
    const admin = await login.json();
    assert.ok(admin.token);
    assert.ok(store.getSetting("admin_password_hash"));
    assert.notEqual(store.getSetting("admin_password_hash"), "12345");

    const requests = await fetch(`${base}/v1/admin/license-requests`, { headers: { Authorization: `Bearer ${admin.token}` } });
    assert.equal(requests.status, 200);
    const adminItems = await requests.json();
    assert.equal(adminItems.items.length, 1);
    assert.equal(adminItems.items[0].durationMs, 2 * 60 * 60 * 1000);
    assert.equal(Object.prototype.hasOwnProperty.call(adminItems.items[0], "code"), false);

    const unauthorizedAudit = await fetch(`${base}/v1/admin/audit-log`);
    assert.equal(unauthorizedAudit.status, 401);
    const auditBeforeRedemptionResponse = await fetch(`${base}/v1/admin/audit-log`, { headers: { Authorization: `Bearer ${admin.token}` } });
    assert.equal(auditBeforeRedemptionResponse.status, 200);
    const auditBeforeRedemption = await auditBeforeRedemptionResponse.json();
    assert.equal(auditBeforeRedemption.storagePath, path.join(root, "licenses.sqlite3"));
    assert.ok(auditBeforeRedemption.items.some((item) => item.event === "request.created" && item.requestId === created.requestId));
    assert.ok(auditBeforeRedemption.items.some((item) => item.event === "admin.login"));
    const ownerLoginAudit = auditBeforeRedemption.items.find((item) => item.event === "admin.login");
    assert.equal(ownerLoginAudit.details.deviceId, "owner-device");
    assert.equal(ownerLoginAudit.details.deviceName, "Owner Mac");
    assert.equal(ownerLoginAudit.details.os, "macOS");

    const approvedResponse = await fetch(`${base}/v1/admin/license-requests/${created.requestId}/approve`, { method: "POST", headers: { Authorization: `Bearer ${admin.token}`, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(approvedResponse.status, 200);

    const statusResponse = await fetch(`${base}/v1/license-requests/${created.requestId}?token=${encodeURIComponent(created.requestToken)}`, { headers: { Origin: "http://localhost:3000" } });
    assert.equal(statusResponse.status, 200);
    const approved = await statusResponse.json();
    assert.equal(approved.status, "approved");
    assert.match(approved.code, /^MT1-/);

    const childScript = `import { acceptLegalConsent, activateOnline, getAuthorizationState } from "./agent/auth.js";
acceptLegalConsent();
activateOnline(process.env.ACTIVATION_CODE).then(() => { console.log(JSON.stringify(getAuthorizationState())); }).catch((error) => { console.error(error.message); process.exit(1); });`;
    const child = await runAgentChild(childScript, { ...process.env, DATA_DIR: path.join(root, "agent-one"), MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(root, "Downloads"), AGENT_LICENSE_SERVER_URL: base, AGENT_LICENSE_PUBLIC_KEY: keys.publicKey, ACTIVATION_CODE: approved.code });
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /"mode":"activation"/);

    const redeemedStatus = await fetch(`${base}/v1/license-requests/${created.requestId}?token=${encodeURIComponent(created.requestToken)}`, { headers: { Origin: "http://localhost:3000" } });
    assert.equal((await redeemedStatus.json()).status, "redeemed");
    assert.equal((await (await fetch(`${base}/v1/license-requests/${created.requestId}?token=${encodeURIComponent(created.requestToken)}`, { headers: { Origin: "http://localhost:3000" } })).json()).code, undefined);

    const replay = await runAgentChild(childScript, { ...process.env, DATA_DIR: path.join(root, "agent-two"), MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(root, "Downloads-two"), AGENT_LICENSE_SERVER_URL: base, AGENT_LICENSE_PUBLIC_KEY: keys.publicKey, ACTIVATION_CODE: approved.code });
    assert.notEqual(replay.status, 0, "The same activation code was accepted by a second agent installation.");
    assert.match(`${replay.stdout}\n${replay.stderr}`, /already been used|no longer active|invalid/i);

    const badCode = approved.code.slice(0, -1) + (approved.code.endsWith("A") ? "B" : "A");
    const badRedeem = await jsonRequest("/v1/licenses/redeem", { method: "POST", body: JSON.stringify({ code: badCode, deviceId: "different-device", origin: "http://localhost:3000" }) });
    assert.notEqual(badRedeem.status, 200);
    const logout = await fetch(`${base}/v1/admin/logout`, { method: "POST", headers: { Authorization: `Bearer ${admin.token}` } });
    assert.equal(logout.status, 200);
    const auditEvents = new Set(store.listAuditLog().map((item) => item.event));
    assert.ok(auditEvents.has("request.approved"));
    assert.ok(auditEvents.has("license.redeemed"));
    assert.ok(auditEvents.has("device.activity"));
    assert.ok(auditEvents.has("admin.logout"));
    const afterLogout = await fetch(`${base}/v1/admin/license-requests`, { headers: { Authorization: `Bearer ${admin.token}` } });
    assert.equal(afterLogout.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("scheduled promotional codes enforce their individual activation and offer windows", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-free-access-test-"));
  const keys = generateKeyPairSync("ed25519", { privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const start = Date.parse("2026-12-30T00:00:00.000Z");
  let now = start;
  const serverConfig = {
    host: "127.0.0.1",
    port: 0,
    dataDir: root,
    publicOrigins: ["http://localhost:3000"],
    adminUsername: "Admin",
    adminPassword: "Aman",
    maxBodyBytes: 32 * 1024,
  };
  const { LicenseService, createLicenseServer } = await import("../license-server/server.js");
  const { LicenseStore } = await import("../license-server/store.js");
  const { verifyLicenseToken } = await import("../lib/token.js");
  const {
    FREE_ACCESS_CODE,
    FREE_ACCESS_EXPIRY_AT,
    NEW_YEAR_ACCESS_CODE,
    NEW_YEAR_ACCESS_DURATION_MS,
    NEW_YEAR_ACCESS_EXPIRY_AT,
    NEW_YEAR_ACCESS_START_AT,
  } = await import("../lib/free-access.js");
  const store = new LicenseStore(root);
  const service = new LicenseService({ config: serverConfig, store, privateKey: keys.privateKey, now: () => now });
  const server = await createLicenseServer({ service, cleanupIntervalMs: 0 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const redeem = (deviceId, code = FREE_ACCESS_CODE) => fetch(`${base}/v1/licenses/redeem`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ code, deviceId, origin: "http://localhost:3000" }),
  });

  try {
    const firstResponse = await redeem("device-one");
    assert.equal(firstResponse.status, 200);
    const first = await firstResponse.json();
    assert.equal(first.promoCode, FREE_ACCESS_CODE);
    assert.equal(first.expiresAt, FREE_ACCESS_EXPIRY_AT);
    const firstPayload = verifyLicenseToken(first.token, keys.publicKey);
    assert.equal(firstPayload.deviceId, "device-one");
    assert.equal(firstPayload.durationMs, FREE_ACCESS_EXPIRY_AT - start);
    assert.equal(firstPayload.promoCode, FREE_ACCESS_CODE);
    assert.equal(firstPayload.issuedAt, 0);
    assert.equal(firstPayload.codeExpiresAt, FREE_ACCESS_EXPIRY_AT);
    assert.equal(firstPayload.redemptionExpiresAt, FREE_ACCESS_EXPIRY_AT);

    const childScript = `import { acceptLegalConsent, activateOnline, getAuthorizationState } from "./agent/auth.js";
acceptLegalConsent();
activateOnline(process.env.ACTIVATION_CODE, Number(process.env.ACTIVATION_NOW)).then(() => { console.log(JSON.stringify(getAuthorizationState(Number(process.env.ACTIVATION_NOW)))); }).catch((error) => { console.error(error.message); process.exit(1); });`;
    const child = await runAgentChild(childScript, { ...process.env, DATA_DIR: path.join(root, "agent-one"), MEDIA_TOOLBOX_DOWNLOADS_DIR: path.join(root, "Downloads"), AGENT_LICENSE_SERVER_URL: base, AGENT_LICENSE_PUBLIC_KEY: keys.publicKey, ACTIVATION_CODE: FREE_ACCESS_CODE, ACTIVATION_NOW: String(start) });
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    assert.match(child.stdout, /"mode":"activation"/);

    now = start + 24 * 60 * 60 * 1000;
    const secondResponse = await redeem("device-two");
    assert.equal(secondResponse.status, 200);
    const second = await secondResponse.json();
    assert.notEqual(second.licenseId, first.licenseId);
    assert.equal(second.expiresAt, FREE_ACCESS_EXPIRY_AT);

    now = FREE_ACCESS_EXPIRY_AT;
    const freeExpiredResponse = await redeem("device-three");
    assert.equal(freeExpiredResponse.status, 409);
    assert.match((await freeExpiredResponse.json()).error, /FreeForAll is no longer active/i);

    now = NEW_YEAR_ACCESS_START_AT - 1;
    const newYearEarlyResponse = await redeem("device-four", NEW_YEAR_ACCESS_CODE);
    assert.equal(newYearEarlyResponse.status, 400);
    assert.match((await newYearEarlyResponse.json()).error, /NewYear27 is not active yet/i);

    now = NEW_YEAR_ACCESS_START_AT;
    const newYearResponse = await redeem("device-five", NEW_YEAR_ACCESS_CODE);
    assert.equal(newYearResponse.status, 200);
    const newYear = await newYearResponse.json();
    assert.equal(newYear.promoCode, NEW_YEAR_ACCESS_CODE);
    assert.equal(newYear.expiresAt - NEW_YEAR_ACCESS_START_AT, NEW_YEAR_ACCESS_DURATION_MS);
    const newYearPayload = verifyLicenseToken(newYear.token, keys.publicKey);
    assert.equal(newYearPayload.promoCode, NEW_YEAR_ACCESS_CODE);
    assert.equal(newYearPayload.durationMs, NEW_YEAR_ACCESS_DURATION_MS);
    assert.equal(newYearPayload.codeExpiresAt, NEW_YEAR_ACCESS_EXPIRY_AT);
    assert.equal(newYearPayload.redemptionExpiresAt, NEW_YEAR_ACCESS_EXPIRY_AT);

    now = NEW_YEAR_ACCESS_EXPIRY_AT;
    const expiredResponse = await redeem("device-six", NEW_YEAR_ACCESS_CODE);
    assert.equal(expiredResponse.status, 409);
    assert.match((await expiredResponse.json()).error, /NewYear27 is no longer active/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("licensing health reports a malformed database instead of advertising a false positive", async () => {
  const { LicenseService, createLicenseServer } = await import("../license-server/server.js");
  const service = new LicenseService({
    config: { publicOrigins: ["http://localhost:3000"] },
    store: { databaseStatus: () => ({ status: "malformed", healthy: false, error: "database disk image is malformed" }) },
  });
  const server = await createLicenseServer({ service, cleanupIntervalMs: 0 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/health`);
    assert.equal(response.status, 503);
    assert.deepEqual((await response.json()).database, { status: "malformed", healthy: false, error: "database disk image is malformed" });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("production licensing storage rejects a non-SSD directory", async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousAllow = process.env.LICENSE_ALLOW_NON_SSD;
  process.env.NODE_ENV = "production";
  delete process.env.LICENSE_ALLOW_NON_SSD;
  const { assertLicenseStorage } = await import("../license-server/storage.js");
  assert.throws(() => assertLicenseStorage(path.join(os.tmpdir(), "media-toolbox-license-not-ssd")), /dedicated SSD/i);
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
  if (previousAllow === undefined) delete process.env.LICENSE_ALLOW_NON_SSD; else process.env.LICENSE_ALLOW_NON_SSD = previousAllow;
});

test("license requests are automatically removed according to their status retention window", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-license-cleanup-test-"));
  const { LicenseStore, LICENSE_REQUEST_RETENTION_MS } = await import("../license-server/store.js");
  const store = new LicenseStore(root);
  const now = 1_800_000_000_000;
  const day = 24 * 60 * 60 * 1000;
  const create = (label, createdAt = now - day, expiresAt = createdAt + 7 * day) => store.createRequest({
    origin: "http://localhost:3000",
    requesterLabel: label,
    durationMs: 600000,
    now: createdAt,
    expiresAt,
  });
  const approve = (request, approvedAt, licenseId) => store.approve(request.id, {
    licenseId,
    codeHash: `hash-${licenseId}`,
    encryptedCode: { ciphertext: "ciphertext", iv: "iv", tag: "tag" },
    now: approvedAt,
  });
  const redeem = (request, approvedAt, redeemedAt, licenseId) => {
    approve(request, approvedAt, licenseId);
    return store.consume({ licenseId, codeHash: `hash-${licenseId}`, deviceId: `device-${licenseId}`, origin: "http://localhost:3000", now: redeemedAt });
  };

  const oldRedeemed = create("old redeemed", now - 2 * 60 * 60 * 1000);
  redeem(oldRedeemed, now - 90 * 60 * 1000, now - LICENSE_REQUEST_RETENTION_MS.redeemed - 1, "old-redeemed");
  const recentRedeemed = create("recent redeemed", now - 2 * 60 * 60 * 1000);
  redeem(recentRedeemed, now - 90 * 60 * 1000, now - LICENSE_REQUEST_RETENTION_MS.redeemed + 1, "recent-redeemed");

  const oldDeclined = create("old declined", now - 60 * 60 * 1000);
  store.decline(oldDeclined.id, { now: now - LICENSE_REQUEST_RETENTION_MS.declined - 1 });
  const recentDeclined = create("recent declined", now - 60 * 60 * 1000);
  store.decline(recentDeclined.id, { now: now - LICENSE_REQUEST_RETENTION_MS.declined + 1 });

  const oldApproved = create("old approved", now - 2 * day);
  approve(oldApproved, now - LICENSE_REQUEST_RETENTION_MS.approved - 1, "old-approved");
  const recentApproved = create("recent approved", now - 2 * day);
  approve(recentApproved, now - LICENSE_REQUEST_RETENTION_MS.approved + 1, "recent-approved");

  const expiredPending = create("expired pending", now - 2 * day, now - 60 * 60 * 1000);
  const counts = store.cleanup(now);

  assert.deepEqual(counts, {
    expiredAdminSessions: 0,
    expiredPendingRequests: 1,
    deletedRedeemedRequests: 1,
    deletedDeclinedRequests: 1,
    deletedApprovedRequests: 1,
  });
  assert.equal(store.getRequest(oldRedeemed.id), null);
  assert.equal(store.getRequest(oldDeclined.id), null);
  assert.equal(store.getRequest(oldApproved.id), null);
  assert.equal(store.getRequest(recentRedeemed.id).status, "redeemed");
  assert.equal(store.getRequest(recentDeclined.id).status, "declined");
  assert.equal(store.getRequest(recentApproved.id).status, "approved");
  assert.equal(store.getRequest(expiredPending.id).status, "expired");
  assert.ok(store.listAuditLog().some((item) => item.event === "request.expired" && item.requestId === expiredPending.id));
  assert.ok(store.database.prepare("SELECT 1 FROM license_consumptions WHERE license_id = ?").get("old-redeemed"));
  assert.equal(store.listRequests().some((row) => row.id === oldRedeemed.id || row.id === oldDeclined.id || row.id === oldApproved.id), false);

  store.close();
  await fs.rm(root, { recursive: true, force: true });
});

test("audit log records admin session expiry on the SSD-backed store", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-license-audit-test-"));
  const { LicenseStore } = await import("../license-server/store.js");
  const store = new LicenseStore(root);
  const now = 1_800_000_000_000;
  store.createAdminSession({ now: now - 10_000, expiresAt: now - 1 });
  const counts = store.cleanup(now);
  assert.equal(counts.expiredAdminSessions, 1);
  assert.ok(store.listAuditLog().some((item) => item.event === "admin.session.expired"));
  store.close();
  await fs.rm(root, { recursive: true, force: true });
});

test("authenticated owner can create or update the agent URL GitHub variable without exposing the token", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-github-variable-test-"));
  const serverConfig = {
    host: "127.0.0.1",
    port: 0,
    dataDir: root,
    publicOrigins: ["http://localhost:3000"],
    adminUsername: "Admin",
    adminPassword: "Aman",
    adminSessionTtlMs: 60 * 60 * 1000,
    requestTtlMs: 60 * 60 * 1000,
    maxBodyBytes: 32 * 1024,
    githubRepository: "Amangupta20000/media-toolbox",
    githubApiUrl: "https://api.github.test",
    githubToken: "github-token-that-must-stay-server-side",
  };
  const { LicenseService, createLicenseServer } = await import("../license-server/server.js");
  const { LicenseStore } = await import("../license-server/store.js");
  const store = new LicenseStore(root);
  const service = new LicenseService({ config: serverConfig, store });
  const server = await createLicenseServer({ service });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const originalFetch = globalThis.fetch;
  const githubCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).startsWith("https://api.github.test/")) {
      githubCalls.push({ url: String(url), options });
      if (githubCalls.length === 1) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404, headers: { "Content-Type": "application/json" } });
      return new Response("", { status: 201 });
    }
    return originalFetch(url, options);
  };
  try {
    const login = await originalFetch(`${base}/v1/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "Admin", password: "Aman" }) });
    const { token } = await login.json();
    const invalid = await originalFetch(`${base}/v1/admin/github/agent-license-server-url`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ url: "http://insecure.example" }) });
    assert.equal(invalid.status, 400);
    assert.equal(githubCalls.length, 0);

    const response = await originalFetch(`${base}/v1/admin/github/agent-license-server-url`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://device-name.tailnet.ts.net" }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, name: "AGENT_LICENSE_SERVER_URL", value: "https://device-name.tailnet.ts.net", repository: "Amangupta20000/media-toolbox" });
    assert.equal(githubCalls.length, 2);
    assert.equal(githubCalls[0].options.method, "PATCH");
    assert.equal(githubCalls[1].options.method, "POST");
    assert.equal(githubCalls[0].options.headers.Authorization, "Bearer github-token-that-must-stay-server-side");
    assert.equal(JSON.parse(githubCalls[1].options.body).value, "https://device-name.tailnet.ts.net");
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
