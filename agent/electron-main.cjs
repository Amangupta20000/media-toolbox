const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { execFile, execFileSync, spawnSync } = require("node:child_process");
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, session, shell, Tray } = require("electron");
const { autoUpdater } = require("electron-updater");
const { createLicenseServerManager, findNode22Executable } = require("./license-server-manager.cjs");
const { compareVersions, createRuntimeUpdater, readInstalledRuntime } = require("./runtime-update.cjs");
const { PageAutomationRunner } = require("./page-automation.cjs");
const { ReleaseBuilder } = require("./release-builder.cjs");
const { AndroidDeviceManager } = require("./android-device.cjs");
const { resolveAgentBuildConfig } = require("./build-config.cjs");
const BUILD_CONFIG = resolveAgentBuildConfig({ applicationName: app.getName() });
const PRODUCT_NAME = BUILD_CONFIG.productName;
const PRODUCT_TAGLINE = "Your browser interface. Your computer does the work.";
const developmentInstance = BUILD_CONFIG.mode === "dev";
if (app.getName() !== PRODUCT_NAME) app.setName(PRODUCT_NAME);
if (developmentInstance) {
  // A dev rebuild keeps its database and TLS preferences separate from installed apps.
  const developmentUserData = path.join(os.tmpdir(), "media-toolbox-v2-electron-dev-profile");
  fs.mkdirSync(developmentUserData, { recursive: true, mode: 0o700 });
  app.setPath("userData", developmentUserData);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let agent;
  let tray;
  let pairingWindow;
  let pairingWatch;
  let dashboardWindow;
  let pageAutomationRunner;
  let releaseBuilder;
  let videoCaptureHost;
  let licenseServerManager;
  let runtimeUpdater;
  let installedRuntimeDirectory = "";
  let activeAgentVersion = app.getVersion();
  let appReplacementWatcher;
  let appReplacementRestarting = false;
  const latestReleaseUrl = "https://github.com/Amangupta20000/media-toolbox/releases/latest";
  const websiteHomeUrl = "https://native-media-agent.vercel.app/";
  const installerPlatform = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform];
  const installerDownloadUrl = installerPlatform ? `${websiteHomeUrl}downloads/${installerPlatform}` : latestReleaseUrl;
  const updateState = {
    kind: "electron",
    platform: process.platform,
    status: "unavailable",
    currentVersion: app.getVersion(),
    checkedAt: null,
    version: null,
    updateType: null,
    releaseDate: null,
    releaseNotes: null,
    releaseList: [],
    mandatoryUpdate: null,
    progress: 0,
    error: "Updates are available after installing a packaged agent release.",
  };

  function hasDeveloperIdSignature() {
    if (process.platform !== "darwin") return true;
    try {
      const result = spawnSync("/usr/bin/codesign", ["-dvvv", process.execPath], { encoding: "utf8" });
      const output = `${result.stdout || ""}\n${result.stderr || ""}`;
      return result.status === 0 && /Authority=Developer ID Application:/.test(output) && !/Signature=adhoc/.test(output);
    } catch {
      return false;
    }
  }

  function updateUnavailableMessage() {
    if (!BUILD_CONFIG.updatesEnabled) return "Updates are disabled for development builds.";
    if (process.platform === "darwin" && app.isPackaged && !hasDeveloperIdSignature()) {
      return "Automatic macOS updates are unavailable for this unsigned build. Download the latest Mac release manually from GitHub Releases.";
    }
    return "Updates are checked by packaged agent releases.";
  }

  function fullInstallerMessage(version = "") {
    return `This release${version ? ` (v${version})` : ""} requires a full agent installer update. Download and install the latest release from GitHub Releases.`;
  }

  function withDesktopMetadata(value = {}) {
    return { ...value, appVersion: activeAgentVersion };
  }

  function executableIdentity(filename) {
    try {
      const stat = fs.statSync(filename);
      return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
    } catch {
      return "";
    }
  }

  function watchForInstalledBundleReplacement() {
    if (process.platform !== "darwin" || !app.isPackaged) return;
    const originalIdentity = executableIdentity(process.execPath);
    if (!originalIdentity) return;

    appReplacementWatcher = setInterval(() => {
      if (appReplacementRestarting) return;
      const currentIdentity = executableIdentity(process.execPath);
      if (!currentIdentity || currentIdentity === originalIdentity) return;

      // Finder can replace the .app bundle while the menu-bar agent is still
      // running. Relaunch through the replaced executable so opening the app
      // after an upgrade cannot keep showing the old in-memory process.
      appReplacementRestarting = true;
      clearInterval(appReplacementWatcher);
      appReplacementWatcher = null;
      console.log("The installed app bundle changed; restarting NativeMedia Agent.");
      app.relaunch({ execPath: process.execPath, args: process.argv.slice(1) });
      app.quit();
    }, 1000);
    appReplacementWatcher.unref?.();
  }

  function isUnsignedMacPackage() {
    return process.platform === "darwin" && app.isPackaged && !hasDeveloperIdSignature();
  }

  function publishUpdateState(nextState = {}) {
    Object.assign(updateState, nextState, { currentVersion: app.getVersion() });
    if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.webContents.send("agent:update-state", { ...updateState });
    return { ...updateState };
  }

  async function refreshReleaseList() {
    if (!runtimeUpdater?.listAvailableUpdates) return updateState.releaseList || [];
    try {
      const releaseList = await runtimeUpdater.listAvailableUpdates({ currentVersion: activeAgentVersion });
      publishUpdateState({ releaseList });
      return releaseList;
    } catch (error) {
      // The primary update check remains useful if the optional GitHub release
      // history endpoint is rate-limited or temporarily unavailable.
      console.warn("The agent release history could not be loaded:", error?.message || error);
      return updateState.releaseList || [];
    }
  }

  async function calculateMandatoryUpdateState(nextState = updateState) {
    if (typeof agent?.observeMandatoryUpdate !== "function") return updateState.mandatoryUpdate || null;
    try {
      const management = await agent.getManagementState?.();
      const authorization = management?.authorization || {};
      const releaseList = Array.isArray(nextState.releaseList) ? nextState.releaseList : updateState.releaseList || [];
      const available = ["available", "full-required", "downloaded"].includes(nextState.status) || releaseList.length > 0;
      // The verified manifest can still report the installed/current runtime
      // while the release history already contains a newer full installer.
      // Prefer the newest future release so the persisted deadline points at
      // the update the user actually needs to install.
      const targetVersion = releaseList[0]?.version || nextState.version || "";
      const licenseRemainingMs = authorization.activationId
        ? Number(authorization.activationOriginalRemainingMs || authorization.activationEffectiveRemainingMs || authorization.remainingMs || 0)
        : 0;
      return agent.observeMandatoryUpdate({
        available,
        targetVersion,
        licenseRemainingMs,
        currentVersion: activeAgentVersion,
      });
    } catch (error) {
      console.warn("The mandatory-update deadline could not be refreshed:", error?.message || error);
      return updateState.mandatoryUpdate || null;
    }
  }

  async function publishMandatoryUpdateState(nextState = updateState) {
    const mandatoryUpdate = await calculateMandatoryUpdateState(nextState);
    return publishUpdateState({ mandatoryUpdate });
  }

  function canUseAutoUpdater() {
    return BUILD_CONFIG.updatesEnabled && app.isPackaged && !process.defaultApp && hasDeveloperIdSignature();
  }

  function setupAutoUpdater() {
    if (!canUseAutoUpdater()) {
      if (isUnsignedMacPackage()) return;
      publishUpdateState({ kind: "electron", status: "unavailable", error: updateUnavailableMessage() });
      return;
    }
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on("checking-for-update", () => publishUpdateState({ kind: "electron", status: "checking", error: "", checkedAt: new Date().toISOString() }));
    autoUpdater.on("update-available", (info) => publishUpdateState({ kind: "electron", status: "available", version: info.version, releaseDate: info.releaseDate || null, releaseNotes: info.releaseNotes || null, progress: 0, error: "", checkedAt: new Date().toISOString() }));
    autoUpdater.on("update-not-available", (info) => publishUpdateState({ kind: "electron", status: "up-to-date", version: info.version || app.getVersion(), releaseDate: info.releaseDate || null, releaseNotes: info.releaseNotes || null, progress: 0, error: "", checkedAt: new Date().toISOString() }));
    autoUpdater.on("download-progress", (progress) => publishUpdateState({ kind: "electron", status: "downloading", progress: Math.max(0, Math.min(100, Math.round(progress.percent || 0))), error: "" }));
    autoUpdater.on("update-downloaded", (info) => publishUpdateState({ kind: "electron", status: "downloaded", version: info.version, releaseDate: info.releaseDate || null, releaseNotes: info.releaseNotes || null, progress: 100, error: "" }));
    autoUpdater.on("error", (error) => publishUpdateState({ kind: "electron", status: "error", error: error instanceof Error ? error.message : String(error || "The update check failed."), checkedAt: new Date().toISOString() }));
  }

  async function checkForRuntimeUpdates() {
    if (!runtimeUpdater) {
      const nextState = { kind: "runtime", status: "unavailable", error: "Verified runtime updates are not configured in this agent build.", checkedAt: new Date().toISOString() };
      return publishUpdateState({ ...nextState, mandatoryUpdate: await calculateMandatoryUpdateState(nextState) });
    }
    const nextState = await runtimeUpdater.check();
    const releaseList = await refreshReleaseList();
    const latestListedRelease = releaseList[0];
    const fullBoundaryRequiresInstaller = latestListedRelease?.updateType === "full"
      && latestListedRelease.version === nextState.version
      && ["available", "downloaded"].includes(nextState.status);
    if (fullBoundaryRequiresInstaller) {
      const finalState = {
        kind: "electron",
        status: "full-required",
        updateType: "full",
        version: nextState.version,
        runtimeVersion: nextState.runtimeVersion || null,
        releaseList,
        error: fullInstallerMessage(nextState.version),
        progress: 0,
        checkedAt: new Date().toISOString(),
      };
      return publishUpdateState({ ...finalState, mandatoryUpdate: await calculateMandatoryUpdateState(finalState) });
    }
    if (nextState.status === "full-required") {
      const finalState = {
        kind: "electron",
        status: "full-required",
        updateType: "full",
        version: nextState.version || null,
        runtimeVersion: nextState.runtimeVersion || null,
        releaseList,
        error: nextState.error || fullInstallerMessage(nextState.version),
        checkedAt: new Date().toISOString(),
      };
      return publishUpdateState({ ...finalState, mandatoryUpdate: await calculateMandatoryUpdateState(finalState) });
    }
    if (nextState.status === "unavailable" || (nextState.status === "error" && /HTTP 404/i.test(nextState.error || ""))) {
      const finalState = { kind: "electron", status: "manual", releaseList, error: updateUnavailableMessage(), checkedAt: new Date().toISOString() };
      return publishUpdateState({ ...finalState, mandatoryUpdate: await calculateMandatoryUpdateState(finalState) });
    }
    const finalState = { ...nextState, releaseList };
    return publishUpdateState({ ...finalState, mandatoryUpdate: await calculateMandatoryUpdateState(finalState) });
  }

  async function checkForUpdates() {
    if (!BUILD_CONFIG.updatesEnabled) return publishUpdateState({ kind: "electron", status: "unavailable", error: updateUnavailableMessage(), checkedAt: new Date().toISOString() });
    if (!canUseAutoUpdater()) return isUnsignedMacPackage() ? checkForRuntimeUpdates() : publishUpdateState({ kind: "electron", status: "unavailable", error: updateUnavailableMessage(), checkedAt: new Date().toISOString() });
    try {
      await autoUpdater.checkForUpdates();
      await refreshReleaseList();
      return publishMandatoryUpdateState();
    } catch (error) {
      return publishUpdateState({ status: "error", error: error instanceof Error ? error.message : "The update check failed.", checkedAt: new Date().toISOString() });
    }
  }

  async function downloadUpdate() {
    if (updateState.kind === "runtime") {
      if (!runtimeUpdater) throw new Error("Verified runtime updates are not configured in this agent build.");
      return runtimeUpdater.download();
    }
    if (!canUseAutoUpdater()) throw new Error(updateUnavailableMessage());
    if (updateState.status !== "available" && updateState.status !== "error") throw new Error("There is no update ready to download.");
    await autoUpdater.downloadUpdate();
    return { ...updateState };
  }

  function installUpdate() {
    if (updateState.kind === "runtime") {
      if (!runtimeUpdater) throw new Error("Verified runtime updates are not configured in this agent build.");
      if (updateState.status !== "downloaded") throw new Error("Download the verified runtime update before installing it.");
      const result = runtimeUpdater.install();
      Promise.resolve(result).then(() => setTimeout(() => { app.relaunch(); app.quit(); }, 100)).catch((error) => {
        publishUpdateState({ kind: "runtime", status: "error", error: error instanceof Error ? error.message : String(error), checkedAt: new Date().toISOString() });
      });
      return result;
    }
    if (!canUseAutoUpdater()) throw new Error(updateUnavailableMessage());
    if (updateState.status !== "downloaded") throw new Error("Download the update before installing it.");
    autoUpdater.quitAndInstall(false, true);
    return { ...updateState };
  }

  function openDashboard() {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.show();
      dashboardWindow.focus();
      return dashboardWindow;
    }
    const runtimeAgentDirectory = installedRuntimeDirectory ? path.join(installedRuntimeDirectory, "agent") : "";
    const dashboardDirectory = runtimeAgentDirectory && fs.existsSync(path.join(runtimeAgentDirectory, "dashboard.html"))
      ? runtimeAgentDirectory
      : __dirname;
    dashboardWindow = new BrowserWindow({
      width: 1040,
      height: 800,
      minWidth: 820,
      minHeight: 620,
      movable: true,
      resizable: true,
      fullscreenable: true,
      titleBarStyle: "default",
      autoHideMenuBar: false,
      skipTaskbar: false,
      show: false,
      title: PRODUCT_NAME,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: path.join(dashboardDirectory, "preload.cjs"),
      },
    });
    dashboardWindow.on("closed", () => {
      pageAutomationRunner?.cancel();
      dashboardWindow = null;
    });
    dashboardWindow.loadFile(path.join(dashboardDirectory, "dashboard.html"));
    dashboardWindow.once("ready-to-show", () => {
      dashboardWindow?.show();
      dashboardWindow?.focus();
      if (process.platform === "darwin") app.focus({ steal: true });
    });
    return dashboardWindow;
  }

  function setupApplicationMenu() {
    const appSubmenu = process.platform === "darwin"
      ? [
        { role: "about" },
        { type: "separator" },
        { role: "services", submenu: [] },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ]
      : [{ label: "Quit", role: "quit" }];
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.name, submenu: appSubmenu },
      {
        label: "File",
        submenu: [
          { label: "Show Dashboard", click: openDashboard },
          { label: "Show Pairing Code", click: showPairingCode },
          { type: "separator" },
          { role: "close" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
      {
        label: "Help",
        submenu: [
          { label: "Open Website Setup", click: () => shell.openExternal(process.env.AGENT_SETUP_URL) },
          { label: "Open GitHub Releases", click: () => shell.openExternal(latestReleaseUrl) },
        ],
      },
    ]));
  }

  function registerDashboardIpc() {
    const androidDeviceManager = new AndroidDeviceManager({ homeDir: app.getPath("home") });
    // Keep the hidden automation browser on the same loopback transport as
    // the agent server. Dev builds always use HTTP, including macOS; the
    // released macOS build uses its trusted HTTPS loopback endpoint.
    const automationAgentProtocol = BUILD_CONFIG.mode === "dev" ? "http" : process.platform === "darwin" ? "https" : "http";
    pageAutomationRunner = new PageAutomationRunner({
      BrowserWindow,
      preloadPath: path.join(__dirname, "page-automation-preload.cjs"),
      userDataPath: app.getPath("userData"),
      dialog,
      getAgentState: () => agent?.getManagementState?.(),
      stopAgent: () => agent?.stopAgentServer?.(),
      startAgent: () => agent?.startAgentServer?.(),
      loginAgentAdmin: (username, password) => agent?.loginAdmin?.(username, password),
      logoutAgentAdmin: () => agent?.logoutAdmin?.(),
      loginAgentActivation: () => agent?.loginActivation?.(),
      activateAgentLicense: (code) => agent?.activateLicense?.(code),
      automateVideoCapture: (sessionId) => videoCaptureHost?.automate?.(sessionId),
      agentBaseUrl: `${automationAgentProtocol}://127.0.0.1:${BUILD_CONFIG.agentPort}`,
      androidDeviceManager,
    });
    releaseBuilder = new ReleaseBuilder({
      userDataPath: app.getPath("userData"),
      onProgress: (value) => {
        if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.webContents.send("agent:release-builder-progress", value);
      },
    });

    async function requireAdminAutomation() {
      const state = await agent?.getManagementState?.();
      if (state?.authorization?.mode !== "admin") throw new Error("Admin access is required for page automation.");
      return state;
    }

    async function requireAdminReleaseBuilder() {
      const state = await agent?.getManagementState?.();
      if (state?.authorization?.mode !== "admin") throw new Error("Admin access is required for the release builder.");
      return state;
    }

    async function ensureOwnerLicenseServer() {
      if (!licenseServerManager?.getState || !licenseServerManager?.start) return;
      try {
        const state = await licenseServerManager.getState();
        // Runtime updates restart the Electron process before the owner
        // licensing child has necessarily finished auto-starting. Ensure the
        // owner service is ready before any dashboard request uses its local
        // or Funnel endpoint. Client installations have ownerConfigured=false
        // and are left untouched.
        if (state.ownerConfigured && !state.healthy) await licenseServerManager.start();
      } catch (error) {
        // The online request below still provides the useful endpoint error
        // when the SSD is disconnected or the owner service cannot start.
        console.warn("Owner licensing server is not ready:", error?.message || error);
      }
    }

    ipcMain.handle("agent:get-state", async () => {
      const state = await agent?.getManagementState?.() || {};
      // Local Admin authorization is persistent. Include the separately
      // persisted licensing-server session as well so a runtime update/restart
      // can restore the owner dashboard without forcing a second login.
      if (state.authorization?.mode === "admin" && agent?.hasOnlineLicenseServerConfigured?.()) {
        state.licenseAdmin = agent.getLicenseAdminState?.() || { authenticated: false };
      }
      return withDesktopMetadata(state);
    });
    ipcMain.handle("agent:get-update-state", () => ({ ...updateState }));
    ipcMain.handle("agent:check-for-updates", () => checkForUpdates());
    ipcMain.handle("agent:download-update", () => downloadUpdate());
    ipcMain.handle("agent:install-update", () => installUpdate());
    ipcMain.handle("agent:open-release-page", async () => {
      await shell.openExternal(latestReleaseUrl);
      return { ok: true, url: latestReleaseUrl };
    });
    ipcMain.handle("agent:download-full-installer", async () => {
      await shell.openExternal(installerDownloadUrl);
      return { ok: true, url: installerDownloadUrl };
    });
    ipcMain.handle("agent:open-release-version", async (_event, versionOrTag) => {
      const requested = String(versionOrTag || "").trim().replace(/^v/i, "");
      const release = (updateState.releaseList || []).find((item) => item.version === requested || item.tag === versionOrTag);
      const url = release?.installerUrl || release?.url;
      if (!url || !/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/(?:tag|download)\//.test(url)) {
        throw new Error("That agent release is no longer available in the update list. Check for updates again.");
      }
      await shell.openExternal(url);
      return { ok: true, url, version: release.version };
    });
    ipcMain.handle("agent:open-website-home", async () => {
      await shell.openExternal(websiteHomeUrl);
      return { ok: true, url: websiteHomeUrl };
    });
    ipcMain.handle("agent:open-macos-security-settings", async () => {
      if (process.platform !== "darwin") throw new Error("macOS Privacy & Security is only available on macOS.");
      const settingsUrl = "x-apple.systempreferences:com.apple.preference.security?General";
      await shell.openExternal(settingsUrl);
      return { ok: true, url: settingsUrl };
    });
    ipcMain.handle("agent:run-diagnostics", () => agent?.runDiagnostics?.() || Promise.reject(new Error("The agent diagnostics are not ready.")));
    ipcMain.handle("agent:open-results-folder", async () => {
      const directory = path.join(app.getPath("userData"), "data", "Results");
      await fs.promises.mkdir(directory, { recursive: true });
      const error = await shell.openPath(directory);
      if (error) throw new Error(error);
      return { ok: true, path: directory };
    });
    ipcMain.handle("agent:start-page-automation", async (_event, config = {}) => {
      await requireAdminAutomation();
      return pageAutomationRunner.run(config, (value) => {
        if (dashboardWindow && !dashboardWindow.isDestroyed()) dashboardWindow.webContents.send("agent:page-automation-progress", value);
      });
    });
    ipcMain.handle("agent:cancel-page-automation", async () => {
      // Cancellation is cleanup for an already-authorized run. Allow it to
      // finish even if Admin authorization disappeared while the run was in
      // progress, while still protecting idle cancellation requests.
      if (!pageAutomationRunner.active) await requireAdminAutomation();
      return pageAutomationRunner.cancel();
    });
    ipcMain.handle("agent:skip-page-automation-flow", async (_event, targetId = "", flowId = "") => {
      await requireAdminAutomation();
      return pageAutomationRunner.skipFlow(targetId, flowId);
    });
    ipcMain.handle("agent:get-page-flow-catalog", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.getPageFlowCatalog();
    });
    ipcMain.handle("agent:connect-android-device", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.connectAndroidDevice();
    });
    ipcMain.handle("agent:get-android-device-state", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.getAndroidDeviceState();
    });
    ipcMain.handle("agent:refresh-android-device-state", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.refreshAndroidDeviceState();
    });
    ipcMain.handle("agent:choose-page-automation-folder", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.chooseFolder();
    });
    ipcMain.handle("agent:get-page-automation-state", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.getStoredState();
    });
    ipcMain.handle("agent:get-page-automation-reports", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.getReports();
    });
    ipcMain.handle("agent:get-page-automation-comparison", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.getComparison();
    });
    ipcMain.handle("agent:get-page-automation-issues", async () => {
      await requireAdminAutomation();
      return pageAutomationRunner.getIssues();
    });
    ipcMain.handle("agent:delete-page-automation-issues", async (_event, issueIds = []) => {
      await requireAdminAutomation();
      return pageAutomationRunner.deleteIssues(issueIds);
    });
    ipcMain.handle("agent:save-page-automation-report", async (_event, report, destination = "") => {
      await requireAdminAutomation();
      return pageAutomationRunner.savePageAutomationReport(report, destination);
    });
    ipcMain.handle("agent:get-release-builder-state", async () => {
      await requireAdminReleaseBuilder();
      return releaseBuilder.getState();
    });
    ipcMain.handle("agent:choose-release-builder-project", async () => {
      await requireAdminReleaseBuilder();
      const current = releaseBuilder.getState();
      const result = await dialog.showOpenDialog(dashboardWindow, {
        title: "Choose the MediaToolbox source project",
        defaultPath: current.projectDirectory || app.getPath("home"),
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) return current;
      return releaseBuilder.setProjectDirectory(result.filePaths[0]);
    });
    ipcMain.handle("agent:start-release-builder", async (_event, tag, projectDirectory = "", upload = true, updateType = "full") => {
      await requireAdminReleaseBuilder();
      let selectedProjectDirectory = String(projectDirectory || releaseBuilder.getState().projectDirectory || "").trim();
      if (!selectedProjectDirectory) {
        const result = await dialog.showOpenDialog(dashboardWindow, {
          title: "Choose the MediaToolbox source project",
          defaultPath: app.getPath("home"),
          properties: ["openDirectory"],
        });
        if (result.canceled || !result.filePaths[0]) throw new Error("Choose the MediaToolbox source project folder to continue.");
        selectedProjectDirectory = result.filePaths[0];
      }
      return releaseBuilder.start({ tag, projectDirectory: selectedProjectDirectory, upload: upload !== false, updateType });
    });
    ipcMain.handle("agent:cancel-release-builder", async () => {
      await requireAdminReleaseBuilder();
      return releaseBuilder.cancel();
    });
    ipcMain.handle("agent:open-release-builder-output", async () => {
      await requireAdminReleaseBuilder();
      const outputDirectory = releaseBuilder.getState().outputDirectory;
      if (!outputDirectory) throw new Error("No release output folder is available yet.");
      const error = await shell.openPath(outputDirectory);
      if (error) throw new Error(error);
      return { ok: true, path: outputDirectory };
    });
    ipcMain.handle("agent:get-license-server-state", () => licenseServerManager?.getState?.() || { available: false, healthy: false, running: false, error: "The licensing server manager is not ready." });
    ipcMain.handle("agent:start-license-server", () => licenseServerManager?.start?.() || Promise.reject(new Error("The licensing server manager is not ready.")));
    ipcMain.handle("agent:repair-license-proxy", () => licenseServerManager?.repairPublicConnection?.() || Promise.reject(new Error("The licensing server manager is not ready.")));
    ipcMain.handle("agent:stop-license-server", () => licenseServerManager?.stop?.() || Promise.reject(new Error("The licensing server manager is not ready.")));
    ipcMain.handle("agent:recover-license-database", () => licenseServerManager?.recoverLicenseDatabase?.() || Promise.reject(new Error("The licensing server manager is not ready.")));
    ipcMain.handle("agent:login", async (_event, username, password) => {
      const value = agent.loginAdmin(String(username || ""), String(password || ""));
      let licenseAdmin = agent.getLicenseAdminState();
      let licenseRequests = [];
      let licenseAudit = [];
      let licenseAuditStoragePath = "";
      let licenseAdminError = "";
      if (agent.hasOnlineLicenseServerConfigured()) {
        try {
          await ensureOwnerLicenseServer();
          licenseAdmin = await agent.loginLicenseAdmin(String(username || ""), String(password || ""));
          licenseRequests = (await agent.getLicenseAdminRequests()).items || [];
          const audit = await agent.getLicenseAdminAudit();
          licenseAudit = audit.items || [];
          licenseAuditStoragePath = audit.storagePath || "";
        } catch (error) {
          licenseAdminError = error instanceof Error ? error.message : "The licensing requests could not be loaded.";
        }
      }
      const state = await agent.getManagementState();
      return withDesktopMetadata({ ...state, authorization: value, licenseAdmin, licenseRequests, licenseAudit, licenseAuditStoragePath, licenseAdminError });
    });
    ipcMain.handle("agent:accept-legal", () => {
      const value = agent.acceptLegal();
      return agent.getManagementState().then((state) => withDesktopMetadata({ ...state, authorization: value }));
    });
    ipcMain.handle("agent:start-trial", () => {
      const value = agent.startTrial();
      return agent.getManagementState().then((state) => withDesktopMetadata({ ...state, authorization: value }));
    });
    ipcMain.handle("agent:login-activation", () => {
      const value = agent.loginActivation();
      return agent.getManagementState().then((state) => withDesktopMetadata({ ...state, authorization: value }));
    });
    ipcMain.handle("agent:get-license-request-config", () => agent.getLicenseRequestConfig());
    ipcMain.handle("agent:request-activation-code", (_event, origin, durationMs) => agent.requestActivationCode(String(origin || ""), `Local agent dashboard · ${process.platform}`, Number(durationMs)));
    ipcMain.handle("agent:get-activation-request-status", (_event, requestId, requestToken) => agent.getActivationRequestStatus(String(requestId || ""), String(requestToken || "")));
    ipcMain.handle("agent:copy-text", (_event, value) => {
      clipboard.writeText(String(value || ""));
      return { ok: true };
    });
    ipcMain.handle("agent:logout", async () => {
      pageAutomationRunner?.cancel();
      await pageAutomationRunner?.disconnectAndroidDevice?.();
      await agent.logoutLicenseAdmin();
      agent.logoutAdmin();
      return withDesktopMetadata(agent.getManagementState());
    });
    ipcMain.handle("agent:logout-activation", () => {
      const value = agent.logoutActivation();
      return agent.getManagementState().then((state) => withDesktopMetadata({ ...state, authorization: value }));
    });
    ipcMain.handle("agent:activate", async (_event, code) => {
      const value = await agent.activateLicense(String(code || ""));
      return agent.getManagementState().then((state) => withDesktopMetadata({ ...state, authorization: value }));
    });
    ipcMain.handle("agent:end-session", (_event, sessionId) => {
      const value = agent.endSession(String(sessionId || ""));
      return agent.getManagementState().then((state) => withDesktopMetadata({ ...state, sessionAction: value }));
    });
    ipcMain.handle("agent:end-all-sessions", () => {
      const value = agent.revokeAllSessions();
      return agent.getManagementState().then((state) => withDesktopMetadata({ ...state, revokedCount: value }));
    });
    ipcMain.handle("agent:get-license-requests", async () => { await ensureOwnerLicenseServer(); return agent.getLicenseAdminRequests(); });
    ipcMain.handle("agent:get-license-audit", async () => { await ensureOwnerLicenseServer(); return agent.getLicenseAdminAudit(); });
    ipcMain.handle("agent:approve-license-request", async (_event, requestId) => { await ensureOwnerLicenseServer(); return agent.approveLicenseRequest(String(requestId || "")); });
    ipcMain.handle("agent:decline-license-request", async (_event, requestId, reason) => { await ensureOwnerLicenseServer(); return agent.declineLicenseRequest(String(requestId || ""), String(reason || "Declined by owner")); });
  }

  function trustLocalCertificate(certPath) {
    try {
      if (process.platform === "darwin") {
        const keychain = path.join(app.getPath("home"), "Library", "Keychains", "login.keychain-db");
        execFileSync("/usr/bin/security", ["add-trusted-cert", "-r", "trustRoot", "-p", "ssl", "-k", keychain, certPath], { stdio: "ignore", timeout: 5000 });
      } else if (process.platform === "win32") {
        execFileSync("certutil", ["-user", "-addstore", "-f", "Root", certPath], { stdio: "ignore", timeout: 5000 });
      }
    } catch (error) {
      console.warn("The local HTTPS certificate could not be added to the user trust store:", error.message);
    }
  }

  async function checkPublicLicenseServer(url) {
    return (await checkPublicLicenseServerStatus(url)).healthy;
  }

  async function checkPublicLicenseServerStatus(url) {
    if (typeof net?.fetch !== "function") return { reachable: false, healthy: false, statusCode: 0, database: null, error: "The public licensing endpoint could not be checked." };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await net.fetch(url, { cache: "no-store", signal: controller.signal });
      const buffer = await response.arrayBuffer?.();
      let body = {};
      try { body = JSON.parse(new TextDecoder().decode(buffer || new ArrayBuffer(0))); } catch { /* a non-JSON response is still a response */ }
      return {
        reachable: true,
        healthy: response.status === 200 && body.ok !== false,
        statusCode: response.status,
        database: body.database && typeof body.database === "object" ? body.database : null,
        error: typeof body.error === "string" ? body.error : "",
      };
    } catch {
      return { reachable: false, healthy: false, statusCode: 0, database: null, error: "The public licensing endpoint could not be reached." };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function checkPublicLicenseProxy(url) {
    return checkPublicLicenseServer(url);
  }

  function configureTailscaleFunnel({ host = "127.0.0.1", port = 4900 } = {}) {
    if (process.platform !== "darwin") return Promise.resolve();
    const executable = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    return new Promise((resolve, reject) => {
      execFile(executable, ["funnel", "--bg", "--https=443", `http://${host}:${port}`], { timeout: 10_000 }, (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(String(stderr || error.message || "Tailscale Funnel could not be configured.").trim()));
          return;
        }
        resolve();
      });
    });
  }

  function showPairingCode() {
    const pairingState = agent?.getAgentState() || {};
    const initialPairingCode = pairingState.pairingCode;
    const initialSessionCount = pairingState.sessionCount || 0;
    const code = initialPairingCode || "Start the agent first.";
    if (pairingWindow && !pairingWindow.isDestroyed()) {
      pairingWindow.focus();
      return;
    }
    pairingWindow = new BrowserWindow({
      width: 430,
      height: 285,
      minWidth: 430,
      minHeight: 285,
      maxWidth: 430,
      maxHeight: 285,
      resizable: false,
      show: false,
      title: `${PRODUCT_NAME} pairing code`,
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    pairingWindow.on("closed", () => {
      if (pairingWatch) clearInterval(pairingWatch);
      pairingWatch = null;
      pairingWindow = null;
    });
    const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:28px;background:#101513;color:#f4efe4;font:15px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:center}h1{margin:0 0 10px;font-size:21px}p{margin:0;color:#bbb8ad;line-height:1.45}code{display:block;margin:22px 0;padding:13px 10px;background:#1d211e;border:1px solid #6e6045;border-radius:10px;color:#efff59;font:700 34px ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.18em}small{color:#bbb8ad;display:block;line-height:1.4}</style></head><body><h1>Pair this browser</h1><p>Enter this code on the ${PRODUCT_NAME} website.</p><code>${code}</code><small>${PRODUCT_TAGLINE}<br>This temporary window closes after the browser connects.</small></body></html>`;
    pairingWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    pairingWindow.once("ready-to-show", () => {
      pairingWindow.show();
      pairingWatch = setInterval(() => {
        if (!pairingWindow || pairingWindow.isDestroyed()) return;
        const nextState = agent?.getAgentState() || {};
        if (
          nextState.pairingCode !== initialPairingCode ||
          (nextState.sessionCount || 0) > initialSessionCount
        ) {
          pairingWindow.close();
        }
      }, 500);
      pairingWatch.unref?.();
    });
  }

  async function start() {
    loadLocalEnvironment();
    app.setName?.(PRODUCT_NAME);
    process.env.AGENT_BUILD_MODE = BUILD_CONFIG.mode;
    // The development web/worker processes run under Node, while this
    // desktop process runs under Electron. Keep their better-sqlite3 builds
    // separate so starting the dev app cannot overwrite the Node ABI (or
    // make the Electron dashboard load the Node build).
    if (process.defaultApp) {
      const developmentSqliteModule = path.join(__dirname, "node_modules", "better-sqlite3");
      if (fs.existsSync(developmentSqliteModule)) process.env.AGENT_NATIVE_SQLITE_MODULE = developmentSqliteModule;
    }
    process.env.AGENT_APP_NAME = process.env.AGENT_APP_NAME || BUILD_CONFIG.appName;
    process.env.AGENT_PORT = process.env.AGENT_PORT || String(BUILD_CONFIG.agentPort);
    process.env.AGENT_NATIVE_HTTP_PORT = process.env.AGENT_NATIVE_HTTP_PORT || String(BUILD_CONFIG.nativeHttpPort);
    watchForInstalledBundleReplacement();
    // Use Chromium's trusted network stack for all licensing requests in the
    // desktop process. This also keeps an older verified runtime compatible
    // if it does not yet expose the explicit auth fetch adapter below.
    if (typeof net?.fetch === "function") globalThis.fetch = net.fetch.bind(net);
    licenseServerManager = createLicenseServerManager({
      app,
      moduleDirectory: __dirname,
      nodeExecutable: process.defaultApp ? findNode22Executable(app.getPath("home")) : "",
      electronExecutable: process.execPath,
      useElectronRuntime: !process.defaultApp,
      publicHealthCheck: checkPublicLicenseServer,
      publicHealthStatusCheck: checkPublicLicenseServerStatus,
      publicProxyHealthCheck: checkPublicLicenseProxy,
      publicProxyHealthStatusCheck: checkPublicLicenseServerStatus,
      tailscaleFunnelConfigure: configureTailscaleFunnel,
    });
    // Prefer loopback only when this is the owner Mac. A released client agent
    // must not spend its first licensing request trying to contact a server on
    // its own computer; the licensing server normally lives on the owner's
    // machine and is reached through the packaged public HTTPS URL. Developers
    // can still opt in explicitly through AGENT_LICENSE_SERVER_LOCAL_URL.
    if (!developmentInstance && !process.env.AGENT_LICENSE_SERVER_LOCAL_URL && process.platform === "darwin" && fs.existsSync("/Volumes/Sandisk Exf")) {
      process.env.AGENT_LICENSE_SERVER_LOCAL_URL = "http://127.0.0.1:4900";
    }
    process.env.DATA_DIR = path.join(app.getPath("userData"), "data");
    process.env.AGENT_SETUP_URL = process.env.AGENT_SETUP_URL || BUILD_CONFIG.setupUrl;
    // This is a regular desktop application, not a background-only menu-bar
    // helper. Keep it in the Dock and let macOS install its application menu
    // when the dashboard window becomes the active app.
    if (process.platform === "darwin") app.dock?.show();
    const openAtLogin = !process.defaultApp && BUILD_CONFIG.mode === "prod";
    if (!developmentInstance) {
      app.setLoginItemSettings({ openAtLogin, args: openAtLogin ? ["--hidden"] : [] });
      app.setAsDefaultProtocolClient("mediatoolbox");
    }
    // Safari on macOS requires the existing trusted HTTPS loopback endpoint.
    // Windows/Linux browsers can reject the per-install self-signed
    // certificate, so their packaged agents use plain HTTP on loopback, which
    // those browsers treat as a trustworthy local origin.
    const desktopAgentProtocol = developmentInstance ? "http" : process.platform === "darwin" ? "https" : "http";
    if (desktopAgentProtocol === "https") {
      const { ensureAgentCertificate } = await import("./tls.js");
      const certificate = await ensureAgentCertificate(path.join(app.getPath("userData"), "tls"));
      if (!developmentInstance) trustLocalCertificate(certificate.certPath);
      process.env.AGENT_TLS_CERT = certificate.certPath;
      process.env.AGENT_TLS_KEY = certificate.keyPath;
    }
    process.env.AGENT_PROTOCOL = desktopAgentProtocol;
    runtimeUpdater = createRuntimeUpdater({
      userDataPath: app.getPath("userData"),
      moduleDirectory: __dirname,
      latestReleaseUrl,
      getCurrentVersion: () => app.getVersion(),
      onState: (value) => publishUpdateState(value),
    });
    const installedRuntime = await readInstalledRuntime({ userDataPath: app.getPath("userData"), moduleDirectory: __dirname });
    const bundledRuntimeIsCurrentOrNewer = !installedRuntime || compareVersions(app.getVersion(), installedRuntime.manifest.version) >= 0;
    installedRuntimeDirectory = bundledRuntimeIsCurrentOrNewer ? "" : installedRuntime.directory;
    if (installedRuntime && !bundledRuntimeIsCurrentOrNewer) {
      activeAgentVersion = installedRuntime.manifest.version;
      process.env.AGENT_VERSION = installedRuntime.manifest.version;
      agent = await import(`${pathToFileURL(path.join(installedRuntime.directory, "agent", "server.js")).href}?runtime=${encodeURIComponent(installedRuntime.manifest.version)}`);
      console.log(`Using verified local agent runtime ${installedRuntime.manifest.version}`);
    } else {
      activeAgentVersion = app.getVersion();
      if (installedRuntime) console.log(`Using bundled agent runtime ${app.getVersion()} instead of older saved runtime ${installedRuntime.manifest.version}`);
      agent = await import("./server.js");
    }
    if (typeof agent.clearMandatoryUpdateIfSatisfied === "function") {
      agent.clearMandatoryUpdateIfSatisfied(activeAgentVersion);
    }
    if (typeof agent.getMandatoryUpdateState === "function") {
      publishUpdateState({ mandatoryUpdate: agent.getMandatoryUpdateState() });
    }
    if (typeof agent.setVideoCaptureHost === "function") {
      try {
        const sharedSecurityModule = installedRuntimeDirectory
          ? path.join(installedRuntimeDirectory, "lib", "video-url-security.js")
          : path.resolve(__dirname, "..", "lib", "video-url-security.js");
        const { validatePublicHttpUrl, startPublicFetchProxy } = await import(pathToFileURL(sharedSecurityModule).href);
        const { createVideoCaptureHost } = require("./video-capture.cjs");
        videoCaptureHost = createVideoCaptureHost({
          BrowserWindow,
          session,
          createPublicProxy: startPublicFetchProxy,
          validatePublicUrl: async (value) => validatePublicHttpUrl(value),
        });
        agent.setVideoCaptureHost(videoCaptureHost);
      } catch {
        console.warn("Local Agent browser capture is unavailable in this build.");
      }
    }
    if (typeof net?.fetch === "function" && typeof agent.setLicenseServerFetchImplementation === "function") {
      agent.setLicenseServerFetchImplementation((input, options) => net.fetch(input, options));
    }
    await agent.startAgentServer();
    registerDashboardIpc();
    // The owner licensing service follows the agent lifecycle. It starts in
    // the background when the SSD is already mounted and is retried whenever
    // the SSD appears later. A manual Stop action still suppresses retries
    // until the user explicitly starts the service again.
    if (!developmentInstance) {
      licenseServerManager.watchForStorage?.().catch((error) => {
        console.warn("Automatic licensing-server startup is waiting:", error.message);
      });
    }
    setupAutoUpdater();
    setupApplicationMenu();
    const firstUpdateCheck = setTimeout(() => checkForUpdates().catch(() => undefined), 8000);
    firstUpdateCheck.unref?.();
    const scheduledUpdateCheck = setInterval(() => checkForUpdates().catch(() => undefined), 6 * 60 * 60 * 1000);
    scheduledUpdateCheck.unref?.();
    tray = new Tray(require("electron").nativeImage.createEmpty());
    tray.setToolTip(`${PRODUCT_NAME} local agent`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Show pairing code", click: showPairingCode },
      { label: "Open agent dashboard & sessions", click: openDashboard },
      { label: "Open website setup", click: () => shell.openExternal(process.env.AGENT_SETUP_URL) },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]));
    if (!process.argv.includes("--hidden")) openDashboard();
  }

  function loadLocalEnvironment() {
    const filename = path.join(__dirname, "..", ".env.local");
    if (!fs.existsSync(filename)) return;
    for (const line of fs.readFileSync(filename, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || process.env[match[1]] !== undefined) continue;
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  }

  app.on("window-all-closed", (event) => event.preventDefault());
  app.on("second-instance", (_event, commandLine) => {
    if (commandLine.some((value) => String(value).includes("dashboard"))) openDashboard();
    else tray?.displayBalloon?.({ title: PRODUCT_NAME, content: "The local agent is already running." });
  });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (String(url || "").includes("dashboard")) openDashboard();
    else showPairingCode();
  });
  app.whenReady().then(start).catch((error) => { dialog.showErrorBox(`${PRODUCT_NAME} could not start`, error.message); app.quit(); });
  app.on("before-quit", async (event) => {
    if (appReplacementWatcher) {
      clearInterval(appReplacementWatcher);
      appReplacementWatcher = null;
    }
    if (!agent?.stopAgentServer && !licenseServerManager?.stop) return;
    event.preventDefault();
    licenseServerManager?.stopWatching?.();
    await agent?.stopAgentServer?.();
    await licenseServerManager?.stop?.();
    app.exit(0);
  });
}
