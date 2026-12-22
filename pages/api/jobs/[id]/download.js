import fs from "node:fs";
import { getJob } from "../../../../lib/db.js";
import { isValidJobId } from "../../../../lib/job-id.js";
import { validSession } from "../../admin/session.js";

export const config = { api: { responseLimit: false } };

function safeFilename(name) {
  return String(name || "download")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim() || "download";
}

function requestedDownloadFilename(requested, original) {
  const fallback = safeFilename(original || "download");
  if (!requested) return fallback;
  const extensionMatch = fallback.match(/\.[a-z0-9]{1,8}$/i);
  const extension = extensionMatch ? extensionMatch[0] : "";
  const candidate = safeFilename(requested);
  const candidateStem = candidate.replace(/\.[a-z0-9]{1,8}$/i, "") || "download";
  return `${candidateStem}${extension}`;
}

function contentType(filename) {
  const extension = filename.toLowerCase().split(".").pop();
  return {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    heic: "image/heic",
    heif: "image/heif",
    tiff: "image/tiff",
    tif: "image/tiff",
    gif: "image/gif",
    bmp: "image/bmp",
    pdf: "application/pdf",
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    mkv: "video/x-matroska",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    aac: "audio/aac",
    flac: "audio/flac",
    m4a: "audio/mp4",
    zip: "application/zip",
  }[extension] || "application/octet-stream";
}

export default function handler(request, response) {
  const id = String(request.query.id || "");
  if (!isValidJobId(id)) {
    response.status(404).json({ error: "Result is not available" });
    return;
  }
  const job = getJob(id);
  if (job?.tool === "video-url-to-mp4") {
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    response.setHeader("Cache-Control", "private, no-store");
    if (!validSession(request)) return response.status(404).json({ error: "Result is not available" });
  }
  if (!job || job.status !== "completed" || !job.result_json) {
    response.status(404).json({ error: "Result is not available" });
    return;
  }
  const result = JSON.parse(job.result_json);
  if (!result.path || !fs.existsSync(result.path)) {
    response.status(410).json({ error: "Result has expired" });
    return;
  }
  const preview = request.query.preview === "1";
  const fileSize = fs.statSync(result.path).size;
  let start = 0;
  let end = fileSize - 1;
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) {
      response.setHeader("Content-Range", `bytes */${fileSize}`);
      response.status(416).end();
      return;
    }
    if (match[1]) start = Number(match[1]);
    if (match[2]) end = Number(match[2]);
    else end = fileSize - 1;
    if (!match[1]) start = Math.max(fileSize - Number(match[2]), 0);
    end = Math.min(end, fileSize - 1);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= fileSize) {
      response.setHeader("Content-Range", `bytes */${fileSize}`);
      response.status(416).end();
      return;
    }
    response.statusCode = 206;
    response.setHeader("Content-Range", `bytes ${start}-${end}/${fileSize}`);
  }
  const type = contentType(result.filename || "");
  const downloadName = requestedDownloadFilename(request.query.filename, result.filename);
  response.setHeader("Content-Type", type === "application/pdf" || preview ? type : "application/octet-stream");
  response.setHeader("Content-Disposition", `${preview ? "inline" : "attachment"}; filename="${downloadName}"`);
  response.setHeader("Accept-Ranges", "bytes");
  response.setHeader("Content-Length", String(end - start + 1));
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  fs.createReadStream(result.path, { start, end }).on("error", () => response.destroy()).pipe(response);
}
