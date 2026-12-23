import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_FORMAT_VERSION = 1;
const TOOLCHAIN = "node22-electron37.10.3";

function architectureName(architecture = process.arch) {
  if (architecture === "arm64") return "arm64";
  if (architecture === "x64") return "x64";
  throw new Error(`Unsupported macOS cache architecture: ${architecture}.`);
}

export function cacheAssetName(architecture = process.arch) {
  return `macos-build-cache-darwin-${architectureName(architecture)}.tar.gz`;
}

async function readFileOrEmpty(filename) {
  try {
    return await fs.readFile(filename);
  } catch {
    return Buffer.from("");
  }
}

export async function getCacheMetadata(rootDirectory = projectDirectory) {
  const packageLockPath = path.join(rootDirectory, "agent", "package-lock.json");
  const builderConfigPath = path.join(rootDirectory, "electron-builder.yml");
  const packageLock = JSON.parse(await fs.readFile(packageLockPath, "utf8"));
  const electronVersion = packageLock.packages?.["node_modules/electron"]?.version || "unknown";
  const hash = crypto.createHash("sha256");
  hash.update(`format=${CACHE_FORMAT_VERSION}\n`);
  hash.update(`toolchain=${TOOLCHAIN}\n`);
  hash.update(`arch=${architectureName()}\n`);
  hash.update(await readFileOrEmpty(packageLockPath));
  hash.update(await readFileOrEmpty(builderConfigPath));
  return {
    formatVersion: CACHE_FORMAT_VERSION,
    architecture: architectureName(),
    platform: "darwin",
    toolchain: TOOLCHAIN,
    electronVersion,
    cacheKey: hash.digest("hex").slice(0, 20),
    assetName: cacheAssetName(),
  };
}

async function copyIfPresent(source, destination) {
  try {
    await fs.access(source);
  } catch {
    return false;
  }
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.cp(source, destination, { recursive: true, force: true, verbatimSymlinks: true });
  return true;
}

export async function createCacheBundle({ rootDirectory = projectDirectory, outputDirectory } = {}) {
  const metadata = await getCacheMetadata(rootDirectory);
  const destinationDirectory = outputDirectory || path.join(rootDirectory, ".agent-build", "release");
  await fs.mkdir(destinationDirectory, { recursive: true });
  const stagingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "native-media-macos-cache-"));
  const includedPaths = [];
  try {
    const entries = [
      [path.join(rootDirectory, "vendor", "untrunc"), path.join(stagingDirectory, "vendor", "untrunc"), "vendor/untrunc"],
      [path.join(rootDirectory, ".agent-build", "node_modules"), path.join(stagingDirectory, "agent-deps", "node_modules"), "agent-deps/node_modules"],
      [path.join(os.homedir(), "Library", "Caches", "electron"), path.join(stagingDirectory, "home", "Library", "Caches", "electron"), "home/Library/Caches/electron"],
      [path.join(os.homedir(), "Library", "Caches", "electron-builder"), path.join(stagingDirectory, "home", "Library", "Caches", "electron-builder"), "home/Library/Caches/electron-builder"],
    ];
    for (const [source, destination, label] of entries) {
      if (await copyIfPresent(source, destination)) includedPaths.push(label);
    }
    await fs.writeFile(path.join(stagingDirectory, "manifest.json"), `${JSON.stringify({ ...metadata, includedPaths }, null, 2)}\n`);
    const outputPath = path.join(destinationDirectory, metadata.assetName);
    await fs.rm(outputPath, { force: true });
    execFileSync("tar", ["-czf", outputPath, "-C", stagingDirectory, "."], { stdio: "inherit" });
    return { ...metadata, includedPaths, outputPath, size: (await fs.stat(outputPath)).size };
  } finally {
    await fs.rm(stagingDirectory, { recursive: true, force: true });
  }
}

export async function restoreCacheBundle({ archivePath, rootDirectory = projectDirectory, restoreDirectory } = {}) {
  if (!archivePath || !restoreDirectory) throw new Error("A cache archive and restore directory are required.");
  const expected = await getCacheMetadata(rootDirectory);
  const extractionDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "native-media-macos-cache-"));
  await fs.mkdir(restoreDirectory, { recursive: true });
  try {
    execFileSync("tar", ["-xzf", archivePath, "-C", extractionDirectory], { stdio: "inherit" });
    const manifest = JSON.parse(await fs.readFile(path.join(extractionDirectory, "manifest.json"), "utf8"));
    for (const field of ["formatVersion", "architecture", "platform", "toolchain", "cacheKey"]) {
      if (manifest[field] !== expected[field]) throw new Error(`Mac cache is incompatible: ${field} does not match.`);
    }
    if (!manifest.includedPaths?.includes("agent-deps/node_modules")) throw new Error("Mac cache is incomplete: rebuilt agent dependencies are missing.");
    const copyEntries = [
      [path.join(extractionDirectory, "vendor", "untrunc"), path.join(rootDirectory, "vendor", "untrunc")],
      [path.join(extractionDirectory, "home", "Library", "Caches", "electron"), path.join(os.homedir(), "Library", "Caches", "electron")],
      [path.join(extractionDirectory, "home", "Library", "Caches", "electron-builder"), path.join(os.homedir(), "Library", "Caches", "electron-builder")],
      [path.join(extractionDirectory, "agent-deps", "node_modules"), path.join(restoreDirectory, "agent-deps", "node_modules")],
    ];
    for (const [source, destination] of copyEntries) await copyIfPresent(source, destination);
    return { ...manifest, restored: true };
  } finally {
    await fs.rm(extractionDirectory, { recursive: true, force: true });
  }
}

if (process.argv[2] === "--key") {
  console.log((await getCacheMetadata()).cacheKey);
} else if (process.argv[2] === "--asset-name") {
  console.log(cacheAssetName());
} else if (process.argv[2] === "--create") {
  const result = await createCacheBundle({ outputDirectory: process.argv[3] });
  console.log(`Created Mac build cache ${result.outputPath} (${result.size} bytes).`);
} else if (process.argv[2] === "--restore") {
  const result = await restoreCacheBundle({ archivePath: process.argv[3], restoreDirectory: process.argv[4] });
  console.log(`Restored compatible macOS build cache ${result.cacheKey}.`);
}
