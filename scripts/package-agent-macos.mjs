import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createCacheBundle } from "./macos-build-cache.mjs";

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = "Amangupta20000/media-toolbox";
const packagePath = path.join(projectDirectory, "agent", "package.json");

function usage() {
  console.log(`Usage: npm run agent:package:macos

This command must be run after pushing the matching agent-v<version> tag.
It performs the macOS preparation previously done by the CI cache workflow
(Untrunc, staged dependencies, npm ci, and the Electron native rebuild), then
creates the production macOS DMG, ZIP, and reusable Mac build cache in
.agent-build/release without publishing a GitHub release. Pass --upload to add
the Mac assets and cache to the matching draft GitHub release. Windows and Linux
GitHub jobs start in parallel; uploading the DMG allows the waiting release job
to publish the completed release. The local runner also creates the signed Mac
runtime manifest on every build. Use --update-type runtime for a runtime-only
release or --update-type full when the Electron installer must be replaced.
The private key is read from AGENT_RUNTIME_UPDATE_PRIVATE_KEY or
~/.config/media-toolbox.`);
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] || "").trim() : "";
}

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  usage();
  process.exit(0);
}

function run(command, argumentsList, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, argumentsList, {
      cwd: projectDirectory,
      env: options.env || process.env,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) reject(new Error(`${command} exited with signal ${signal}.`));
      else if (code !== 0) reject(new Error(`${command} exited with code ${code ?? 1}.`));
      else resolve();
    });
  });
}

function git(argumentsList, { allowFailure = false } = {}) {
  try {
    return execFileSync("git", argumentsList, {
      cwd: projectDirectory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", allowFailure ? "ignore" : "pipe"],
    }).trim();
  } catch (error) {
    if (allowFailure) return "";
    throw error;
  }
}

function githubVariable(name) {
  try {
    return execFileSync("gh", ["variable", "get", name, "--repo", repository], {
      cwd: projectDirectory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function githubReleaseExists(tag) {
  try {
    execFileSync("gh", ["release", "view", tag, "--repo", repository], {
      cwd: projectDirectory,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function uploadMacAssets(tag, releaseDirectory) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    if (githubReleaseExists(tag)) break;
    try {
      await run("gh", ["release", "create", tag, "--repo", repository, "--verify-tag", "--draft", "--title", `NativeMedia Agent ${tag}`, "--notes-file", "docs/macos-first-launch.md", "--generate-notes"]);
      break;
    } catch (error) {
      if (attempt === 6) throw error;
      console.log(`The draft GitHub release is not ready yet; retrying (${attempt}/5).`);
      await wait(2000);
    }
  }

  const uploadNames = (await fs.readdir(releaseDirectory)).filter((filename) =>
    /\.(dmg|zip|blockmap)$/i.test(filename)
    || /^latest-mac\.yml$/i.test(filename)
    || /^agent-runtime-manifest-darwin-(arm64|x64)\.json$/i.test(filename)
    || /^macos-build-cache-darwin-(arm64|x64)\.tar\.gz$/i.test(filename));
  if (!uploadNames.some((filename) => /\.dmg$/i.test(filename))) throw new Error("No macOS DMG was created, so the GitHub release was not updated.");
  const uploadSizes = await Promise.all(uploadNames.map(async (filename) => {
    const stat = await fs.stat(path.join(releaseDirectory, filename));
    return { filename, bytes: stat.size };
  }));
  const totalBytes = uploadSizes.reduce((total, entry) => total + entry.bytes, 0);
  const totalLabel = totalBytes >= 1024 ** 3
    ? `${(totalBytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.round(totalBytes / 1024 ** 2)} MB`;
  console.log(`Starting GitHub upload of ${uploadNames.length} Mac release asset(s) (${totalLabel} total).`);
  for (const entry of uploadSizes) {
    const label = entry.bytes >= 1024 ** 3
      ? `${(entry.bytes / 1024 ** 3).toFixed(1)} GB`
      : `${Math.round(entry.bytes / 1024 ** 2)} MB`;
    console.log(`Queued for upload: ${entry.filename} (${label}).`);
  }
  await run("gh", ["release", "upload", tag, ...uploadNames.map((filename) => path.join(releaseDirectory, filename)), "--repo", repository, "--clobber"]);
  console.log(`Uploaded ${uploadNames.length} macOS release asset(s) to the draft GitHub release ${tag}. Windows and Linux can build in parallel; the release job will publish once it sees the DMG.`);
}

const packageJson = JSON.parse(await fs.readFile(packagePath, "utf8"));
const version = String(packageJson.version || "").trim();
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`Invalid agent version: ${version || "missing"}.`);

const requestedTag = argumentValue("--tag");
const tag = requestedTag || `agent-v${version}`;
const releaseVersion = tag.replace(/^agent-v/i, "");
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(releaseVersion)) throw new Error(`Invalid agent release tag: ${tag}.`);
const requestedUpdateType = argumentValue("--update-type");
const shouldUpload = process.argv.includes("--upload");
const updateType = String(requestedUpdateType || process.env.AGENT_UPDATE_TYPE || githubVariable("AGENT_UPDATE_TYPE") || "full").trim().toLowerCase();
if (!new Set(["runtime", "full"]).has(updateType)) throw new Error("Update type must be either runtime or full.");
const head = git(["rev-parse", "HEAD"]);
const localTagCommit = git(["rev-list", "-n", "1", tag], { allowFailure: true });
if (!localTagCommit) throw new Error(`Local tag ${tag} was not found. Fetch or create the tag before packaging.`);
if (localTagCommit !== head) console.log(`Using the current workspace for ${tag}; the local tag points to ${localTagCommit.slice(0, 7)} and HEAD is ${head.slice(0, 7)}.`);
if (!git(["ls-remote", "--tags", "origin", `refs/tags/${tag}`], { allowFailure: true })) {
  throw new Error(`Remote tag ${tag} was not found. Push it first, for example: git push origin ${tag}`);
}

const status = git(["status", "--porcelain"]);
if (status) throw new Error("The working tree is not clean. Commit or stash changes before creating a release installer.");

const environment = { ...process.env, AGENT_UPDATE_TYPE: updateType, AGENT_RELEASE_VERSION: releaseVersion };
for (const name of ["AGENT_LICENSE_PUBLIC_KEY", "AGENT_LICENSE_SERVER_URL", "AGENT_RUNTIME_UPDATE_PUBLIC_KEY"]) {
  if (!String(environment[name] || "").trim()) environment[name] = githubVariable(name);
}
if (!String(environment.AGENT_LICENSE_PUBLIC_KEY || "").includes("BEGIN PUBLIC KEY")) {
  throw new Error("Could not load AGENT_LICENSE_PUBLIC_KEY. Authenticate gh or set the variable before running this script.");
}
if (!String(environment.AGENT_RUNTIME_UPDATE_PUBLIC_KEY || "").includes("BEGIN PUBLIC KEY")) {
  throw new Error("Could not load AGENT_RUNTIME_UPDATE_PUBLIC_KEY. Authenticate gh or set the variable before running this script.");
}
if (!String(environment.AGENT_LICENSE_SERVER_URL || "").trim()) {
  throw new Error("Could not load AGENT_LICENSE_SERVER_URL. Authenticate gh or set the variable before running this script.");
}

const localRuntimePrivateKeyPath = path.join(os.homedir(), ".config", "media-toolbox", "agent-runtime-update-private.pem");
let runtimePrivateKey = String(environment.AGENT_RUNTIME_UPDATE_PRIVATE_KEY || "").trim();
if (!runtimePrivateKey) {
  try { runtimePrivateKey = (await fs.readFile(String(environment.AGENT_RUNTIME_UPDATE_PRIVATE_KEY_FILE || localRuntimePrivateKeyPath), "utf8")).trim(); } catch { /* The signed runtime artifact is optional for local-only packaging. */ }
}
if (!runtimePrivateKey.includes("BEGIN PRIVATE KEY")) {
  if (shouldUpload) throw new Error(`Could not load AGENT_RUNTIME_UPDATE_PRIVATE_KEY. Set AGENT_RUNTIME_UPDATE_PRIVATE_KEY or keep the private key at ${localRuntimePrivateKeyPath} before uploading a Mac release.`);
  console.log("No runtime update private key found; the local-only Mac package will not include a signed runtime artifact.");
}

console.log(`Packaging NativeMedia Agent ${releaseVersion} for macOS from ${tag} with ${updateType} update metadata.`);
console.log("Priming local macOS packaging inputs: Untrunc, staged dependencies, npm ci, and the Electron native rebuild.");
await run("bash", ["scripts/prepare-untrunc.sh"], { env: environment });
await run(process.execPath, ["scripts/stage-agent-license-public-key.mjs"], { env: environment });
await run(process.execPath, ["scripts/stage-agent-license-server-url.mjs"], { env: environment });
await run(process.execPath, ["scripts/stage-agent-runtime-update-key.mjs"], { env: environment });
const macArguments = ["--mac", "--publish", "never"];
const hasMacSigningCredentials = ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"]
  .every((name) => String(environment[name] || "").trim());
if (!hasMacSigningCredentials) {
  console.log("No complete macOS signing configuration found; using the same ad-hoc identity fallback as CI.");
  macArguments.unshift("--config.mac.identity=-");
}
await run(process.execPath, ["scripts/package-agent.mjs", "--mode", "prod", ...macArguments], { env: environment });

const releaseDirectory = path.join(projectDirectory, ".agent-build", "release");
const releaseFiles = (await fs.readdir(releaseDirectory)).filter((filename) => /\.(dmg|zip)$/i.test(filename)).sort();
if (!releaseFiles.length) throw new Error(`Packaging finished but no DMG or ZIP was found in ${releaseDirectory}.`);
if (runtimePrivateKey.includes("BEGIN PRIVATE KEY")) {
  await run(process.execPath, ["scripts/package-agent-runtime.mjs", ".agent-build", path.join(".agent-build", "release"), "darwin", process.arch], {
    env: { ...environment, AGENT_RUNTIME_UPDATE_PRIVATE_KEY: runtimePrivateKey, AGENT_UPDATE_TYPE: updateType },
  });
  console.log(`Created the signed macOS ${updateType} runtime manifest and archive.`);
}
const cache = await createCacheBundle({ rootDirectory: projectDirectory, outputDirectory: releaseDirectory });

console.log("\nCreated macOS installer files:");
for (const filename of releaseFiles) console.log(`- ${path.join(releaseDirectory, filename)}`);
console.log(`Created Mac build cache ${cache.assetName} (${Math.round(cache.size / 1024 / 1024)} MB).`);
if (shouldUpload) await uploadMacAssets(tag, releaseDirectory);
