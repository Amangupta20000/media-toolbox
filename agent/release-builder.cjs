const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const MAX_LOG_LENGTH = 240_000;
const TAG_PATTERN = /^agent-v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const MIN_NODE_VERSION = [20, 9, 0];
const UPDATE_TYPES = new Set(["runtime", "full"]);
const RELEASE_BUILDER_STEPS = [
  ["license-key", "Embed license public key"],
  ["server-url", "Embed licensing server URL"],
  ["runtime-key", "Embed runtime update public key"],
  ["stage-package", "Stage agent-only packaging directory"],
  ["installer", "Build macOS DMG and ZIP"],
  ["runtime-manifest", "Create runtime update manifest"],
  ["cache", "Build Mac build cache"],
  ["upload", "Upload release assets"],
];

function createReleaseBuilderSteps() {
  return RELEASE_BUILDER_STEPS.map(([id, label], index) => ({
    id,
    label,
    status: index === 0 ? "running" : "pending",
    startedAt: index === 0 ? Date.now() : null,
    finishedAt: null,
    durationMs: 0,
  }));
}

function isReleaseArtifact(filename) {
  const value = String(filename || "");
  return /\.(?:dmg|zip|blockmap)$/i.test(value)
    || /^latest-mac\.yml$/i.test(value)
    || /^agent-runtime-manifest-darwin-(?:arm64|x64)\.json$/i.test(value)
    || /^macos-build-cache-darwin-(?:arm64|x64)\.tar\.gz$/i.test(value);
}

function isProjectDirectory(projectDirectory) {
  const value = String(projectDirectory || "").trim();
  if (!value) return false;
  try {
    fs.accessSync(path.join(value, "scripts", "package-agent-macos.mjs"), fs.constants.R_OK);
    fs.accessSync(path.join(value, "agent", "package.json"), fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultProjectDirectories() {
  const homeDirectory = os.homedir();
  return [
    process.env.MEDIA_TOOLBOX_PROJECT_DIR,
    path.resolve(__dirname, ".."),
    path.join(homeDirectory, "Desktop", "MediaToolbox"),
    path.join(homeDirectory, "MediaToolbox"),
  ].filter(Boolean);
}

function discoverProjectDirectory(configuredDirectory = "") {
  return [configuredDirectory, ...defaultProjectDirectories()]
    .find((candidate) => isProjectDirectory(candidate)) || "";
}

function versionParts(value) {
  const match = String(value || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  return match ? match.slice(1).map(Number) : null;
}

function meetsMinimumVersion(value, minimum = MIN_NODE_VERSION) {
  const current = versionParts(value);
  if (!current) return false;
  for (let index = 0; index < minimum.length; index += 1) {
    if (current[index] !== minimum[index]) return current[index] > minimum[index];
  }
  return true;
}

function nodeCandidates(environment) {
  const pathValue = String(environment.PATH || "").split(path.delimiter).filter(Boolean);
  const homeDirectory = os.homedir();
  const nvmDirectory = path.join(homeDirectory, ".nvm", "versions", "node");
  const nvmCandidates = [];
  try {
    nvmCandidates.push(...fs.readdirSync(nvmDirectory)
      .sort((left, right) => {
        const leftParts = versionParts(left) || [0, 0, 0];
        const rightParts = versionParts(right) || [0, 0, 0];
        const leftLts = leftParts[0] % 2 === 0;
        const rightLts = rightParts[0] % 2 === 0;
        if (leftLts !== rightLts) return leftLts ? -1 : 1;
        for (let index = 0; index < 3; index += 1) {
          if (leftParts[index] !== rightParts[index]) return rightParts[index] - leftParts[index];
        }
        return 0;
      })
      .map((version) => path.join(nvmDirectory, version, "bin", "node")));
  } catch { /* NVM is optional. */ }
  const candidates = [
    ...nvmCandidates,
    ...pathValue.map((directory) => path.join(directory, "node")),
    path.join(homeDirectory, ".volta", "bin", "node"),
    path.join(homeDirectory, ".asdf", "shims", "node"),
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
    "/bin/node",
  ];
  return [...new Set(candidates)];
}

function nodeVersion(filename) {
  try {
    return execFileSync(filename, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function normalizeUpdateType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return UPDATE_TYPES.has(normalized) ? normalized : "full";
}

function executable(command, environment = process.env) {
  if (command === "node") {
    const selected = nodeCandidates(environment).find((candidate) => {
      try { fs.accessSync(candidate, fs.constants.X_OK); } catch { return false; }
      return meetsMinimumVersion(nodeVersion(candidate));
    });
    if (!selected) throw new Error("Node.js >=20.9.0 is required for the macOS release builder. Install Node 20 or newer and try again.");
    return selected;
  }
  const candidates = process.platform === "darwin"
    ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
    : ["/usr/local/bin", "/usr/bin", "/bin"];
  const pathValue = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const directory of [...pathValue, ...candidates]) {
    const filename = path.join(directory, command);
    try {
      fs.accessSync(filename, fs.constants.X_OK);
      return filename;
    } catch { /* try the next location */ }
  }
  return command;
}

function normalizedPath(environment, preferredExecutable = "") {
  const paths = String(environment.PATH || "").split(path.delimiter).filter(Boolean);
  const preferredDirectory = preferredExecutable ? path.dirname(preferredExecutable) : "";
  const orderedPaths = preferredDirectory
    ? [preferredDirectory, ...paths.filter((directory) => directory !== preferredDirectory)]
    : paths;
  for (const directory of process.platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] : ["/usr/local/bin", "/usr/bin", "/bin"]) {
    if (!orderedPaths.includes(directory)) orderedPaths.push(directory);
  }
  return orderedPaths.join(path.delimiter);
}

function loadConfiguration(filename) {
  try {
    return JSON.parse(fs.readFileSync(filename, "utf8"));
  } catch {
    return {};
  }
}

class ReleaseBuilder {
  constructor({ userDataPath, onProgress = null, platform = process.platform } = {}) {
    this.configurationPath = path.join(userDataPath, "release-builder.json");
    this.onProgress = onProgress;
    this.platform = platform;
    this.child = null;
    this.artifactTimer = null;
    this.cancelRequested = false;
    this.stepLogBuffer = "";
    this.log = "";
    const configuration = loadConfiguration(this.configurationPath);
    this.state = {
      status: "idle",
      platform,
      tag: "",
      updateType: normalizeUpdateType(configuration.updateType),
      projectDirectory: discoverProjectDirectory(configuration.projectDirectory),
      outputDirectory: "",
      artifacts: [],
      steps: createReleaseBuilderSteps(),
      exitCode: null,
      startedAt: null,
      finishedAt: null,
      error: "",
      log: "",
    };
  }

  getState() {
    return { ...this.state, running: Boolean(this.child), log: this.log };
  }

  emit(patch = {}) {
    this.state = { ...this.state, ...patch };
    this.onProgress?.(this.getState());
  }

  async setProjectDirectory(projectDirectory) {
    const value = path.resolve(String(projectDirectory || ""));
    const scriptPath = path.join(value, "scripts", "package-agent-macos.mjs");
    const packagePath = path.join(value, "agent", "package.json");
    await fsp.access(scriptPath, fs.constants.R_OK);
    await fsp.access(packagePath, fs.constants.R_OK);
    await fsp.mkdir(path.dirname(this.configurationPath), { recursive: true });
    await fsp.writeFile(this.configurationPath, `${JSON.stringify({ projectDirectory: value, updateType: this.state.updateType }, null, 2)}\n`, { mode: 0o600 });
    this.state.projectDirectory = value;
    this.emit({ projectDirectory: value, error: "" });
    return this.getState();
  }

  appendLog(value, stream = "stdout") {
    const text = String(value || "");
    if (!text) return;
    this.updateStepsFromOutput(text);
    this.log = `${this.log}${stream === "stderr" ? "[stderr] " : ""}${text}`.slice(-MAX_LOG_LENGTH);
    this.emit({ log: this.log });
  }

  updateStepsFromOutput(value) {
    this.stepLogBuffer = `${this.stepLogBuffer}${String(value || "")}`.slice(-20000);
    const matches = [
      ["license-key", /Embedded the license public key/i],
      ["server-url", /Embedded the licensing server URL/i],
      ["runtime-key", /Embedded the runtime update public key/i],
      ["stage-package", /Staged the prod agent-only package/i],
      ["installer", /Agent package created in|building\s+target=(?:macOS|macOS zip|DMG)/i],
      ["runtime-manifest", /Created runtime update manifest/i],
      ["cache", /Created Mac build cache/i],
      ["upload", /Starting GitHub upload of/i],
    ];
    for (const [id, pattern] of matches) {
      if (id === "upload" && pattern.test(this.stepLogBuffer)) this.startReleaseStep(id);
      else if (pattern.test(this.stepLogBuffer)) this.completeReleaseStep(id);
    }
    if (/Uploaded \d+ macOS release asset\(s\)/i.test(this.stepLogBuffer)) this.completeReleaseStep("upload");
  }

  startReleaseStep(id) {
    const steps = this.state.steps.map((step) => ({ ...step }));
    const index = steps.findIndex((step) => step.id === id);
    if (index < 0 || steps[index].status === "running" || steps[index].status === "complete") return;
    const now = Date.now();
    for (let stepIndex = 0; stepIndex < index; stepIndex += 1) {
      if (steps[stepIndex].status === "pending" || steps[stepIndex].status === "running") {
        steps[stepIndex].status = "complete";
        steps[stepIndex].startedAt ||= now;
        steps[stepIndex].finishedAt ||= now;
        steps[stepIndex].durationMs = Math.max(0, steps[stepIndex].finishedAt - steps[stepIndex].startedAt);
      }
    }
    steps[index].status = "running";
    steps[index].startedAt ||= now;
    this.emit({ steps });
  }

  completeReleaseStep(id) {
    const steps = this.state.steps.map((step) => ({ ...step }));
    const index = steps.findIndex((step) => step.id === id);
    if (index < 0) return;
    const now = Date.now();
    for (let stepIndex = 0; stepIndex < index; stepIndex += 1) {
      if (steps[stepIndex].status === "pending" || steps[stepIndex].status === "running") {
        steps[stepIndex].status = "complete";
        steps[stepIndex].startedAt ||= now;
        steps[stepIndex].finishedAt ||= now;
        steps[stepIndex].durationMs = Math.max(0, steps[stepIndex].finishedAt - steps[stepIndex].startedAt);
      }
    }
    const step = steps[index];
    if (step.status !== "complete") {
      step.status = "complete";
      step.startedAt ||= now;
      step.finishedAt = now;
      step.durationMs = Math.max(0, step.finishedAt - step.startedAt);
    }
    const next = steps[index + 1];
    if (next && next.status === "pending") {
      next.status = "running";
      next.startedAt = now;
    }
    this.emit({ steps });
  }

  finishReleaseSteps(status) {
    const now = Date.now();
    const steps = this.state.steps.map((step) => ({ ...step }));
    for (const step of steps) {
      if (step.status === "pending" && status === "completed" && step.id === "upload") step.status = "skipped";
      else if (step.status === "pending" && status === "completed") step.status = "complete";
      else if (step.status === "running" && (status === "failed" || status === "cancelled")) step.status = status === "cancelled" ? "skipped" : "failed";
      if (step.status === "complete" || step.status === "skipped" || step.status === "failed") {
        step.startedAt ||= now;
        step.finishedAt ||= now;
        step.durationMs = Math.max(0, step.finishedAt - step.startedAt);
      }
    }
    this.emit({ steps });
  }

  async refreshArtifacts(outputDirectory, { announce = false } = {}) {
    let artifacts = [];
    try {
      artifacts = (await fsp.readdir(outputDirectory))
        .filter(isReleaseArtifact)
        .sort();
    } catch {
      return this.state.artifacts || [];
    }
    const previous = new Set(this.state.artifacts || []);
    const added = artifacts.filter((filename) => !previous.has(filename));
    if (announce && added.length) this.appendLog(`Detected installer file(s): ${added.join(", ")}\n`);
    if (artifacts.join("\n") !== (this.state.artifacts || []).join("\n")) this.emit({ artifacts, outputDirectory });
    return artifacts;
  }

  async start({ tag, projectDirectory, upload = true, updateType = "full" } = {}) {
    if (this.platform !== "darwin") throw new Error("The local macOS release builder is available only on macOS.");
    if (this.child) throw new Error("A macOS release build is already running.");
    const requestedTag = String(tag || "").trim();
    if (!TAG_PATTERN.test(requestedTag)) throw new Error("Enter a tag like agent-v1.7.4.");
    const selectedUpdateType = String(updateType || "").trim().toLowerCase();
    if (!UPDATE_TYPES.has(selectedUpdateType)) throw new Error("Update type must be either runtime or full.");
    const rawDirectory = String(projectDirectory || this.state.projectDirectory || "").trim();
    if (!rawDirectory) throw new Error("The MediaToolbox project folder was not found automatically. Choose the source project folder.");
    const selectedDirectory = path.resolve(rawDirectory);
    const scriptPath = path.join(selectedDirectory, "scripts", "package-agent-macos.mjs");
    await fsp.access(scriptPath, fs.constants.R_OK);
    await fsp.access(path.join(selectedDirectory, "agent", "package.json"), fs.constants.R_OK);
    await this.setProjectDirectory(selectedDirectory);
    await fsp.writeFile(this.configurationPath, `${JSON.stringify({ projectDirectory: selectedDirectory, updateType: selectedUpdateType }, null, 2)}\n`, { mode: 0o600 });

    const node = executable("node", process.env);
    const environment = { ...process.env, PATH: normalizedPath(process.env, node), AGENT_UPDATE_TYPE: selectedUpdateType };
    this.cancelRequested = false;
    this.stepLogBuffer = "";
    this.log = `Starting local macOS release builder for ${requestedTag}.\nProject: ${selectedDirectory}\nNode: ${node} (${nodeVersion(node)})\nUpdate type: ${selectedUpdateType}\n\nWindows and Linux GitHub jobs can run in parallel. Uploading the Mac assets will allow the waiting release job to publish.\n\n`;
    this.emit({ status: "running", tag: requestedTag, updateType: selectedUpdateType, outputDirectory: path.join(selectedDirectory, ".agent-build", "release"), artifacts: [], steps: createReleaseBuilderSteps(), exitCode: null, startedAt: new Date().toISOString(), finishedAt: null, error: "", log: this.log });

    const scriptArguments = [scriptPath, "--tag", requestedTag, "--update-type", selectedUpdateType];
    if (upload) scriptArguments.push("--upload");
    const child = spawn(node, scriptArguments, {
      cwd: selectedDirectory,
      env: environment,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    this.artifactTimer = setInterval(() => {
      this.refreshArtifacts(path.join(selectedDirectory, ".agent-build", "release"), { announce: true }).catch(() => undefined);
    }, 2000);
    this.artifactTimer.unref?.();
    child.stdout.on("data", (value) => this.appendLog(value));
    child.stderr.on("data", (value) => this.appendLog(value, "stderr"));
    child.once("error", (error) => this.appendLog(`${error.message}\n`, "stderr"));
    child.once("close", async (code, signal) => {
      this.child = null;
      if (this.artifactTimer) clearInterval(this.artifactTimer);
      this.artifactTimer = null;
      const outputDirectory = path.join(selectedDirectory, ".agent-build", "release");
      const artifacts = await this.refreshArtifacts(outputDirectory);
      const cancelled = this.cancelRequested;
      const failed = !cancelled && (signal || code !== 0);
      this.appendLog(cancelled ? "\nBuild cancelled.\n" : failed ? `\nBuild stopped (${signal || `exit ${code}`}).\n` : "\nBuild completed successfully.\n", failed || cancelled ? "stderr" : "stdout");
      this.finishReleaseSteps(cancelled || failed ? "failed" : "completed");
      this.emit({
        status: cancelled ? "cancelled" : failed ? "failed" : "completed",
        exitCode: code,
        finishedAt: new Date().toISOString(),
        artifacts,
        outputDirectory,
        error: cancelled ? "The macOS build was cancelled." : failed ? `The macOS build did not complete (${signal || `exit ${code}`}).` : "",
      });
    });
    return this.getState();
  }

  async cancel() {
    if (!this.child) return this.getState();
    const child = this.child;
    this.cancelRequested = true;
    try {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    this.appendLog("\nCancellation requested.\n", "stderr");
    return this.getState();
  }
}

module.exports = { ReleaseBuilder };
