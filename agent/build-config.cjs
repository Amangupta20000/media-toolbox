// Build profiles are the single source of truth for side-by-side development
// installs and production installers. The package script selects a profile at
// build time; the Electron process also reads it at runtime so names, ports,
// storage, and update behavior cannot drift apart.
const { AGENT_PORTS } = require("../config/agent-ports.cjs");

const BUILD_PROFILES = Object.freeze({
  dev: Object.freeze({
    mode: "dev",
    appId: "com.mediatoolbox.agent.dev",
    productName: "NativeMedia Agent Dev",
    appName: "NativeMedia Agent Dev",
    agentPort: AGENT_PORTS.staging.agent,
    nativeHttpPort: AGENT_PORTS.staging.nativeHttp,
    setupUrl: "http://localhost:3000/local-agent",
    updatesEnabled: false,
  }),
  prod: Object.freeze({
    mode: "prod",
    appId: "com.mediatoolbox.agent",
    productName: "NativeMedia Agent",
    appName: "NativeMedia Agent",
    agentPort: AGENT_PORTS.prod.agent,
    nativeHttpPort: AGENT_PORTS.prod.nativeHttp,
    setupUrl: "http://localhost:3000/local-agent",
    updatesEnabled: true,
  }),
});

function normalizeMode(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized === "dev" || normalized === "development" ? "dev" : normalized === "prod" || normalized === "production" ? "prod" : "";
}

function embeddedBuildMode() {
  try {
    // Packaged installers receive this file during staging. Keeping the mode
    // inside the app makes the profile independent of Electron/macOS app-name
    // resolution and prevents a Dev install from falling back to prod ports.
    return normalizeMode(require("./build-profile.cjs")?.mode);
  } catch {
    return "";
  }
}

function resolveAgentBuildConfig({ mode, applicationName } = {}) {
  const explicitMode = normalizeMode(mode || process.env.AGENT_BUILD_MODE);
  const packagedMode = embeddedBuildMode();
  const inferredMode = /\bdev\b/i.test(String(applicationName || "")) ? "dev" : "prod";
  return { ...BUILD_PROFILES[explicitMode || packagedMode || inferredMode] };
}

module.exports = {
  BUILD_PROFILES,
  resolveAgentBuildConfig,
};
