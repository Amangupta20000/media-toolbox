import fs from "node:fs";
import path from "node:path";
import { config } from "../../../lib/config.js";
import { getJobForPublic, listCompletedJobs } from "../../../lib/db.js";
import { validSession } from "../admin/session.js";

const HISTORY_TOOLS = new Set(["image-converter", "svg-to-png", "video-repair", "video-compressor", "audio-extractor", "video-url-to-mp4", "pdf-to-images", "pdf-editor", "pdf-text-editor", "pdf-compressor", "sign-images-pdfs"]);

function resultPathFor(row) {
  let result;
  try { result = JSON.parse(row.result_json || "{}"); } catch { return null; }
  if (!result.path) return null;
  const resolved = path.resolve(result.path);
  const dataRoot = `${path.resolve(config.dataDir)}${path.sep}`;
  return resolved.startsWith(dataRoot) ? resolved : null;
}

export default function handler(request, response) {
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("Cache-Control", "private, no-store");
  if (request.method !== "GET") return response.status(405).json({ error: "Method not allowed" });
  const tool = String(request.query.tool || "").trim();
  if (!HISTORY_TOOLS.has(tool)) return response.status(400).json({ error: "Choose a supported tool for history." });
  if (tool === "video-url-to-mp4" && !validSession(request)) return response.status(404).json({ error: "History is not available" });

  try {
    const items = listCompletedJobs(tool)
      .filter((row) => {
        const resultPath = resultPathFor(row);
        return Boolean(resultPath && fs.existsSync(resultPath));
      })
      .map((row) => ({
        ...getJobForPublic(row.id),
        storage: "server",
        storedLocally: false,
        location: "Server temporary storage · auto-cleaned",
      }));
    return response.status(200).json({ items });
  } catch (error) {
    console.error("Server history is unavailable:", error);
    return response.status(503).json({ error: "Server history requires a running worker and persistent writable storage. Use the Local agent or connect a persistent backend." });
  }
}
