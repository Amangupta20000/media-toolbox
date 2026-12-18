import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronCli = path.join(projectDirectory, "node_modules", "electron", "cli.js");

function readArguments(argumentsList) {
  const forwarded = [];
  let mode = process.env.AGENT_BUILD_MODE || "prod";
  for (let index = 0; index < argumentsList.length; index += 1) {
    const value = argumentsList[index];
    if (value === "--mode") {
      mode = argumentsList[index + 1] || mode;
      index += 1;
    } else if (value.startsWith("--mode=")) {
      mode = value.slice("--mode=".length) || mode;
    } else {
      forwarded.push(value);
    }
  }
  return { mode, forwarded };
}

const { mode, forwarded } = readArguments(process.argv.slice(2));
const child = spawn(process.execPath, [electronCli, path.join(projectDirectory, "agent", "electron-main.cjs"), ...forwarded], {
  cwd: projectDirectory,
  env: { ...process.env, AGENT_BUILD_MODE: mode },
  stdio: "inherit",
});

child.on("error", (error) => {
  console.error(`Could not start the Electron agent: ${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
