import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const DENO_VERSION = "2.9.9";

export const DENO_RELEASES = {
  darwin: {
    x64: { asset: "deno-x86_64-apple-darwin.zip", sha256: "a9b39ef1fb1839eb3a5c37573f3967ce43be4ea0cc0592cacec7a924b2f9e6cb" },
    arm64: { asset: "deno-aarch64-apple-darwin.zip", sha256: "09a92f9c78ae8f6215631156dd5585f038aa81f9e20d185d6f8a7dcfe925e17f" },
  },
  linux: {
    x64: { asset: "deno-x86_64-unknown-linux-gnu.zip", sha256: "96d071a7efe3104f3aab665ea4cfd7be8268a9b0e1ecdb4648b0108da91dd909" },
    arm64: { asset: "deno-aarch64-unknown-linux-gnu.zip", sha256: "038787cef2029b4c8260abfea17bbfd7b7af2d62e023d4d629d0006848c36df1" },
  },
  win32: {
    x64: { asset: "deno-x86_64-pc-windows-msvc.zip", sha256: "efdeb5d780faba02b4af2dddaaae6b360c188f97f0e43774df56e0240b7aeade" },
    arm64: { asset: "deno-aarch64-pc-windows-msvc.zip", sha256: "ff26a561821d20dde72a982a69d5db2dfc70cec75abdfdf620666f4f076d9d41" },
  },
};

export async function downloadDeno(destinationDirectory, platform = process.platform, arch = process.arch) {
  const release = DENO_RELEASES[platform]?.[arch];
  if (!release) throw new Error(`No verified Deno ${DENO_VERSION} runtime is configured for ${platform}/${arch}.`);
  const url = `https://github.com/denoland/deno/releases/download/v${DENO_VERSION}/${release.asset}`;
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Could not download the verified Deno runtime (HTTP ${response.status}).`);
  const payload = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(payload).digest("hex");
  if (digest !== release.sha256) throw new Error(`The downloaded Deno ${DENO_VERSION} runtime failed its SHA-256 verification.`);

  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-deno-"));
  try {
    const archive = path.join(temporaryDirectory, release.asset);
    const extractedDirectory = path.join(temporaryDirectory, "extracted");
    await fs.mkdir(extractedDirectory, { recursive: true });
    await fs.writeFile(archive, payload, { mode: 0o600 });
    const unzip = process.platform === "win32"
      ? spawnSync("tar.exe", ["-xf", archive, "-C", extractedDirectory], { encoding: "utf8", windowsHide: true })
      : spawnSync("unzip", ["-oq", archive, "-d", extractedDirectory], { encoding: "utf8" });
    if (unzip.error) throw unzip.error;
    if (unzip.status !== 0) throw new Error(`Could not extract the verified Deno runtime: ${String(unzip.stderr || "").trim()}`);

    const executableName = platform === "win32" ? "deno.exe" : "deno";
    const extractedExecutable = path.join(extractedDirectory, executableName);
    await fs.access(extractedExecutable);
    await fs.mkdir(destinationDirectory, { recursive: true });
    const target = path.join(destinationDirectory, executableName);
    await fs.copyFile(extractedExecutable, target);
    if (platform !== "win32") await fs.chmod(target, 0o755);
    for (const licenseName of ["LICENSE.txt", "LICENSE"]) {
      try {
        await fs.copyFile(path.join(extractedDirectory, licenseName), path.join(destinationDirectory, licenseName));
        break;
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
    return { path: target, version: DENO_VERSION, sha256: digest, asset: release.asset };
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const destination = path.resolve(process.argv[2] || "vendor/deno");
  const platform = String(process.argv[3] || process.platform);
  const arch = String(process.argv[4] || process.arch);
  const result = await downloadDeno(destination, platform, arch);
  console.log(`Installed Deno ${result.version} (${result.asset}, SHA-256 verified).`);
}
