import http from "node:http";
import https from "node:https";
import { AdminVideoUrlToMp4 } from "../../components/admin-video-url-to-mp4.jsx";
import { validSession } from "../api/admin/session.js";
import { AGENT_CONNECTION_CONFIG, selectedAgentEnvironment } from "../../config/agent-connection.js";

export default function AdminVideoUrlToMp4Page({ websiteAdmin, localAgentAdmin }) {
  return <AdminVideoUrlToMp4 websiteAdmin={websiteAdmin} localAgentAdmin={localAgentAdmin} />;
}

function readLocalAgentHealth(protocol, port, origin) {
  return new Promise((resolve, reject) => {
    const transport = protocol === "https" ? https : http;
    const request = transport.request({
      hostname: "127.0.0.1",
      port,
      path: "/v1/health",
      method: "GET",
      headers: { Accept: "application/json", Origin: origin },
      timeout: 3000,
      // The macOS agent uses its per-install loopback certificate. The browser
      // trusts it after the agent setup, but the Next.js Node process does not.
      // This request is restricted to 127.0.0.1 and only reads public health
      // state, so do not let certificate verification prevent the local admin
      // gate from matching the browser's connection check.
      ...(protocol === "https" ? { rejectUnauthorized: false } : {}),
    }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.once("end", () => {
        if ((response.statusCode || 0) < 200 || (response.statusCode || 0) >= 300) return resolve(null);
        try { return resolve(JSON.parse(body)); } catch { return resolve(null); }
      });
    });
    request.once("timeout", () => request.destroy(new Error("The local agent health check timed out.")));
    request.once("error", reject);
    request.end();
  });
}

async function localDevelopmentAgentIsAdmin(req) {
  const host = String(req.headers.host || "");
  let origin;
  try {
    const forwardedProtocol = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
    origin = `${forwardedProtocol}://${host}`;
    const hostname = new URL(origin).hostname;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return false;
  } catch {
    return false;
  }

  const environment = selectedAgentEnvironment();
  const port = AGENT_CONNECTION_CONFIG.ports[environment];
  if (!port) return false;

  for (const protocol of ["https", "http"]) {
    try {
      const health = await readLocalAgentHealth(protocol, port, origin);
      if (health?.trustedOrigin === true
        && health.processingAvailable === true
        && health.authorization?.authorized === true
        && health.authorization?.mode === "admin") return true;
    } catch {
      // Try the other loopback transport. macOS production uses HTTPS;
      // development and Windows/Linux agents normally use HTTP.
    }
  }
  return false;
}

export async function getServerSideProps({ req, res }) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Referrer-Policy", "no-referrer");
  const websiteAdmin = validSession(req);
  const localAgentAdmin = websiteAdmin ? false : await localDevelopmentAgentIsAdmin(req);
  if (!websiteAdmin && !localAgentAdmin) res.statusCode = 404;
  return { props: { websiteAdmin, localAgentAdmin } };
}
