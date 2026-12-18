import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { BUILD_PROFILES, resolveAgentBuildConfig } = require("../agent/build-config.cjs");

test("agent build profiles keep development and production identities isolated", () => {
  const dev = resolveAgentBuildConfig({ mode: "dev" });
  const prod = resolveAgentBuildConfig({ mode: "prod" });

  assert.equal(dev.mode, "dev");
  assert.equal(dev.productName, "NativeMedia Agent Dev");
  assert.equal(dev.appId, "com.mediatoolbox.agent.dev");
  assert.equal(dev.agentPort, 4799);
  assert.equal(dev.nativeHttpPort, 4798);
  assert.equal(dev.updatesEnabled, false);

  assert.equal(prod.mode, "prod");
  assert.equal(prod.productName, "NativeMedia Agent");
  assert.equal(prod.appId, "com.mediatoolbox.agent");
  assert.equal(prod.agentPort, 4789);
  assert.equal(prod.nativeHttpPort, 4788);
  assert.equal(prod.updatesEnabled, true);
  assert.notEqual(dev.appId, prod.appId);
  assert.notEqual(dev.agentPort, prod.agentPort);
  assert.deepEqual(Object.keys(BUILD_PROFILES).sort(), ["dev", "prod"]);
});

test("agent build profile infers a dev package from its application name", () => {
  assert.equal(resolveAgentBuildConfig({ applicationName: "NativeMedia Agent Dev" }).mode, "dev");
  assert.equal(resolveAgentBuildConfig({ applicationName: "NativeMedia Agent" }).mode, "prod");
});
