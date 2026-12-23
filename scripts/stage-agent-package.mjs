import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stagingDirectory = path.join(projectDirectory, ".agent-build");
const require = createRequire(import.meta.url);
const { resolveAgentBuildConfig } = require("../agent/build-config.cjs");
const buildConfig = resolveAgentBuildConfig({ mode: process.env.AGENT_BUILD_MODE });

await fs.rm(stagingDirectory, { recursive: true, force: true });
await fs.mkdir(stagingDirectory, { recursive: true });

async function copy(relativeSource, relativeDestination = relativeSource) {
  const source = path.join(projectDirectory, relativeSource);
  const destination = path.join(stagingDirectory, relativeDestination);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.cp(source, destination, { recursive: true, force: true });
}

for (const directory of ["agent", "lib", "worker", "license-server", "vendor/untrunc", "public/fonts"]) {
  await copy(directory);
}
const ytDlpDownload = spawnSync(process.execPath, [path.join(projectDirectory, "scripts", "download-yt-dlp.mjs"), path.join(stagingDirectory, "vendor", "yt-dlp")], { cwd: projectDirectory, stdio: "inherit" });
if (ytDlpDownload.error) throw ytDlpDownload.error;
if (ytDlpDownload.status !== 0) throw new Error(`Could not stage the verified yt-dlp runtime (exit ${ytDlpDownload.status ?? 1}).`);
const denoDownload = spawnSync(process.execPath, [path.join(projectDirectory, "scripts", "download-deno.mjs"), path.join(stagingDirectory, "vendor", "deno")], { cwd: projectDirectory, stdio: "inherit" });
if (denoDownload.error) throw denoDownload.error;
if (denoDownload.status !== 0) throw new Error(`Could not stage the verified Deno runtime (exit ${denoDownload.status ?? 1}).`);
await copy("components/processing-client.js");
await copy("config/agent-ports.cjs");
await copy("build/app-update.yml");
await copy("electron-builder.yml");
await copy("agent/package.json", "package.json");
await copy("agent/package-lock.json", "package-lock.json");

// Release tags are the source of truth for release versions. Keep the
// checked-in development version independent so a release can be rebuilt from
// an existing tag without requiring a source-version-only commit first.
const releaseVersion = String(process.env.AGENT_RELEASE_VERSION || process.env.GITHUB_REF_NAME || "")
  .trim()
  .replace(/^agent-v/i, "");
if (releaseVersion) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(releaseVersion)) throw new Error(`Invalid agent release version: ${releaseVersion}.`);
  for (const filename of ["package.json", "package-lock.json"]) {
    const packageFile = path.join(stagingDirectory, filename);
    const packageValue = JSON.parse(await fs.readFile(packageFile, "utf8"));
    packageValue.version = releaseVersion;
    if (filename === "package-lock.json" && packageValue.packages?.[""]) packageValue.packages[""].version = releaseVersion;
    await fs.writeFile(packageFile, `${JSON.stringify(packageValue, null, 2)}\n`);
  }
}

// Electron does not reliably expose electron-builder's productName through
// app.getName() before the main process selects its runtime configuration.
// Embed the selected profile so installed Dev and production apps cannot
// accidentally share ports or storage defaults.
await fs.writeFile(
  path.join(stagingDirectory, "agent", "build-profile.cjs"),
  `module.exports = ${JSON.stringify({ mode: buildConfig.mode }, null, 2)};\n`,
  "utf8",
);

// Keep the builder metadata in lockstep with the runtime profile. The release
// workflow uses this staging script directly, while local packaging can select
// the dev profile through `npm run agent:package:dev`.
const builderConfigPath = path.join(stagingDirectory, "electron-builder.yml");
let builderConfig = await fs.readFile(builderConfigPath, "utf8");
const yamlScalar = (value) => JSON.stringify(String(value));
if (!/^appId:\s*.+$/m.test(builderConfig) || !/^productName:\s*.+$/m.test(builderConfig)) {
  throw new Error("electron-builder.yml is missing appId or productName metadata.");
}
builderConfig = builderConfig
  .replace(/^appId:\s*.+$/m, `appId: ${yamlScalar(buildConfig.appId)}`)
  .replace(/^productName:\s*.+$/m, `productName: ${yamlScalar(buildConfig.productName)}`);
builderConfig = `# Selected NativeMedia Agent build profile: ${buildConfig.mode}\n${builderConfig}`;
await fs.writeFile(builderConfigPath, builderConfig);

// Keep the packaged Local agent aligned with the website PDF editor. In
// particular, blank-page-only projects are valid and must not be regressed by
// an old ignored .agent-build directory or a partially refreshed package.
const stagedJobIntake = await fs.readFile(path.join(stagingDirectory, "lib", "job-intake.js"), "utf8");
if (stagedJobIntake.includes('pdfFiles.length < 1') || stagedJobIntake.includes('Add at least one PDF."')) {
  throw new Error("The staged Local agent still contains the old PDF-editor requirement for an uploaded PDF.");
}

for (const filename of ["license-public-key.pem", "license-server-url.txt"]) {
  const stagedFile = path.join(stagingDirectory, "agent", filename);
  try {
    await fs.access(stagedFile);
  } catch {
    throw new Error(`The staged agent is missing agent/${filename}. Run the embedding step before packaging.`);
  }
}

for (const filename of ["token.js", "free-access.js"]) {
  const stagedFile = path.join(stagingDirectory, "agent", filename);
  try {
    await fs.access(stagedFile);
  } catch {
    throw new Error(`The staged agent is missing agent/${filename}; agent startup imports this runtime module.`);
  }
}

console.log(`Staged the ${buildConfig.mode} agent-only package at ${stagingDirectory}`);
