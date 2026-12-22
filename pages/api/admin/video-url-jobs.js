import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { paths } from "../../../lib/job-intake.js";
import { createVideoUrlToMp4Job } from "../../../lib/job-intake.js";
import { validSession } from "./session.js";

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

async function workerReady() {
  try {
    const capabilities = JSON.parse(await fs.readFile(paths.capabilities, "utf8"));
    return capabilities.status === "ready";
  } catch {
    return false;
  }
}

export default async function handler(request, response) {
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("Cache-Control", "private, no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Method not allowed." });
  }
  if (!validSession(request)) return response.status(404).json({ error: "Not found." });
  if (!(await workerReady())) return response.status(503).json({ error: "Server video conversion is temporarily unavailable." });

  const id = randomUUID();
  const jobDir = path.join(paths.jobs, id);
  await fs.mkdir(jobDir, { recursive: true });
  try {
    await createVideoUrlToMp4Job({
      id,
      jobDir,
      fields: {
        tool: "video-url-to-mp4",
        sourceUrl: request.body?.sourceUrl,
        filename: request.body?.filename,
        videoHeight: request.body?.videoHeight,
        videoAxis: request.body?.videoAxis,
        audioLanguage: request.body?.audioLanguage,
        retention: "delete",
        historyStatus: "completed",
      },
      allowRemoteMediaUrl: true,
    });
    return response.status(202).json({ jobId: id, status: "queued" });
  } catch (error) {
    await fs.rm(jobDir, { recursive: true, force: true });
    return response.status(Number(error?.statusCode) || 400).json({ error: error instanceof Error ? error.message : "The video URL could not be submitted." });
  }
}
