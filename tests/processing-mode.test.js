import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import { isProcessingLocationReady, preferredProcessingMode } from "../components/processing-client.js";

const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const babel = require("next/dist/compiled/babel/core");
const presetReact = require("next/dist/compiled/babel/preset-react");

async function renderProcessingMode(props) {
  const source = await fs.readFile(new URL("../components/processing-mode.jsx", import.meta.url), "utf8");
  const executable = source
    .replace(/^"use client";\s*/u, "")
    .replace(/^import .*;\s*$/gmu, "")
    .replace("export function ProcessingMode", "function ProcessingMode")
    .concat("\nmodule.exports = { ProcessingMode };\n");
  const compiled = babel.transformSync(executable, { filename: "processing-mode.jsx", presets: [[presetReact, { runtime: "classic" }]] }).code;
  const testModule = { exports: {} };
  const icon = ({ size = 18 }) => React.createElement("svg", { width: size, height: size, "aria-hidden": true });
  const Link = ({ children, ...linkProps }) => React.createElement("a", linkProps, children);
  vm.runInNewContext(compiled, {
    React,
    module: testModule,
    exports: testModule.exports,
    Link,
    Globe2: icon,
    Laptop: icon,
    Server: icon,
    Settings2: icon,
    browserSupportsTool: () => true,
    pushAnalyticsEvent: () => {},
  });
  return renderToStaticMarkup(React.createElement(testModule.exports.ProcessingMode, props));
}

test("an authorized local agent is usable before its browser session exists", () => {
  assert.equal(isProcessingLocationReady({ local: { available: true, connected: false, ready: true } }, "local"), true);
});

test("an untrusted or locked local agent is not usable", () => {
  assert.equal(isProcessingLocationReady({ local: { available: true, connected: false, ready: false } }, "local"), false);
});

test("processing mode defaults to Local agent, then Browser mode, then ready Server mode", () => {
  assert.equal(preferredProcessingMode({ local: { available: true, connected: true }, browser: { available: true, connected: true }, server: { available: true, connected: true } }), "local");
  assert.equal(preferredProcessingMode({ local: { available: true, connected: false, ready: false }, browser: { available: true, connected: true }, server: { available: true, connected: true } }), "browser");
  assert.equal(preferredProcessingMode({ local: { available: true, connected: false, ready: false }, browser: { available: false, connected: false }, server: { available: true, connected: true } }), "server");
  assert.equal(preferredProcessingMode({ local: { available: true, connected: false, ready: false }, browser: { available: false, connected: false }, server: { available: false, connected: false } }), "");
});

test("the real rendered processing widget exposes selected and loading states", async () => {
  const loading = await renderProcessingMode({ value: "local", locations: null, onChange: () => {}, tool: "pdf-editor" });
  assert.match(loading, /aria-pressed="true"/);
  assert.match(loading, /aria-pressed="false"/);
  assert.match(loading, /disabled=""/);
  assert.match(loading, /Checking Local agent connection/);

  const ready = await renderProcessingMode({
    value: "browser",
    locations: { local: { available: true, ready: true }, browser: { available: true, ready: true } },
    onChange: () => {},
    tool: "pdf-editor",
  });
  assert.match(ready, /aria-pressed="true"/);
  assert.match(ready, /Browser mode/);
  assert.doesNotMatch(ready, /Checking Local agent connection/);
});
