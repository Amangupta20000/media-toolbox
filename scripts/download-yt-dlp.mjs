import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const YT_DLP_VERSION = "2026.12.12";

const releases = {
  darwin: {
    x64: { asset: "yt-dlp_macos", sha256: "1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619" },
    arm64: { asset: "yt-dlp_macos", sha256: "1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619" },
  },
  linux: {
    x64: { asset: "yt-dlp_linux", sha256: "57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a" },
    arm64: { asset: "yt-dlp_linux_aarch64", sha256: "13bfe554bc33a4c476a57f95484ddc3003a67d57381002ce2193005b84cbb81a" },
  },
  win32: {
    x64: { asset: "yt-dlp.exe", sha256: "4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6" },
    arm64: { asset: "yt-dlp_arm64.exe", sha256: "3d672ebda85418e572033f6239c9f93f1c93b0db4f85460a84e62333e3e2a229" },
  },
};

export async function downloadYtDlp(destinationDirectory, platform = process.platform, arch = process.arch) {
  const release = releases[platform]?.[arch];
  if (!release) throw new Error(`No verified yt-dlp ${YT_DLP_VERSION} binary is configured for ${platform}/${arch}.`);
  const url = `https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/${release.asset}`;
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Could not download the verified yt-dlp binary (HTTP ${response.status}).`);
  const payload = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(payload).digest("hex");
  if (digest !== release.sha256) throw new Error(`The downloaded yt-dlp ${YT_DLP_VERSION} binary failed its SHA-256 verification.`);
  await fs.mkdir(destinationDirectory, { recursive: true });
  const target = path.join(destinationDirectory, platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  await fs.writeFile(target, payload, { mode: platform === "win32" ? 0o644 : 0o755 });
  if (platform !== "win32") await fs.chmod(target, 0o755);
  return { path: target, version: YT_DLP_VERSION, sha256: digest, asset: release.asset };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const destination = path.resolve(process.argv[2] || "vendor/yt-dlp");
  const platform = String(process.argv[3] || process.platform);
  const arch = String(process.argv[4] || process.arch);
  const result = await downloadYtDlp(destination, platform, arch);
  console.log(`Installed yt-dlp ${result.version} (${result.asset}, SHA-256 verified).`);
}
