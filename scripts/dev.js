import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

function loadLocalEnvironment() {
  const filename = path.resolve(".env.local");
  if (!fs.existsSync(filename)) return;
  for (const line of fs.readFileSync(filename, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
}

loadLocalEnvironment();

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const children = [];
let stopping = false;

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

async function readRunningWorkerPid(workerLockPath) {
  try {
    const lock = JSON.parse(await fs.promises.readFile(workerLockPath, "utf8"));
    const pid = Number(lock?.pid);
    return processIsAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

function isNativeMediaWebServerRunning() {
  return new Promise((resolve) => {
    const request = http.get("http://127.0.0.1:3000/api/health", { timeout: 800 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.once("end", () => {
        let health = null;
        try {
          health = JSON.parse(body);
        } catch {
          health = null;
        }
        resolve((response.statusCode || 0) >= 200 && (response.statusCode || 0) < 300 && health?.service === "media-toolbox");
      });
    });
    request.once("error", () => resolve(false));
    request.once("timeout", () => {
      request.destroy();
      resolve(false);
    });
  });
}

function attachToExistingServices(workerPid) {
  console.log("NativeMedia Agent development services are already running; attached to the existing supervisor.");
  console.log("Press Ctrl+C to detach this command without stopping the services.");
  return new Promise((resolve) => {
    let checking = false;
    const detach = () => {
      clearInterval(monitor);
      process.removeListener("SIGINT", detach);
      process.removeListener("SIGTERM", detach);
      resolve();
    };
    const monitorServices = async () => {
      if (checking) return;
      checking = true;
      try {
        const workerReady = processIsAlive(workerPid);
        const webReady = await isNativeMediaWebServerRunning();
        if (!workerReady || !webReady) {
          clearInterval(monitor);
          console.error("The existing NativeMedia Agent development services stopped unexpectedly.");
          process.exitCode = 1;
          resolve();
        }
      } finally {
        checking = false;
      }
    };
    const monitor = setInterval(monitorServices, 1000);
    process.once("SIGINT", detach);
    process.once("SIGTERM", detach);
  });
}

function start(command, args) {
  const child = spawn(command, args, { stdio: "inherit", env: process.env });
  children.push(child);
  return child;
}

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(exitCode), 250);
}

const { paths } = await import("../lib/config.js");
const existingWorkerPid = await readRunningWorkerPid(paths.workerLock);
const existingWebServer = await isNativeMediaWebServerRunning();

if (existingWorkerPid) console.log(`Using the existing NativeMedia Agent worker (PID ${existingWorkerPid}).`);
if (existingWebServer) console.log("Using the existing Next.js development server on http://localhost:3000.");
if (existingWorkerPid && existingWebServer) {
  await attachToExistingServices(existingWorkerPid);
  process.exit(process.exitCode || 0);
}

const web = existingWebServer ? null : start(npmCommand, ["run", "dev:web"]);
const worker = existingWorkerPid ? null : start(process.execPath, ["worker/index.js"]);

for (const child of [web, worker].filter(Boolean)) {
  child.on("error", () => stop(1));
  child.on("exit", (code, signal) => {
    if (!stopping) stop(code || 1);
  });
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
