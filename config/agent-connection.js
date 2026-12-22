import portsConfig from "./agent-ports.cjs";

const { AGENT_PORTS } = portsConfig;

// Keep the local Next.js website and Electron agent aligned. Production is the
// release/default profile; staging is still available when explicitly chosen
// with NEXT_PUBLIC_AGENT_ENV=staging.
export const AGENT_CONNECTION_CONFIG = Object.freeze({
  localDevelopmentEnvironment: "prod",
  ports: Object.freeze({
    staging: AGENT_PORTS.staging.agent,
    prod: AGENT_PORTS.prod.agent,
  }),
  nativeHttpPorts: Object.freeze({
    staging: AGENT_PORTS.staging.nativeHttp,
    prod: AGENT_PORTS.prod.nativeHttp,
  }),
});

export function selectedAgentEnvironment() {
  const configured = String(process.env.NEXT_PUBLIC_AGENT_ENV || "").trim().toLowerCase();
  if (configured === "staging") return "staging";
  if (["prod", "production"].includes(configured)) return "prod";
  return process.env.NODE_ENV === "development" ? AGENT_CONNECTION_CONFIG.localDevelopmentEnvironment : "prod";
}
