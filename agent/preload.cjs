const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mediaToolboxAgent", {
  getState: () => ipcRenderer.invoke("agent:get-state"),
  getUpdateState: () => ipcRenderer.invoke("agent:get-update-state"),
  checkForUpdates: () => ipcRenderer.invoke("agent:check-for-updates"),
  downloadUpdate: () => ipcRenderer.invoke("agent:download-update"),
  installUpdate: () => ipcRenderer.invoke("agent:install-update"),
  openReleasePage: () => ipcRenderer.invoke("agent:open-release-page"),
  downloadFullInstaller: () => ipcRenderer.invoke("agent:download-full-installer"),
  openReleaseVersion: (versionOrTag) => ipcRenderer.invoke("agent:open-release-version", versionOrTag),
  openWebsiteHome: () => ipcRenderer.invoke("agent:open-website-home"),
  openMacosSecuritySettings: () => ipcRenderer.invoke("agent:open-macos-security-settings"),
  onUpdateState: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("agent:update-state", (_event, value) => callback(value));
  },
  runDiagnostics: () => ipcRenderer.invoke("agent:run-diagnostics"),
  openResultsFolder: () => ipcRenderer.invoke("agent:open-results-folder"),
  startPageAutomation: (config) => ipcRenderer.invoke("agent:start-page-automation", config),
  cancelPageAutomation: () => ipcRenderer.invoke("agent:cancel-page-automation"),
  skipPageAutomationFlow: (targetId, flowId) => ipcRenderer.invoke("agent:skip-page-automation-flow", targetId, flowId),
  getPageFlowCatalog: () => ipcRenderer.invoke("agent:get-page-flow-catalog"),
  connectAndroidDevice: () => ipcRenderer.invoke("agent:connect-android-device"),
  getAndroidDeviceState: () => ipcRenderer.invoke("agent:get-android-device-state"),
  refreshAndroidDeviceState: () => ipcRenderer.invoke("agent:refresh-android-device-state"),
  choosePageAutomationFolder: () => ipcRenderer.invoke("agent:choose-page-automation-folder"),
  getPageAutomationState: () => ipcRenderer.invoke("agent:get-page-automation-state"),
  getPageAutomationReports: () => ipcRenderer.invoke("agent:get-page-automation-reports"),
  getPageAutomationComparison: () => ipcRenderer.invoke("agent:get-page-automation-comparison"),
  getPageAutomationIssues: () => ipcRenderer.invoke("agent:get-page-automation-issues"),
  deletePageAutomationIssues: (issueIds) => ipcRenderer.invoke("agent:delete-page-automation-issues", issueIds),
  savePageAutomationReport: (report, destination) => ipcRenderer.invoke("agent:save-page-automation-report", report, destination),
  getReleaseBuilderState: () => ipcRenderer.invoke("agent:get-release-builder-state"),
  chooseReleaseBuilderProject: () => ipcRenderer.invoke("agent:choose-release-builder-project"),
  startReleaseBuilder: (tag, projectDirectory, upload, updateType) => ipcRenderer.invoke("agent:start-release-builder", tag, projectDirectory, upload, updateType),
  cancelReleaseBuilder: () => ipcRenderer.invoke("agent:cancel-release-builder"),
  openReleaseBuilderOutput: () => ipcRenderer.invoke("agent:open-release-builder-output"),
  onReleaseBuilderProgress: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("agent:release-builder-progress", (_event, value) => callback(value));
  },
  onPageAutomationProgress: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("agent:page-automation-progress", (_event, value) => callback(value));
  },
  getLicenseServerState: () => ipcRenderer.invoke("agent:get-license-server-state"),
  startLicenseServer: () => ipcRenderer.invoke("agent:start-license-server"),
  repairLicenseProxy: () => ipcRenderer.invoke("agent:repair-license-proxy"),
  stopLicenseServer: () => ipcRenderer.invoke("agent:stop-license-server"),
  recoverLicenseDatabase: () => ipcRenderer.invoke("agent:recover-license-database"),
  login: (username, password) => ipcRenderer.invoke("agent:login", username, password),
  acceptLegal: () => ipcRenderer.invoke("agent:accept-legal"),
  startTrial: () => ipcRenderer.invoke("agent:start-trial"),
  loginActivation: () => ipcRenderer.invoke("agent:login-activation"),
  getLicenseRequestConfig: () => ipcRenderer.invoke("agent:get-license-request-config"),
  requestActivationCode: (origin, durationMs) => ipcRenderer.invoke("agent:request-activation-code", origin, durationMs),
  getActivationRequestStatus: (requestId, requestToken) => ipcRenderer.invoke("agent:get-activation-request-status", requestId, requestToken),
  copyText: (value) => ipcRenderer.invoke("agent:copy-text", String(value || "")),
  logout: () => ipcRenderer.invoke("agent:logout"),
  logoutActivation: () => ipcRenderer.invoke("agent:logout-activation"),
  activate: (code) => ipcRenderer.invoke("agent:activate", code),
  endSession: (sessionId) => ipcRenderer.invoke("agent:end-session", sessionId),
  endAllSessions: () => ipcRenderer.invoke("agent:end-all-sessions"),
  getLicenseRequests: () => ipcRenderer.invoke("agent:get-license-requests"),
  getLicenseAudit: () => ipcRenderer.invoke("agent:get-license-audit"),
  approveLicenseRequest: (requestId) => ipcRenderer.invoke("agent:approve-license-request", requestId),
  declineLicenseRequest: (requestId, reason) => ipcRenderer.invoke("agent:decline-license-request", requestId, reason),
});
