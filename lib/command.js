import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

function packageBinary(packageName) {
  try {
    const value = require(packageName);
    return value.path || value.default?.path || "";
  } catch {
    return "";
  }
}

function unpackedPath(filename) {
  const marker = `${path.sep}app.asar${path.sep}`;
  return filename.includes(marker) ? filename.replace(marker, `${path.sep}app.asar.unpacked${path.sep}`) : filename;
}

function commandCandidates(command) {
  const candidates = [];
  if (command === "ffmpeg") {
    const filename = packageBinary("@ffmpeg-installer/ffmpeg");
    if (filename) candidates.push(unpackedPath(filename), filename);
  }
  if (command === "ffprobe") {
    const filename = packageBinary("@ffprobe-installer/ffprobe");
    if (filename) candidates.push(unpackedPath(filename), filename);
  }
  if (command === "yt-dlp") {
    if (process.env.YT_DLP_PATH) candidates.push(process.env.YT_DLP_PATH);
    const executableName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
    candidates.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "vendor", "yt-dlp", executableName));
    if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, "yt-dlp", executableName));
    candidates.push(
      path.join(os.homedir(), ".local", "bin", executableName),
      path.join(os.homedir(), ".local", "bin", "yt-dlp"),
      "/opt/homebrew/bin/yt-dlp",
      "/usr/local/bin/yt-dlp",
    );
  }
  if (command === "deno") {
    if (process.env.DENO_PATH) candidates.push(process.env.DENO_PATH);
    const executableName = process.platform === "win32" ? "deno.exe" : "deno";
    candidates.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "vendor", "deno", executableName));
    if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, "deno", executableName));
    candidates.push(
      path.join(os.homedir(), ".deno", "bin", executableName),
      "/usr/local/bin/deno",
      "/opt/homebrew/bin/deno",
    );
  }
  candidates.push(unpackedPath(command), command);
  return candidates.filter((value, index) => value && candidates.indexOf(value) === index);
}

async function executable(candidate) {
  if (!path.isAbsolute(candidate)) {
    try {
      const result = process.platform === "win32"
        ? await runCommand("where.exe", [candidate])
        : await runCommand("sh", ["-c", "command -v \"$1\" >/dev/null 2>&1", "sh", candidate]);
      return result.code === 0;
    } catch {
      return false;
    }
  }
  try {
    // Files inside app.asar can be read through Electron's virtual filesystem
    // but cannot be executed by the operating system. Resolve those candidates
    // to an unpacked/native path before checking or returning them.
    const executablePath = unpackedPath(candidate);
    const stats = await fsp.stat(executablePath);
    if (!stats.isFile()) return false;
    await fsp.access(executablePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function runCommand(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options?.cwd,
      env: options?.env,
      stdio: ["ignore", "pipe", "pipe"],
      // A detached process group lets pause/resume control the downloader and
      // any helper process it starts (for example FFmpeg merging HLS tracks).
      detached: Boolean(options?.pauseWhen && process.platform !== "win32"),
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let cancelled = false;
    let paused = false;
    let pausedExit = false;
    let timer;
    let controlTimer;
    const signalChild = (signal) => {
      try {
        if (process.platform !== "win32" && options?.pauseWhen && child.pid) {
          process.kill(-child.pid, signal);
          return true;
        }
        return child.kill(signal);
      } catch {
        return false;
      }
    };
    const stopChild = () => {
      if (cancelled) return;
      cancelled = true;
      signalChild("SIGTERM");
      setTimeout(() => signalChild("SIGKILL"), 1000).unref();
    };
    const pauseChild = () => {
      if (paused || cancelled) return;
      // Windows does not provide SIGSTOP/SIGCONT. Stop the command cleanly
      // there and let the caller restart it with its partial file and the
      // downloader's --continue option. Unix platforms keep the process tree
      // suspended so resume is immediate and byte-accurate.
      if (process.platform === "win32") {
        pausedExit = true;
        paused = true;
        options?.onPaused?.();
        stopChild();
        return;
      }
      if (signalChild("SIGSTOP")) {
        paused = true;
        options?.onPaused?.();
      }
    };
    const resumeChild = () => {
      if (!paused || cancelled || pausedExit) return;
      if (signalChild("SIGCONT")) {
        paused = false;
        options?.onResumed?.();
      }
    };
    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      if (options?.captureStdout !== false) stdout += text;
      options?.onStdout?.(text);
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      options?.onStderr?.(text);
    });
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      if (controlTimer) clearInterval(controlTimer);
      reject(error);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (controlTimer) clearInterval(controlTimer);
      resolve({
        code: timedOut ? 124 : pausedExit ? 126 : cancelled ? 125 : (code ?? 1),
        paused: pausedExit,
        stdout,
        stderr: timedOut
          ? `${stderr}\nCommand timed out after ${options.timeoutMs} ms.`.trim()
          : pausedExit
            ? `${stderr}\nCommand paused.`.trim()
          : cancelled
            ? `${stderr}\nCommand canceled.`.trim()
            : stderr,
      });
    });
    if (Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 1000).unref();
      }, options.timeoutMs);
    }
    if (typeof options?.cancelWhen === "function" || typeof options?.pauseWhen === "function") {
      controlTimer = setInterval(() => {
        try {
          if (options?.cancelWhen?.()) {
            stopChild();
          } else if (options?.pauseWhen?.()) {
            pauseChild();
          } else {
            resumeChild();
          }
        } catch {
          // A job-control probe must never crash the command runner.
        }
      }, 250);
      controlTimer.unref?.();
    }
  });
}

export async function commandExists(command) {
  return Boolean(await resolveCommand(command));
}

export async function firstAvailable(commands) {
  for (const command of commands) {
    const resolved = await resolveCommand(command);
    if (resolved) return resolved;
  }
  return null;
}

export async function resolveCommand(command) {
  for (const candidate of commandCandidates(command)) {
    if (await executable(candidate)) return unpackedPath(candidate);
  }
  return null;
}
