import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createCacheBundle, getCacheMetadata, restoreCacheBundle } from "../scripts/macos-build-cache.mjs";

async function makeProject() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-cache-test-"));
  await fs.mkdir(path.join(root, "agent"), { recursive: true });
  await fs.writeFile(path.join(root, "agent", "package-lock.json"), JSON.stringify({ packages: { "node_modules/electron": { version: "37.10.3" } } }));
  await fs.writeFile(path.join(root, "electron-builder.yml"), "appId: test\nproductName: Test\n");
  await fs.mkdir(path.join(root, "vendor", "untrunc"), { recursive: true });
  await fs.writeFile(path.join(root, "vendor", "untrunc", "untrunc"), "cached-untrunc");
  await fs.mkdir(path.join(root, ".agent-build", "node_modules", "better-sqlite3"), { recursive: true });
  await fs.writeFile(path.join(root, ".agent-build", "node_modules", "better-sqlite3", "native.node"), "cached-native-module");
  return root;
}

test("macOS build cache bundles carry a compatibility fingerprint and restore dependencies", async () => {
  const source = await makeProject();
  const restored = await makeProject();
  const output = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-cache-output-"));
  try {
    const metadata = await getCacheMetadata(source);
    const bundle = await createCacheBundle({ rootDirectory: source, outputDirectory: output });
    assert.equal(bundle.cacheKey, metadata.cacheKey);
    assert.ok(bundle.size > 0);
    await fs.rm(path.join(restored, "vendor"), { recursive: true, force: true });
    await fs.rm(path.join(restored, ".agent-build"), { recursive: true, force: true });
    const restoreDirectory = path.join(restored, ".cache-restore");
    const result = await restoreCacheBundle({ archivePath: bundle.outputPath, rootDirectory: restored, restoreDirectory });
    assert.equal(result.cacheKey, metadata.cacheKey);
    assert.equal(await fs.readFile(path.join(restored, "vendor", "untrunc", "untrunc"), "utf8"), "cached-untrunc");
    assert.equal(await fs.readFile(path.join(restoreDirectory, "agent-deps", "node_modules", "better-sqlite3", "native.node"), "utf8"), "cached-native-module");
  } finally {
    await fs.rm(source, { recursive: true, force: true });
    await fs.rm(restored, { recursive: true, force: true });
    await fs.rm(output, { recursive: true, force: true });
  }
});

test("GitHub cache priming excludes macOS while release fallback restores the local cache", async () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const primeWorkflow = await fs.readFile(path.join(root, ".github", "workflows", "agent-cache-prime.yml"), "utf8");
  const releaseWorkflow = await fs.readFile(path.join(root, ".github", "workflows", "agent-release.yml"), "utf8");
  assert.doesNotMatch(primeWorkflow, /macos-latest/);
  assert.match(releaseWorkflow, /macos-build-cache/);
  assert.match(releaseWorkflow, /Windows and Linux start immediately while the local Release Builder prepares the macOS DMG/);
  assert.match(releaseWorkflow, /Wait for local macOS DMG/);
  assert.match(releaseWorkflow, /Restore latest local macOS build cache/);
  assert.match(releaseWorkflow, /Create updated local Mac build cache asset/);
});
