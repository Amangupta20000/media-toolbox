import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stagingDirectory = path.join(projectDirectory, ".agent-build");
const scriptDirectory = path.join(projectDirectory, "scripts");
const require = createRequire(import.meta.url);
const { resolveAgentBuildConfig } = require("../agent/build-config.cjs");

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
const buildConfig = resolveAgentBuildConfig({ mode });
process.env.AGENT_BUILD_MODE = buildConfig.mode;
const nodeBinDirectory = path.dirname(process.execPath);
const pathEntries = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
process.env.PATH = [nodeBinDirectory, ...pathEntries.filter((entry) => entry !== nodeBinDirectory)].join(path.delimiter);
process.env.NODE = process.execPath;
process.env.npm_node_execpath = process.execPath;
const packageArguments = forwarded;

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) reject(new Error(`${command} exited with signal ${signal}.`));
      else if (code !== 0) reject(new Error(`${command} exited with code ${code ?? 1}.`));
      else resolve();
    });
  });
}

await run(process.execPath, [path.join(scriptDirectory, "stage-agent-package.mjs")], projectDirectory);
const adjacentNpmCli = path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js");
const npmCommand = fs.existsSync(adjacentNpmCli) ? process.execPath : process.platform === "win32" ? "npm.cmd" : "npm";
const npmArguments = fs.existsSync(adjacentNpmCli) ? [adjacentNpmCli, "ci", "--prefer-offline", "--no-audit", "--no-fund"] : ["ci", "--prefer-offline", "--no-audit", "--no-fund"];
await run(npmCommand, npmArguments, stagingDirectory);
await run(process.execPath, [path.join(scriptDirectory, "rebuild-agent-native.mjs"), stagingDirectory], projectDirectory);
await run(
  process.execPath,
  [path.join(stagingDirectory, "node_modules", "electron-builder", "cli.js"), "--config", "electron-builder.yml", ...packageArguments],
  stagingDirectory,
);

console.log(`Agent package created in ${path.join(stagingDirectory, "release")}`);
