import assert from "node:assert/strict";
import test from "node:test";
import { PageAutomationRunner } from "../agent/page-automation.cjs";

function makeRunner() {
  return new PageAutomationRunner({
    BrowserWindow: null,
    preloadPath: "",
    userDataPath: "/tmp/media-toolbox-page-automation-only-url",
    dialog: {},
  });
}

test("page health scopes a run to the entered URL and skips site-wide API checks", async () => {
  const runner = makeRunner();
  runner.createWindow = async () => {};
  runner.closeWindow = async () => {};
  runner.discoverRoutes = async () => {
    throw new Error("discoverRoutes should not run for a URL-scoped check");
  };
  runner.runPage = async (_target, route) => ({
    kind: "page",
    path: route,
    method: "GET",
    status: "passed",
    httpStatus: 200,
    durationMs: 1,
    errors: [],
    warnings: [],
  });
  runner.collectWebVitalsForPage = async () => {};

  const result = await runner.run({
    targetMode: "both",
    onlyUrl: "https://example.test/image-converter",
    saveReport: false,
  });

  assert.equal(result.report.targets.length, 1);
  assert.equal(result.report.targets[0].id, "custom");
  assert.equal(result.report.targets[0].baseUrl, "https://example.test");
  assert.deepEqual(result.report.targets[0].routes.map((route) => route.path), ["/image-converter"]);
});

test("flow targets use the entered URL and reject a page-path mismatch", async () => {
  const runner = makeRunner();
  assert.deepEqual(runner.resolveTargets({
    targetMode: "both",
    onlyUrl: "https://example.test/image-converter/",
  }), [{ id: "custom", baseUrl: "https://example.test", onlyRoute: "/image-converter" }]);

  await assert.rejects(() => runner.run({
    runKind: "flows",
    pagePath: "/pdf-editor",
    flowIds: ["pdf-editor-smoke"],
    processingMode: "browser",
    onlyUrl: "https://example.test/image-converter",
    saveReport: false,
  }), /does not match the selected tool page/);
});

test("URL-scoped automation rejects credentials, queries, and fragments", () => {
  const runner = makeRunner();
  assert.throws(() => runner.resolveTargets({ onlyUrl: "https://user:pass@example.test/image-converter" }), /cannot contain credentials/);
  assert.throws(() => runner.resolveTargets({ onlyUrl: "https://example.test/image-converter?preview=1" }), /cannot contain credentials, queries, or fragments/);
  assert.throws(() => runner.resolveTargets({ onlyUrl: "file:///tmp/image-converter" }), /must use HTTP or HTTPS/);
});
