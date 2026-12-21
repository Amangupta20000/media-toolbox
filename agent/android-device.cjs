const path = require("node:path");
const os = require("node:os");
const { execFile, spawn } = require("node:child_process");

function commandResult(exec, file, args, options = {}) {
  return new Promise((resolve, reject) => {
    exec(file, args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout || "";
        error.stderr = stderr || "";
        reject(error);
        return;
      }
      resolve({ stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

function parseAdbDevices(output = "") {
  return String(output).split(/\r?\n/).slice(1).map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^(\S+)\s+(\S+)(?:\s+(.*))?$/);
    if (!match) return null;
    const [, serial, state, metadata = ""] = match;
    const model = metadata.match(/model:([^\s]+)/)?.[1]?.replace(/_/g, " ") || "";
    const product = metadata.match(/product:([^\s]+)/)?.[1] || "";
    return { serial, state, model, product, metadata };
  }).filter(Boolean);
}

function parseAdbPort(output = "") {
  const value = String(output).trim().match(/\d+/)?.[0];
  return value ? Number(value) : 0;
}

function parseAvdName(output = "") {
  return String(output).split(/\r?\n/).map((value) => value.trim()).find((value) => value && value !== "OK") || "";
}

function humanizeAvdName(value = "") {
  return String(value).replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

function resolveAndroidTools({ env = process.env, platform = process.platform, homeDir = os.homedir() } = {}) {
  const sdkRoots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, path.join(homeDir, "Library", "Android", "sdk"), path.join(homeDir, "Android", "Sdk")].filter(Boolean);
  const sdkRoot = sdkRoots.find((root) => root && root.trim()) || "";
  const adb = sdkRoot ? path.join(sdkRoot, "platform-tools", platform === "win32" ? "adb.exe" : "adb") : "adb";
  const emulator = sdkRoot ? path.join(sdkRoot, "emulator", platform === "win32" ? "emulator.exe" : "emulator") : "emulator";
  return { sdkRoot, adb, emulator };
}

function sleep(duration) {
  return new Promise((resolve) => setTimeout(resolve, duration));
}

const ANDROID_CONNECTION_STAGES = Object.freeze([
  { id: "open-studio", label: "Open Android Studio" },
  { id: "studio-opened", label: "Android Studio opened" },
  { id: "check-devices", label: "Check for devices" },
  { id: "open-device", label: "Open selected device" },
  { id: "connect-device", label: "Connect to device" },
]);

class AndroidCdpClient {
  constructor(wsUrl, { WebSocketImpl = globalThis.WebSocket } = {}) {
    this.wsUrl = wsUrl;
    this.WebSocketImpl = WebSocketImpl;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
  }

  async connect() {
    if (!this.WebSocketImpl) throw new Error("This agent runtime does not provide a WebSocket client for Android Chrome automation.");
    await new Promise((resolve, reject) => {
      const socket = new this.WebSocketImpl(this.wsUrl);
      this.socket = socket;
      const supportsEventListeners = typeof socket.addEventListener === "function";
      let settled = false;
      const onOpen = () => { cleanup(); resolve(); };
      const onError = (error) => { cleanup(); reject(error instanceof Error ? error : new Error("Android Chrome DevTools could not be reached.")); };
      const onMessage = (event) => this.handleMessage(event.data);
      const onClose = () => {
        for (const pending of this.pending.values()) pending.reject(new Error("Android Chrome DevTools disconnected."));
        this.pending.clear();
      };
      const cleanup = () => {
        if (settled) return;
        settled = true;
        if (supportsEventListeners) {
          socket.removeEventListener("open", onOpen);
          socket.removeEventListener("error", onError);
        } else {
          if (socket.onopen === onOpen) socket.onopen = null;
          if (socket.onerror === onError) socket.onerror = null;
        }
      };
      // Browser WebSockets and Node-compatible WebSockets expose different
      // event APIs. Register exactly one style; assigning both would process
      // every CDP message twice and can resolve/reject commands incorrectly.
      if (supportsEventListeners) {
        socket.addEventListener("open", onOpen);
        socket.addEventListener("error", onError);
        socket.addEventListener("message", onMessage);
        socket.addEventListener("close", onClose);
      } else {
        socket.onopen = onOpen;
        socket.onerror = onError;
        socket.onmessage = onMessage;
        socket.onclose = onClose;
      }
    });
    return this;
  }

  handleMessage(raw) {
    let message;
    try { message = JSON.parse(String(raw)); } catch { return; }
    if (message.method) for (const listener of this.listeners) listener(message);
    if (!message.id) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message || "Android Chrome DevTools command failed."));
    else pending.resolve(message.result || {});
  }

  onEvent(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(method, params = {}) {
    if (!this.socket || this.socket.readyState !== 1) return Promise.reject(new Error("Android Chrome DevTools is not connected."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(script, args = {}) {
    const payload = JSON.stringify(args);
    const result = await this.send("Runtime.evaluate", {
      expression: `(async()=>{const args=${payload};${script}})()`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || "Android page script failed.");
    return result.result?.value;
  }

  async navigate(url, signal) {
    if (signal?.aborted) throw new Error("Automation cancelled.");
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
    const navigation = await this.send("Page.navigate", { url });
    const deadline = Date.now() + 30000;
    let state = null;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error("Automation cancelled.");
      try {
        state = await this.evaluate(`return {readyState:document.readyState,url:location.href,title:document.title,bodyText:(document.body?.innerText||"").slice(0,1200),rootPresent:Boolean(document.querySelector("#__next,#root"))};`);
        if (state?.readyState === "complete" && state?.url === url) break;
        if (state?.readyState === "complete" && state?.url) break;
      } catch { /* the document may be between navigations */ }
      if (signal?.aborted) throw new Error("Automation cancelled.");
      await sleep(150);
    }
    if (!state?.url) throw new Error(`Android Chrome did not finish loading ${url}.`);
    return { ...state, navigation };
  }

  close() {
    try { this.socket?.close?.(); } catch { /* ignore shutdown races */ }
    this.socket = null;
    for (const pending of this.pending.values()) pending.reject(new Error("Android Chrome DevTools disconnected."));
    this.pending.clear();
  }
}

class AndroidDeviceManager {
  constructor({ exec = execFile, spawnProcess = spawn, openApp = null, homeDir = os.homedir(), env = process.env, platform = process.platform, pollIntervalMs = 500, discoveryTimeoutMs = 30000, emulatorTimeoutMs = 60000, WebSocketImpl = globalThis.WebSocket } = {}) {
    this.exec = exec;
    this.spawnProcess = spawnProcess;
    this.openApp = openApp;
    this.homeDir = homeDir;
    this.env = env;
    this.platform = platform;
    this.tools = resolveAndroidTools({ env, platform, homeDir });
    this.pollIntervalMs = pollIntervalMs;
    this.discoveryTimeoutMs = discoveryTimeoutMs;
    this.emulatorTimeoutMs = emulatorTimeoutMs;
    this.WebSocketImpl = WebSocketImpl;
    this.client = null;
    this.forwardPort = 0;
    this.serial = "";
    this.state = {
      connected: false,
      connecting: false,
      platform: "android",
      serial: "",
      model: "",
      avd: "",
      connectedAt: null,
      connectionStage: "idle",
      connectionFailureStage: "",
      message: "No Android Studio device connected.",
    };
  }

  getState() { return { ...this.state }; }

  setConnectionProgress(stage, message, extra = {}) {
    this.state = {
      ...this.state,
      ...extra,
      connected: false,
      connecting: !["idle", "connected", "failed"].includes(stage),
      connectionStage: stage,
      connectionFailureStage: stage === "failed" ? (extra.connectionFailureStage || this.state.connectionStage || "check-devices") : "",
      message,
    };
  }

  async command(file, args, options = {}) {
    return commandResult(this.exec, file, args, options);
  }

  async openAndroidStudio() {
    if (this.platform !== "darwin") return { opened: false, message: "Android Studio can be opened automatically only on macOS." };
    try {
      if (this.openApp) await this.openApp();
      else await this.command("open", ["-a", "Android Studio"]);
      return { opened: true };
    } catch (error) {
      return { opened: false, message: error.message || "Android Studio could not be opened." };
    }
  }

  async listDevices() {
    const result = await this.command(this.tools.adb, ["devices", "-l"]);
    const devices = parseAdbDevices(result.stdout);
    return Promise.all(devices.map(async (device) => {
      if (device.state !== "device" || !/^emulator-\d+$/i.test(device.serial) || !/(sdk|gphone|generic|emulator)/i.test(device.model || "")) return device;
      try {
        const avdResult = await this.command(this.tools.adb, ["-s", device.serial, "emu", "avd", "name"]);
        const avd = parseAvdName(avdResult.stdout);
        return avd ? { ...device, avd } : device;
      } catch {
        return device;
      }
    }));
  }

  async firstReadyDevice(deadline) {
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        const readyDevices = (await this.listDevices()).filter((entry) => entry.state === "device" && /^emulator-\d+$/i.test(entry.serial));
        // Android Studio emulators use the `emulator-*` serial format. Ignore
        // attached physical devices so this action always runs on a simulator.
        const device = readyDevices[0];
        if (device) return device;
      } catch (error) { lastError = error; }
      await sleep(this.pollIntervalMs);
    }
    if (lastError) throw new Error(`Android devices could not be listed: ${lastError.message}`);
    return null;
  }

  async listAvds() {
    try {
      const result = await this.command(this.tools.emulator, ["-list-avds"]);
      return String(result.stdout).split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    } catch { return []; }
  }

  launchAvd(avd) {
    const child = this.spawnProcess(this.tools.emulator, ["-avd", avd], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref?.();
    return child;
  }

  async forwardChrome(serial) {
    const result = await this.command(this.tools.adb, ["-s", serial, "forward", "tcp:0", "localabstract:chrome_devtools_remote"]);
    let port = parseAdbPort(result.stdout);
    if (!port) {
      port = 9200 + Math.floor(Math.random() * 400);
      await this.command(this.tools.adb, ["-s", serial, "forward", `tcp:${port}`, "localabstract:chrome_devtools_remote"]);
    }
    return port;
  }

  async chromeVersion(port) {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`);
    if (!response.ok) throw new Error(`Android Chrome DevTools returned HTTP ${response.status}.`);
    return response.json();
  }

  async chromeTargets(port) {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    if (!response.ok) throw new Error(`Android Chrome targets returned HTTP ${response.status}.`);
    return response.json();
  }

  async openChromePage(serial, url) {
    await this.command(this.tools.adb, ["-s", serial, "shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", url, "com.android.chrome"]);
  }

  forwardedWebSocketUrl(webSocketDebuggerUrl, port) {
    try {
      const url = new URL(webSocketDebuggerUrl);
      url.hostname = "127.0.0.1";
      url.port = String(port);
      return url.toString();
    } catch {
      return webSocketDebuggerUrl;
    }
  }

  async waitForChromeTarget(port, serial, url) {
    const deadline = Date.now() + this.discoveryTimeoutMs;
    let lastError = null;
    let opened = false;
    while (Date.now() < deadline) {
      try {
        const targets = await this.chromeTargets(port);
        const target = targets.find((entry) => entry.type === "page" && entry.webSocketDebuggerUrl) || targets.find((entry) => entry.webSocketDebuggerUrl);
        if (target) return target;
      } catch (error) { lastError = error; }
      if (!opened) {
        opened = true;
        try { await this.openChromePage(serial, url); } catch (error) { lastError = error; }
      }
      await sleep(this.pollIntervalMs);
    }
    if (lastError) throw new Error(`Android Chrome did not expose a debuggable page target: ${lastError.message}`);
    throw new Error("Android Chrome is running, but no debuggable page target is available.");
  }

  async connect() {
    if (this.state.connected && this.client) return this.getState();
    let currentStage = "open-studio";
    let device = null;
    let port = 0;
    this.setConnectionProgress(currentStage, "Opening Android Studio…", { connectionFailureStage: "" });
    try {
      const studio = await this.openAndroidStudio();
      currentStage = "studio-opened";
      this.setConnectionProgress(currentStage, studio.opened ? "Android Studio opened." : (studio.message || "Android Studio is already available."));
      currentStage = "check-devices";
      this.setConnectionProgress(currentStage, "Checking for available Android Studio devices…");
      device = await this.firstReadyDevice(Date.now() + this.discoveryTimeoutMs);
      if (!device) {
        const avd = (await this.listAvds())[0];
        if (avd) {
          currentStage = "open-device";
          this.setConnectionProgress(currentStage, `Opening ${avd}…`, { avd });
          this.launchAvd(avd);
          currentStage = "check-devices";
          this.setConnectionProgress(currentStage, `Waiting for ${avd} to become ready…`, { avd });
          device = await this.firstReadyDevice(Date.now() + this.emulatorTimeoutMs);
        }
      }
      if (!device) {
        const reason = studio.message || "No Android Studio emulator is running or available.";
        throw new Error(`${reason} Start an emulator in Android Studio and try again.`);
      }
      const deviceName = humanizeAvdName(device.avd) || device.model || device.serial;
      currentStage = "open-device";
      this.setConnectionProgress(currentStage, `${deviceName} is ready.`, { serial: device.serial, model: deviceName, avd: device.avd || device.product || "" });
      currentStage = "connect-device";
      this.setConnectionProgress(currentStage, `Connecting to ${deviceName}…`, { serial: device.serial, model: deviceName, avd: device.avd || device.product || "" });
      port = await this.forwardChrome(device.serial);
      const deadline = Date.now() + this.discoveryTimeoutMs;
      const initialUrl = "https://native-media-agent.vercel.app/pdf-editor";
      let version = null;
      let targets = [];
      let lastError = null;
      let openedChrome = false;
      while (Date.now() < deadline) {
        try {
          version = await this.chromeVersion(port);
          targets = await this.chromeTargets(port);
          if (targets.some((entry) => entry.webSocketDebuggerUrl)) break;
        } catch (error) { lastError = error; }
        if (!openedChrome) {
          openedChrome = true;
          try { await this.openChromePage(device.serial, initialUrl); } catch (error) { lastError = error; }
        }
        await sleep(this.pollIntervalMs);
      }
      const target = targets.find((entry) => entry.type === "page" && entry.webSocketDebuggerUrl) || targets.find((entry) => entry.webSocketDebuggerUrl) || await this.waitForChromeTarget(port, device.serial, initialUrl);
      if (!target?.webSocketDebuggerUrl) {
        throw new Error(`Android Chrome is not ready on ${device.model || device.serial}: ${lastError?.message || "no debuggable page target was exposed"}`);
      }
      const client = await new AndroidCdpClient(this.forwardedWebSocketUrl(target.webSocketDebuggerUrl, port), { WebSocketImpl: this.WebSocketImpl }).connect();
      this.client = client;
      this.forwardPort = port;
      this.serial = device.serial;
      this.state = {
        connected: true,
        connecting: false,
        platform: "android",
        serial: device.serial,
        model: deviceName || version?.Browser || "Android device",
        avd: device.avd || device.product || "",
        connectedAt: new Date().toISOString(),
        connectionStage: "connected",
        connectionFailureStage: "",
        message: `Connected to ${device.model || device.serial}.`,
      };
      return this.getState();
    } catch (error) {
      if (device?.serial && port) {
        try { await this.command(this.tools.adb, ["-s", device.serial, "forward", "--remove", `tcp:${port}`]); } catch { /* ignore cleanup errors while reporting the connection failure */ }
      }
      this.client?.close();
      this.client = null;
      this.forwardPort = 0;
      this.serial = "";
      this.setConnectionProgress("failed", error.message || "The Android device could not be connected.", {
        connectionFailureStage: currentStage,
        serial: "",
        model: "",
        avd: "",
      });
      throw error;
    }
  }

  getClient() {
    if (!this.state.connected || !this.client) throw new Error("Connect an Android Studio device before running mobile automation.");
    return this.client;
  }

  async refreshConnection() {
    const connectedSerial = this.serial;
    const connectedPort = this.forwardPort;
    try {
      const devices = await this.listDevices();
      const device = connectedSerial ? devices.find((entry) => entry.serial === connectedSerial && entry.state === "device") : null;
      if (this.state.connected && (!this.client || !connectedSerial)) throw new Error("The Android Chrome debugger is no longer connected.");
      if (this.state.connected && connectedSerial && !device) throw new Error("The Android emulator is no longer available through ADB.");
      if (this.state.connected && this.client && connectedSerial && device) {
        await this.client.send("Runtime.evaluate", { expression: "location.href", returnByValue: true });
        const deviceName = humanizeAvdName(device?.avd) || device?.model || this.state.model || connectedSerial;
        this.state = {
          ...this.state,
          connected: true,
          connecting: false,
          model: deviceName,
          avd: device?.avd || device?.product || this.state.avd,
          connectionStage: "connected",
          connectionFailureStage: "",
          message: `Connected to ${deviceName || connectedSerial}.`,
        };
        return this.getState();
      }
      if (device) {
        const deviceName = humanizeAvdName(device.avd) || device.model || device.serial;
        return {
          ...this.getState(),
          serial: device.serial,
          model: deviceName,
          avd: device.avd || device.product || "",
          message: `${deviceName} is available. Connect the Android device before running mobile flows.`,
        };
      }
      return this.getState();
    } catch (error) {
      this.client?.close();
      this.client = null;
      this.forwardPort = 0;
      this.serial = "";
      if (connectedPort && connectedSerial) {
        try { await this.command(this.tools.adb, ["-s", connectedSerial, "forward", "--remove", `tcp:${connectedPort}`]); } catch { /* the emulator may already be offline */ }
      }
      this.state = {
        ...this.state,
        connected: false,
        connecting: false,
        serial: "",
        model: "",
        avd: "",
        connectionStage: "failed",
        connectionFailureStage: "connect-device",
        message: `Android device connection lost: ${error.message || "the device could not be reached"}.`,
      };
      return this.getState();
    }
  }

  async disconnect() {
    this.client?.close();
    if (this.forwardPort && this.serial) {
      try { await this.command(this.tools.adb, ["-s", this.serial, "forward", "--remove", `tcp:${this.forwardPort}`]); } catch { /* the emulator may already be offline */ }
    }
    this.client = null;
    this.forwardPort = 0;
    this.serial = "";
    this.state = {
      connected: false,
      connecting: false,
      platform: "android",
      serial: "",
      model: "",
      avd: "",
      connectedAt: null,
      connectionStage: "idle",
      connectionFailureStage: "",
      message: "No Android Studio device connected.",
    };
    return this.getState();
  }
}

module.exports = { ANDROID_CONNECTION_STAGES, AndroidCdpClient, AndroidDeviceManager, humanizeAvdName, parseAdbDevices, parseAdbPort, parseAvdName, resolveAndroidTools };
