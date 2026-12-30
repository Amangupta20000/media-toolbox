(function () {
  "use strict";
  const api = window.mediaToolboxAgent;
  const el = (id) => document.getElementById(id);
  const brand = document.querySelector(".brand");
  let currentState;
  let licenseRequestConfig = null;
  let licenseRequest = null;
  let licenseRequestPollTimer = null;
  let licenseRequestPollBusy = false;
  let selectedLicenseDurationMs = 600000;
  let licenseServerState = {};
  let licenseServerNotice = "";
  let licenseServerNoticeKind = "";
  let updateDismissTimer = null;
  let lastUpdateState = {};
  let licenseAuditItems = [];
  let licenseAuditStoragePath = "";
  let licenseAuditSearch = "";
  let licenseAuditOsFilter = "all";
  let licenseAuditSort = "newest";
  let automationReport = null;
  let automationIssues = [];
  let automationFolder = "";
  let automationTabActive = false;
  let releaseBuilderTabActive = false;
  let releaseBuilderState = {};
  let releaseBuilderTicker = null;
  let releaseBuilderExpandedStep = "";
  let automationRunning = false;
  let automationView = "run";
  let automationRunView = "health";
  let pageFlowCatalog = [];
  let pageFlowPath = "";
  let pageFlowTarget = "production";
  let pageFlowMode = "browser";
  let androidDeviceState = { connected: false, connecting: false, platform: "android", connectionStage: "idle", message: "No Android Studio device connected." };
  let androidDeviceRefreshTimer = null;
  let androidDeviceRefreshing = false;
  let androidDeviceCheckInFlight = false;
  let selectedPageFlowIds = new Set();
  let pageFlowSelectionInitialized = false;
  let automationFlowStatus = "all";
  let automationFlowTarget = "";
  let automationFlowDisclosureRunId = "";
  const automationFlowOpenDisclosures = new Set();
  const automationFlowStatuses = ["failed", "warning", "passed", "skipped", "running"];
  let automationComparison = null;
  let automationIssueBucket = "all";
  const automationIssueBuckets = ["critical", "error", "warning", "info"];
  const automationSelectedIssueIds = new Set();
  let automationRouteSearch = "";
  let automationRouteSort = "route";
  let automationRouteSortDirection = "asc";
  let automationRouteDetailsExpanded = true;
  let automationWebVitalsProfile = "desktop";
  let automationWebVitalsMetric = "lcpMs";
  const automationWebVitalsSeries = [
    { key: "fcpMs", label: "FCP", color: "mint", max: 4500 },
    { key: "lcpMs", label: "LCP", color: "mint", max: 6000 },
    { key: "tbtMs", label: "TBT", color: "amber", max: 900 },
    { key: "cls", label: "CLS", color: "amber", max: 0.375 },
    { key: "speedIndexMs", label: "Speed Index", color: "coral", max: 8700 },
    { key: "pltMs", label: "PLT", color: "coral", max: 6000 },
  ];
  const automationWebVitalsDefinitions = {
    fcpMs: { label: "First Contentful Paint", thresholds: [1800, 3000] },
    lcpMs: { label: "Largest Contentful Paint", thresholds: [2500, 4000] },
    tbtMs: { label: "Total Blocking Time", thresholds: [200, 600] },
    cls: { label: "Cumulative Layout Shift", thresholds: [0.1, 0.25] },
    speedIndexMs: { label: "Speed Index", thresholds: [3400, 5800] },
    pltMs: { label: "Page Load Time", thresholds: [2500, 4000] },
  };
  const automationRouteSortFields = [
    ["target", "Target"],
    ["method", "Method"],
    ["route", "Route"],
    ["status", "Status"],
    ["http", "HTTP"],
    ["details", "Details"],
  ];

  function showNotice(message) {
    const notice = el("notice");
    notice.textContent = message || "";
    notice.classList.toggle("hidden", !message);
  }

  async function copyJsonPayload(payload, successMessage, failureMessage) {
    try {
      const value = JSON.stringify(payload, null, 2);
      if (api.copyText) await api.copyText(value);
      else await navigator.clipboard.writeText(value);
      showNotice(successMessage);
    } catch (error) {
      showNotice(error.message || failureMessage);
    }
  }

  function setPrimaryTab(tab) {
    automationTabActive = tab === "automation";
    releaseBuilderTabActive = tab === "release-builder";
    const dashboardTab = el("dashboard-tab");
    const automationTab = el("automation-tab");
    const releaseBuilderTab = el("release-builder-tab");
    const dashboardContent = el("dashboard-content");
    const automationPanel = el("page-automation-panel");
    const releaseBuilderPanel = el("release-builder-panel");
    if (!dashboardTab || !automationTab || !releaseBuilderTab || !dashboardContent || !automationPanel || !releaseBuilderPanel) return;
    dashboardTab.classList.toggle("active", !automationTabActive);
    automationTab.classList.toggle("active", automationTabActive);
    releaseBuilderTab.classList.toggle("active", releaseBuilderTabActive);
    dashboardTab.setAttribute("aria-selected", String(!automationTabActive));
    automationTab.setAttribute("aria-selected", String(automationTabActive));
    releaseBuilderTab.setAttribute("aria-selected", String(releaseBuilderTabActive));
    dashboardContent.classList.toggle("hidden", automationTabActive || releaseBuilderTabActive);
    automationPanel.classList.toggle("hidden", !automationTabActive);
    releaseBuilderPanel.classList.toggle("hidden", !releaseBuilderTabActive);
  }

  function setAutomationTab(active) {
    setPrimaryTab(active ? "automation" : "dashboard");
  }

  function setReleaseBuilderTab(active) {
    setPrimaryTab(active ? "release-builder" : "dashboard");
  }

  function setAutomationView(view) {
    automationView = view === "comparison" ? "comparison" : "run";
    const runTab = el("automation-run-tab");
    const comparisonTab = el("automation-comparison-tab");
    const runView = el("automation-run-view");
    const comparisonView = el("automation-comparison-view");
    if (!runTab || !comparisonTab || !runView || !comparisonView) return;
    const showingComparison = automationView === "comparison";
    runTab.classList.toggle("active", !showingComparison);
    comparisonTab.classList.toggle("active", showingComparison);
    runTab.setAttribute("aria-selected", String(!showingComparison));
    comparisonTab.setAttribute("aria-selected", String(showingComparison));
    runView.classList.toggle("hidden", showingComparison);
    comparisonView.classList.toggle("hidden", !showingComparison);
    if (showingComparison) refreshAutomationComparison();
  }

  function setAutomationRunView(view) {
    automationRunView = view === "flows" ? "flows" : "health";
    const healthTab = el("automation-health-tab");
    const flowsTab = el("automation-flows-tab");
    const healthView = el("automation-health-view");
    const flowsView = el("automation-flows-view");
    const sharedControls = document.querySelector(".automation-controls");
    if (!healthTab || !flowsTab || !healthView || !flowsView) return;
    const showingFlows = automationRunView === "flows";
    healthTab.classList.toggle("active", !showingFlows);
    flowsTab.classList.toggle("active", showingFlows);
    healthTab.setAttribute("aria-selected", String(!showingFlows));
    flowsTab.setAttribute("aria-selected", String(showingFlows));
    healthView.classList.toggle("hidden", showingFlows);
    flowsView.classList.toggle("hidden", !showingFlows);
    sharedControls?.classList.toggle("hidden", showingFlows);
  }

  function selectedPageFlowPage() {
    return pageFlowCatalog.find((page) => page.path === pageFlowPath) || pageFlowCatalog[0] || null;
  }

  function updatePageFlowSelectAllButton(page = selectedPageFlowPage()) {
    const button = el("select-all-page-flows");
    if (!button) return;
    const flowIds = (page?.flows || []).map((flow) => flow.id);
    const allSelected = flowIds.length > 0 && flowIds.every((flowId) => selectedPageFlowIds.has(flowId));
    button.disabled = flowIds.length === 0;
    button.textContent = allSelected ? "Deselect all flows" : "Select all flows";
    button.setAttribute("aria-pressed", String(allSelected));
    button.setAttribute("aria-label", allSelected ? "Deselect all page flows" : "Select all page flows");
  }

  function updatePageFlowCredentials(page = selectedPageFlowPage()) {
    const field = el("page-flow-video-password-field");
    const input = el("page-flow-video-password");
    if (!field || !input) return;
    const videoTool = page?.path === "/admin/video-url-to-mp4";
    const accessSelected = selectedPageFlowIds.has("video-url-to-mp4-access");
    field.classList.toggle("hidden", !videoTool);
    field.setAttribute("aria-hidden", String(!videoTool));
    input.required = videoTool && accessSelected;
    input.setAttribute("aria-required", String(input.required));
    input.placeholder = videoTool ? (accessSelected ? "Required before running access checks" : "Optional for the selected flows") : "";
    if (!videoTool) input.value = "";
  }

  function renderPageFlowList() {
    const page = selectedPageFlowPage();
    const select = el("page-flow-page");
    const targetSelect = el("page-flow-target");
    const list = el("page-flow-list");
    if (select && page && select.value !== page.path) select.value = page.path;
    if (targetSelect && targetSelect.value !== pageFlowTarget) targetSelect.value = pageFlowTarget;
    if (!list) return;
    if (!page) { list.innerHTML = '<div class="empty">No page flows are available.</div>'; updatePageFlowSelectAllButton(null); updatePageFlowCredentials(null); return; }
    if (!pageFlowSelectionInitialized) {
      page.flows.forEach((flow) => selectedPageFlowIds.add(flow.id));
      pageFlowSelectionInitialized = true;
    }
    updatePageFlowSelectAllButton(page);
    list.innerHTML = page.flows.map((flow) => `<label class="automation-flow-option"><input type="checkbox" data-page-flow-id="${escapeHtml(flow.id)}"${selectedPageFlowIds.has(flow.id) ? " checked" : ""}><span><strong>${escapeHtml(flow.label)}</strong><small>${escapeHtml(flow.description || "")}</small></span></label>`).join("");
    list.querySelectorAll("[data-page-flow-id]").forEach((checkbox) => checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedPageFlowIds.add(checkbox.dataset.pageFlowId);
      else selectedPageFlowIds.delete(checkbox.dataset.pageFlowId);
      updatePageFlowSelectAllButton(page);
      updatePageFlowCredentials(page);
    }));
    const warning = el("page-flow-mode-warning");
    if (warning) warning.classList.toggle("hidden", pageFlowMode !== "local-disconnected");
    updatePageFlowCredentials(page);
  }

  function renderPageFlowCatalog(catalog = []) {
    pageFlowCatalog = Array.isArray(catalog) ? catalog : [];
    const select = el("page-flow-page");
    if (!select) return;
    if (!pageFlowPath || !pageFlowCatalog.some((page) => page.path === pageFlowPath)) pageFlowPath = pageFlowCatalog[0]?.path || "";
    select.innerHTML = pageFlowCatalog.map((page) => `<option value="${escapeHtml(page.path)}">${escapeHtml(page.label)}</option>`).join("");
    select.value = pageFlowPath;
    renderPageFlowList();
  }

  function renderPageFlowProgress(value = null) {
    const panel = el("page-flow-progress");
    if (!panel) return;
    if (!value) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    const current = Number(value.current) || 0;
    const total = Math.max(current, Number(value.total) || 0);
    panel.querySelector("strong").textContent = `${value.phase || "Working"}${value.flowId ? ` · ${value.flowId}` : value.path ? ` · ${value.path}` : ""}`;
    panel.querySelector("span").textContent = `${current} / ${total}`;
    panel.querySelector("i").style.width = `${total ? Math.min(100, Math.round((current / total) * 100)) : 0}%`;
  }

  function scrollToPageFlowResults() {
    const widget = el("automation-flow-report") || el("page-flow-progress");
    widget?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }

  function renderAndroidDeviceState(state = {}) {
    const nextState = state || { connected: false, connecting: false, platform: "android", connectionStage: "idle" };
    androidDeviceState = nextState;
    const panel = el("automation-android-device");
    const status = el("android-device-status");
    const details = el("android-device-details");
    const button = el("connect-android-device");
    const refreshButton = el("refresh-android-device");
    const progress = el("android-device-progress");
    if (!panel || !status || !details || !button || !refreshButton || !progress) return;
    const mobile = pageFlowMode === "mobile-browser";
    panel.classList.toggle("hidden", !mobile);
    status.textContent = nextState.connected ? "Android device connected" : "Android device not connected";
    details.textContent = nextState.connected
      ? `${nextState.model || "Android emulator"}${nextState.serial ? ` · ${nextState.serial}` : ""}. Mobile browser flows will run on this device.`
      : (nextState.message || "Connect the first available Android Studio emulator before running mobile flows.");
    button.disabled = Boolean(nextState.connecting) || Boolean(nextState.connected);
    button.textContent = nextState.connected ? "Device connected" : nextState.connecting ? "Connecting…" : "Connect Android device";
    refreshButton.disabled = Boolean(nextState.connecting) || androidDeviceRefreshing;
    refreshButton.textContent = androidDeviceRefreshing ? "Refreshing…" : "Refresh connection";

    const stages = [
      ["open-studio", "Open Android Studio"],
      ["studio-opened", "Android Studio opened"],
      ["check-devices", "Check for devices"],
      ["open-device", "Open selected device"],
      ["connect-device", "Connect to device"],
    ];
    const stage = nextState.connectionStage || "idle";
    const failureStage = nextState.connectionFailureStage || "check-devices";
    const stageIndex = stages.findIndex(([id]) => id === stage);
    const failureIndex = stages.findIndex(([id]) => id === failureStage);
    const completedCount = stage === "connected" ? stages.length : stage === "studio-opened" ? 2 : stage === "check-devices" ? 2 : stage === "open-device" ? 3 : stage === "connect-device" ? 4 : 0;
    progress.innerHTML = stages.map(([id, label], index) => {
      let stepStatus = "pending";
      if (stage === "failed") stepStatus = index < Math.max(0, failureIndex) ? "passed" : index === failureIndex ? "failed" : "pending";
      else if (stage === "connected" || index < completedCount) stepStatus = "passed";
      else if (index === stageIndex) stepStatus = "running";
      const statusLabel = stepStatus === "passed" ? "Done" : stepStatus === "running" ? "In progress" : stepStatus === "failed" ? "Failed" : "Waiting";
      const current = stepStatus === "running" ? ' aria-current="step"' : "";
      return `<div class="automation-android-device-step ${stepStatus}" role="listitem"${current}><span class="automation-android-device-step-dot" aria-hidden="true"></span><strong>${escapeHtml(label)}</strong><small>${statusLabel}</small></div>`;
    }).join("");
  }

  function releaseBuilderStatusLabel(status) {
    return { idle: "Ready", running: "Building", completed: "Completed", cancelled: "Cancelled", failed: "Failed" }[status] || "Ready";
  }

  function releaseBuilderArtifacts(state = {}) {
    const artifacts = Array.isArray(state.artifacts) ? state.artifacts.map((value) => String(value || "").trim()).filter(Boolean) : [];
    const log = String(state.log || "");
    const add = (value) => {
      const filename = String(value || "").trim().split(/[\\/]/).pop();
      if (filename && !artifacts.includes(filename)) artifacts.push(filename);
    };
    for (const match of log.matchAll(/^\s*-\s*(.+\.(?:dmg|zip))\s*$/gim)) add(match[1]);
    for (const match of log.matchAll(/Created signed runtime update\s+(.+\.zip)\s*$/gim)) add(match[1]);
    for (const match of log.matchAll(/Created runtime update manifest\s+(.+\.json)\s*$/gim)) add(match[1]);
    for (const match of log.matchAll(/Created Mac build cache\s+(macos-build-cache-[^\s]+\.tar\.gz)/gim)) add(match[1]);
    return artifacts.sort();
  }

  function releaseBuilderSteps(state = {}) {
    const configured = Array.isArray(state.steps) ? state.steps : [];
    if (configured.length) return configured;
    const log = String(state.log || "");
    const definitions = [
      ["license-key", "Embed license public key", /Embedded the license public key/i],
      ["server-url", "Embed licensing server URL", /Embedded the licensing server URL/i],
      ["runtime-key", "Embed runtime update public key", /Embedded the runtime update public key/i],
      ["stage-package", "Stage agent-only packaging directory", /Staged the prod agent-only package/i],
      ["installer", "Build macOS DMG and ZIP", /Agent package created in|Created macOS installer files:/i],
      ["runtime-manifest", "Create runtime update manifest", /Created runtime update manifest/i],
      ["cache", "Build Mac build cache", /Created Mac build cache/i],
      ["upload", "Upload release assets", /Uploaded \d+ macOS release asset\(s\)/i, /Starting GitHub upload of/i],
    ];
    return definitions.map(([id, label, completePattern, runningPattern = null]) => {
      const complete = completePattern.test(log);
      const running = !complete && runningPattern?.test(log) && state.running;
      return { id, label, status: complete ? "complete" : running ? "running" : "pending", startedAt: complete ? 0 : running ? Date.now() : null, finishedAt: complete ? 0 : null, durationMs: 0 };
    });
  }

  function releaseStepDuration(step) {
    const milliseconds = Number(step.durationMs) || (step.status === "running" && step.startedAt ? Math.max(0, Date.now() - Number(step.startedAt)) : 0);
    const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
    const seconds = totalSeconds % 60;
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const hours = Math.floor(totalSeconds / 3600);
    if (hours) return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
    if (minutes) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
    return `${seconds}s`;
  }

  const releaseBuilderStepLogPatterns = {
    "license-key": /license public key/i,
    "server-url": /licensing server URL/i,
    "runtime-key": /runtime update public key/i,
    "stage-package": /priming|bundled Untrunc|installed yt-dlp|installed Deno|staged the prod agent-only package|npm ci|native rebuild/i,
    installer: /packaging NativeMedia Agent|electron-builder|building\s+(?:target|block map)|agent package created|created macOS installer files/i,
    "runtime-manifest": /runtime update (?:manifest|runtime)|signed runtime/i,
    cache: /mac build cache|cache/i,
    upload: /upload|queued for upload|uploaded .*release asset/i,
  };

  function releaseBuilderStepLog(state, step) {
    const lines = String(state.log || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const pattern = releaseBuilderStepLogPatterns[step.id];
    const matches = pattern ? lines.filter((line) => pattern.test(line)) : [];
    if (matches.length) return matches.join("\n");
    if (step.status === "pending") return "Waiting for this step to start.";
    return "This step did not emit a detailed log line.";
  }

  function toggleReleaseBuilderStep(stepId) {
    releaseBuilderExpandedStep = releaseBuilderExpandedStep === stepId ? "" : stepId;
    renderReleaseBuilderSteps(releaseBuilderState);
  }

  function renderReleaseBuilderSteps(state = {}) {
    const target = el("release-builder-steps");
    if (!target) return;
    const steps = releaseBuilderSteps(state);
    target.innerHTML = steps.map((step) => {
      const status = ["complete", "running", "failed", "skipped"].includes(step.status) ? step.status : "pending";
      const icon = status === "complete" ? "✓" : status === "failed" ? "×" : status === "skipped" ? "–" : "";
      const statusLabel = status === "complete" ? "Complete" : status === "running" ? "Working" : status === "failed" ? "Failed" : status === "skipped" ? "Skipped" : "Waiting";
      const expanded = releaseBuilderExpandedStep === step.id;
      const details = expanded ? `<div class="release-builder-step-details" role="region" aria-label="${escapeHtml(`${step.label} log`)}"><pre>${escapeHtml(releaseBuilderStepLog(state, step))}</pre></div>` : "";
      return `<div class="release-builder-step-group" role="listitem"><div class="release-builder-step ${status}" role="button" tabindex="0" data-release-step="${escapeHtml(step.id)}" aria-expanded="${expanded}"${status === "running" ? ' aria-current="step"' : ""}><span class="release-builder-step-chevron" aria-hidden="true">${expanded ? "⌄" : "›"}</span><span class="release-builder-step-icon" aria-hidden="true">${icon}</span><strong>${escapeHtml(step.label)}</strong><small>${statusLabel}</small><time>${releaseStepDuration(step)}</time></div>${details}</div>`;
    }).join("");
    target.querySelectorAll("[data-release-step]").forEach((row) => {
      row.addEventListener("click", () => toggleReleaseBuilderStep(row.dataset.releaseStep));
      row.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        toggleReleaseBuilderStep(row.dataset.releaseStep);
      });
    });
  }

  function renderReleaseBuilderState(state = {}) {
    releaseBuilderState = state || {};
    const projectInput = el("release-builder-project");
    const tagInput = el("release-builder-tag");
    const updateTypeInput = el("release-builder-update-type");
    const statusPanel = el("release-builder-status");
    const steps = el("release-builder-steps");
    const log = el("release-builder-log");
    const artifacts = el("release-builder-artifacts-list");
    const start = el("start-release-builder");
    const cancel = el("cancel-release-builder");
    const openOutput = el("open-release-builder-output");
    const upload = el("release-builder-upload");
    if (!projectInput || !tagInput || !updateTypeInput || !statusPanel || !steps || !log || !artifacts || !start || !cancel || !openOutput || !upload) return;
    const displayedArtifacts = releaseBuilderArtifacts(state);
    renderReleaseBuilderSteps(state);
    if (document.activeElement !== projectInput) projectInput.value = state.projectDirectory || "";
    if (state.tag && document.activeElement !== tagInput) tagInput.value = state.tag;
    if (document.activeElement !== updateTypeInput) updateTypeInput.value = state.updateType === "runtime" ? "runtime" : "full";
    const status = state.status || "idle";
    const running = Boolean(state.running || status === "running");
    const statusText = status === "failed" || status === "cancelled"
      ? (state.error || "The macOS build did not complete.")
      : status === "completed"
        ? `Created ${displayedArtifacts.length} release file(s). Uploading the Mac assets lets the waiting release publish.`
        : status === "running"
          ? displayedArtifacts.length
            ? `Created ${displayedArtifacts.length} release file(s). The build is now uploading the Mac assets; keep this window open until it finishes.`
            : "The local packaging process is running. Windows and Linux can build on GitHub in parallel. Output is shown below."
          : state.platform === "darwin" ? "Windows and Linux start on GitHub immediately. Build the Mac installer and upload it to finish the release." : "This release builder runs only on macOS.";
    statusPanel.className = `release-builder-status ${status}`.trim();
    statusPanel.innerHTML = `<span class="badge ${status === "running" ? "status-running" : status === "failed" || status === "cancelled" ? "error" : status === "completed" ? "admin" : ""}">${releaseBuilderStatusLabel(status)}</span><span>${escapeHtml(statusText)}</span>`;
    log.textContent = state.log || "Build output will appear here.";
    log.scrollTop = log.scrollHeight;
    artifacts.innerHTML = displayedArtifacts.length ? displayedArtifacts.map((filename) => `<code>${escapeHtml(filename)}</code>`).join("") : '<span class="empty">No installer files created yet.</span>';
    start.disabled = running || state.platform !== "darwin";
    start.title = state.platform !== "darwin" ? "The macOS release builder is available only on macOS." : "Build the production macOS installer locally.";
    cancel.disabled = !running;
    openOutput.disabled = !state.outputDirectory;
    if (running && !releaseBuilderTicker) releaseBuilderTicker = window.setInterval(() => renderReleaseBuilderState(releaseBuilderState), 1000);
    if (!running && releaseBuilderTicker) {
      window.clearInterval(releaseBuilderTicker);
      releaseBuilderTicker = null;
    }
  }

  async function refreshReleaseBuilderState() {
    if (typeof api.getReleaseBuilderState !== "function" || currentState?.authorization?.mode !== "admin") return;
    try { renderReleaseBuilderState(await api.getReleaseBuilderState()); } catch (error) { showNotice(error.message || "The release builder state could not be loaded."); }
  }

  function renderAutomationAccess(state = {}) {
    const isAdmin = state.authorization?.mode === "admin";
    const tabs = el("dashboard-tabs");
    if (!tabs) return;
    tabs.classList.toggle("hidden", !isAdmin);
    if (!isAdmin) setPrimaryTab("dashboard");
    else if (releaseBuilderTabActive) setPrimaryTab("release-builder");
    else setPrimaryTab(automationTabActive ? "automation" : "dashboard");
    if (isAdmin) refreshAndroidDeviceState();
    if (isAdmin) refreshReleaseBuilderState();
    if (!isAdmin && automationRunning) {
      automationRunning = false;
      api.cancelPageAutomation?.().catch(() => {});
    }
  }

  function renderAutomationProgress(value = null) {
    const panel = el("automation-progress");
    if (!panel) return;
    if (value?.report?.runKind === "flows" || String(value?.phase || "").startsWith("flow") || value?.phase === "mode-warning") {
      renderPageFlowProgress(value);
      if (value?.report) {
        // A flow-step event is a live snapshot, not the authoritative result.
        // Keep rendering it so completed steps remain visible, but only promote
        // the report after the runner emits the matching flow-complete event.
        if (value.phase === "flow-complete") automationReport = value.report;
        renderAutomationReport(value.report);
      }
      return;
    }
    if (!value) { panel.classList.add("hidden"); renderPageFlowProgress(null); return; }
    if (value.report) {
      automationReport = value.report;
      if (automationReport) renderAutomationReport(automationReport);
    }
    panel.classList.remove("hidden");
    const current = Number(value.current) || 0;
    const total = Math.max(current, Number(value.total) || 0);
    const percentage = total ? Math.min(100, Math.round((current / total) * 100)) : 0;
    panel.querySelector("strong").textContent = `${value.phase || "Working"}${value.path ? ` · ${value.path}` : ""}`;
    panel.querySelector("span").textContent = `${current} / ${total}`;
    panel.querySelector("i").style.width = `${percentage}%`;
  }

  function renderAutomationBars(values = {}, type = "status") {
    const entries = Object.entries(values || {});
    const max = Math.max(1, ...entries.map(([, count]) => Number(count) || 0));
    return entries.map(([label, count]) => `<div class="automation-bar-row"><span>${escapeHtml(label)}</span><div class="automation-bar ${type === "category" ? "warning" : label === "4xx" || label === "5xx" ? "failed" : ""}"><i style="width:${Math.round(((Number(count) || 0) / max) * 100)}%"></i></div><strong>${Number(count) || 0}</strong></div>`).join("");
  }

  function formatAutomationVital(metric, key) {
    const raw = metric?.[key];
    const value = raw === null || raw === undefined || raw === "" ? null : Number(raw);
    if (!Number.isFinite(value)) return "Unavailable";
    if (key === "cls") return value.toFixed(3);
    if (["fcpMs", "lcpMs", "speedIndexMs"].includes(key)) return `${(value / 1000).toFixed(1)} s`;
    return `${Math.round(value)} ms`;
  }

  function formatAutomationVitalAxis(value, key) {
    if (key === "cls") return Number(value).toFixed(2);
    return `${Math.round(Number(value))} ms`;
  }

  function automationVitalRating(metric = {}, key) {
    const definition = automationWebVitalsDefinitions[key] || automationWebVitalsDefinitions.pltMs;
    const raw = metric?.[key];
    const value = raw === null || raw === undefined || raw === "" ? null : Number(raw);
    if (metric?.[`${key}Rating`]) return metric[`${key}Rating`];
    if (!Number.isFinite(value)) return "unavailable";
    return value <= definition.thresholds[0] ? "good" : value <= definition.thresholds[1] ? "needs-improvement" : "poor";
  }

  function renderAutomationVitalMetric(metric = {}, key) {
    const definition = automationWebVitalsDefinitions[key] || automationWebVitalsDefinitions.pltMs;
    const thresholds = definition.thresholds;
    const label = definition.label;
    const rating = automationVitalRating(metric, key);
    const thresholdValue = (threshold) => key === "cls" ? threshold.toFixed(2) : `${threshold} ms`;
    return `<div class="automation-web-vital automation-web-vital-metric"><div class="automation-web-vital-heading"><span class="automation-web-vital-name"><i class="automation-web-vital-status-dot ${rating}" aria-hidden="true"></i><strong>${label}</strong></span><span class="${rating}">${escapeHtml(formatAutomationVital(metric, key))}</span></div><small>Good ≤ ${thresholdValue(thresholds[0])} · Needs improvement ≤ ${thresholdValue(thresholds[1])}</small></div>`;
  }

  function renderAutomationVitalsChart(pages, profile, metricKey) {
    const series = [automationWebVitalsSeries.find((item) => item.key === metricKey) || automationWebVitalsSeries[1]];
    const metric = series[0];
    const profileLabel = profile[0].toUpperCase() + profile.slice(1);
    // Keep six page groups visible in the initial plot viewport when the
    // dashboard has enough horizontal space. Additional pages remain
    // available through the plot's horizontal scroller.
    const groupWidth = 132;
    const plotLeft = 76;
    const plotTop = 36;
    const plotHeight = 320;
    const plotWidth = groupWidth * Math.max(pages.length, 1);
    // Scale the vertical axis to the measurements in this graph. The old
    // fixed ceiling left normal values compressed against the baseline (for
    // example, a 500 ms LCP on a 6000 ms axis). A small amount of headroom
    // keeps the tallest bar readable without making the scale misleading.
    const values = pages
      .map((page) => Number(page?.[profile]?.[metric.key]))
      .filter((value) => Number.isFinite(value) && value >= 0);
    const observedMax = values.length ? Math.max(...values) : 0;
    const paddedMax = observedMax > 0 ? observedMax * 1.15 : 1;
    const magnitude = 10 ** Math.floor(Math.log10(paddedMax));
    const chartMax = Math.max(magnitude, Math.ceil(paddedMax / magnitude) * magnitude);
    const chartWidth = Math.max(plotWidth + 18, groupWidth * 6 + 18);
    const plotBottom = plotTop + plotHeight;
    const chartHeight = plotBottom + 92;
    const barWidth = 32;
    const barGap = 8;
    const chartId = `automation-vitals-${profile}`;
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    const grid = ticks.map((fraction) => {
      const y = plotBottom - (fraction * plotHeight);
      const value = chartMax * fraction;
      return `<line class="automation-web-vitals-grid-line" x1="0" y1="${y}" x2="${chartWidth}" y2="${y}"></line>`;
    }).join("");
    const axis = ticks.map((fraction) => {
      const y = plotBottom - (fraction * plotHeight);
      const value = chartMax * fraction;
      return `<text class="automation-web-vitals-axis-label" x="${plotLeft - 10}" y="${y + 4}" text-anchor="end">${formatAutomationVitalAxis(value, metric.key)}</text>`;
    }).join("");
    const groups = pages.map((page, pageIndex) => {
      const metric = page?.[profile] || {};
      const center = (pageIndex * groupWidth) + (groupWidth / 2);
      const pageLabel = `${page.targetId || "target"} ${page.path || ""}`.trim();
      const bars = series.map((item, seriesIndex) => {
        const raw = metric?.[item.key];
        const value = raw === null || raw === undefined || raw === "" ? null : Number(raw);
        const ratio = Number.isFinite(value) ? Math.min(1, Math.max(0, value / chartMax)) : 0;
        const height = Number.isFinite(value) ? Math.max(2, ratio * plotHeight) : 0;
        const x = center - ((series.length * barWidth + ((series.length - 1) * barGap)) / 2) + (seriesIndex * (barWidth + barGap));
        const y = plotBottom - height;
        const formatted = formatAutomationVital(metric, item.key);
        const title = `${pageLabel} · ${profileLabel} · ${item.label}: ${formatted}`;
        const rating = automationVitalRating(metric, item.key);
        return `<g class="automation-web-vitals-bar-group"><title>${escapeHtml(title)}</title>${Number.isFinite(value) ? `<rect class="automation-web-vitals-bar ${rating}" x="${x}" y="${y}" width="${barWidth}" height="${height}" rx="5"></rect>` : `<path class="automation-web-vitals-bar unavailable" d="M ${x} ${plotBottom - 1} h ${barWidth}"></path>`}</g>`;
      }).join("");
      const labelY = plotBottom + 30;
      return `<g class="automation-web-vitals-page-group">${bars}<text class="automation-web-vitals-page-axis" x="${center}" y="${labelY}" text-anchor="end" transform="rotate(-38 ${center} ${labelY})">${escapeHtml(page.path || "/")}</text></g>`;
    }).join("");
    const legend = `<span><i class="automation-web-vitals-legend-swatch ${metric.color}"></i>${metric.label}</span>`;
    return `<div class="automation-web-vitals-chart-shell"><div class="automation-web-vitals-chart-legend" aria-hidden="true">${legend}<span class="automation-web-vitals-chart-scale">Y-axis: auto scale</span></div><div class="automation-web-vitals-chart-body"><svg class="automation-web-vitals-y-axis" style="width:${plotLeft}px; min-width:${plotLeft}px; height:${chartHeight}px" viewBox="0 0 ${plotLeft} ${chartHeight}" aria-hidden="true"><line class="automation-web-vitals-axis-line" x1="${plotLeft - 1}" y1="${plotTop}" x2="${plotLeft - 1}" y2="${plotBottom}"></line>${axis}</svg><div class="automation-web-vitals-chart-scroll"><svg class="automation-web-vitals-chart" style="width:${chartWidth}px; min-width:${chartWidth}px; height:${chartHeight}px" viewBox="0 0 ${chartWidth} ${chartHeight}" role="img" aria-labelledby="${chartId}-title ${chartId}-description"><title id="${chartId}-title">${profileLabel} ${metric.label} by page</title><desc id="${chartId}-description">${metric.label} is shown as one bar per page using ${metric.key === "cls" ? "unitless CLS values" : "milliseconds"} on an automatically scaled vertical axis. The y-axis stays fixed while the page bars and labels can be scrolled horizontally.</desc>${grid}<line class="automation-web-vitals-axis-line" x1="0" y1="${plotBottom}" x2="${chartWidth}" y2="${plotBottom}"></line>${groups || `<text class="automation-web-vitals-empty" x="${chartWidth / 2}" y="${plotTop + (plotHeight / 2)}" text-anchor="middle">Performance measurements will appear as page checks finish.</text>`}</svg></div></div></div>`;
  }

  function renderAutomationWebVitals(webVitals = {}) {
    const pages = Array.isArray(webVitals.pages) ? webVitals.pages : [];
    const averages = webVitals.averages || {};
    const profile = automationWebVitalsProfile === "mobile" ? "mobile" : "desktop";
    const metric = automationWebVitalsSeries.some((item) => item.key === automationWebVitalsMetric) ? automationWebVitalsMetric : "lcpMs";
    const selectedMetric = automationWebVitalsSeries.find((item) => item.key === metric) || automationWebVitalsSeries[1];
    const profileLabel = profile[0].toUpperCase() + profile.slice(1);
    const average = averages[profile] || {};
    const targetCount = new Set(pages.map((page) => page.targetId)).size;
    const profileButton = (value, label) => `<button type="button" class="automation-web-vitals-toggle${profile === value ? " active" : ""}" data-web-vitals-profile="${value}" aria-pressed="${profile === value}">${label}</button>`;
    const metricButton = (value, label) => `<button type="button" class="automation-web-vitals-toggle${metric === value ? " active" : ""}" data-web-vitals-metric="${value}" aria-pressed="${metric === value}">${label}</button>`;
    const metricButtons = automationWebVitalsSeries.map((item) => metricButton(item.key, item.label)).join("");
    return `<section class="automation-chart automation-web-vitals"><div class="automation-web-vitals-heading"><div><h3>Web Vitals and performance</h3><p class="panel-description">${selectedMetric.label} per-page ${profileLabel.toLowerCase()} measurements. Toggle one metric at a time to compare pages clearly.</p></div></div><div class="automation-web-vitals-average"><div class="automation-web-vitals-average-heading"><div><strong>METRICS</strong><span>${profileLabel} site average · ${pages.length} page${pages.length === 1 ? "" : "s"} · ${targetCount} target${targetCount === 1 ? "" : "s"}</span></div></div><div class="automation-web-vitals-metric-grid">${["fcpMs", "lcpMs", "tbtMs", "cls", "speedIndexMs", "pltMs"].map((key) => renderAutomationVitalMetric(average, key)).join("")}</div></div><div class="automation-vitals-graph" role="group" aria-label="${profileLabel} ${selectedMetric.label} per-page Web Vitals graph"><div class="automation-web-vitals-graph-controls"><div class="automation-web-vitals-controls"><div class="automation-web-vitals-toggle-group" role="group" aria-label="Web Vitals device profile">${profileButton("desktop", "Desktop")}${profileButton("mobile", "Mobile")}</div><div class="automation-web-vitals-toggle-group" role="group" aria-label="Web Vitals metric">${metricButtons}</div></div></div>${renderAutomationVitalsChart(pages, profile, metric)}</div></section>`;
  }

  function bindAutomationWebVitals(container) {
    if (!container || container.dataset.webVitalsBound === "true") return;
    container.dataset.webVitalsBound = "true";
    container.addEventListener("click", (event) => {
      const button = event.target?.closest?.("[data-web-vitals-profile], [data-web-vitals-metric]");
      if (!button || !container.contains(button) || button.disabled) return;

      if (button.dataset.webVitalsProfile) {
        automationWebVitalsProfile = button.dataset.webVitalsProfile === "mobile" ? "mobile" : "desktop";
      } else if (button.dataset.webVitalsMetric) {
        automationWebVitalsMetric = automationWebVitalsSeries.some((item) => item.key === button.dataset.webVitalsMetric)
          ? button.dataset.webVitalsMetric
          : "lcpMs";
      } else {
        return;
      }

      // The health report can remain mounted while the user switches to the
      // Page flows view. Use the report that this container is actually
      // displaying instead of the latest global report, which may now be a
      // flow report and would otherwise make these buttons appear dead.
      const report = container.__automationReport || automationReport;
      if (report && report.runKind !== "flows") {
        renderAutomationReport(report);
      }
    });
  }

  function getAutomationRouteEntries(report) {
    return (report?.targets || []).flatMap((item) => (item.routes || []).map((route, originalIndex) => {
      const target = item.id || item.baseUrl || "target";
      const details = [...(route.errors || []), ...(route.warnings || [])].map((issue) => issue.message).join(" · ") || route.skipReason || "—";
      return {
        item,
        route,
        originalIndex,
        target,
        baseUrl: item.baseUrl || "",
        method: route.method || "GET",
        path: route.path || "",
        status: route.status || "",
        http: route.httpStatus ? String(route.httpStatus) : "",
        details,
      };
    }));
  }

  function getAutomationRouteSortValue(entry, key) {
    if (key === "target") return `${entry.target} ${entry.baseUrl}`;
    if (key === "method") return entry.method;
    if (key === "route") return entry.path;
    if (key === "status") return entry.status;
    if (key === "http") return entry.http;
    return entry.details;
  }

  function getFilteredAutomationRoutes(report) {
    const query = automationRouteSearch.trim().toLocaleLowerCase();
    const entries = getAutomationRouteEntries(report).filter((entry) => {
      if (!query) return true;
      return [entry.target, entry.baseUrl, entry.method, entry.path, entry.status, entry.http, entry.details]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query);
    });
    const direction = automationRouteSortDirection === "desc" ? -1 : 1;
    return entries.sort((left, right) => {
      if (automationRouteSort === "http") {
        const leftNumber = Number(left.http);
        const rightNumber = Number(right.http);
        if (Number.isFinite(leftNumber) || Number.isFinite(rightNumber)) {
          if (!Number.isFinite(leftNumber)) return 1;
          if (!Number.isFinite(rightNumber)) return -1;
          if (leftNumber !== rightNumber) return (leftNumber - rightNumber) * direction;
        }
      }
      const comparison = String(getAutomationRouteSortValue(left, automationRouteSort)).localeCompare(String(getAutomationRouteSortValue(right, automationRouteSort)), undefined, { numeric: true, sensitivity: "base" });
      return comparison ? comparison * direction : left.originalIndex - right.originalIndex;
    });
  }

  function renderAutomationDetailMarkup(details) {
    const text = String(details || "—");
    const hasDetails = text.trim() && text.trim() !== "—";
    return `<div class="automation-route-detail${hasDetails ? " is-collapsed" : ""}"><span class="automation-route-detail-text">${escapeHtml(text)}</span>${hasDetails ? '<button class="automation-detail-toggle" type="button" aria-expanded="false" hidden>Read more</button>' : ""}</div>`;
  }

  function syncAutomationDetailToggles(container) {
    if (!container) return;
    container.querySelectorAll(".automation-route-detail").forEach((detail) => {
      const text = detail.querySelector(".automation-route-detail-text");
      const button = detail.querySelector(".automation-detail-toggle");
      if (!text || !button) return;
      const expanded = detail.classList.contains("expanded");
      detail.classList.add("expanded");
      const fullHeight = text.scrollHeight;
      detail.classList.toggle("expanded", expanded);
      const collapsedHeight = text.clientHeight;
      const overflows = fullHeight > collapsedHeight + 1;
      button.hidden = !expanded && !overflows;
      detail.classList.toggle("is-collapsed", !expanded && overflows);
    });
  }

  function bindAutomationDetailToggles(container) {
    if (!container) return;
    container.querySelectorAll(".automation-detail-toggle").forEach((button) => button.addEventListener("click", () => {
      const detail = button.closest(".automation-route-detail");
      const expanded = detail?.classList.toggle("expanded") || false;
      detail?.classList.toggle("is-collapsed", !expanded);
      button.textContent = expanded ? "Show less" : "Read more";
      button.setAttribute("aria-expanded", String(expanded));
      syncAutomationDetailToggles(container);
    }));
    syncAutomationDetailToggles(container);
  }

  function updateAutomationRouteDetails(report) {
    const container = el("automation-route-details");
    const body = el("automation-route-details-body");
    const count = el("automation-route-details-count");
    if (!container || !body) return;
    const allEntries = getAutomationRouteEntries(report);
    const visibleEntries = getFilteredAutomationRoutes(report);
    const routePayloads = [];
    body.innerHTML = visibleEntries.length ? visibleEntries.map((entry) => {
      const { item, route, details } = entry;
      const routeIndex = routePayloads.push({
        target: { id: item.id || null, baseUrl: item.baseUrl || null },
        route,
      }) - 1;
      const detailMarkup = renderAutomationDetailMarkup(details);
      return `<tr><td>${escapeHtml(entry.target)}</td><td>${escapeHtml(entry.method)}</td><td>${escapeHtml(entry.path)}</td><td class="${escapeHtml(route.status || "")}">${escapeHtml(route.status || "")}</td><td>${entry.http || "—"}</td><td>${detailMarkup}</td><td class="automation-route-actions"><button class="button secondary automation-copy-route" type="button" data-route-index="${routeIndex}">Copy JSON</button></td></tr>`;
    }).join("") : '<tr><td colspan="7" class="automation-route-empty">No routes match this search.</td></tr>';
    if (count) count.textContent = automationRouteSearch.trim() ? `${visibleEntries.length} of ${allEntries.length} routes` : `${allEntries.length} route${allEntries.length === 1 ? "" : "s"}`;
    container.querySelectorAll("[data-route-sort]").forEach((button) => {
      const key = button.dataset.routeSort;
      const active = key === automationRouteSort;
      const heading = button.closest("th");
      if (heading) heading.setAttribute("aria-sort", active ? (automationRouteSortDirection === "asc" ? "ascending" : "descending") : "none");
      button.classList.toggle("active", active);
      const indicator = button.querySelector("span");
      if (indicator) indicator.textContent = active ? (automationRouteSortDirection === "asc" ? "↑" : "↓") : "↕";
    });
    bindAutomationDetailToggles(container);
    container.querySelectorAll(".automation-copy-route").forEach((button) => button.addEventListener("click", async () => {
      const payload = routePayloads[Number(button.dataset.routeIndex)];
      if (!payload) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
        showNotice("Route details copied as JSON.");
      } catch (error) {
        showNotice(error.message || "The route details could not be copied.");
      }
    }));
  }

  function renderAutomationRouteDetails(report) {
    const target = el("automation-route-details");
    if (!target) return;
    target.innerHTML = `<div class="automation-route-controls" aria-label="Route details filters"><label>Search route details<input id="automation-route-search" type="search" placeholder="Target, method, route, status, HTTP, or details" value="${escapeHtml(automationRouteSearch)}"></label><span id="automation-route-details-count" class="automation-route-details-count" aria-live="polite"></span></div><div class="automation-table-wrap"><table class="automation-route-table automation-route-details-table"><thead><tr>${automationRouteSortFields.map(([key, label]) => `<th scope="col" aria-sort="none"><button class="automation-route-sort-button${key === automationRouteSort ? " active" : ""}" type="button" data-route-sort="${key}">${label}<span aria-hidden="true">${key === automationRouteSort ? (automationRouteSortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>`).join("")}<th scope="col">Actions</th></tr></thead><tbody id="automation-route-details-body"></tbody></table></div>`;
    const search = el("automation-route-search");
    search?.addEventListener("input", () => {
      automationRouteSearch = search.value;
      updateAutomationRouteDetails(report);
    });
    target.querySelectorAll("[data-route-sort]").forEach((button) => button.addEventListener("click", () => {
      const key = button.dataset.routeSort || "route";
      if (key === automationRouteSort) automationRouteSortDirection = automationRouteSortDirection === "asc" ? "desc" : "asc";
      else {
        automationRouteSort = key;
        automationRouteSortDirection = "asc";
      }
      updateAutomationRouteDetails(report);
    }));
    updateAutomationRouteDetails(report);
  }

  function bindAutomationRouteDetailsToggle(report) {
    const toggle = el("automation-route-details-toggle");
    const details = el("automation-route-details");
    if (!toggle || !details) return;
    const label = toggle.querySelector("[data-route-details-toggle-label]");
    const icon = toggle.querySelector("[data-route-details-toggle-icon]");
    const update = () => {
      const expanded = automationRouteDetailsExpanded;
      toggle.setAttribute("aria-expanded", String(expanded));
      if (label) label.textContent = expanded ? "Hide details" : "Show details";
      if (icon) {
        icon.textContent = "";
        icon.dataset.expanded = String(expanded);
      }
      details.classList.toggle("hidden", !expanded);
      if (expanded) renderAutomationRouteDetails(report);
      else details.innerHTML = "";
    };
    toggle.addEventListener("click", () => {
      automationRouteDetailsExpanded = !automationRouteDetailsExpanded;
      update();
    });
    update();
  }

  function renderAutomationFlowReport(report, target) {
    const runId = String(report.runId || "");
    if (runId && runId !== automationFlowDisclosureRunId) {
      automationFlowOpenDisclosures.clear();
      automationFlowDisclosureRunId = runId;
    }
    target.querySelectorAll(".automation-flow-card-disclosure[data-flow-key]").forEach((details) => {
      const key = details.dataset.flowKey;
      if (!key) return;
      if (details.open) automationFlowOpenDisclosures.add(key);
      else automationFlowOpenDisclosures.delete(key);
    });
    const summary = report.flowSummary || {};
    const cards = [["Flows checked", summary.total], ["Passed", summary.passed], ["Failed", summary.failed], ["Warnings", summary.warnings], ["Skipped", summary.skipped], ["Running", summary.running ?? 0], ["Cleanup failures", summary.cleanupFailures]];
    const healthTargets = report.pageHealth || report.targets || [];
    const healthRoutes = healthTargets.flatMap((item) => (item.routes || []).map((route) => ({ item, route })));
    const healthSummary = healthRoutes.reduce((result, { route }) => {
      result.total += 1;
      if (route.status === "passed") result.passed += 1;
      else if (route.status === "failed") result.failed += 1;
      else if (route.status === "warning") result.warnings += 1;
      else result.skipped += 1;
      return result;
    }, { total: 0, passed: 0, failed: 0, warnings: 0, skipped: 0 });
    const healthRows = healthRoutes.map(({ item, route }) => `<tr><td>${escapeHtml(item.id || item.baseUrl || "target")}</td><td>${escapeHtml(route.method || "GET")}</td><td>${escapeHtml(route.path || "")}</td><td class="${escapeHtml(route.status || "")}">${escapeHtml(route.status || "unknown")}</td><td>${route.httpStatus || "—"}</td><td>${renderAutomationDetailMarkup([...(route.errors || []), ...(route.warnings || [])].map((issue) => issue.message).join(" · ") || route.skipReason || "—")}</td></tr>`).join("");
    const flowTargets = (report.flows || []).map((item, index) => ({ item, key: String(item.id || item.baseUrl || `target-${index}`), label: String(item.id || item.baseUrl || "Target").replace(/^./, (character) => character.toUpperCase()) }));
    if (!flowTargets.some(({ key }) => key === automationFlowTarget)) automationFlowTarget = flowTargets[0]?.key || "";
    const selectedTarget = flowTargets.find(({ key }) => key === automationFlowTarget) || null;
    const flowEntries = (report.flows || []).flatMap((item) => (item.flows || []).map((flow) => ({ item, flow })));
    const targetFlowEntries = selectedTarget ? flowEntries.filter(({ item }) => item === selectedTarget.item) : [];
    const flowCounts = Object.fromEntries(automationFlowStatuses.map((status) => [status, 0]));
    targetFlowEntries.forEach(({ flow }) => {
      if (Object.hasOwn(flowCounts, flow.status)) flowCounts[flow.status] += 1;
    });
    const visibleFlowEntries = automationFlowStatus === "all" ? targetFlowEntries : targetFlowEntries.filter(({ flow }) => flow.status === automationFlowStatus);
    const flowPayloads = [];
    const flowForActiveStatus = (flow) => flow;
    const showRunningTimeline = automationFlowStatus === "running";
    const isCompleteStep = (status) => ["passed", "warning", "skipped"].includes(status);
    const renderFlowTimeline = (steps, label) => {
      const columns = Math.min(4, Math.max(1, steps.length));
      const items = steps.map((step, stepIndex) => {
        const status = String(step.status || "pending").toLowerCase();
        const rowIndex = Math.floor(stepIndex / columns);
        const slotIndex = stepIndex % columns;
        const reversedRow = rowIndex % 2 === 1;
        const gridColumn = reversedRow ? columns - slotIndex : slotIndex + 1;
        const previousStep = stepIndex > 0 ? steps[stepIndex - 1] : null;
        const previousRowIndex = previousStep ? Math.floor((stepIndex - 1) / columns) : -1;
        const previousStatus = String(previousStep?.status || "pending").toLowerCase();
        const connectorColor = previousStatus === "failed" ? " connector-failed"
          : previousStatus === "warning" ? " connector-warning"
            : previousStatus === "skipped" ? " connector-skipped"
              : previousStatus === "passed" ? " connector-complete" : "";
        const crossesRow = Boolean(previousStep && previousRowIndex !== rowIndex);
        const connectorDirection = previousStep && !crossesRow ? ` has-connector ${reversedRow ? "connector-reverse" : "connector-forward"}${connectorColor}` : "";
        const turnsToNextRow = stepIndex < steps.length - 1 && (stepIndex + 1) % columns === 0;
        const turnClass = turnsToNextRow ? ` turn-down-center turn-from-${status}` : "";
        const messages = [
          ...(step.errors || []).map((entry) => entry.message),
          ...(step.warnings || []).map((entry) => entry.message),
          step.skipReason,
        ].filter(Boolean);
        const detail = messages.join(" · ") || (step.httpStatus ? `HTTP ${step.httpStatus}`
          : status === "passed" ? "No issues"
            : status === "running" ? "This step is running; no issue has been reported."
              : status === "pending" ? "Waiting for this step to run."
                : status === "skipped" ? "This step was skipped."
                  : "No additional details.");
        const duration = Number(step.durationMs) > 0 ? ` · ${Math.round(Number(step.durationMs))} ms` : "";
        const name = step.name || step.stepId || "Step";
        const detailText = `${detail}${duration}`;
        const stepId = step.stepId || name;
        return `<div class="automation-flow-timeline-item ${escapeHtml(status)}${isCompleteStep(status) ? " is-complete" : ""}${connectorDirection}${turnClass}" data-check-id="${escapeHtml(stepId)}" style="grid-column:${gridColumn};grid-row:${rowIndex + 1}" role="listitem"${status === "running" ? ' aria-current="step"' : ""}><span class="automation-flow-timeline-dot" data-check-label="${escapeHtml(detailText)}" title="${escapeHtml(detailText)}" aria-label="${escapeHtml(`Check ${name}: ${detailText}`)}"></span><span class="automation-flow-step-label"><strong>${escapeHtml(name)}</strong><span class="automation-flow-step-issue" role="img" tabindex="0" data-tooltip="${escapeHtml(detailText)}" aria-label="${escapeHtml(`Full details for ${name}: ${detailText}`)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></span></span><small>${escapeHtml(status)}</small></div>`;
      }).join("");
      return steps.length
        ? `<div class="automation-flow-timeline" style="--flow-columns:${columns}" role="list" aria-label="${escapeHtml(label)}">${items}</div>`
        : '<p class="empty">No step details are available for this flow.</p>';
    };
    const renderSkipFlowButton = (item, flow) => {
      if (!automationRunning || flow.status !== "running") return "";
      const targetId = item.id || item.baseUrl || "target";
      return `<button class="button warning automation-skip-flow" type="button" data-skip-flow-target="${escapeHtml(targetId)}" data-skip-flow-id="${escapeHtml(flow.flowId || "")}">Skip flow</button>`;
    };
    const targetFlows = visibleFlowEntries.map(({ item, flow }) => {
      const targetFlowIndex = targetFlowEntries.findIndex((entry) => entry.flow === flow);
      const displayFlow = showRunningTimeline ? flow : flowForActiveStatus(flow);
      const flowIndex = flowPayloads.push({ target: { id: item.id || null, baseUrl: item.baseUrl || null }, flow: displayFlow }) - 1;
      const timelineSteps = showRunningTimeline && Array.isArray(flow.stepPlan) && flow.stepPlan.length
        ? flow.stepPlan.map((plannedStep) => {
          const actualStep = (flow.steps || []).find((step) => step.stepId === plannedStep.stepId);
          return actualStep || { ...plannedStep, status: flow.currentStepId === plannedStep.stepId ? "running" : "pending" };
        })
        : (flow.steps || []);
      const timeline = showRunningTimeline
        ? renderFlowTimeline(timelineSteps, `${displayFlow.name || displayFlow.flowId || "Flow"} progress`)
        : "";
      const flowMeta = displayFlow.flowId === "video-url-to-mp4-access"
        ? `${item.id || item.baseUrl || "target"} · ${displayFlow.pagePath || report.pagePath || ""}`
        : `${item.id || item.baseUrl || "target"} · ${displayFlow.pagePath || report.pagePath || ""} · ${displayFlow.mode || report.processingMode || "browser"}`;
      if (showRunningTimeline) {
        return `<article id="automation-flow-card-${targetFlowIndex}" class="automation-flow-card" tabindex="-1"><div class="automation-flow-card-heading"><div><strong>${escapeHtml(displayFlow.name || displayFlow.flowId || "Flow")}</strong><small>${escapeHtml(flowMeta)}</small></div><div class="automation-flow-card-actions"><span class="${escapeHtml(displayFlow.status || "")}">${escapeHtml(displayFlow.status || "unknown")}</span>${renderSkipFlowButton(item, displayFlow)}<button class="button secondary automation-copy-flow" type="button" data-flow-index="${flowIndex}">Copy JSON</button></div></div>${timeline}</article>`;
      }
      const detailSteps = Array.isArray(displayFlow.stepPlan) && displayFlow.stepPlan.length
        ? displayFlow.stepPlan.map((plannedStep) => {
          const actualStep = (displayFlow.steps || []).find((step) => step.stepId === plannedStep.stepId);
          if (actualStep) return actualStep;
          const status = displayFlow.status === "skipped"
            ? "skipped"
            : displayFlow.status === "running" && displayFlow.currentStepId === plannedStep.stepId
              ? "running"
              : "pending";
          return { ...plannedStep, status, ...(status === "skipped" ? { skipReason: displayFlow.skipReason || "The flow stopped before this step ran." } : {}) };
        })
        : (displayFlow.steps || []);
      const resultTimeline = renderFlowTimeline(detailSteps, `${displayFlow.name || displayFlow.flowId || "Flow"} step details`);
      const detailStepCount = detailSteps.length;
      const detailKey = `${item.id || item.baseUrl || "target"}::${displayFlow.flowId || displayFlow.name || targetFlowIndex}`;
      const openAttribute = automationFlowOpenDisclosures.has(detailKey) ? " open" : "";
      return `<article id="automation-flow-card-${targetFlowIndex}" class="automation-flow-card automation-flow-card-dropdown" tabindex="-1"><div class="automation-flow-card-heading"><details class="automation-flow-card-disclosure" data-flow-key="${escapeHtml(detailKey)}"${openAttribute}><summary><div><strong>${escapeHtml(displayFlow.name || displayFlow.flowId || "Flow")}</strong><small>${escapeHtml(flowMeta)}</small></div><div class="automation-flow-disclosure-meta"><span class="${escapeHtml(displayFlow.status || "")}">${escapeHtml(displayFlow.status || "unknown")}</span><span class="automation-flow-step-count">${detailStepCount} ${detailStepCount === 1 ? "step" : "steps"}</span><span class="automation-flow-chevron" aria-hidden="true"></span></div></summary><div class="automation-flow-dropdown-content">${resultTimeline}</div></details><div class="automation-flow-card-actions">${renderSkipFlowButton(item, displayFlow)}<button class="button secondary automation-copy-flow" type="button" data-flow-index="${flowIndex}">Copy JSON</button></div></div></article>`;
    }).join("");
    const targetSection = targetFlows ? `<section class="automation-chart"><h3>${escapeHtml(selectedTarget?.label || "Target")}</h3>${targetFlows}</section>` : "";
    const targetTabs = flowTargets.map(({ key, label, item }) => `<button class="automation-issue-tab${automationFlowTarget === key ? " active" : ""}" type="button" data-flow-target="${escapeHtml(key)}" aria-selected="${automationFlowTarget === key}">${escapeHtml(label)}<span>${(item.flows || []).length}</span></button>`).join("");
    const flowTabs = [{ status: "all", label: "All", count: targetFlowEntries.length }, ...automationFlowStatuses.map((status) => ({ status, label: status[0].toUpperCase() + status.slice(1), count: flowCounts[status] }))]
      .map(({ status, label, count }) => `<button class="automation-issue-tab${automationFlowStatus === status ? " active" : ""}" type="button" data-flow-status="${status}" aria-selected="${automationFlowStatus === status}">${label}<span>${count}</span></button>`).join("");
    target.innerHTML = `<section class="automation-chart"><div class="automation-route-details-heading"><h3>Page health preflight</h3><span class="panel-description">${healthSummary.total} route check(s)</span></div><div class="automation-summary">${[["Routes checked", healthSummary.total], ["Passed", healthSummary.passed], ["Failed", healthSummary.failed], ["Warnings", healthSummary.warnings], ["Skipped", healthSummary.skipped]].map(([label, value]) => `<div class="automation-summary-card"><small>${escapeHtml(label)}</small><strong>${Number(value) || 0}</strong></div>`).join("")}</div><div class="automation-table-wrap"><table class="automation-route-table"><thead><tr><th>Target</th><th>Method</th><th>Route</th><th>Status</th><th>HTTP</th><th>Details</th></tr></thead><tbody>${healthRows || '<tr><td colspan="6">No page health preflight result yet.</td></tr>'}</tbody></table></div></section><section class="automation-chart"><div class="automation-route-details-heading"><h3>Page flow results</h3><button class="button secondary automation-copy-flows" type="button"${visibleFlowEntries.length ? "" : " disabled"}>Copy visible JSON</button></div><div class="automation-summary">${cards.map(([label, value]) => `<div class="automation-summary-card"><small>${escapeHtml(label)}</small><strong>${Number(value) || 0}</strong></div>`).join("")}</div><div class="automation-flow-report-toolbar"><nav class="automation-issue-tabs automation-flow-target-tabs" aria-label="Page flow target folders">${targetTabs}</nav><nav class="automation-issue-tabs automation-flow-status-tabs" aria-label="Page flow status folders">${flowTabs}</nav></div><div class="automation-chart-grid automation-flow-target-grid">${targetSection || '<section class="automation-chart"><div class="empty">No flow results match this status.</div></section>'}</div></section><p class="panel-description">Run ${escapeHtml(report.runId || "")} · ${escapeHtml(report.startedAt || "")}${automationRunning ? " · updating as steps finish" : report.finishedAt ? ` · completed ${escapeHtml(report.finishedAt)}` : ""}${report.cancelled ? " · cancelled" : ""}</p>`;
    const pageHealthPreflight = [...target.querySelectorAll(".automation-chart")].find((section) => section.querySelector("h3")?.textContent?.trim() === "Page health preflight");
    pageHealthPreflight?.remove();
    bindAutomationDetailToggles(target);
    target.querySelectorAll(".automation-flow-card-disclosure[data-flow-key]").forEach((details) => details.addEventListener("toggle", () => {
      const key = details.dataset.flowKey;
      if (!key) return;
      if (details.open) automationFlowOpenDisclosures.add(key);
      else automationFlowOpenDisclosures.delete(key);
    }));
    target.querySelectorAll("[data-flow-target]").forEach((button) => button.addEventListener("click", () => {
      automationFlowTarget = button.dataset.flowTarget || "";
      renderAutomationFlowReport(report, target);
    }));
    target.querySelectorAll("[data-flow-status]").forEach((button) => button.addEventListener("click", () => {
      automationFlowStatus = button.dataset.flowStatus || "all";
      renderAutomationFlowReport(report, target);
    }));
    target.querySelectorAll("[data-skip-flow-target]").forEach((button) => button.addEventListener("click", async () => {
      if (button.disabled || typeof api.skipPageAutomationFlow !== "function") return;
      button.disabled = true;
      button.textContent = "Skipping…";
      showNotice("Skipping the selected flow…");
      try {
        const result = await api.skipPageAutomationFlow(button.dataset.skipFlowTarget || "", button.dataset.skipFlowId || "");
        if (!result?.ok) throw new Error(result?.message || "The selected flow could not be skipped.");
      } catch (error) {
        button.disabled = false;
        button.textContent = "Skip flow";
        showNotice(error.message || "The selected flow could not be skipped.");
      }
    }));
    target.querySelector(".automation-copy-flows")?.addEventListener("click", () => copyJsonPayload(flowPayloads, `${flowPayloads.length} page flow result(s) copied as JSON.`, "The page flow results could not be copied."));
    target.querySelectorAll(".automation-copy-flow").forEach((button) => button.addEventListener("click", () => {
      const payload = flowPayloads[Number(button.dataset.flowIndex)];
      if (payload) copyJsonPayload(payload, "Page flow result copied as JSON.", "The page flow result could not be copied.");
    }));
  }

  function renderAutomationReport(report = null) {
    const target = el(report?.runKind === "flows" ? "automation-flow-report" : "automation-report");
    if (!target) return;
    if (!report) {
      target.__automationReport = null;
      target.innerHTML = '<div class="empty">Run the automation to generate a report.</div>';
      const healthSaveButton = el("save-automation-report");
      const flowSaveButton = el("save-automation-flow-report");
      if (healthSaveButton) healthSaveButton.disabled = true;
      if (flowSaveButton) flowSaveButton.disabled = true;
      return;
    }
    if (report.runKind === "flows") {
      target.__automationReport = report;
      const flowSaveButton = el("save-automation-flow-report");
      const healthSaveButton = el("save-automation-report");
      if (flowSaveButton) flowSaveButton.disabled = false;
      if (healthSaveButton) healthSaveButton.disabled = true;
      renderAutomationFlowReport(report, target);
      return;
    }
    const saveButton = el("save-automation-report");
    const flowSaveButton = el("save-automation-flow-report");
    target.__automationReport = report;
    if (saveButton) saveButton.disabled = false;
    if (flowSaveButton) flowSaveButton.disabled = true;
    const summary = report.summary || {};
    const cards = [["Routes checked", summary.total], ["Passed", summary.passed], ["Failed", summary.failed], ["Warnings", summary.warnings], ["Skipped", summary.skipped], ["Cleanup failures", summary.cleanupFailures]];
    const targetRows = (report.targets || []).map((item) => {
      const targetSummary = { total: 0, passed: 0, failed: 0, warnings: 0, cleanupFailures: 0 };
      (item.routes || []).forEach((route) => {
        targetSummary.total += 1;
        if (route.status === "passed") targetSummary.passed += 1;
        else if (route.status === "failed") targetSummary.failed += 1;
        else if (route.status === "warning") targetSummary.warnings += 1;
        if (route.cleanup === "failed") targetSummary.cleanupFailures += 1;
      });
      return `<tr><td>${escapeHtml(item.id || item.baseUrl || "target")}</td><td>${targetSummary.total}</td><td>${targetSummary.passed}</td><td>${targetSummary.failed}</td><td>${targetSummary.warnings}</td><td>${targetSummary.cleanupFailures}</td></tr>`;
    }).join("");
    target.innerHTML = `<div class="automation-summary">${cards.map(([label, value]) => `<div class="automation-summary-card"><small>${escapeHtml(label)}</small><strong>${Number(value) || 0}</strong></div>`).join("")}</div><div class="automation-chart-grid"><section class="automation-chart"><h3>HTTP status buckets</h3>${renderAutomationBars(summary.statusBuckets, "status") || "<p class=\"empty\">No HTTP responses recorded.</p>"}</section><section class="automation-chart"><h3>Runtime and issue categories</h3>${renderAutomationBars(summary.categories, "category") || "<p class=\"empty\">No runtime issues recorded.</p>"}</section></div><section class="automation-chart"><h3>Production versus local</h3><div class="automation-table-wrap"><table class="automation-route-table automation-summary-table"><thead><tr><th>Target</th><th>Total</th><th>Passed</th><th>Failed</th><th>Warnings</th><th>Cleanup failures</th></tr></thead><tbody>${targetRows || '<tr><td colspan="6">No target results.</td></tr>'}</tbody></table></div></section>${renderAutomationWebVitals(report.webVitals)}<section class="automation-chart automation-route-details-panel"><div class="automation-route-details-heading"><h3>Route details${automationRunning ? " · live results" : ""}</h3><button id="automation-route-details-toggle" class="automation-route-details-toggle" type="button" aria-controls="automation-route-details" aria-expanded="${automationRouteDetailsExpanded}"><span data-route-details-toggle-label>${automationRouteDetailsExpanded ? "Hide details" : "Show details"}</span><span data-route-details-toggle-icon aria-hidden="true">${automationRouteDetailsExpanded ? "⌃" : "⌄"}</span></button></div><div id="automation-route-details"></div></section><p class="panel-description">Run ${escapeHtml(report.runId || "")} · ${escapeHtml(report.startedAt || "")}${automationRunning ? " · updating as checks finish" : report.finishedAt ? ` · completed ${escapeHtml(report.finishedAt)}` : ""}${report.cancelled ? " · cancelled" : ""}${report.resolvedIssueCount ? ` · ${report.resolvedIssueCount} issue(s) resolved automatically` : ""}</p>`;
    bindAutomationWebVitals(target);
    bindAutomationRouteDetailsToggle(report);
  }

  function updateAutomationDeleteButton() {
    const button = el("delete-automation-issues");
    if (button) button.disabled = automationSelectedIssueIds.size === 0;
  }

  function updateAutomationCopyButton(visibleIssues = []) {
    const button = el("copy-automation-issues");
    if (button) button.disabled = visibleIssues.length === 0;
  }

  function renderAutomationIssues(items = automationIssues) {
    automationIssues = Array.isArray(items) ? items : [];
    const knownIds = new Set(automationIssues.map((issue) => String(issue.id || "")));
    [...automationSelectedIssueIds].forEach((id) => { if (!knownIds.has(id)) automationSelectedIssueIds.delete(id); });
    const counts = Object.fromEntries(automationIssueBuckets.map((bucket) => [bucket, 0]));
    automationIssues.forEach((issue) => {
      const bucket = automationIssueBuckets.includes(issue.bucket) ? issue.bucket : "info";
      counts[bucket] += 1;
    });
    const tabs = el("automation-issue-tabs");
    if (tabs) {
      tabs.innerHTML = [{ bucket: "all", label: "All", count: automationIssues.length }, ...automationIssueBuckets.map((bucket) => ({ bucket, label: bucket[0].toUpperCase() + bucket.slice(1), count: counts[bucket] }))]
        .map(({ bucket, label, count }) => `<button class="automation-issue-tab${automationIssueBucket === bucket ? " active" : ""}" type="button" data-issue-bucket="${bucket}" aria-selected="${automationIssueBucket === bucket}">${label}<span>${count}</span></button>`).join("");
      tabs.querySelectorAll("[data-issue-bucket]").forEach((button) => button.addEventListener("click", () => {
        automationIssueBucket = button.dataset.issueBucket || "all";
        renderAutomationIssues(automationIssues);
      }));
    }
    const target = el("automation-issues");
    if (!target) return;
    const visibleIssues = automationIssueBucket === "all" ? automationIssues : automationIssues.filter((issue) => (automationIssueBuckets.includes(issue.bucket) ? issue.bucket : "info") === automationIssueBucket);
    updateAutomationCopyButton(visibleIssues);
    if (!visibleIssues.length) { target.innerHTML = `<div class="empty">No ${automationIssueBucket === "all" ? "active" : escapeHtml(automationIssueBucket)} issues.</div>`; updateAutomationDeleteButton(); return; }
    target.innerHTML = visibleIssues.map((issue) => {
      const issueId = String(issue.id || "");
      const rawTimestamp = String(issue.lastSeen || "");
      const timestamp = formatAutomationTimestamp(rawTimestamp);
      return `<article class="automation-issue"><input class="automation-issue-check" aria-label="Select issue ${escapeHtml(issueId)}" type="checkbox" value="${escapeHtml(issueId)}"${automationSelectedIssueIds.has(issueId) ? " checked" : ""}><span><strong>${escapeHtml(issue.bucket || issue.severity || "warning")} · ${escapeHtml(issue.category || "issue")}</strong><small>${escapeHtml(issue.target || "")} · ${escapeHtml(issue.method || "GET")} ${escapeHtml(issue.path || "")} · HTTP ${issue.httpStatus || "—"}<br>${escapeHtml(issue.message || "")}</small></span><div class="automation-issue-meta"><time datetime="${escapeHtml(rawTimestamp)}" title="${escapeHtml(rawTimestamp)}">${Number(issue.occurrences) || 1} occurrence(s)<br><span>${escapeHtml(timestamp)}</span></time><button class="button secondary automation-copy-issue" type="button" data-issue-id="${escapeHtml(issueId)}">Copy JSON</button></div></article>`;
    }).join("");
    target.querySelectorAll(".automation-issue-check").forEach((checkbox) => checkbox.addEventListener("change", () => {
      if (checkbox.checked) automationSelectedIssueIds.add(checkbox.value);
      else automationSelectedIssueIds.delete(checkbox.value);
      updateAutomationDeleteButton();
    }));
    target.querySelectorAll(".automation-copy-issue").forEach((button) => button.addEventListener("click", async () => {
      const issue = automationIssues.find((entry) => String(entry.id || "") === button.dataset.issueId);
      if (!issue) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(issue, null, 2));
        showNotice("Issue details copied as JSON.");
      } catch (error) {
        showNotice(error.message || "The issue details could not be copied.");
      }
    }));
    updateAutomationDeleteButton();
  }

  function formatAutomationTimestamp(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || "Unknown time";
    return date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  function renderAutomationComparison(value = automationComparison) {
    const target = el("automation-comparison");
    if (!target) return;
    automationComparison = value || null;
    const comparison = value?.comparison;
    if (!comparison) {
      target.innerHTML = '<div class="empty">Save at least two completed automation runs to compare them here.</div>';
      return;
    }
    const formatRun = (run) => run ? `${escapeHtml(run.startedAt || "Unknown time")} · ${escapeHtml(run.runId || "Unknown run")}` : "Unknown run";
    const issueMarkup = (items, emptyMessage) => items.length ? `<div class="automation-comparison-issues">${items.map((issue) => `<article class="automation-comparison-issue"><div><strong>${escapeHtml(issue.bucket || issue.severity || "issue")} · ${escapeHtml(issue.category || "other")}</strong><small>${escapeHtml(issue.target || "")} · ${escapeHtml(issue.method || "GET")} ${escapeHtml(issue.path || "")} · HTTP ${issue.httpStatus || "—"}</small><p>${escapeHtml(issue.message || "")}</p></div><button class="button secondary automation-copy-comparison" type="button" data-issue-id="${escapeHtml(issue.id || "")}">Copy JSON</button></article>`).join("")}</div>` : `<div class="empty">${escapeHtml(emptyMessage)}</div>`;
    const renderScope = (title, scope) => `<section class="automation-comparison-scope"><div class="panel-heading"><h3>${title}</h3></div><div class="automation-comparison-summary"><div class="automation-summary-card"><small>New issues found</small><strong>${scope.newIssues.length}</strong></div><div class="automation-summary-card"><small>Fully fixed issues</small><strong>${scope.fixedIssues.length}</strong></div><div class="automation-summary-card"><small>Still present</small><strong>${scope.unchangedIssues.length}</strong></div></div><div class="automation-comparison-grid"><section class="automation-chart"><h3>New issues found</h3>${issueMarkup(scope.newIssues, "No new issues were found.")}</section><section class="automation-chart"><h3>Fully fixed issues</h3>${issueMarkup(scope.fixedIssues, "No issues were fully fixed in the latest run.")}</section></div></section>`;
    const healthScope = comparison.health || { newIssues: comparison.newIssues || [], fixedIssues: comparison.fixedIssues || [], unchangedIssues: comparison.unchangedIssues || [] };
    const flowScope = comparison.flows || { newIssues: [], fixedIssues: [], unchangedIssues: [] };
    const comparisonIssues = [...healthScope.newIssues, ...healthScope.fixedIssues, ...healthScope.unchangedIssues, ...flowScope.newIssues, ...flowScope.fixedIssues, ...flowScope.unchangedIssues];
    target.innerHTML = `<div class="automation-comparison-runs"><div><small>Latest saved run</small><strong>${formatRun(comparison.current)}</strong></div><span aria-hidden="true">vs</span><div><small>Previous saved run</small><strong>${formatRun(comparison.previous)}</strong></div></div>${renderScope("Page health changes", healthScope)}${renderScope("Page flow changes", flowScope)}`;
    target.querySelectorAll(".automation-copy-comparison").forEach((button) => button.addEventListener("click", async () => {
      const issue = comparisonIssues.find((entry) => entry.id === button.dataset.issueId);
      if (!issue) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(issue, null, 2));
        showNotice("Issue details copied as JSON.");
      } catch (error) {
        showNotice(error.message || "The issue details could not be copied.");
      }
    }));
  }

  async function refreshAutomationComparison() {
    if (currentState?.authorization?.mode !== "admin" || typeof api.getPageAutomationComparison !== "function") return;
    const target = el("automation-comparison");
    if (!target) return;
    try {
      const value = await api.getPageAutomationComparison();
      renderAutomationComparison(value);
    } catch (error) {
      target.innerHTML = `<div class="diagnostics-summary fail"><strong>Comparison unavailable</strong><span>${escapeHtml(error.message || "The automation comparison could not be loaded.")}</span></div>`;
    }
  }

  async function refreshAutomationState() {
    if (currentState?.authorization?.mode !== "admin" || typeof api.getPageAutomationState !== "function") return;
    try {
      if (typeof api.getPageFlowCatalog === "function" && !pageFlowCatalog.length) renderPageFlowCatalog(await api.getPageFlowCatalog());
      const state = await api.getPageAutomationState();
      automationFolder = state.folder || automationFolder;
      el("automation-storage-folder").textContent = automationFolder || "Results/Automation";
      renderAutomationIssues(state.activeIssues || []);
    } catch (error) {
      if (currentState?.authorization?.mode === "admin") showNotice(error.message || "The saved automation state could not be loaded.");
    }
  }

  async function refreshAndroidDeviceState({ manual = false } = {}) {
    const readState = typeof api.refreshAndroidDeviceState === "function" ? api.refreshAndroidDeviceState : api.getAndroidDeviceState;
    if (currentState?.authorization?.mode !== "admin" || typeof readState !== "function") return;
    if (androidDeviceCheckInFlight) return androidDeviceState;
    androidDeviceCheckInFlight = true;
    if (manual) {
      androidDeviceRefreshing = true;
      renderAndroidDeviceState(androidDeviceState);
    }
    try {
      const state = await readState();
      renderAndroidDeviceState(state);
      if (manual) showNotice(state.connected ? `Android device is connected: ${state.model || state.serial || "device"}.` : (state.message || "No Android device is connected."));
      return state;
    } catch (error) {
      const state = { connected: false, connecting: false, platform: "android", connectionStage: "failed", connectionFailureStage: "check-devices", message: error.message || "Android device state is unavailable." };
      renderAndroidDeviceState(state);
      if (manual) showNotice(state.message);
      return state;
    } finally {
      androidDeviceCheckInFlight = false;
      if (manual) {
        androidDeviceRefreshing = false;
        renderAndroidDeviceState(androidDeviceState);
      }
    }
  }

  brand?.addEventListener("click", (event) => {
    if (typeof api?.openWebsiteHome !== "function") return;
    event.preventDefault();
    api.openWebsiteHome().catch((error) => showNotice(error.message || "The NativeMedia Agent website could not be opened."));
  });

  function renderUpdateReleaseList(value = {}) {
    const container = el("agent-update-releases");
    if (!container) return;
    const releases = Array.isArray(value.releaseList) ? value.releaseList.filter((release) => release?.version && release?.url) : [];
    container.classList.toggle("hidden", !releases.length);
    container.innerHTML = releases.map((release) => {
      const updateType = release.updateType === "full" ? "Full installer" : "In-app installer";
      const followupNote = release.followsFullRelease ? "Marked full because it follows a full installer release." : release.declaredUpdateType === "runtime" ? "The in-app installer updates processing without replacing the app." : "";
      const note = followupNote ? `<small>${escapeHtml(followupNote)}</small>` : "";
      return `<article class="update-release"><div class="update-release-details"><button class="update-release-version" type="button" data-release-version="${escapeHtml(release.version)}">v${escapeHtml(release.version)}</button><div class="update-release-meta"><strong>${updateType}</strong>${release.releaseDate ? ` · ${escapeHtml(new Date(release.releaseDate).toLocaleDateString())}` : ""}${note}</div></div><button class="button secondary" type="button" data-release-version="${escapeHtml(release.version)}">Download full installer</button></article>`;
    }).join("");
  }

  function renderMandatoryUpdate(mandatory = null, updateValue = lastUpdateState) {
    const overlay = el("mandatory-update-overlay");
    const title = el("mandatory-update-title");
    const message = el("mandatory-update-message");
    const deadline = el("mandatory-update-deadline");
    const action = el("mandatory-update-action");
    const check = el("mandatory-update-check");
    if (!overlay || !title || !message || !deadline || !action || !check) return;
    const authorization = currentState?.authorization || {};
    const state = mandatory || authorization.mandatoryUpdate || null;
    const required = Boolean(state?.required || authorization.mandatoryUpdateRequired);
    overlay.classList.toggle("hidden", !required);
    el("dashboard-content")?.toggleAttribute("inert", required);
    el("dashboard-tabs")?.toggleAttribute("inert", required);
    document.querySelector(".topbar")?.toggleAttribute("inert", required);
    document.body.classList.toggle("mandatory-update-active", required);
    if (!required) {
      action.dataset.mandatoryAction = "";
      check.disabled = true;
      return;
    }
    const targetRelease = Array.isArray(updateValue?.releaseList)
      ? updateValue.releaseList.find((release) => release?.version === state?.targetVersion)
      : null;
    const fullRequired = updateValue?.status === "full-required"
      || updateValue?.updateType === "full"
      || targetRelease?.updateType === "full"
      || updateValue?.kind === "electron"
      || (state?.required && updateValue?.kind !== "runtime");
    const installReady = updateValue?.status === "downloaded";
    title.textContent = state?.targetVersion ? `Update the app to continue · v${String(state.targetVersion).replace(/^v/i, "")}` : "Update the app to continue";
    message.textContent = installReady
      ? "The update is ready. Restart the agent now to install it and unlock the dashboard."
      : fullRequired
        ? "Download and install the latest release before using the agent again."
        : "This update is required before local processing, login, or Admin access can continue.";
    deadline.textContent = state?.deadlineAt ? `The update grace period ended on ${new Date(state.deadlineAt).toLocaleString()}.` : "The update grace period has ended.";
    action.textContent = installReady ? "Restart and install" : fullRequired ? "Download full installer" : "Update now";
    action.dataset.mandatoryAction = installReady ? "install" : fullRequired ? "download-installer" : "download";
    action.disabled = false;
    check.disabled = false;
    check.textContent = "Check for new update";
  }

  function renderUpdate(value = {}) {
    lastUpdateState = value || {};
    renderMandatoryUpdate(lastUpdateState.mandatoryUpdate, lastUpdateState);
    const panel = el("agent-update-panel");
    const title = el("agent-update-title");
    const message = el("agent-update-message");
    const action = el("agent-update-action");
    const progress = el("agent-update-progress");
    const progressBar = el("agent-update-progress-bar");
    const guidance = el("agent-update-guidance");
    if (!panel || !title || !message || !action || !progress || !progressBar) return;
    const status = value.status || "unavailable";
    renderUpdateReleaseList(value);
    const hasReleaseList = Array.isArray(value.releaseList) && value.releaseList.length > 0;
    if (updateDismissTimer) window.clearTimeout(updateDismissTimer);
    updateDismissTimer = null;
    const fullRequired = status === "full-required" || value.updateType === "full";
    const runtime = value.kind === "runtime" && !fullRequired;
    const visible = hasReleaseList || ["checking", "available", "up-to-date", "downloading", "downloaded", "error", "manual", "full-required"].includes(status);
    panel.classList.toggle("hidden", !visible);
    panel.classList.toggle("update-error", status === "error" || status === "manual");
    panel.classList.toggle("update-full-required", status === "full-required");
    panel.classList.toggle("update-ready", status === "downloaded");
    progress.classList.toggle("hidden", status !== "downloading");
    progressBar.style.width = `${Math.max(0, Math.min(100, Number(value.progress) || 0))}%`;
    if (guidance) guidance.classList.toggle("hidden", value.platform !== "darwin" || !["manual", "full-required"].includes(status));
    if (status === "checking") {
      title.textContent = runtime ? "Checking for verified processing updates" : "Checking for agent updates";
      message.textContent = runtime ? "Checking the latest signed runtime package…" : "Checking the latest signed release…";
      action.textContent = "Checking…";
      action.dataset.action = "";
      action.disabled = true;
    } else if (status === "available") {
      title.textContent = runtime ? `Verified processing update available${value.version ? ` · v${value.version}` : ""}` : `Full agent update available${value.version ? ` · v${value.version}` : ""}`;
      message.textContent = runtime ? "Download the verified processing package. The Electron application will not be replaced." : "Download the full signed agent update. The application will be replaced after you restart and install it.";
      action.textContent = "Update now";
      action.dataset.action = "download";
      action.disabled = false;
    } else if (status === "downloading") {
      title.textContent = runtime ? `Downloading verified processing update${value.version ? ` · v${value.version}` : ""}` : `Downloading full agent update${value.version ? ` · v${value.version}` : ""}`;
      message.textContent = `${Math.max(0, Math.min(100, Math.round(Number(value.progress) || 0)))}% downloaded. Keep the dashboard open until the download completes.`;
      action.textContent = "Downloading…";
      action.dataset.action = "";
      action.disabled = true;
    } else if (status === "downloaded") {
      title.textContent = runtime ? `Verified processing update ready${value.version ? ` · v${value.version}` : ""}` : `Full agent update ready${value.version ? ` · v${value.version}` : ""}`;
      message.textContent = runtime ? "The runtime package passed SHA-256 and Ed25519 verification. Restart the agent to activate it." : "The update is downloaded and will be verified before installation. Restart the agent to finish.";
      action.textContent = "Restart and install";
      action.dataset.action = "install";
      action.disabled = false;
    } else if (status === "up-to-date") {
      title.textContent = runtime ? `Verified processing runtime is up to date${value.version ? ` · v${value.version}` : ""}` : `Agent is up to date${value.version ? ` · v${value.version}` : ""}`;
      message.textContent = runtime ? "This installation already has the latest verified processing runtime." : "This installation already has the latest agent release.";
      action.textContent = "Check again";
      action.dataset.action = "check";
      action.disabled = false;
      updateDismissTimer = window.setTimeout(() => {
        panel.classList.add("hidden");
        updateDismissTimer = null;
      }, 10000);
    } else if (status === "manual") {
      title.textContent = "Update manually from GitHub Releases";
      message.textContent = value.error || "Automatic macOS updates require an Apple Developer ID signed build.";
      action.textContent = "Open latest release";
      action.dataset.action = "open-release";
      action.disabled = false;
    } else if (status === "full-required") {
      title.textContent = `Full agent update required${value.version ? ` · v${value.version}` : ""}`;
      message.textContent = value.error || "This release changes the desktop application and cannot be installed by the in-app runtime updater. Download and install the latest release from GitHub Releases.";
      action.textContent = "Download full installer";
      action.dataset.action = "download-installer";
      action.disabled = false;
    } else {
      title.textContent = "Agent update check failed";
      message.textContent = value.error || "The latest release could not be checked. Check your internet connection and try again.";
      action.textContent = "Check again";
      action.dataset.action = "check";
      action.disabled = false;
    }
  }

  function formatRemaining(value) {
    if (value === null || value === undefined) return "—";
    const milliseconds = Number(value);
    const totalSeconds = Number.isFinite(milliseconds) ? Math.max(0, Math.ceil(milliseconds / 1000)) : 0;
    if (!totalSeconds) return "Expired";

    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];

    if (days) parts.push(`${days}d`);
    if (days || hours) parts.push(`${hours}h`);
    if (days || hours || minutes) parts.push(`${minutes}m`);
    parts.push(`${String(seconds).padStart(2, "0")}s`);
    return parts.join(" ");
  }

  function render(state) {
    currentState = state || {};
    const authorization = currentState.authorization || {};
    renderMandatoryUpdate(authorization.mandatoryUpdate, lastUpdateState);
    const mode = authorization.mode || "locked";
    const labels = { admin: "Admin access", activation: "Activated license", trial: "Trial active", locked: "Locked" };
    const pill = el("connection-pill");
    const deviceId = authorization.deviceId || currentState.deviceId || "Unavailable";
    const appVersion = currentState.appVersion || currentState.currentVersion || currentState.agentVersion || "Unavailable";
    const deviceIdElement = el("device-id");
    const versionElement = el("agent-version");
    if (deviceIdElement) {
      deviceIdElement.textContent = deviceId;
      deviceIdElement.title = deviceId;
    }
    if (versionElement) versionElement.textContent = appVersion === "Unavailable" ? appVersion : `v${appVersion.replace(/^v/i, "")}`;
    pill.textContent = currentState.running ? "Agent running" : "Agent stopped";
    pill.classList.toggle("ready", Boolean(currentState.running));
    pill.classList.toggle("status-running", Boolean(currentState.running));
    pill.classList.toggle("status-stopped", !currentState.running);
    el("authorization-title").textContent = labels[mode] || "Locked";
    el("authorization-message").textContent = !authorization.legalAccepted ? "Accept the Privacy Policy and Terms & Conditions below before starting processing or logging in." : mode === "locked" ? (authorization.activationReloginAvailable ? "The activation session is logged out. Log in again to continue; its original expiry time is unchanged." : authorization.activationSessionLimitReached ? "The real activation time is exhausted by the active browser sessions. End a session to restore the real remaining time." : authorization.trialAvailable ? "A five-minute trial is available and starts on the first local processing session." : "Admin login or a valid activation code is required for processing.") : mode === "trial" ? "Your one-time trial is active on this installation." : mode === "activation" ? "This installation is authorized by a signed license." : "Unlimited local processing is unlocked until logout.";
    el("countdown").textContent = mode === "admin" ? "Unlimited" : formatRemaining(authorization.remainingMs);
    const showActivationTimer = mode !== "admin" && Boolean(authorization.activationId);
    el("timer-info").classList.toggle("hidden", !showActivationTimer);
    el("original-countdown").classList.toggle("hidden", !showActivationTimer);
    el("timer-rule").classList.toggle("hidden", !showActivationTimer || !el("timer-rule").dataset.open);
    if (showActivationTimer) el("original-countdown").textContent = `Original time remaining: ${formatRemaining(authorization.activationOriginalRemainingMs)}`;
    const badge = el("mode-badge"); badge.textContent = labels[mode] || "Locked"; badge.className = `badge ${mode}`;
    const legalAccepted = Boolean(authorization.legalAccepted);
    // Admin sessions do not need the activation/request controls. Keep the
    // panel in the DOM so it can return immediately when Admin logs out.
    el("authorization-panel").classList.toggle("hidden", mode === "admin");
    el("legal-consent").classList.toggle("hidden", legalAccepted);
    if (legalAccepted) el("legal-consent-checkbox").checked = false;
    el("accept-legal-button").disabled = legalAccepted || !el("legal-consent-checkbox").checked;
    el("locked-help").classList.toggle("hidden", mode !== "locked" || !authorization.trialAvailable);
    document.querySelectorAll("#login-form input, #login-form button, #activation-form textarea, #activation-form button, #license-request-form input, #license-request-form button").forEach((control) => { control.disabled = !legalAccepted; });
    const activationReloginAvailable = Boolean(authorization.activationReloginAvailable);
    const activationSessionVisible = mode === "activation" || (mode === "locked" && activationReloginAvailable);
    el("activation-code-block").classList.toggle("hidden", activationSessionVisible);
    el("activation-session-access").classList.toggle("hidden", !activationSessionVisible);
    if (activationSessionVisible) {
      const sessionActive = mode === "activation";
      el("activation-session-title").textContent = sessionActive ? "Activation session active" : "Activation session logged out";
      el("activation-session-message").textContent = sessionActive
        ? "Logging out ends this agent's browser sessions, but the activation expiry time will continue running."
        : `Log in again to resume processing. Time remaining: ${formatRemaining(authorization.remainingMs)}. The one-time code is not needed again.`;
      el("activation-session-button").textContent = sessionActive ? "Log out activation" : "Log in again";
      el("activation-session-button").disabled = !legalAccepted;
    }
    el("admin-access").classList.toggle("hidden", mode === "admin");
    el("logout-access").classList.toggle("hidden", mode !== "admin");
    const trialButton = el("start-trial-button");
    const trialVisible = mode === "locked" && Boolean(authorization.trialAvailable) && !authorization.activationId;
    trialButton.classList.toggle("hidden", !trialVisible);
    trialButton.disabled = !legalAccepted || !trialVisible;
    trialButton.title = legalAccepted ? "Start the one-time five-minute trial on this installation." : "Accept the Privacy Policy and Terms & Conditions first.";
    trialButton.textContent = legalAccepted ? "Start 5-minute trial" : "Accept terms to start trial";
    el("admin-control-button").textContent = mode === "admin" ? "Admin access" : "Admin login";
    el("admin-control-button").classList.toggle("active", mode === "admin");
    renderLicenseRequest();
    renderLicenseOwnerPanel(currentState);
    renderSessions(currentState.sessions || []);
    renderCapabilities(currentState.capabilities || {});
    renderLicenseServer(licenseServerState, currentState?.authorization?.mode === "admin");
    renderAutomationAccess(currentState);
    if (currentState?.authorization?.mode === "admin") refreshAutomationState();
  }

  function setLicenseServerNotice(message, kind = "") {
    licenseServerNotice = String(message || "");
    licenseServerNoticeKind = kind;
    const notice = el("license-server-notice");
    if (!notice) return;
    notice.textContent = licenseServerNotice;
    notice.className = `license-server-notice ${licenseServerNoticeKind} ${licenseServerNotice ? "" : "hidden"}`.trim();
  }

  function isClientLicensingReachable(value = {}) {
    if (value.ownerConfigured === true) return false;
    const publicDatabase = value.publicDatabase || {};
    return value.publicHealthy === true && publicDatabase.healthy !== false;
  }

  function renderLicenseServer(value = {}, visible = false) {
    licenseServerState = value || {};
    const panel = el("license-server-panel");
    const ownerMachine = value.ownerConfigured === true;
    const clientInstallation = !ownerMachine;
    // Admin should be able to inspect the online licensing endpoint from any
    // installation. SSD/Tailscale controls belong only to the owner Mac; a
    // client laptop must not look broken merely because it has no SSD.
    if (panel) panel.classList.toggle("hidden", !visible);
    if (!visible) return;
    const badge = el("license-server-badge");
    const message = el("license-server-message");
    const startButton = el("start-license-server");
    const stopButton = el("stop-license-server");
    const recoverButton = el("recover-license-database");
    const repairButton = el("repair-license-proxy");
    if (!badge || !message || !startButton || !stopButton) return;
    const healthy = Boolean(value.healthy);
    const publicConfigured = Boolean(value.publicUrl);
    const publicHealthy = value.publicHealthy === null || value.publicHealthy === undefined ? null : Boolean(value.publicHealthy);
    const database = value.database || {};
    const publicDatabase = value.publicDatabase || {};
    const mounted = Boolean(value.ssdMounted);
    const tailscale = value.tailscale || {};
    const localDatabaseBroken = ownerMachine && database.healthy === false;
    const publicDatabaseBroken = publicConfigured && publicDatabase.healthy === false;
    const fullyReachable = clientInstallation
      ? isClientLicensingReachable(value)
      : healthy && !localDatabaseBroken && (!publicConfigured || (publicHealthy !== false && !publicDatabaseBroken));
    // A client has no local licensing server by design. Clear an old local
    // error as soon as its public HTTPS/proxy health is confirmed instead of
    // leaving the misleading "server is not running" notice visible.
    if (clientInstallation && fullyReachable && licenseServerNoticeKind === "error") {
      licenseServerNotice = "";
      licenseServerNoticeKind = "";
    }
    setLicenseServerNotice(licenseServerNotice, licenseServerNoticeKind);
    const autoStartStatus = value.autoStartStatus || "";
    const waitingForSsd = ownerMachine && autoStartStatus === "waiting-for-ssd";
    const starting = ownerMachine && autoStartStatus === "starting";
    badge.textContent = clientInstallation
      ? !publicConfigured ? "Online licensing not configured" : fullyReachable ? "Online licensing connected" : publicHealthy === null ? "Checking online licensing" : "Online licensing unavailable"
      : waitingForSsd ? "Waiting for licensing SSD" : starting ? "Starting" : database.status === "malformed" ? "Database needs recovery" : !mounted ? "SSD not mounted" : !healthy ? "Stopped" : fullyReachable ? "Running" : "Public endpoint unavailable";
    const statusIndicator = clientInstallation
      ? fullyReachable ? "status-running" : "status-warning"
      : waitingForSsd || starting ? "status-warning" : database.status === "malformed" || !mounted || !healthy ? "status-stopped" : fullyReachable ? "status-running" : "status-warning";
    badge.className = `badge ${clientInstallation ? fullyReachable ? "ready" : "warning" : waitingForSsd || starting ? "warning" : database.status === "malformed" || !mounted || !healthy ? "error" : fullyReachable ? "ready" : "warning"} ${statusIndicator}`;
    message.textContent = clientInstallation
      ? fullyReachable
        ? `This client installation is connected to the owner's licensing service${value.publicHealthSource === "website-proxy" ? " through the website fallback" : ""}. The SSD and Tailscale controls are available only on the owner's Mac.`
        : !publicConfigured
          ? "This client installation has no online licensing endpoint. Install the latest agent release or configure the owner's public HTTPS URL."
          : publicDatabaseBroken
            ? `The owner's public HTTPS endpoint is reachable, but its licensing database reported an error: ${publicDatabase.error || "database disk image is malformed"}.`
            : "This client installation cannot reach the owner's licensing service right now. The agent will use the website fallback when direct Tailscale access is unavailable."
      : waitingForSsd
      ? "Waiting for the licensing SSD. The server will start automatically when the configured storage path becomes available."
      : starting
      ? "Starting the licensing server automatically. The dashboard will update when it is ready."
      : database.status === "malformed"
      ? `The licensing database is malformed. Use Recover database to create a validated replacement; the original file will be preserved as a backup.${database.error ? ` (${database.error})` : ""}`
      : healthy && !value.managed
      ? "The licensing service is reachable, but it was started outside this agent. Stop that process first, then start it here so this dashboard can manage it."
      : healthy
      ? tailscale.opened
        ? "The licensing service is reachable locally. Tailscale was opened because it was not running; wait for it to connect before checking the public endpoint."
        : tailscale.installed === false
          ? `The licensing service is reachable at ${value.url || "http://127.0.0.1:4900"}, but Tailscale is not installed. Install Tailscale to make the public endpoint reachable.`
          : `The licensing service is reachable at ${value.url || "http://127.0.0.1:4900"}. Tailscale Funnel can forward to it using its saved configuration.`
      : value.error || (mounted ? "The licensing service is not running. Click Start licensing server after the SSD is mounted." : "Connect the Sandisk Exf licensing SSD, then click Start licensing server.");
    el("license-server-url").textContent = clientInstallation ? "Owner machine only" : value.url || "http://127.0.0.1:4900";
    el("license-server-local-status").textContent = clientInstallation ? "Not applicable" : healthy ? "Connected" : "Unavailable";
    el("license-server-storage").textContent = clientInstallation ? "Owner machine only" : value.dataDir || "/Volumes/Sandisk Exf/MediaToolboxLicensing";
    el("license-server-tailscale-status").textContent = clientInstallation ? "Not applicable" : tailscale.supported === false
      ? "Not applicable"
      : tailscale.installed === false
        ? "Not installed"
        : tailscale.opened && !tailscale.running
          ? "Opened; connecting"
          : tailscale.running
            ? "Running"
            : tailscale.error
              ? "Check failed"
              : "Not running";
    el("license-server-public-url").textContent = value.publicUrl || "Configured by Tailscale Funnel";
    el("license-server-public-status").textContent = !publicConfigured ? "Not configured" : publicHealthy === true ? "Connected" : publicHealthy === false ? "Unavailable" : "Checking";
    const proxyConfigured = publicConfigured && Boolean(value.publicProxyUrl);
    const proxyHealthy = value.publicProxyHealthy === null || value.publicProxyHealthy === undefined ? null : Boolean(value.publicProxyHealthy);
    const databaseLabel = (status) => {
      if (status?.status === "healthy" || status?.healthy === true) return "Healthy";
      if (status?.status === "malformed") return "Malformed · recovery available";
      if (status?.status === "not-applicable") return "Not applicable";
      if (status?.status === "not-created") return "Not created";
      if (status?.status === "checking") return "Checking";
      if (status?.status === "unavailable") return "Unavailable";
      return status?.error ? "Error" : "Checking";
    };
    el("license-server-database-status").textContent = clientInstallation ? "Not applicable" : databaseLabel(database);
    el("license-server-public-database-status").textContent = !publicConfigured ? "Not configured" : databaseLabel(publicDatabase);
    el("license-server-proxy-status").textContent = !publicConfigured ? "Not applicable" : !proxyConfigured ? "Not configured" : proxyHealthy === true ? "Connected" : proxyHealthy === false ? "Unavailable" : "Checking";
    const dataDir = value.dataDir || "/Volumes/Sandisk Exf/MediaToolboxLicensing";
    const command = `LICENSE_DATA_DIR=${shellQuote(dataDir)} npm run license-server`;
    const commandElement = el("license-server-command");
    if (commandElement) commandElement.textContent = command;
    startButton.disabled = healthy || starting || database.status === "malformed" || !ownerMachine || !mounted || value.available === false;
    startButton.textContent = healthy ? "Licensing server running" : starting ? "Starting licensing server" : database.status === "malformed" ? "Recover database first" : ownerMachine ? "Start licensing server" : "Owner machine only";
    const serverRunning = healthy || Boolean(value.managed) || starting;
    const managedByAgent = Boolean(value.managed);
    // Keep the control visible while an owner server is running so the
    // dashboard never looks as if Stop is missing. An externally started
    // process is deliberately not killable from here; only the child spawned
    // by this agent can be stopped safely.
    stopButton.classList.toggle("hidden", !ownerMachine || !serverRunning);
    // Automatic startup may still be between the SSD/Tailscale checks and
    // child-process creation. Keep Stop active throughout that window so an
    // owner can cancel startup instead of waiting for a server they did not
    // ask to run.
    stopButton.disabled = !managedByAgent && !starting;
    stopButton.textContent = starting ? "Stop starting server" : managedByAgent ? "Stop server" : "Stop unavailable";
    stopButton.title = starting
      ? "Cancel the automatic licensing-server start."
      : managedByAgent
        ? "Stop the licensing server managed by this agent."
        : "This licensing server was started outside this agent. Stop that process first.";
    if (recoverButton) {
      const recoverable = ownerMachine && database.status === "malformed" && database.recoverable !== false;
      recoverButton.classList.toggle("hidden", !recoverable);
      recoverButton.disabled = !recoverable;
    }
    if (repairButton) {
      repairButton.classList.toggle("hidden", !ownerMachine);
      repairButton.disabled = !ownerMachine || starting || database.status === "malformed" || !mounted || value.available === false;
      repairButton.title = "Reapply the owner Mac's Tailscale Funnel route and recheck the website proxy.";
    }
  }

  function shellQuote(value) {
    return `'${String(value || "").replace(/'/g, "'\\''")}'`;
  }

  async function refreshLicenseServer() {
    if (!api.getLicenseServerState || currentState?.authorization?.mode !== "admin") return;
    try {
      renderLicenseServer(await api.getLicenseServerState(), true);
    } catch (error) {
      renderLicenseServer({ healthy: false, ssdMounted: false, error: error.message || "The licensing server status could not be checked." }, true);
    }
  }

  function persistLicenseRequest() {
    try {
      if (licenseRequest) localStorage.setItem("media-toolbox-agent-license-request", JSON.stringify(licenseRequest));
      else localStorage.removeItem("media-toolbox-agent-license-request");
    } catch { /* dashboard storage may be unavailable */ }
  }

  function setLicenseRequest(value) {
    licenseRequest = value;
    persistLicenseRequest();
    renderLicenseRequest();
  }

  function renderLicenseRequest() {
    const block = el("license-request-block");
    const status = el("license-request-status");
    const button = el("request-activation-button");
    const originInput = el("license-origin");
    if (!block || !status || !button || !originInput) return;
    const mode = currentState?.authorization?.mode || "locked";
    const legalAccepted = Boolean(currentState?.authorization?.legalAccepted);
    const available = Boolean(licenseRequestConfig?.available);
    // Admin can request a license for another user from this dashboard. An
    // active activation already has access, so keep the request form focused
    // on locked, trial, and Admin states.
    block.classList.toggle("hidden", mode === "activation");
    if (!originInput.value && licenseRequestConfig?.suggestedOrigins?.length) originInput.value = licenseRequestConfig.suggestedOrigins[0];
    if (!available) {
      button.disabled = true;
      status.className = "license-request-status";
      status.textContent = "Online license requests are not configured in this agent release.";
      return;
    }
    if (!legalAccepted) {
      button.disabled = true;
      status.className = "license-request-status";
      status.textContent = "Accept the Privacy Policy and Terms & Conditions above before requesting a code.";
      return;
    }
    if (!licenseRequest) {
      button.disabled = false;
      button.textContent = "Request activation code";
      status.className = "license-request-status hidden";
      status.textContent = "";
      return;
    }
    if (licenseRequest.status === "pending") {
      button.disabled = true;
      button.textContent = "Request pending";
      status.className = "license-request-status";
      status.textContent = `Waiting for owner approval for ${licenseRequest.origin || originInput.value}…`;
      return;
    }
    if (licenseRequest.status === "approved" && licenseRequest.code) {
      button.disabled = true;
      button.textContent = "Request approved";
      status.className = "license-request-status approved";
      status.innerHTML = `<strong>Approved.</strong> The owner issued a one-time code for <code>${escapeHtml(licenseRequest.origin || originInput.value)}</code>.<div class="license-request-code"><code>${escapeHtml(licenseRequest.code)}</code><button class="button secondary" id="copy-request-code" type="button">Copy code</button><button class="button primary" id="activate-request-code" type="button">Activate now</button></div>`;
      el("copy-request-code").addEventListener("click", copyRequestedCode);
      el("activate-request-code").addEventListener("click", activateRequestedCode);
      return;
    }
    if (licenseRequest.status === "declined" || licenseRequest.status === "expired") {
      button.disabled = false;
      button.textContent = "Request activation code";
      status.className = "license-request-status";
      status.textContent = `This request was ${licenseRequest.status}. You can submit a new request.`;
      return;
    }
    button.disabled = false;
    button.textContent = "Request activation code";
    status.className = "license-request-status";
    status.textContent = "No active activation request.";
  }

  function formatLicenseDuration(durationMs) {
    const value = Number(durationMs);
    const option = (licenseRequestConfig?.allowedDurations || []).find((entry) => Number(entry.durationMs) === value);
    if (option) return option.label;
    if (value === 600000) return "10 minutes";
    if (value === 1800000) return "30 minutes";
    if (value === 7200000) return "2 hours";
    if (value === 21600000) return "6 hours";
    if (value === 86400000) return "1 day";
    return "Unsupported duration";
  }

  const auditLabels = {
    "request.created": "Activation requested",
    "request.approved": "Request approved",
    "request.declined": "Request declined",
    "request.expired": "Request expired",
    "license.redeemed": "License redeemed",
    "license.expired": "Code expired",
    "device.activity": "Device activity",
    "admin.login": "Admin login",
    "admin.login.failed": "Failed admin login",
    "admin.logout": "Admin logout",
    "admin.session.expired": "Admin session expired",
  };

  function auditDetailText(item) {
    const details = item.details || {};
    return Object.entries(details)
      .filter(([key, value]) => value !== null && value !== undefined && value !== "" && key !== "userAgent")
      .map(([key, value]) => `${key}: ${value}`)
      .join(" · ");
  }

  function auditOsLabel(item) {
    const details = item.details || {};
    const value = `${details.os || details.platform || ""} ${details.userAgent || ""}`.toLowerCase();
    if (/win32|windows/.test(value)) return "Windows";
    if (/darwin|macos|mac os|macintosh/.test(value)) return "macOS";
    if (/android/.test(value)) return "Android";
    if (/ios|iphone|ipad/.test(value)) return "iOS";
    if (/linux/.test(value)) return "Linux";
    if (/freebsd/.test(value)) return "FreeBSD";
    return "Unknown";
  }

  function auditDeviceInfo(item) {
    const details = item.details || {};
    const deviceId = String(details.deviceId || "").trim();
    const deviceName = String(details.deviceName || details.hostname || "").trim();
    const os = auditOsLabel(item);
    const fallback = String(item.origin || "unknown").trim() || "unknown";
    const key = deviceId ? `id:${deviceId}` : deviceName ? `name:${deviceName}` : `os:${os}:${fallback}`;
    const label = deviceName || (deviceId ? `Device ${deviceId.slice(0, 8)}` : os !== "Unknown" ? `${os} device` : "Unknown device");
    return { key, label, deviceId, deviceName, os };
  }

  function auditTimestamp(item) {
    const numeric = Number(item.createdAt);
    if (Number.isFinite(numeric)) return numeric;
    const parsed = Date.parse(item.createdAt || "");
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function groupedAuditItems(items, search, osFilter, sortBy) {
    const query = String(search || "").trim().toLowerCase();
    const groups = new Map();
    for (const item of items) {
      const info = auditDeviceInfo(item);
      const searchable = [auditLabels[item.event] || item.event || "Audit event", item.origin, info.label, info.deviceId, info.deviceName, info.os, auditDetailText(item)].join(" ").toLowerCase();
      if (query && !searchable.includes(query)) continue;
      if (osFilter !== "all" && info.os !== osFilter) continue;
      let group = groups.get(info.key);
      if (!group) {
        group = { ...info, items: [], latestAt: 0 };
        groups.set(info.key, group);
      }
      group.items.push({ item, info });
      group.latestAt = Math.max(group.latestAt, auditTimestamp(item));
    }
    for (const group of groups.values()) group.items.sort((left, right) => auditTimestamp(right.item) - auditTimestamp(left.item) || Number(right.item.id || 0) - Number(left.item.id || 0));
    return [...groups.values()].sort((left, right) => {
      if (sortBy === "oldest") return left.latestAt - right.latestAt;
      if (sortBy === "events") return right.items.length - left.items.length || right.latestAt - left.latestAt;
      if (sortBy === "device") return left.label.localeCompare(right.label) || right.latestAt - left.latestAt;
      return right.latestAt - left.latestAt;
    });
  }

  function renderLicenseOwnerRequests(items = []) {
    const target = el("license-owner-requests");
    if (!target) return;
    if (!items.length) {
      target.innerHTML = '<div class="empty">No license requests yet.</div>';
      return;
    }
    target.innerHTML = items.map((item) => `<div class="license-owner-row"><div><strong>${escapeHtml(item.requesterLabel || "Website user")}</strong><small>${escapeHtml(item.origin || "")}</small><small>${formatLicenseDuration(item.durationMs)} · Created ${new Date(item.createdAt).toLocaleString()} · expires ${new Date(item.expiresAt).toLocaleString()}</small><small>Status: ${escapeHtml(item.status || "unknown")}</small></div>${item.status === "pending" ? `<div class="panel-actions"><button class="button primary" data-license-request-action="approve" data-license-request-id="${escapeHtml(item.id)}" type="button">Approve</button><button class="button secondary" data-license-request-action="decline" data-license-request-id="${escapeHtml(item.id)}" type="button">Decline</button></div>` : ""}</div>`).join("");
    target.querySelectorAll("[data-license-request-action]").forEach((button) => button.addEventListener("click", () => decideLicenseOwnerRequest(button.dataset.licenseRequestId, button.dataset.licenseRequestAction, button)));
  }

  function renderLicenseOwnerPanel(state) {
    const panel = el("license-owner-panel");
    if (!panel) return;
    const adminAuthenticated = state.authorization?.mode === "admin";
    const licenseAdminAuthenticated = Boolean(state.licenseAdmin?.authenticated);
    panel.classList.toggle("hidden", !adminAuthenticated);
    const auditPanel = el("license-audit-panel");
    if (auditPanel) auditPanel.classList.toggle("hidden", !adminAuthenticated);
    if (!adminAuthenticated) return;
    el("license-owner-status").textContent = licenseAdminAuthenticated ? "Owner session active" : state.licenseAdminError ? "Licensing server unavailable" : "Licensing server login required";
    renderLicenseOwnerRequests(state.licenseRequests || []);
    renderLicenseAudit(state.licenseAudit || [], state.licenseAuditStoragePath || "");
  }

  function renderLicenseAudit(items, storagePath) {
    const target = el("license-audit-events");
    const storage = el("license-audit-storage");
    if (!target) return;
    if (Array.isArray(items)) licenseAuditItems = items;
    if (storagePath !== undefined) licenseAuditStoragePath = storagePath;
    const groups = groupedAuditItems(licenseAuditItems, licenseAuditSearch, licenseAuditOsFilter, licenseAuditSort);
    const controls = el("license-audit-controls");
    const count = el("license-audit-count");
    if (controls) controls.classList.toggle("hidden", !licenseAuditItems.length);
    if (count) count.textContent = `${groups.reduce((total, group) => total + group.items.length, 0)} events · ${groups.length} devices`;
    if (!licenseAuditItems.length) {
      target.innerHTML = '<div class="empty">No audit events yet.</div>';
    } else if (!groups.length) {
      target.innerHTML = '<div class="empty">No matching audit events.</div>';
    } else {
      target.innerHTML = groups.map((group) => `<details class="license-audit-group" open><summary><div class="license-audit-summary"><strong>${escapeHtml(group.label)}</strong><small>${escapeHtml(group.os)}${group.deviceName && group.deviceName !== group.label ? ` · ${escapeHtml(group.deviceName)}` : ""}${group.deviceId ? ` · ID ${escapeHtml(group.deviceId)}` : ""}</small></div><span>${group.items.length} event${group.items.length === 1 ? "" : "s"}</span></summary><div class="license-audit-group-events">${group.items.map(({ item }) => `<div class="license-audit-row"><div><strong>${escapeHtml(auditLabels[item.event] || item.event || "Audit event")}</strong><small>${item.createdAt ? new Date(item.createdAt).toLocaleString() : "—"} · ${escapeHtml(item.origin || "No browser origin")}${item.requestId ? ` · Request ${escapeHtml(String(item.requestId).slice(0, 8))}` : ""}</small><small>${escapeHtml(auditDetailText(item) || "No additional details")}</small></div></div>`).join("")}</div></details>`).join("");
    }
    if (storage) storage.textContent = licenseAuditStoragePath ? `Stored in ${licenseAuditStoragePath}.` : "";
  }

  async function refreshLicenseOwnerRequests() {
    const button = el("refresh-license-requests");
    if (button) button.disabled = true;
    try {
      const [value, audit] = await Promise.all([api.getLicenseRequests(), api.getLicenseAudit ? api.getLicenseAudit() : Promise.resolve({})]);
      renderLicenseOwnerRequests(value.items || []);
      renderLicenseAudit(audit.items || [], audit.storagePath || "");
      showNotice("License requests refreshed.");
    } catch (error) {
      showNotice(error.message || "The license requests could not be loaded.");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function decideLicenseOwnerRequest(requestId, action, button) {
    if (button) button.disabled = true;
    try {
      if (action === "approve") await api.approveLicenseRequest(requestId);
      else await api.declineLicenseRequest(requestId);
      await refreshLicenseOwnerRequests();
      showNotice(action === "approve" ? "License request approved." : "License request declined.");
    } catch (error) {
      showNotice(error.message || "The license request could not be updated.");
      if (button) button.disabled = false;
    }
  }

  function stopLicenseRequestPolling() {
    if (licenseRequestPollTimer) window.clearInterval(licenseRequestPollTimer);
    licenseRequestPollTimer = null;
  }

  async function pollLicenseRequest() {
    if (licenseRequestPollBusy || !licenseRequest?.requestId || !licenseRequest?.requestToken || licenseRequest.status !== "pending") return;
    licenseRequestPollBusy = true;
    try {
      const next = await api.getActivationRequestStatus(licenseRequest.requestId, licenseRequest.requestToken);
      setLicenseRequest({ ...licenseRequest, ...next, origin: next.origin || licenseRequest.origin });
      if (["approved", "declined", "expired", "redeemed"].includes(next.status)) {
        stopLicenseRequestPolling();
        if (next.status === "approved") showNotice("The owner approved your activation request. Activate the code below.");
      }
    } catch (error) {
      showNotice(error.message || "The activation request could not be checked.");
    } finally { licenseRequestPollBusy = false; }
  }

  function startLicenseRequestPolling() {
    stopLicenseRequestPolling();
    pollLicenseRequest();
    licenseRequestPollTimer = window.setInterval(pollLicenseRequest, 3000);
  }

  async function copyRequestedCode() {
    if (!licenseRequest?.code) return;
    try {
      if (api.copyText) await api.copyText(licenseRequest.code);
      else await navigator.clipboard.writeText(licenseRequest.code);
      showNotice("Activation code copied.");
    } catch (error) { showNotice(error.message || "The activation code could not be copied."); }
  }

  async function activateRequestedCode() {
    if (!licenseRequest?.code) return;
    const button = el("activate-request-code");
    if (button) button.disabled = true;
    try {
      render(await api.activate(licenseRequest.code));
      setLicenseRequest({ ...licenseRequest, status: "redeemed", code: null });
      stopLicenseRequestPolling();
      showNotice("Activation completed. This agent is authorized.");
    } catch (error) {
      showNotice(error.message || "The activation code could not be activated.");
      if (button) button.disabled = false;
    }
  }

  function renderSessions(items) {
    const target = el("sessions");
    if (!items.length) { target.innerHTML = '<div class="empty">No connected browser sessions.</div>'; return; }
    target.innerHTML = items.map((session) => `<div class="session"><div><strong>${escapeHtml(session.clientLabel || "Website session")}</strong><small>${escapeHtml(session.origin || "")}</small><small>Connected ${new Date(session.createdAt).toLocaleString()}</small></div><button class="button secondary" data-session-id="${escapeHtml(session.id)}" type="button">End session</button></div>`).join("");
    target.querySelectorAll("[data-session-id]").forEach((button) => button.addEventListener("click", async () => { button.disabled = true; try { render(await api.endSession(button.dataset.sessionId)); } catch (error) { showNotice(error.message || "The session could not be ended."); button.disabled = false; } }));
  }

  function renderCapabilities(capabilities) {
    const target = el("capabilities");
    const entries = [["FFmpeg", capabilities.video?.ffmpeg], ["Image engine", capabilities.image?.sharp || capabilities.image?.imagemagick], ["HEIC / libheif", capabilities.image?.heic || capabilities.image?.libheif], ["MKVToolNix", capabilities.video?.mkvmerge], ["Untrunc", capabilities.video?.untrunc]];
    target.innerHTML = entries.map(([label, ready]) => `<div class="capability ${ready ? "ready" : ""}"><strong>${label}</strong><span>${ready ? "Available" : "Unavailable"}</span></div>`).join("");
  }

  function renderDiagnostics(value = null) {
    const target = el("diagnostics");
    if (!target) return;
    if (!value) {
      target.innerHTML = '<div class="empty">Run the self-test to check this installation.</div>';
      return;
    }
    const checkedAt = value.checkedAt ? new Date(value.checkedAt).toLocaleString() : "now";
    target.innerHTML = `<div class="diagnostics-summary ${value.ok ? "pass" : "fail"}"><strong>${value.ok ? "Self-test completed" : "Self-test found a blocking issue"}</strong><span>Checked ${escapeHtml(checkedAt)}</span></div>${(value.items || []).map((item) => `<div class="diagnostic-row ${escapeHtml(item.status || "warn")}"><span class="diagnostic-status" aria-hidden="true">${item.status === "pass" ? "✓" : item.status === "fail" ? "!" : "~"}</span><div><strong>${escapeHtml(item.label || "Check")}</strong><small>${escapeHtml(item.detail || "No details available.")}</small></div></div>`).join("")}`;
  }

  function escapeHtml(value) { return String(value).replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]); }

  async function refresh() {
    try {
      const state = await api.getState();
      render(state);
      if (state.authorization?.mode === "admin") {
        await refreshLicenseServer();
        if (state.licenseAdmin?.authenticated) await refreshLicenseOwnerRequests();
      }
    } catch (error) {
      showNotice(error.message || "The agent dashboard could not read its state.");
    }
  }

  async function refreshUpdateState() {
    if (!api.getUpdateState) return;
    try { renderUpdate(await api.getUpdateState()); } catch (error) { renderUpdate({ status: "error", error: error.message || "The latest agent release could not be checked." }); }
  }

  function closeAdminModal() {
    el("admin-modal").classList.add("hidden");
    document.body.classList.remove("modal-open");
  }

  function openAdminModal() {
    el("admin-modal").classList.remove("hidden");
    document.body.classList.add("modal-open");
    if (currentState?.authorization?.mode !== "admin") window.setTimeout(() => el("password").focus(), 0);
  }

  el("legal-consent-checkbox").addEventListener("change", (event) => { el("accept-legal-button").disabled = !event.currentTarget.checked; });
  el("legal-consent-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = el("accept-legal-button");
    button.disabled = true;
    showNotice("");
    try {
      render(await api.acceptLegal());
      showNotice("Privacy Policy and Terms & Conditions accepted. You can now start processing or log in.");
    } catch (error) {
      showNotice(error.message || "The legal documents could not be accepted.");
      button.disabled = false;
    }
  });
  el("start-trial-button").addEventListener("click", async () => {
    const button = el("start-trial-button");
    button.disabled = true;
    showNotice("");
    try {
      render(await api.startTrial());
      showNotice("Your five-minute trial has started.");
    } catch (error) {
      showNotice(error.message || "The trial could not be started.");
      button.disabled = false;
    }
  });
  el("check-license-server").addEventListener("click", async () => {
    const button = el("check-license-server");
    button.disabled = true;
    try {
      const value = await api.getLicenseServerState();
      renderLicenseServer(value, true);
      const clientInstallation = value.ownerConfigured !== true;
      const reachable = clientInstallation ? isClientLicensingReachable(value) : value.healthy === true;
      setLicenseServerNotice(
        reachable
          ? clientInstallation ? "The owner's licensing service is reachable." : "The licensing server is reachable."
          : clientInstallation
            ? value.publicDatabase?.error || value.publicProxyError || "The owner's licensing service could not be reached."
            : value.error || "The licensing server is not running.",
        reachable ? "success" : "error",
      );
    } catch (error) {
      renderLicenseServer({ healthy: false, ssdMounted: false, error: error.message || "The licensing server status could not be checked." }, true);
      setLicenseServerNotice(error.message || "The licensing server status could not be checked.", "error");
    } finally { button.disabled = false; }
  });
  el("recover-license-database")?.addEventListener("click", async () => {
    const button = el("recover-license-database");
    if (!confirm("Recover the malformed licensing database? The current database will be preserved as a backup before recovery, and the licensing server will be restarted.")) return;
    button.disabled = true;
    setLicenseServerNotice("Backing up and recovering the licensing database…", "");
    try {
      const value = await api.recoverLicenseDatabase();
      renderLicenseServer(value, true);
      setLicenseServerNotice(value.recovery?.message || "The licensing database was recovered and the server was restarted.", "success");
    } catch (error) {
      setLicenseServerNotice(error.message || "The licensing database could not be recovered. The original file was preserved.", "error");
      await refreshLicenseServer();
    } finally { button.disabled = false; }
  });
  el("start-license-server").addEventListener("click", async () => {
    const button = el("start-license-server");
    button.disabled = true;
    setLicenseServerNotice("");
    try {
      const value = await api.startLicenseServer();
      renderLicenseServer(value, true);
      const tailscale = value.tailscale || {};
      setLicenseServerNotice(
        tailscale.opened
          ? "The SSD licensing server is running. Tailscale was closed, so it was opened. Wait for it to connect, then click Check status."
          : tailscale.installed === false
            ? "The SSD licensing server is running locally, but Tailscale is not installed."
            : tailscale.error
              ? `The SSD licensing server is running locally, but ${tailscale.error}`
              : "The SSD licensing server is running. The saved Tailscale Funnel can now reach it.",
        tailscale.installed === false || tailscale.error ? "error" : "success",
      );
    } catch (error) {
      setLicenseServerNotice(error.message || "The licensing server could not be started.", "error");
      await refreshLicenseServer();
    }
  });
  el("repair-license-proxy")?.addEventListener("click", async () => {
    const button = el("repair-license-proxy");
    button.disabled = true;
    setLicenseServerNotice("Repairing the Tailscale Funnel route and checking the website proxy…", "");
    try {
      const value = await api.repairLicenseProxy();
      renderLicenseServer(value, true);
      setLicenseServerNotice(value.repair?.message || "The public connection repair finished.", value.repair?.status === "connected" ? "success" : "error");
    } catch (error) {
      setLicenseServerNotice(error.message || "The public connection could not be repaired.", "error");
      await refreshLicenseServer();
    } finally { button.disabled = false; }
  });
  el("copy-license-server-command").addEventListener("click", async () => {
    const command = el("license-server-command")?.textContent || "";
    if (!command) return;
    try {
      if (api.copyText) await api.copyText(command);
      else await navigator.clipboard.writeText(command);
      setLicenseServerNotice("Start command copied. Run it from the project folder if the packaged start button cannot be used.", "success");
    } catch (error) {
      setLicenseServerNotice(error.message || "The start command could not be copied.", "error");
    }
  });
  el("stop-license-server").addEventListener("click", async () => {
    const button = el("stop-license-server");
    if (!confirm("Stop the local SSD licensing server? Public license requests will return 502 until it is started again.")) return;
    button.disabled = true;
    try {
      const value = await api.stopLicenseServer();
      renderLicenseServer(value, true);
      setLicenseServerNotice("The licensing server was stopped.", "success");
    } catch (error) {
      setLicenseServerNotice(error.message || "The licensing server could not be stopped.", "error");
      await refreshLicenseServer();
    }
  });
  document.querySelectorAll("[data-license-duration]").forEach((button) => button.addEventListener("click", () => {
    selectedLicenseDurationMs = Number(button.dataset.licenseDuration);
    el("license-duration").value = String(selectedLicenseDurationMs);
    document.querySelectorAll("[data-license-duration]").forEach((option) => {
      const selected = Number(option.dataset.licenseDuration) === selectedLicenseDurationMs;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
  }));
  el("license-request-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = el("request-activation-button");
    button.disabled = true;
    showNotice("");
    try {
      const value = await api.requestActivationCode(el("license-origin").value, selectedLicenseDurationMs);
      setLicenseRequest({ ...value, origin: el("license-origin").value.trim() });
      startLicenseRequestPolling();
      showNotice("Activation request sent. The owner must approve it from the web licensing dashboard.");
    } catch (error) {
      showNotice(error.message || "The activation request could not be created.");
      button.disabled = false;
    }
  });
  el("admin-control-button").addEventListener("click", openAdminModal);
  el("dashboard-tab")?.addEventListener("click", () => setAutomationTab(false));
  el("automation-tab")?.addEventListener("click", () => {
    if (currentState?.authorization?.mode !== "admin") return;
    setAutomationTab(true);
    refreshAutomationState();
  });
  el("release-builder-tab")?.addEventListener("click", () => {
    if (currentState?.authorization?.mode !== "admin") return;
    setReleaseBuilderTab(true);
    refreshReleaseBuilderState();
  });
  el("choose-release-builder-project")?.addEventListener("click", async () => {
    if (currentState?.authorization?.mode !== "admin" || typeof api.chooseReleaseBuilderProject !== "function") return;
    const button = el("choose-release-builder-project");
    button.disabled = true;
    try { renderReleaseBuilderState(await api.chooseReleaseBuilderProject()); } catch (error) { showNotice(error.message || "The source project folder could not be selected."); }
    finally { button.disabled = false; }
  });
  el("start-release-builder")?.addEventListener("click", async () => {
    if (currentState?.authorization?.mode !== "admin" || typeof api.startReleaseBuilder !== "function") return;
    const button = el("start-release-builder");
    const tag = el("release-builder-tag").value.trim();
    const projectDirectory = el("release-builder-project").value.trim();
    button.disabled = true;
    const upload = el("release-builder-upload").checked;
    const updateType = el("release-builder-update-type").value;
    try { renderReleaseBuilderState(await api.startReleaseBuilder(tag, projectDirectory, upload, updateType)); } catch (error) { showNotice(error.message || "The macOS release build could not be started."); }
    finally { renderReleaseBuilderState(releaseBuilderState); }
  });
  el("cancel-release-builder")?.addEventListener("click", async () => {
    if (typeof api.cancelReleaseBuilder !== "function") return;
    const button = el("cancel-release-builder");
    button.disabled = true;
    try { renderReleaseBuilderState(await api.cancelReleaseBuilder()); } catch (error) { showNotice(error.message || "The release build could not be cancelled."); }
  });
  el("open-release-builder-output")?.addEventListener("click", async () => {
    if (typeof api.openReleaseBuilderOutput !== "function") return;
    try { await api.openReleaseBuilderOutput(); } catch (error) { showNotice(error.message || "The release output folder could not be opened."); }
  });
  el("automation-run-tab")?.addEventListener("click", () => setAutomationView("run"));
  el("automation-comparison-tab")?.addEventListener("click", () => setAutomationView("comparison"));
  el("automation-health-tab")?.addEventListener("click", () => setAutomationRunView("health"));
  el("automation-flows-tab")?.addEventListener("click", () => setAutomationRunView("flows"));
  el("page-flow-page")?.addEventListener("change", (event) => {
    pageFlowPath = event.currentTarget.value;
    selectedPageFlowIds = new Set();
    pageFlowSelectionInitialized = false;
    renderPageFlowList();
  });
  el("page-flow-target")?.addEventListener("change", (event) => {
    pageFlowTarget = event.currentTarget.value;
  });
  el("page-flow-mode")?.addEventListener("change", (event) => {
    pageFlowMode = event.currentTarget.value;
    renderPageFlowList();
    renderAndroidDeviceState(androidDeviceState);
  });
  el("connect-android-device")?.addEventListener("click", async () => {
    if (currentState?.authorization?.mode !== "admin" || typeof api.connectAndroidDevice !== "function") return;
    const button = el("connect-android-device");
    button.disabled = true;
    renderAndroidDeviceState({ ...androidDeviceState, connecting: true, connectionStage: "open-studio", connectionFailureStage: "", message: "Opening Android Studio…" });
    if (androidDeviceRefreshTimer) window.clearInterval(androidDeviceRefreshTimer);
    androidDeviceRefreshTimer = window.setInterval(() => { refreshAndroidDeviceState().catch(() => {}); }, 350);
    try {
      const state = await api.connectAndroidDevice();
      renderAndroidDeviceState(state);
      showNotice(`Connected to ${state.model || state.serial || "the Android device"}.`);
    } catch (error) {
      renderAndroidDeviceState({ connected: false, connecting: false, platform: "android", connectionStage: "failed", connectionFailureStage: androidDeviceState.connectionFailureStage || "check-devices", message: error.message || "The Android device could not be connected." });
      showNotice(error.message || "The Android device could not be connected.");
    } finally {
      if (androidDeviceRefreshTimer) window.clearInterval(androidDeviceRefreshTimer);
      androidDeviceRefreshTimer = null;
      await refreshAndroidDeviceState();
    }
  });
  el("refresh-android-device")?.addEventListener("click", async () => {
    if (currentState?.authorization?.mode !== "admin" || (typeof api.refreshAndroidDeviceState !== "function" && typeof api.getAndroidDeviceState !== "function") || androidDeviceRefreshing) return;
    await refreshAndroidDeviceState({ manual: true });
  });
  el("select-all-page-flows")?.addEventListener("click", () => {
    const page = selectedPageFlowPage();
    const flowIds = (page?.flows || []).map((flow) => flow.id);
    const allSelected = flowIds.length > 0 && flowIds.every((flowId) => selectedPageFlowIds.has(flowId));
    selectedPageFlowIds = allSelected ? new Set() : new Set(flowIds);
    pageFlowSelectionInitialized = true;
    renderPageFlowList();
  });
  el("run-all-page-flows")?.addEventListener("click", () => {
    const page = selectedPageFlowPage();
    selectedPageFlowIds = new Set((page?.flows || []).map((flow) => flow.id));
    pageFlowSelectionInitialized = true;
    renderPageFlowList();
    el("start-page-flow-automation")?.click();
  });
  el("choose-automation-folder")?.addEventListener("click", async () => {
    const button = el("choose-automation-folder");
    button.disabled = true;
    try {
      const value = await api.choosePageAutomationFolder();
      if (!value.canceled) {
        automationFolder = value.folder || automationFolder;
        el("automation-storage-folder").textContent = automationFolder;
        showNotice("Automation report folder updated.");
      }
    } catch (error) {
      showNotice(error.message || "The automation report folder could not be changed.");
    } finally { button.disabled = false; }
  });
  el("start-page-automation")?.addEventListener("click", async () => {
    if (currentState?.authorization?.mode !== "admin" || typeof api.startPageAutomation !== "function") return;
    const button = el("start-page-automation");
    const cancel = el("cancel-page-automation");
    automationRunning = true;
    automationReport = null;
    button.disabled = true;
    cancel.disabled = false;
    const saveButton = el("save-automation-report");
    if (saveButton) saveButton.disabled = true;
    const flowSaveButton = el("save-automation-flow-report");
    if (flowSaveButton) flowSaveButton.disabled = true;
    renderAutomationProgress({ phase: "Starting", current: 0, total: 0 });
    el("automation-report").innerHTML = '<div class="empty">Automation is running…</div>';
    showNotice("");
    const password = el("automation-password").value;
    try {
      const result = await api.startPageAutomation({
        targetMode: el("automation-target-mode").value,
        localUrl: el("automation-local-url").value,
        onlyUrl: el("automation-only-url")?.value.trim() || "",
        username: el("automation-username").value,
        password,
        showAutomationBrowser: el("automation-show-browser")?.checked === true,
        saveReport: el("automation-save-report").checked,
        storageFolder: automationFolder,
      });
      automationReport = result.report || null;
      renderAutomationReport(automationReport);
      if (result.saved) {
        automationFolder = result.saved.folder || automationFolder;
        el("automation-storage-folder").textContent = automationFolder;
        renderAutomationIssues(result.saved.activeIssues || []);
        showNotice(`Automation completed. Report saved to ${result.saved.folder}.`);
      } else {
        showNotice("Automation completed. The report is available in this tab and was not saved.");
      }
      if (result.storageError) showNotice(`Automation completed, but the report could not be saved: ${result.storageError}`);
      refreshAutomationComparison();
    } catch (error) {
      el("automation-report").innerHTML = `<div class="diagnostics-summary fail"><strong>Automation failed</strong><span>${escapeHtml(error.message || "The automation could not be completed.")}</span></div>`;
      showNotice(error.message || "The automation could not be completed.");
    } finally {
      el("automation-password").value = "";
      automationRunning = false;
      button.disabled = false;
      cancel.disabled = true;
      cancel.textContent = "Cancel run";
      if (automationReport) renderAutomationReport(automationReport);
      renderAutomationProgress(null);
      refreshAutomationState();
    }
  });
  el("cancel-page-automation")?.addEventListener("click", async () => {
    if (!automationRunning) return;
    const button = el("cancel-page-automation");
    button.disabled = true;
    button.textContent = "Cancelling…";
    showNotice("Cancelling automation…");
    try { await api.cancelPageAutomation?.(); } catch (error) {
      button.disabled = false;
      button.textContent = "Cancel run";
      showNotice(error.message || "The automation could not be cancelled.");
    }
  });
  el("start-page-flow-automation")?.addEventListener("click", async () => {
    if (currentState?.authorization?.mode !== "admin" || typeof api.startPageAutomation !== "function") return;
    const page = selectedPageFlowPage();
    const flowIds = [...selectedPageFlowIds];
    if (!page || !flowIds.length) { showNotice("Choose at least one page flow."); return; }
    const videoAccessSelected = page.path === "/admin/video-url-to-mp4" && flowIds.includes("video-url-to-mp4-access");
    const pageFlowPassword = el("page-flow-video-password")?.value || "";
    if (videoAccessSelected && !pageFlowPassword.trim()) {
      el("page-flow-video-password")?.focus();
      showNotice("Enter the Admin password before running the Video URL to MP4 access flow.");
      return;
    }
    if (pageFlowMode === "mobile-browser" && !androidDeviceState.connected) {
      showNotice("Connect an Android Studio device before running mobile flows.");
      return;
    }
    const button = el("start-page-flow-automation");
    const cancel = el("cancel-page-flow-automation");
    automationFlowStatus = "running";
    automationRunning = true;
    automationReport = null;
    button.disabled = true;
    cancel.disabled = false;
    const saveButton = el("save-automation-flow-report");
    if (saveButton) saveButton.disabled = true;
    const healthSaveButton = el("save-automation-report");
    if (healthSaveButton) healthSaveButton.disabled = true;
    renderPageFlowProgress({ phase: "Starting", current: 0, total: 0 });
    el("automation-flow-report").innerHTML = '<div class="empty">Page flows are running…</div>';
    window.requestAnimationFrame(() => scrollToPageFlowResults());
    showNotice("");
    try {
      const result = await api.startPageAutomation({
        runKind: "flows",
        pagePath: page.path,
        flowIds,
        processingMode: pageFlowMode,
        androidDeviceSerial: androidDeviceState.serial || "",
        targetMode: pageFlowTarget,
        localUrl: el("automation-local-url").value,
        onlyUrl: el("automation-only-url")?.value.trim() || "",
        username: el("automation-username").value,
        password: el("automation-password").value,
        pageFlowAdminPassword: pageFlowPassword,
        showAutomationBrowser: el("page-flow-show-browser")?.checked === true,
        saveReport: el("automation-save-report").checked,
        storageFolder: automationFolder,
      });
      automationReport = result.report || null;
      renderAutomationReport(automationReport);
      if (result.saved) {
        automationFolder = result.saved.folder || automationFolder;
        el("automation-storage-folder").textContent = automationFolder;
        renderAutomationIssues(result.saved.activeIssues || []);
        showNotice(`Page flows completed. Report saved to ${result.saved.folder}.`);
      } else showNotice("Page flows completed. The report was not saved.");
      if (result.storageError) showNotice(`Page flows completed, but the report could not be saved: ${result.storageError}`);
      refreshAutomationComparison();
    } catch (error) {
      el("automation-flow-report").innerHTML = `<div class="diagnostics-summary fail"><strong>Page flows failed</strong><span>${escapeHtml(error.message || "The page flows could not be completed.")}</span></div>`;
      showNotice(error.message || "The page flows could not be completed.");
    } finally {
      el("automation-password").value = "";
      if (el("page-flow-video-password")) el("page-flow-video-password").value = "";
      automationRunning = false;
      button.disabled = false;
      cancel.disabled = true;
      cancel.textContent = "Cancel run";
      renderPageFlowProgress(null);
      // A completed run should open on the full report. Leaving the live
      // "Running" filter selected makes a finished run look empty because
      // there are no running flows left to display.
      automationFlowStatus = "all";
      if (automationReport) renderAutomationReport(automationReport);
      refreshAutomationState();
    }
  });
  el("cancel-page-flow-automation")?.addEventListener("click", async () => {
    if (!automationRunning) return;
    const button = el("cancel-page-flow-automation");
    button.disabled = true;
    button.textContent = "Cancelling…";
    showNotice("Cancelling page flows…");
    try { await api.cancelPageAutomation?.(); } catch (error) {
      button.disabled = false;
      button.textContent = "Cancel run";
      showNotice(error.message || "The page flows could not be cancelled.");
    }
  });
  const saveCurrentAutomationReport = async (button) => {
    if (!automationReport || typeof api.savePageAutomationReport !== "function") return;
    button.disabled = true;
    try {
      const saved = await api.savePageAutomationReport(automationReport, automationFolder);
      automationFolder = saved.folder || automationFolder;
      el("automation-storage-folder").textContent = automationFolder;
      renderAutomationIssues(saved.activeIssues || []);
      showNotice(`Automation report saved to ${saved.folder}.`);
    } catch (error) {
      showNotice(error.message || "The automation report could not be saved.");
      button.disabled = false;
    }
  };
  el("save-automation-report")?.addEventListener("click", (event) => saveCurrentAutomationReport(event.currentTarget));
  el("save-automation-flow-report")?.addEventListener("click", (event) => saveCurrentAutomationReport(event.currentTarget));
  el("refresh-automation-state")?.addEventListener("click", refreshAutomationState);
  el("refresh-automation-comparison")?.addEventListener("click", refreshAutomationComparison);
  el("automation-select-all")?.addEventListener("click", () => {
    const visibleIssues = automationIssueBucket === "all" ? automationIssues : automationIssues.filter((issue) => (automationIssueBuckets.includes(issue.bucket) ? issue.bucket : "info") === automationIssueBucket);
    const visibleIds = visibleIssues.map((issue) => String(issue.id || ""));
    const shouldSelect = visibleIds.some((id) => !automationSelectedIssueIds.has(id));
    visibleIds.forEach((id) => { if (shouldSelect) automationSelectedIssueIds.add(id); else automationSelectedIssueIds.delete(id); });
    renderAutomationIssues(automationIssues);
  });
  el("copy-automation-issues")?.addEventListener("click", async () => {
    const visibleIssues = automationIssueBucket === "all" ? automationIssues : automationIssues.filter((issue) => (automationIssueBuckets.includes(issue.bucket) ? issue.bucket : "info") === automationIssueBucket);
    if (!visibleIssues.length) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(visibleIssues, null, 2));
      showNotice(`${visibleIssues.length} active issue(s) copied as JSON.`);
    } catch (error) {
      showNotice(error.message || "The active issues could not be copied.");
    }
  });
  el("delete-automation-issues")?.addEventListener("click", async () => {
    const ids = [...automationSelectedIssueIds];
    if (!ids.length) return;
    const button = el("delete-automation-issues");
    button.disabled = true;
    try {
      const state = await api.deletePageAutomationIssues(ids);
      ids.forEach((id) => automationSelectedIssueIds.delete(id));
      renderAutomationIssues(state.activeIssues || []);
      showNotice(`${state.deleted || ids.length} automation issue(s) deleted.`);
    } catch (error) {
      showNotice(error.message || "The selected automation issues could not be deleted.");
      updateAutomationDeleteButton();
    }
  });
  el("refresh-license-requests").addEventListener("click", refreshLicenseOwnerRequests);
  el("refresh-license-audit")?.addEventListener("click", refreshLicenseOwnerRequests);
  el("license-audit-search")?.addEventListener("input", (event) => { licenseAuditSearch = event.target.value; renderLicenseAudit(); });
  el("license-audit-os")?.addEventListener("change", (event) => { licenseAuditOsFilter = event.target.value; renderLicenseAudit(); });
  el("license-audit-sort")?.addEventListener("change", (event) => { licenseAuditSort = event.target.value; renderLicenseAudit(); });
  el("close-admin-modal").addEventListener("click", closeAdminModal);
  el("admin-modal").addEventListener("click", (event) => { if (event.target.matches("[data-close-admin-modal]")) closeAdminModal(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !el("admin-modal").classList.contains("hidden")) closeAdminModal(); });
  el("login-form").addEventListener("submit", async (event) => { event.preventDefault(); showNotice(""); const button = event.currentTarget.querySelector("button"); button.disabled = true; try { const state = await api.login(el("username").value, el("password").value); render(state); el("password").value = ""; closeAdminModal(); if (state.authorization?.mode === "admin") refreshLicenseServer(); if (state.licenseAdminError) showNotice(`Local Admin access is active, but license requests are unavailable: ${state.licenseAdminError}`); else if (state.licenseAdmin?.authenticated) showNotice("Admin access enabled. License requests loaded below."); } catch (error) { showNotice(error.message || "Admin login failed."); } finally { button.disabled = false; } });
  el("logout-button").addEventListener("click", async () => { try { render(await api.logout()); closeAdminModal(); showNotice(""); } catch (error) { showNotice(error.message || "Logout failed."); } });
  el("activation-session-button").addEventListener("click", async () => {
    const button = el("activation-session-button");
    button.disabled = true;
    showNotice("");
    try {
      const relogin = Boolean(currentState?.authorization?.activationReloginAvailable);
      render(relogin ? await api.loginActivation() : await api.logoutActivation());
      showNotice(relogin ? "Activation session resumed. Its original expiry time was preserved." : "Activation session logged out. Browser sessions were ended.");
    } catch (error) {
      showNotice(error.message || "The activation session could not be changed.");
      button.disabled = false;
    }
  });
  el("timer-info").addEventListener("click", () => {
    const rule = el("timer-rule");
    if (!rule || el("timer-info").classList.contains("hidden")) return;
    const open = rule.dataset.open === "true";
    rule.dataset.open = open ? "" : "true";
    rule.classList.toggle("hidden", open);
  });
  el("refresh-sessions").addEventListener("click", async () => {
    const button = el("refresh-sessions");
    button.disabled = true;
    try {
      render(await api.getState());
      showNotice("Connected sessions refreshed.");
    } catch (error) {
      showNotice(error.message || "Connected sessions could not be refreshed.");
    } finally { button.disabled = false; }
  });
  el("agent-update-action").addEventListener("click", async () => {
    const button = el("agent-update-action");
    const updateAction = button.dataset.action;
    if (!updateAction) return;
    button.disabled = true;
    try {
      if (updateAction === "open-release") {
        await api.openReleasePage();
        return;
      }
      if (updateAction === "download-installer") {
        await api.downloadFullInstaller();
        return;
      }
      const nextState = updateAction === "download" ? await api.downloadUpdate() : updateAction === "install" ? await api.installUpdate() : await api.checkForUpdates();
      renderUpdate(nextState);
    } catch (error) {
      renderUpdate({ status: "error", error: error.message || "The agent update could not be completed." });
    } finally { button.disabled = false; }
  });
  el("agent-update-releases")?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-release-version]");
    if (!button || typeof api.openReleaseVersion !== "function") return;
    const version = button.dataset.releaseVersion;
    if (!version) return;
    button.disabled = true;
    try {
      await api.openReleaseVersion(version);
    } catch (error) {
      showNotice(error.message || "The selected agent release could not be opened.");
    } finally {
      button.disabled = false;
    }
  });
  el("mandatory-update-action")?.addEventListener("click", async () => {
    const button = el("mandatory-update-action");
    const updateAction = button?.dataset.mandatoryAction;
    if (!updateAction) return;
    button.disabled = true;
    try {
      if (updateAction === "download-installer") {
        await api.downloadFullInstaller();
        return;
      }
      const nextState = updateAction === "install" ? await api.installUpdate() : await api.downloadUpdate();
      renderUpdate(nextState);
      renderMandatoryUpdate(nextState?.mandatoryUpdate || currentState?.authorization?.mandatoryUpdate, nextState);
    } catch (error) {
      showNotice(error.message || "The mandatory update could not be completed.");
    } finally {
      button.disabled = false;
    }
  });
  el("agent-update-security-settings")?.addEventListener("click", async () => {
    const button = el("agent-update-security-settings");
    button.disabled = true;
    try {
      await api.openMacosSecuritySettings();
    } catch (error) {
      showNotice(error.message || "macOS Privacy & Security could not be opened.");
    } finally { button.disabled = false; }
  });
  el("mandatory-update-check")?.addEventListener("click", async () => {
    const button = el("mandatory-update-check");
    if (!button || typeof api.checkForUpdates !== "function") return;
    button.disabled = true;
    button.textContent = "Checking…";
    try {
      const nextState = await api.checkForUpdates();
      renderUpdate(nextState);
    } catch (error) {
      showNotice(error.message || "The latest update could not be checked.");
    } finally {
      renderMandatoryUpdate(lastUpdateState.mandatoryUpdate, lastUpdateState);
    }
  });
  el("check-updates-bottom")?.addEventListener("click", async () => {
    const button = el("check-updates-bottom");
    button.disabled = true;
    button.textContent = "Checking…";
    try {
      const nextState = await api.checkForUpdates();
      renderUpdate(nextState);
      showNotice(nextState.status === "error" ? nextState.error || "The agent update check failed." : "");
    } catch (error) {
      renderUpdate({ status: "error", error: error.message || "The agent update check failed." });
      showNotice(error.message || "The agent update check failed.");
    } finally {
      button.disabled = false;
      button.textContent = "Check for updates";
    }
  });
  el("run-self-test").addEventListener("click", async () => {
    const button = el("run-self-test");
    button.disabled = true;
    el("diagnostics").innerHTML = '<div class="empty">Running self-test…</div>';
    try {
      renderDiagnostics(await api.runDiagnostics());
      showNotice("Agent self-test completed.");
    } catch (error) {
      el("diagnostics").innerHTML = `<div class="diagnostics-summary fail"><strong>Self-test failed</strong><span>${escapeHtml(error.message || "The diagnostics could not be completed.")}</span></div>`;
      showNotice(error.message || "The agent self-test could not be completed.");
    } finally { button.disabled = false; }
  });
  el("activation-form").addEventListener("submit", async (event) => { event.preventDefault(); showNotice(""); const button = event.currentTarget.querySelector("button"); button.disabled = true; try { render(await api.activate(el("activation-code").value)); el("activation-code").value = ""; } catch (error) { showNotice(error.message || "Activation failed."); } finally { button.disabled = false; } });
  el("end-all").addEventListener("click", async () => { if (!confirm("End all connected browser sessions?")) return; try { render(await api.endAllSessions()); } catch (error) { showNotice(error.message || "Sessions could not be ended."); } });
  try {
    const savedRequest = localStorage.getItem("media-toolbox-agent-license-request");
    if (savedRequest) licenseRequest = JSON.parse(savedRequest);
  } catch { licenseRequest = null; }
  if (api.getLicenseRequestConfig) {
    api.getLicenseRequestConfig().then((value) => { licenseRequestConfig = value || {}; renderLicenseRequest(); if (licenseRequest?.status === "pending") startLicenseRequestPolling(); }).catch((error) => showNotice(error.message || "The licensing server configuration could not be read."));
  }
  refreshLicenseServer();
  refresh();
  if (api.onUpdateState) api.onUpdateState(renderUpdate);
  if (api.onPageAutomationProgress) api.onPageAutomationProgress(renderAutomationProgress);
  refreshAndroidDeviceState();
  refreshUpdateState();
  setInterval(async () => {
    if (currentState?.authorization?.mode !== "admin" || currentState?.authorization?.mandatoryUpdate?.deadlineAt) await refresh();
  }, 1000);
  setInterval(refreshLicenseServer, 5000);
  if (api.onReleaseBuilderProgress) api.onReleaseBuilderProgress(renderReleaseBuilderState);
}());
