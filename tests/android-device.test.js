import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  AndroidCdpClient,
  AndroidDeviceManager,
  humanizeAvdName,
  parseAdbDevices,
  parseAdbPort,
  parseAvdName,
  resolveAndroidTools,
} = require("../agent/android-device.cjs");

test("Android device discovery parses ready, unauthorized, and emulator metadata", () => {
  const devices = parseAdbDevices([
    "List of devices attached",
    "emulator-5554 device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64",
    "ABC123 unauthorized usb:1-2",
    "",
  ].join("\n"));
  assert.deepEqual(devices, [
    { serial: "emulator-5554", state: "device", model: "sdk gphone64 arm64", product: "sdk_gphone64_arm64", metadata: "product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64" },
    { serial: "ABC123", state: "unauthorized", model: "", product: "", metadata: "usb:1-2" },
  ]);
  assert.equal(parseAdbPort("39127\n"), 39127);
  assert.equal(parseAdbPort(""), 0);
  assert.equal(parseAvdName("Pixel_9_API_36\nOK\n"), "Pixel_9_API_36");
  assert.equal(humanizeAvdName("Pixel_9_API_36"), "Pixel 9 API 36");
});

test("Android tools resolve from the standard macOS SDK location", () => {
  const tools = resolveAndroidTools({ env: {}, platform: "darwin", homeDir: "/Users/tester" });
  assert.equal(tools.sdkRoot, "/Users/tester/Library/Android/sdk");
  assert.equal(tools.adb, "/Users/tester/Library/Android/sdk/platform-tools/adb");
  assert.equal(tools.emulator, "/Users/tester/Library/Android/sdk/emulator/emulator");
});

test("Android CDP uses one WebSocket event registration per event", async () => {
  class FakeWebSocket {
    static instances = [];
    constructor() {
      this.readyState = 0;
      this.listeners = new Map();
      FakeWebSocket.instances.push(this);
      queueMicrotask(() => this.emit("open", {}));
    }
    addEventListener(name, listener) {
      const values = this.listeners.get(name) || [];
      values.push(listener);
      this.listeners.set(name, values);
    }
    removeEventListener(name, listener) {
      this.listeners.set(name, (this.listeners.get(name) || []).filter((value) => value !== listener));
    }
    emit(name, event) {
      if (name === "open") this.readyState = 1;
      for (const listener of this.listeners.get(name) || []) listener(event);
    }
    send(raw) {
      const message = JSON.parse(raw);
      this.readyState = 1;
      queueMicrotask(() => this.emit("message", { data: JSON.stringify({ id: message.id, result: { acknowledged: true } }) }));
    }
    close() { this.readyState = 3; this.emit("close", {}); }
  }

  const client = await new AndroidCdpClient("ws://android.test", { WebSocketImpl: FakeWebSocket }).connect();
  const result = await client.send("Runtime.enable");
  assert.deepEqual(result, { acknowledged: true });
  assert.equal(FakeWebSocket.instances[0].listeners.get("message").length, 1);
  client.close();
});

test("Android device discovery prefers the first Android Studio emulator", async () => {
  const manager = new AndroidDeviceManager({ pollIntervalMs: 1, discoveryTimeoutMs: 20 });
  manager.listDevices = async () => [
    { serial: "USB-DEVICE", state: "device", model: "phone" },
    { serial: "emulator-5554", state: "device", model: "sdk" },
  ];
  const device = await manager.firstReadyDevice(Date.now() + 50);
  assert.equal(device.serial, "emulator-5554");
});

test("Android device discovery resolves generic ADB models to their AVD name", async () => {
  const manager = new AndroidDeviceManager({});
  manager.command = async (_file, args) => args.includes("devices")
    ? { stdout: "List of devices attached\nemulator-5554 device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a\n" }
    : { stdout: "Pixel_8_Rootable_API_36\nOK\n" };
  const devices = await manager.listDevices();
  assert.equal(devices[0].avd, "Pixel_8_Rootable_API_36");
});

test("Android connection state exposes the active discovery stage and failure stage", async () => {
  const manager = new AndroidDeviceManager({ platform: "darwin", openApp: async () => {}, pollIntervalMs: 1, discoveryTimeoutMs: 5 });
  manager.listDevices = async () => [];
  manager.listAvds = async () => [];
  const states = [manager.getState()];
  const connection = manager.connect();
  await new Promise((resolve) => setTimeout(resolve, 1));
  states.push(manager.getState());
  await assert.rejects(connection, /Start an emulator in Android Studio/);
  states.push(manager.getState());
  assert.equal(states[0].connectionStage, "idle");
  assert.equal(states.at(-1).connectionStage, "failed");
  assert.equal(states.at(-1).connectionFailureStage, "check-devices");
  assert.ok(states.some((state) => state.connectionStage === "open-studio" || state.connectionStage === "check-devices"));
});

test("Android Chrome debugger URLs are rewritten to the local ADB forward", () => {
  const manager = new AndroidDeviceManager({});
  assert.equal(
    manager.forwardedWebSocketUrl("ws://localhost:9222/devtools/page/abc", 39127),
    "ws://127.0.0.1:39127/devtools/page/abc",
  );
});

test("Android connection refresh verifies both ADB and the Chrome debugger", async () => {
  const manager = new AndroidDeviceManager({});
  manager.serial = "emulator-5554";
  manager.forwardPort = 39127;
  manager.client = { send: async () => ({ result: { value: "https://native-media-agent.vercel.app/pdf-editor" } }), close() {} };
  manager.state = { ...manager.getState(), connected: true, serial: "emulator-5554", model: "Pixel 8", connectionStage: "connected" };
  manager.listDevices = async () => [{ serial: "emulator-5554", state: "device", model: "sdk_gphone64_arm64", avd: "Pixel_8_Rootable_API_36" }];
  const state = await manager.refreshConnection();
  assert.equal(state.connected, true);
  assert.equal(state.serial, "emulator-5554");
  assert.equal(state.model, "Pixel 8 Rootable API 36");
});

test("Android connection refresh marks a lost emulator as disconnected and cleans up the forward", async () => {
  const manager = new AndroidDeviceManager({});
  manager.serial = "emulator-5554";
  manager.forwardPort = 39127;
  let closed = false;
  manager.client = { send: async () => ({ result: { value: "ok" } }), close() { closed = true; } };
  manager.state = { ...manager.getState(), connected: true, serial: "emulator-5554", model: "Pixel 8", connectionStage: "connected" };
  manager.listDevices = async () => [];
  manager.command = async () => ({ stdout: "", stderr: "" });
  const state = await manager.refreshConnection();
  assert.equal(state.connected, false);
  assert.match(state.message, /connection lost/i);
  assert.equal(closed, true);
  assert.equal(manager.getState().serial, "");
});

test("Android connection refresh rejects a stale connected state without a debugger client", async () => {
  const manager = new AndroidDeviceManager({});
  manager.serial = "emulator-5554";
  manager.forwardPort = 39127;
  manager.state = { ...manager.getState(), connected: true, serial: "emulator-5554", model: "Pixel 8", connectionStage: "connected" };
  manager.listDevices = async () => [{ serial: "emulator-5554", state: "device", model: "sdk_gphone64_arm64", avd: "Pixel_8_Rootable_API_36" }];
  manager.command = async () => ({ stdout: "", stderr: "" });
  const state = await manager.refreshConnection();
  assert.equal(state.connected, false);
  assert.match(state.message, /debugger is no longer connected/i);
  assert.equal(manager.getState().serial, "");
});
