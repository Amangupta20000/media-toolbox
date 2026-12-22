import { AdminVideoUrlToMp4 } from "../../components/admin-video-url-to-mp4.jsx";
import { validSession } from "../api/admin/session.js";
import { AGENT_CONNECTION_CONFIG, selectedAgentEnvironment } from "../../config/agent-connection.js";

export default function AdminVideoUrlToMp4Page({ websiteAdmin, localAgentAdmin }) {
  return <AdminVideoUrlToMp4 websiteAdmin={websiteAdmin} localAgentAdmin={localAgentAdmin} />;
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

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/health`, {
      headers: { Origin: origin },
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const health = await response.json();
    return health.trustedOrigin === true
      && health.processingAvailable === true
      && health.authorization?.authorized === true
      && health.authorization?.mode === "admin";
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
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
