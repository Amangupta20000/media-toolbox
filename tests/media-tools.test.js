import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import zlib from "node:zlib";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import test, { after, before } from "node:test";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { commandExists, firstAvailable, runCommand } from "../lib/command.js";
import { pdfCompressionSettings, rasterizeImageHeavyPdf, rasterizeImageOnlyPdf } from "../lib/pdf-compressor.js";
import { renderPdfToImageArchive } from "../lib/pdf-to-images.js";
import { readEditablePdfProject } from "../lib/pdf-editor-project.js";
import { PDF_TEXT_BOX_FONTS } from "../lib/pdf-text-box.js";

const projectDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const require = createRequire(import.meta.url);
const { AUTOMATION_IMAGE_FIXTURES } = require("../agent/page-automation.cjs");
const testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-test-"));
process.env.DATA_DIR = path.join(testRoot, "data");
process.env.UNTRUNC_PATH = path.join(projectDir, "vendor", "untrunc-macos", "untrunc");
process.env.UNTRUNC_REFERENCE_PATH = "";

const db = await import("../lib/db.js");
const worker = await import("../worker/index.js");
const { createJobFromMultipart, validateMediaSourceUrl } = await import("../lib/job-intake.js");
await worker.writeCapabilities();

after(async () => {
  await fs.rm(testRoot, { recursive: true, force: true });
});

async function command(command, args) {
  const result = await runCommand(command, args);
  assert.equal(result.code, 0, `${command} failed:\n${result.stderr}`);
  return result;
}

async function sha256(filename) {
  return crypto.createHash("sha256").update(await fs.readFile(filename)).digest("hex");
}

async function createJob(input) {
  const id = crypto.randomUUID();
  db.createJob({ id, ...input });
  return db.getJob(id);
}

async function metadataFor(imageTool, filename) {
  const args = ["-format", "%m|%w|%h|%[channels]", `${filename}[0]`];
  const result = await runCommand(imageTool === "magick" ? "magick" : "identify", imageTool === "magick" ? ["identify", ...args] : args);
  assert.equal(result.code, 0, result.stderr);
  const [format, width, height, channels] = result.stdout.trim().split("|");
  return { format, width: Number(width), height: Number(height), channels };
}

async function createPdf(filename, label, sizes) {
  const document = await PDFDocument.create();
  sizes.forEach(([width, height], index) => {
    const page = document.addPage([width, height]);
    page.drawText(`${label} page ${index + 1}`, { x: 18, y: height - 36, size: 18 });
  });
  await fs.writeFile(filename, await document.save());
}

function multipartBody(parts) {
  const boundary = `----MediaToolboxTest${crypto.randomUUID()}`;
  const chunks = [];
  for (const part of parts) {
    const disposition = `Content-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"` : ""}`;
    const type = part.filename ? `\r\nContent-Type: ${part.type || "application/octet-stream"}` : "";
    chunks.push(Buffer.from(`--${boundary}\r\n${disposition}${type}\r\n\r\n`));
    chunks.push(Buffer.isBuffer(part.data) ? part.data : Buffer.from(String(part.data || "")));
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { boundary, body: Buffer.concat(chunks) };
}

function mockJsonResponse() {
  return {
    statusCode: 200,
    payload: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
    setHeader(name, value) { this.headers[name.toLowerCase()] = String(value); },
  };
}

function removeTopLevelAtom(buffer, atomName) {
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const size = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const atomSize = size === 1 ? Number(buffer.readBigUInt64BE(offset + 8)) : size;
    if (!atomSize || offset + atomSize > buffer.length) break;
    if (type === atomName) return Buffer.concat([buffer.subarray(0, offset), buffer.subarray(offset + atomSize)]);
    offset += atomSize;
  }
  throw new Error(`Could not find ${atomName} atom.`);
}

test("image converter copies original format without modifying the source", async () => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) return;
  const sourcePath = path.join(testRoot, "original.png");
  await command(imageTool === "magick" ? "magick" : "convert", ["-size", "120x80", "xc:skyblue", sourcePath]);
  const sourceHash = await sha256(sourcePath);
  const job = await createJob({
    tool: "image-converter",
    sourcePath,
    sourceName: "original.png",
    options: { format: "original", method: "imagemagick", jpegConfirmed: false },
  });

  await worker.processImage(job);
  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  assert.equal(completed.status, "completed");
  assert.equal(result.outputFormat, "png");
  assert.equal(await sha256(sourcePath), sourceHash);
  assert.equal(await fs.stat(result.path).then((stat) => stat.isFile()), true);
  assert.equal(await sha256(result.path), sourceHash);
});

test("Local agent auto processing accepts the generated automation JPEG fixture", async () => {
  const fixture = Buffer.from(AUTOMATION_IMAGE_FIXTURES.jpeg.base64, "base64");
  const cases = [
    { format: "original", expectedFormat: "jpeg", maxSizeKb: "" },
    { format: "png", expectedFormat: "png", maxSizeKb: 2 },
  ];

  for (const [index, conversion] of cases.entries()) {
    const sourcePath = path.join(testRoot, `automation-jpeg-${index}.jpg`);
    await fs.writeFile(sourcePath, fixture);
    const job = await createJob({
      tool: "image-converter",
      sourcePath,
      sourceName: path.basename(sourcePath),
      options: { format: conversion.format, method: "auto", maxSizeKb: conversion.maxSizeKb, jpegConfirmed: false },
    });

    await worker.processImage(job);
    const completed = db.getJob(job.id);
    assert.equal(completed.status, "completed", completed.error || "The automation JPEG fixture did not convert.");
    const result = JSON.parse(completed.result_json);
    const output = await fs.readFile(result.path);
    assert.equal(result.outputFormat, conversion.expectedFormat);
    assert.equal(result.width, 32);
    assert.equal(result.height, 24);
    assert.equal(conversion.expectedFormat === "jpeg" ? output.subarray(0, 2).toString("hex") : output.subarray(0, 8).toString("hex"), conversion.expectedFormat === "jpeg" ? "ffd8" : "89504e470d0a1a0a");
    if (conversion.maxSizeKb) assert.equal(result.targetMet, true);
  }
});

test("Auto image conversion handles JPEG-compressed TIFF input", async () => {
  const sharp = (await import("sharp")).default;
  const sourcePath = path.join(testRoot, "compressed-tiff-source.tiff");
  const pixels = Buffer.from([64, 128, 255]);
  await sharp(pixels, { raw: { width: 1, height: 1, channels: 3 } })
    .tiff({ compression: "jpeg", quality: 90 })
    .toFile(sourcePath);
  const job = await createJob({
    tool: "image-converter",
    sourcePath,
    sourceName: "compressed-tiff-source.tiff",
    options: { format: "jpeg", method: "auto", jpegConfirmed: true },
  });

  await worker.processImage(job);
  const completed = db.getJob(job.id);
  assert.equal(completed.status, "completed", completed.error || "The compressed TIFF did not convert.");
  const result = JSON.parse(completed.result_json);
  assert.equal(result.inputFormat, "tiff");
  assert.equal(result.outputFormat, "jpeg");
  assert.equal(result.width, 1);
  assert.equal(result.height, 1);
  assert.equal((await fs.readFile(result.path)).subarray(0, 2).toString("hex"), "ffd8");
});

test("image size targets bring a smaller output close to the requested KB", async () => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) return;
  const sourcePath = path.join(testRoot, "small-target.png");
  const convertCommand = imageTool === "magick" ? "magick" : "convert";
  await command(convertCommand, ["-size", "120x80", "xc:skyblue", sourcePath]);
  const sourceHash = await sha256(sourcePath);
  const job = await createJob({
    tool: "image-converter",
    sourcePath,
    sourceName: "small-target.png",
    options: { format: "original", method: "imagemagick", maxSizeKb: 64, jpegConfirmed: false },
  });

  await worker.processImage(job);
  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const outputMetadata = await metadataFor(imageTool, result.path);
  const outputBytes = await fs.stat(result.path).then((stat) => stat.size);
  assert.equal(completed.status, "completed");
  assert.equal(result.targetMet, true);
  assert.equal(result.targetSizeKb, 64);
  assert.equal(outputBytes, 64 * 1000);
  assert.equal(outputMetadata.width, 120);
  assert.equal(outputMetadata.height, 80);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("image PNG targets do not let a JPEG photo expand past the requested size", async () => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) return;
  const sourcePath = path.join(testRoot, "photo-source.jpg");
  const convertCommand = imageTool === "magick" ? "magick" : "convert";
  await command(convertCommand, ["-size", "600x900", "plasma:fractal", "-quality", "88", sourcePath]);
  const sourceHash = await sha256(sourcePath);
  const job = await createJob({
    tool: "image-converter",
    sourcePath,
    sourceName: "photo-source.jpg",
    options: { format: "png", method: "imagemagick", maxSizeKb: 200, jpegConfirmed: false },
  });

  await worker.processImage(job);
  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const outputMetadata = await metadataFor(imageTool, result.path);
  const outputBytes = await fs.stat(result.path).then((stat) => stat.size);
  assert.equal(completed.status, "completed");
  assert.equal(result.outputFormat, "png");
  assert.equal(result.targetMet, true);
  assert.equal(result.targetSizeKb, 200);
  assert.equal(outputBytes, 200 * 1000);
  assert.equal(outputMetadata.format, "PNG");
  assert.equal(outputMetadata.width, 600);
  assert.equal(outputMetadata.height, 900);
  assert.ok(result.pngColors < 256);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("command runner forwards live stderr output", async () => {
  let observed = "";
  const result = await runCommand(process.execPath, ["-e", "console.error('progress update')"], { onStderr: (chunk) => { observed += chunk; } });
  assert.equal(result.code, 0);
  assert.match(observed, /progress update/);
});

test("command runner cancels a tracked process when its job is canceled", async () => {
  const startedAt = Date.now();
  const result = await runCommand(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {
    cancelWhen: () => Date.now() - startedAt > 250,
  });
  assert.equal(result.code, 125);
  assert.match(result.stderr, /Command canceled/i);
  assert.ok(Date.now() - startedAt < 3000);
});

test("command runner pauses and resumes a tracked process", { skip: process.platform === "win32" }, async () => {
  let shouldPause = false;
  let shouldCancel = false;
  let paused = false;
  let resumed = false;
  const pauseTimer = setTimeout(() => { shouldPause = true; }, 200);
  const resumeTimer = setTimeout(() => { shouldPause = false; }, 600);
  const cancelTimer = setTimeout(() => { shouldCancel = true; }, 1000);
  const result = await runCommand(process.execPath, ["-e", "setInterval(() => {}, 10000)"], {
    pauseWhen: () => shouldPause,
    cancelWhen: () => shouldCancel,
    onPaused: () => { paused = true; },
    onResumed: () => { resumed = true; },
  });
  clearTimeout(pauseTimer);
  clearTimeout(resumeTimer);
  clearTimeout(cancelTimer);
  assert.equal(result.code, 125);
  assert.equal(paused, true);
  assert.equal(resumed, true);
});

test("worker startup marks interrupted jobs failed instead of blocking queued work", async () => {
  const interrupted = await createJob({ tool: "video-compressor", sourcePath: path.join(testRoot, "interrupted.webm"), sourceName: "interrupted.webm", options: {} });
  db.updateJob(interrupted.id, { status: "processing", progress: 20, stage: "Compressing video", message: "Working" });
  const queued = await createJob({ tool: "video-compressor", sourcePath: path.join(testRoot, "queued.webm"), sourceName: "queued.webm", options: {} });
  assert.equal(db.failInterruptedJobs(), 1);
  assert.equal(db.getJob(interrupted.id).status, "failed");
  assert.equal(db.getJob(interrupted.id).stage, "Interrupted");
  assert.equal(db.claimNextJob().id, queued.id);
  db.deleteJob(interrupted.id);
  db.deleteJob(queued.id);
});

test("worker lock prevents duplicate workers from processing the same queue", () => {
  const release = worker.acquireWorkerLock();
  assert.throws(() => worker.acquireWorkerLock(), /already running/);
  release();
  const reacquired = worker.acquireWorkerLock();
  reacquired();
});

test("image converter preserves pixels and reports JPEG transparency flattening", async () => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) return;
  const sourcePath = path.join(testRoot, "transparent.png");
  const convertCommand = imageTool === "magick" ? "magick" : "convert";
  await command(convertCommand, ["-size", "160x100", "xc:none", "-fill", "red", "-draw", "circle 55,50 55,10", sourcePath]);
  const sourceHash = await sha256(sourcePath);
  const job = await createJob({
    tool: "image-converter",
    sourcePath,
    sourceName: "transparent.png",
    options: { format: "jpeg", method: "imagemagick", jpegConfirmed: true },
  });

  await worker.processImage(job);
  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const outputMetadata = await metadataFor(imageTool, result.path);
  assert.equal(completed.status, "completed");
  assert.equal(result.outputFormat, "jpeg");
  assert.equal(outputMetadata.format, "JPEG");
  assert.equal(outputMetadata.width, 160);
  assert.equal(outputMetadata.height, 100);
  assert.equal(completed.warnings_json.includes("transparency"), true);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("image intake accepts five images with independent output settings", async () => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) return;
  const convertCommand = imageTool === "magick" ? "magick" : "convert";
  const jobDir = path.join(testRoot, "image-batch-intake");
  await fs.mkdir(jobDir, { recursive: true });
  const firstSource = path.join(jobDir, "first.png");
  const secondSource = path.join(jobDir, "second.jpg");
  await command(convertCommand, ["-size", "160x100", "xc:tomato", firstSource]);
  await command(convertCommand, ["-size", "120x80", "xc:royalblue", secondSource]);

  const result = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: {
      tool: "image-converter",
      method: "imagemagick",
      imageOptions: JSON.stringify([
        { format: "jpeg", maxSizeKb: 64, jpegConfirmed: true },
        { format: "png", maxSizeKb: "", jpegConfirmed: false },
      ]),
    },
    files: [
      { field: "source", name: "first.png", mime: "image/png", path: firstSource, size: (await fs.stat(firstSource)).size },
      { field: "source", name: "second.jpg", mime: "image/jpeg", path: secondSource, size: (await fs.stat(secondSource)).size },
    ],
  });

  assert.equal(result.ids.length, 2);
  const firstJob = db.getJob(result.ids[0]);
  const secondJob = db.getJob(result.ids[1]);
  const firstOptions = JSON.parse(firstJob.options_json);
  const secondOptions = JSON.parse(secondJob.options_json);
  assert.equal(firstOptions.format, "jpeg");
  assert.equal(firstOptions.maxSizeKb, 64);
  assert.equal(firstOptions.jpegConfirmed, true);
  assert.equal(secondOptions.format, "png");
  assert.equal(secondOptions.maxSizeKb, undefined);
  assert.notEqual(firstJob.source_path, secondJob.source_path);

  await worker.processJob(firstJob);
  await worker.processJob(secondJob);
  const firstCompleted = db.getJob(result.ids[0]);
  const secondCompleted = db.getJob(result.ids[1]);
  assert.equal(firstCompleted.status, "completed");
  assert.equal(secondCompleted.status, "completed");
  assert.equal(JSON.parse(firstCompleted.result_json).outputFormat, "jpeg");
  assert.equal(JSON.parse(secondCompleted.result_json).outputFormat, "png");

  result.ids.forEach((id) => db.deleteJob(id));
  await fs.rm(jobDir, { recursive: true, force: true });
});

test("image intake rejects more than five source images", async () => {
  await assert.rejects(
    () => createJobFromMultipart({
      id: crypto.randomUUID(),
      jobDir: testRoot,
      fields: { tool: "image-converter", imageOptions: "[]" },
      files: Array.from({ length: 6 }, (_, index) => ({ field: "source", name: `image-${index}.png`, mime: "image/png", path: path.join(testRoot, `image-${index}.png`), size: 1 })),
    }),
    /up to 5 images/i,
  );
});

test("image jobs API returns one queued job ID per uploaded image", async () => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) return;
  const convertCommand = imageTool === "magick" ? "magick" : "convert";
  const firstSource = path.join(testRoot, "api-batch-first.png");
  const secondSource = path.join(testRoot, "api-batch-second.png");
  await command(convertCommand, ["-size", "40x40", "xc:gold", firstSource]);
  await command(convertCommand, ["-size", "50x30", "xc:purple", secondSource]);
  const upload = multipartBody([
    { name: "tool", data: "image-converter" },
    { name: "method", data: "imagemagick" },
    { name: "imageOptions", data: JSON.stringify([{ format: "png", jpegConfirmed: false }, { format: "jpeg", jpegConfirmed: true }]) },
    { name: "source", filename: "api-batch-first.png", type: "image/png", data: await fs.readFile(firstSource) },
    { name: "source", filename: "api-batch-second.png", type: "image/png", data: await fs.readFile(secondSource) },
  ]);
  const request = new PassThrough();
  request.method = "POST";
  request.headers = { "content-type": `multipart/form-data; boundary=${upload.boundary}` };
  const response = mockJsonResponse();
  const api = await import("../pages/api/jobs/index.js");
  const requestPromise = api.default(request, response);
  request.end(upload.body);
  await requestPromise;

  assert.equal(response.statusCode, 202);
  assert.equal(response.payload.status, "queued");
  assert.equal(response.payload.jobIds.length, 2);
  const jobs = response.payload.jobIds.map((id) => db.getJob(id));
  assert.equal(jobs.every((job) => job?.tool === "image-converter" && job.status === "queued"), true);
  assert.deepEqual(jobs.map((job) => JSON.parse(job.options_json).format), ["png", "jpeg"]);
  const jobDirectories = new Set(jobs.map((job) => path.dirname(path.dirname(job.source_path))));
  for (const job of jobs) db.deleteJob(job.id);
  for (const directory of jobDirectories) await fs.rm(directory, { recursive: true, force: true });
});

test("server jobs reject uploads when the worker is unavailable", async () => {
  const { paths } = await import("../lib/config.js");
  const api = await import("../pages/api/jobs/index.js");
  await fs.rm(paths.capabilities, { force: true });
  try {
    const request = new PassThrough();
    request.method = "POST";
    request.headers = { "content-type": "multipart/form-data; boundary=unused" };
    const response = mockJsonResponse();
    const requestPromise = api.default(request, response);
    request.end();
    await requestPromise;
    assert.equal(response.statusCode, 503);
    assert.equal(response.payload.code, "worker_unavailable");
  } finally {
    await worker.writeCapabilities();
  }
});

test("server-mode PDF compression rebuilds every page for the Smallest-file profile", async () => {
  const sharp = (await import("sharp")).default;
  const sourceDocument = await PDFDocument.create();
  const pixels = crypto.randomBytes(1200 * 800 * 3);
  const jpeg = await sharp(pixels, { raw: { width: 1200, height: 800, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
  const image = await sourceDocument.embedJpg(jpeg);
  const imagePage = sourceDocument.addPage([1200, 800]);
  imagePage.drawImage(image, { x: 0, y: 0, width: 1200, height: 800 });
  imagePage.drawText("Server Smallest page 1", { x: 16, y: 16, size: 12 });
  const textPage = sourceDocument.addPage([420, 300]);
  textPage.drawText("Server Smallest page 2", { x: 16, y: 220, size: 12 });
  const vectorPage = sourceDocument.addPage([420, 300]);
  vectorPage.drawRectangle({ x: 16, y: 16, width: 388, height: 268, borderWidth: 2, color: rgb(0.2, 0.6, 0.8) });
  vectorPage.drawText("Server Smallest page 3", { x: 24, y: 220, size: 12 });
  const sourceBytes = await sourceDocument.save();
  const upload = multipartBody([
    { name: "tool", data: "pdf-compressor" },
    { name: "compressionProfile", data: "small" },
    { name: "source", filename: "server-smallest.pdf", type: "application/pdf", data: Buffer.from(sourceBytes) },
  ]);
  const request = new PassThrough();
  request.method = "POST";
  request.headers = { "content-type": `multipart/form-data; boundary=${upload.boundary}` };
  const response = mockJsonResponse();
  const api = await import("../pages/api/jobs/index.js");
  const requestPromise = api.default(request, response);
  request.end(upload.body);
  await requestPromise;

  assert.equal(response.statusCode, 202);
  const job = db.getJob(response.payload.jobId);
  assert.equal(job?.tool, "pdf-compressor");
  assert.equal(JSON.parse(job.options_json).compressionProfile, "small");
  await worker.processJob(job);
  const completed = db.getJob(job.id);
  assert.equal(completed.status, "completed", completed.error || "server-mode PDF compression failed");
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  assert.equal(output.getPageCount(), 3);
  assert.ok(result.bytes < result.inputBytes, `expected a smaller server-mode result, got ${result.bytes} from ${result.inputBytes} bytes`);
  assert.equal(db.getJobForPublic(job.id).logs.some((entry) => entry.message.includes("Rebuilt 3 complete-document pages")), true);
  await fs.rm(path.dirname(job.source_path), { recursive: true, force: true });
  db.deleteJob(job.id);
});

test("server job cancellation removes queued jobs and marks active jobs canceled", async () => {
  const api = await import("../pages/api/jobs/[id]/index.js");
  const { paths } = await import("../lib/config.js");
  const queuedDir = path.join(paths.jobs, "server-queued-cancel");
  await fs.mkdir(queuedDir, { recursive: true });
  const queuedSource = path.join(queuedDir, "queued.webm");
  await fs.writeFile(queuedSource, "queued");
  const queued = await createJob({ tool: "video-compressor", sourcePath: queuedSource, sourceName: "queued.webm", options: {} });
  const queuedResponse = mockJsonResponse();
  await api.default({ method: "DELETE", query: { id: queued.id } }, queuedResponse);
  assert.equal(queuedResponse.statusCode, 200);
  assert.equal(db.getJob(queued.id), undefined);
  assert.equal(await fs.stat(queuedDir).catch(() => null), null);

  const activeDir = path.join(paths.jobs, "server-active-cancel");
  await fs.mkdir(activeDir, { recursive: true });
  const activeSource = path.join(activeDir, "active.webm");
  await fs.writeFile(activeSource, "active");
  const active = await createJob({ tool: "video-compressor", sourcePath: activeSource, sourceName: "active.webm", options: {} });
  db.updateJob(active.id, { status: "processing", progress: 20, stage: "Compressing video", message: "Working" });
  const activeResponse = mockJsonResponse();
  await api.default({ method: "DELETE", query: { id: active.id } }, activeResponse);
  assert.equal(activeResponse.statusCode, 202);
  assert.equal(db.getJob(active.id).status, "cancelled");
  db.deleteJob(active.id);
  await fs.rm(activeDir, { recursive: true, force: true });
});

test("job status, preview, and download routes return 404 for invalid IDs", async () => {
  const statusRoute = await import("../pages/api/jobs/[id]/index.js");
  const previewRoute = await import("../pages/api/jobs/[id]/preview.js");
  const downloadRoute = await import("../pages/api/jobs/[id]/download.js");
  const request = { method: "GET", query: { id: "automation-missing" }, headers: {} };

  const statusResponse = mockJsonResponse();
  await statusRoute.default(request, statusResponse);
  assert.equal(statusResponse.statusCode, 404);

  const previewResponse = mockJsonResponse();
  await previewRoute.default(request, previewResponse);
  assert.equal(previewResponse.statusCode, 404);

  const downloadResponse = mockJsonResponse();
  downloadRoute.default(request, downloadResponse);
  assert.equal(downloadResponse.statusCode, 404);
});

test("PDF editor reorders pages, creates a blank page with an image, and preserves the source", async (t) => {
  const sourcePath = path.join(testRoot, "single-source.pdf");
  await createPdf(sourcePath, "Single", [[300, 400], [500, 600]]);
  const sourceHash = await sha256(sourcePath);
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) {
    t.skip("ImageMagick is required for the inserted-image fixture.");
    return;
  }
  const imagePath = path.join(testRoot, "inserted.png");
  const convertCommand = imageTool === "magick" ? "magick" : "convert";
  await command(convertCommand, ["-size", "80x40", "xc:tomato", imagePath]);
  const jobDir = path.join(testRoot, "pdf-single-job");
  await fs.mkdir(jobDir, { recursive: true });
  const manifestPath = path.join(jobDir, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify({
    pdfs: [{ path: sourcePath, name: "single-source.pdf", size: (await fs.stat(sourcePath)).size }],
    pages: [
      { kind: "source", pdfIndex: 0, pageIndex: 1 },
      { kind: "blank", width: 595.28, height: 841.89, rotation: 0, imagePath, imageName: "inserted.png", imageMime: "image/png", image: { x: 50, y: 60, width: 160, height: 80 } },
      { kind: "source", pdfIndex: 0, pageIndex: 0 },
    ],
  }));
  const job = await createJob({ tool: "pdf-editor", sourcePath: manifestPath, sourceName: "PDF editor project", options: { pdfCount: 1, pageCount: 3 } });
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  const sizes = output.getPages().map((page) => page.getSize()).map(({ width, height }) => [Math.round(width), Math.round(height)]);
  assert.equal(completed.status, "completed");
  assert.equal(result.pageCount, 3);
  assert.deepEqual(sizes, [[500, 600], [595, 842], [300, 400]]);
  assert.equal(db.getJobForPublic(job.id).logs.some((entry) => entry.message.includes("Worker started PDF editing")), true);
  assert.equal(db.getJobForPublic(job.id).progress, 100);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("PDF editor exports a project made only from blank pages", async () => {
  const jobDir = path.join(testRoot, "pdf-blank-only-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: {
      tool: "pdf-editor",
      operations: JSON.stringify([
        { kind: "blank", width: 300, height: 400, rotation: 0, images: [] },
        { kind: "blank", width: 400, height: 300, rotation: 90, images: [] },
      ]),
    },
    files: [],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  assert.equal(completed.status, "completed");
  assert.equal(result.filename, "blank_pages_edited.pdf");
  assert.equal(result.inputBytes, 0);
  assert.equal(output.getPageCount(), 2);
  assert.deepEqual(output.getPages().map((page) => [Math.round(page.getWidth()), Math.round(page.getHeight())]), [[300, 400], [400, 300]]);
});

test("PDF editor uses the requested PDF name for a retained result", async () => {
  const jobDir = path.join(testRoot, "pdf-custom-name-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: {
      tool: "pdf-editor",
      filename: "Quarterly design review.pdf",
      retention: "keep",
      operations: JSON.stringify([{ kind: "blank", width: 300, height: 400, rotation: 0, images: [] }]),
    },
    files: [],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  assert.equal(completed.status, "completed");
  assert.equal(result.filename, "Quarterly design review.pdf");
  assert.equal(await fs.stat(result.path).then((stat) => stat.isFile()), true);
  assert.equal(JSON.parse(completed.options_json).outputFilename, "Quarterly design review.pdf");
});

test("PDF compressor creates a validated smaller-or-original copy without changing the source", async () => {
  const sourcePath = path.join(testRoot, "compress-source.pdf");
  await createPdf(sourcePath, "Compress", [[360, 240], [420, 300]]);
  const sourceHash = await sha256(sourcePath);
  const jobDir = path.join(testRoot, "pdf-compressor-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: { tool: "pdf-compressor", compressionProfile: "balanced" },
    files: [{ field: "source", name: "compress-source.pdf", mime: "application/pdf", path: sourcePath, size: (await fs.stat(sourcePath)).size }],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  assert.equal(completed.status, "completed");
  assert.equal(result.filename, "compress-source_compressed.pdf");
  assert.equal(result.pageCount, 2);
  assert.equal(result.inputBytes, (await fs.stat(sourcePath)).size);
  assert.equal(result.bytes <= result.inputBytes, true);
  assert.equal(result.reductionPercent >= 0 && result.reductionPercent <= 100, true);
  assert.equal(output.getPageCount(), 2);
  assert.equal(await sha256(sourcePath), sourceHash);
  assert.equal(db.getJobForPublic(job.id).logs.some((entry) => entry.message.includes("PDF compression")), true);
});

test("PDF compressor re-encodes embedded page images when structural compression is not enough", async () => {
  const sharp = (await import("sharp")).default;
  const sourcePath = path.join(testRoot, "image-heavy-compress-source.pdf");
  const pixels = crypto.randomBytes(1600 * 1100 * 3);
  const jpeg = await sharp(pixels, { raw: { width: 1600, height: 1100, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
  const sourceDocument = await PDFDocument.create();
  const sourceImage = await sourceDocument.embedJpg(jpeg);
  for (let index = 0; index < 3; index += 1) {
    const page = sourceDocument.addPage([800, 550]);
    page.drawImage(sourceImage, { x: 0, y: 0, width: 800, height: 550 });
    page.drawText(`Searchable PDF page ${index + 1}`, { x: 24, y: 24, size: 14 });
  }
  await fs.writeFile(sourcePath, await sourceDocument.save());
  const inputBytes = (await fs.stat(sourcePath)).size;
  const sourceHash = await sha256(sourcePath);
  const jobDir = path.join(testRoot, "pdf-image-compressor-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: { tool: "pdf-compressor", compressionProfile: "small" },
    files: [{ field: "source", name: "image-heavy-compress-source.pdf", mime: "application/pdf", path: sourcePath, size: inputBytes }],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  const outputPdfJs = await getDocument({ data: new Uint8Array(await fs.readFile(result.path)), disableWorker: true }).promise;
  const outputText = (await Promise.all(Array.from({ length: outputPdfJs.numPages }, (_, index) => outputPdfJs.getPage(index + 1).then((page) => page.getTextContent()))))
    .flatMap((content) => content.items.map((item) => item.str))
    .join(" ");
  assert.equal(completed.status, "completed");
  assert.equal(output.getPageCount(), 3);
  assert.match(outputText, /Searchable PDF page 1/);
  assert.ok(result.bytes < inputBytes * 0.9, `expected meaningful image compression, got ${result.reductionPercent}%`);
  assert.match(result.method, /image|visual|Ghostscript/i);
  assert.equal(await sha256(sourcePath), sourceHash);
  assert.equal(db.getJobForPublic(job.id).logs.some((entry) => entry.message.includes("embedded image")), true);
});

test("PDF compressor evaluates the visual candidate for balanced image-heavy PDFs", async () => {
  const sharp = (await import("sharp")).default;
  const sourcePath = path.join(testRoot, "balanced-visual-compress-source.pdf");
  const sourceDocument = await PDFDocument.create();
  for (let index = 0; index < 3; index += 1) {
    const pixels = crypto.randomBytes(1400 * 950 * 4);
    const png = await sharp(pixels, { raw: { width: 1400, height: 950, channels: 4 } }).png().toBuffer();
    const image = await sourceDocument.embedPng(png);
    const page = sourceDocument.addPage([1400, 950]);
    page.drawImage(image, { x: 0, y: 0, width: 1400, height: 950 });
    page.drawText(`Balanced visual page ${index + 1}`, { x: 24, y: 24, size: 14 });
  }
  await fs.writeFile(sourcePath, await sourceDocument.save());
  const inputBytes = (await fs.stat(sourcePath)).size;
  const jobDir = path.join(testRoot, "pdf-balanced-visual-compressor-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: { tool: "pdf-compressor", compressionProfile: "balanced" },
    files: [{ field: "source", name: "balanced-visual-compress-source.pdf", mime: "application/pdf", path: sourcePath, size: inputBytes }],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  assert.equal(completed.status, "completed");
  assert.ok(result.bytes < inputBytes * 0.8, `expected the visual candidate to be selected, got ${result.reductionPercent}%`);
  assert.match(result.method, /visual/i);
  assert.equal(db.getJobForPublic(job.id).logs.some((entry) => entry.message.includes("Rebuilt 3 image-heavy pages")), true);
});

test("PDF compressor tunes a custom target to the nearest validated size", async () => {
  const sharp = (await import("sharp")).default;
  const sourcePath = path.join(testRoot, "custom-target-compress-source.pdf");
  const sourceDocument = await PDFDocument.create();
  for (let index = 0; index < 6; index += 1) {
    const pixels = crypto.randomBytes(900 * 650 * 3);
    const jpeg = await sharp(pixels, { raw: { width: 900, height: 650, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
    const image = await sourceDocument.embedJpg(jpeg);
    const page = sourceDocument.addPage([900, 650]);
    page.drawImage(image, { x: 0, y: 0, width: 900, height: 650 });
    page.drawText(`Custom target page ${index + 1}`, { x: 20, y: 20, size: 16 });
  }
  await fs.writeFile(sourcePath, await sourceDocument.save());
  const inputBytes = (await fs.stat(sourcePath)).size;
  const jobDir = path.join(testRoot, "pdf-custom-target-compressor-job");
  await fs.mkdir(jobDir, { recursive: true });
  const targetMb = 1.5;
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: { tool: "pdf-compressor", compressionProfile: "custom", customQuality: "72", customTargetMb: String(targetMb) },
    files: [{ field: "source", name: "custom-target-compress-source.pdf", mime: "application/pdf", path: sourcePath, size: inputBytes }],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  assert.equal(completed.status, "completed");
  assert.ok(result.bytes < inputBytes);
  assert.equal(result.targetMet, true);
  assert.equal(result.bytes, targetMb * 1000 * 1000);
  assert.match(result.method, /complete-page pass/i);
  assert.equal(db.getJobForPublic(job.id).logs.some((entry) => entry.message.includes("Custom target")), true);
});

test("PDF compressor reaches images nested inside form XObjects", async () => {
  const sharp = (await import("sharp")).default;
  const sourcePath = path.join(testRoot, "nested-form-compress-source.pdf");
  const pixels = crypto.randomBytes(1200 * 800 * 3);
  const jpeg = await sharp(pixels, { raw: { width: 1200, height: 800, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
  const sourceDocument = await PDFDocument.create();
  const sourceImage = await sourceDocument.embedJpg(jpeg);
  const sourcePage = sourceDocument.addPage([1200, 800]);
  sourcePage.drawImage(sourceImage, { x: 0, y: 0, width: 1200, height: 800 });
  const embeddedPage = await sourceDocument.embedPage(sourcePage);
  const formPage = sourceDocument.addPage([1200, 800]);
  formPage.drawPage(embeddedPage);
  await fs.writeFile(sourcePath, await sourceDocument.save());
  const inputBytes = (await fs.stat(sourcePath)).size;
  const sourceHash = await sha256(sourcePath);
  const jobDir = path.join(testRoot, "pdf-nested-form-compressor-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: { tool: "pdf-compressor", compressionProfile: "small" },
    files: [{ field: "source", name: "nested-form-compress-source.pdf", mime: "application/pdf", path: sourcePath, size: inputBytes }],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  assert.equal(completed.status, "completed");
  assert.equal(output.getPageCount(), 2);
  assert.ok(result.bytes < inputBytes * 0.9, `expected nested image compression, got ${result.reductionPercent}%`);
  assert.match(result.method, /image|Ghostscript/i);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("image-only visual fallback renders valid pages without searchable text", async () => {
  const sourceDocument = await PDFDocument.create();
  const page = sourceDocument.addPage([320, 240]);
  page.drawRectangle({ x: 24, y: 24, width: 272, height: 192, color: rgb(0.2, 0.6, 0.8) });
  const result = await rasterizeImageOnlyPdf(await sourceDocument.save(), "small");
  assert.equal(result.changed, true);
  assert.equal(result.imageOnly, true);
  assert.equal(result.pageCount, 1);
  const output = await PDFDocument.load(result.bytes);
  assert.equal(output.getPageCount(), 1);
});

test("custom PDF compression settings map quality and grayscale controls", () => {
  const low = pdfCompressionSettings("custom", { customQuality: 30, removeColor: true });
  const high = pdfCompressionSettings("custom", { customQuality: 84, removeColor: false });
  assert.equal(low.quality, 30);
  assert.equal(low.removeColor, true);
  assert.equal(high.quality, 84);
  assert.equal(high.removeColor, false);
  assert.ok(low.maxImageDimension < high.maxImageDimension);
  assert.ok(low.rasterDpi < high.rasterDpi);
});

test("image-heavy visual fallback keeps searchable text on rasterized pages", async () => {
  const sharp = (await import("sharp")).default;
  const sourceDocument = await PDFDocument.create();
  const pixels = crypto.randomBytes(1200 * 800 * 3);
  const jpeg = await sharp(pixels, { raw: { width: 1200, height: 800, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
  const image = await sourceDocument.embedJpg(jpeg);
  const page = sourceDocument.addPage([1200, 800]);
  page.drawImage(image, { x: 0, y: 0, width: 1200, height: 800 });
  page.drawText("Searchable image-heavy page", { x: 24, y: 24, size: 18 });
  const textPage = sourceDocument.addPage([420, 300]);
  textPage.drawText("Preserved vector page", { x: 24, y: 220, size: 18 });

  const result = await rasterizeImageHeavyPdf(await sourceDocument.save(), "balanced");
  const output = await PDFDocument.load(result.bytes);
  const pdf = await getDocument({ data: new Uint8Array(result.bytes), disableWorker: true }).promise;
  const content = await (await pdf.getPage(1)).getTextContent();
  assert.equal(result.changed, true);
  assert.equal(result.imageOnly, false);
  assert.equal(result.imageHeavy, true);
  assert.equal(result.rasterizedPages, 1);
  assert.equal(result.preservedPages, 1);
  assert.ok(result.overlaidText > 0);
  assert.equal(output.getPageCount(), 2);
  assert.match(content.items.map((item) => item.str).join(" "), /Searchable image-heavy page/);
  const preservedPdf = await getDocument({ data: new Uint8Array(result.bytes), disableWorker: true }).promise;
  const preservedContent = await (await preservedPdf.getPage(2)).getTextContent();
  assert.match(preservedContent.items.map((item) => item.str).join(" "), /Preserved vector page/);
});

test("smallest PDF compression rebuilds every page that contains an image", async () => {
  const sharp = (await import("sharp")).default;
  const sourceDocument = await PDFDocument.create();
  for (let index = 0; index < 3; index += 1) {
    const width = index === 0 ? 1200 : 320;
    const height = index === 0 ? 800 : 240;
    const pixels = crypto.randomBytes(width * height * 3);
    const jpeg = await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
    const image = await sourceDocument.embedJpg(jpeg);
    const page = sourceDocument.addPage([width, height]);
    page.drawImage(image, { x: 0, y: 0, width, height });
    page.drawText(`Smallest profile page ${index + 1}`, { x: 16, y: 16, size: 12 });
  }

  const result = await rasterizeImageHeavyPdf(await sourceDocument.save(), "small");
  assert.equal(result.changed, true);
  assert.equal(result.pageCount, 3);
  assert.equal(result.rasterizedPages, 3);
  assert.equal(result.preservedPages, 0);
});

test("smallest PDF compression rebuilds the complete document, including text pages", async () => {
  const sharp = (await import("sharp")).default;
  const sourceDocument = await PDFDocument.create();
  const pixels = crypto.randomBytes(1200 * 800 * 3);
  const jpeg = await sharp(pixels, { raw: { width: 1200, height: 800, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
  const image = await sourceDocument.embedJpg(jpeg);
  const imagePage = sourceDocument.addPage([1200, 800]);
  imagePage.drawImage(image, { x: 0, y: 0, width: 1200, height: 800 });
  imagePage.drawText("Smallest complete document page 1", { x: 16, y: 16, size: 12 });
  const textPage = sourceDocument.addPage([420, 300]);
  textPage.drawText("Smallest complete document page 2", { x: 16, y: 220, size: 12 });
  const vectorPage = sourceDocument.addPage([420, 300]);
  vectorPage.drawRectangle({ x: 16, y: 16, width: 388, height: 268, borderWidth: 2, color: rgb(0.2, 0.6, 0.8) });
  vectorPage.drawText("Smallest complete document page 3", { x: 24, y: 220, size: 12 });

  const result = await rasterizeImageHeavyPdf(await sourceDocument.save(), "small");
  assert.equal(result.changed, true);
  assert.equal(result.pageCount, 3);
  assert.equal(result.rasterizedPages, 3);
  assert.equal(result.preservedPages, 0);
});

test("PDF editor exports styled text boxes on blank pages", async () => {
  const jobDir = path.join(testRoot, "pdf-text-box-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: {
      tool: "pdf-editor",
      operations: JSON.stringify([{ kind: "blank", width: 420, height: 560, rotation: 0, images: [], textBoxes: [{ id: "title", text: "Hello PDF", x: 40, y: 80, width: 220, height: 48, rotation: 37, fontSize: 18, fontFamily: "Helvetica", bold: true, italic: true, underline: true, color: "#ff0000", backgroundColor: "#00ff00" }] }]),
    },
    files: [],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const outputBytes = await fs.readFile(result.path);
  const output = await PDFDocument.load(outputBytes);
  const editable = await readEditablePdfProject(outputBytes);
  const contents = output.context.lookup(output.context.lookup(output.getPage(0).node.Contents()).array[0]);
  const content = zlib.inflateSync(Buffer.from(contents.contents)).toString("latin1");
  assert.equal(completed.status, "completed");
  assert.equal(editable.project.pages[0].textBoxes[0].text, "Hello PDF");
  assert.equal(editable.project.pages[0].textBoxes[0].fontSize, 18);
  assert.match(content, /<48656C6C6F>/);
  assert.match(content, /<20>/);
  assert.match(content, /<504446>/);
  assert.match(content, /1 0 0 rg/);
  assert.match(content, /0 1 0 rg/);
  assert.match(content, /0\.7986/);
  assert.match(content, /m\n/);
});

test("PDF editor accepts text boxes outside the page and clips them at export", async () => {
  const jobDir = path.join(testRoot, "pdf-overflow-text-box-job");
  await fs.mkdir(jobDir, { recursive: true });
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: {
      tool: "pdf-editor",
      operations: JSON.stringify([{ kind: "blank", width: 420, height: 560, rotation: 0, images: [], textBoxes: [{ id: "edge-text", text: "Edge text", x: -90, y: 520, width: 250, height: 80, rotation: 18, fontSize: 30, fontFamily: "Helvetica", color: "#1d211e", backgroundColor: "transparent" }] }]),
    },
    files: [],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  const contents = output.context.lookup(output.context.lookup(output.getPage(0).node.Contents()).array[0]);
  const content = zlib.inflateSync(Buffer.from(contents.contents)).toString("latin1");
  assert.equal(completed.status, "completed");
  assert.equal(output.getPageCount(), 1);
  assert.match(content, /0 0 420 560 re\nW\nn/);
  assert.match(content, /<45646765>/);
});

test("PDF editor embeds bundled text-box fonts as searchable PDF text", async () => {
  const jobDir = path.join(testRoot, "pdf-bundled-font-job");
  await fs.mkdir(jobDir, { recursive: true });
  const originalCwd = process.cwd();
  process.chdir(testRoot);
  try {
    const intakeResult = await createJobFromMultipart({
      id: crypto.randomUUID(),
      jobDir,
      fields: {
        tool: "pdf-editor",
        operations: JSON.stringify([{ kind: "blank", width: 420, height: 560, rotation: 0, images: [], textBoxes: [{ id: "title", text: "Roboto export", x: 40, y: 80, width: 220, height: 48, fontSize: 18, fontFamily: "Roboto", bold: false, italic: false, underline: false, color: "#d8b46f", backgroundColor: "transparent" }] }]),
      },
      files: [],
    });
    const job = db.getJob(intakeResult.ids[0]);
    await worker.processJob(job);

    const completed = db.getJob(job.id);
    const result = JSON.parse(completed.result_json);
    const document = await getDocument({ data: new Uint8Array(await fs.readFile(result.path)), disableWorker: true }).promise;
    const content = await document.getPage(1).then((page) => page.getTextContent({ disableCombineTextItems: true }));
    const extractedText = content.items.map((item) => item.str).join("");
    assert.equal(completed.status, "completed");
    assert.match(extractedText, /Roboto\s+export/);
  } finally {
    process.chdir(originalCwd);
  }
});

test("PDF editor can export every supported text-box font without dropping its style payload", async () => {
  const jobDir = path.join(testRoot, "pdf-all-fonts-job");
  await fs.mkdir(jobDir, { recursive: true });
  const textBoxes = PDF_TEXT_BOX_FONTS.map((font, index) => ({
    id: `font-${font.value}`,
    text: font.value.startsWith("Noto") ? "करण" : `${font.label} text`,
    x: 40,
    y: 50 + index * 70,
    width: 520,
    height: 56,
    rotation: 0,
    fontSize: 18,
    fontFamily: font.value,
    bold: true,
    italic: true,
    underline: false,
    color: "#1d211e",
    backgroundColor: "transparent",
  }));
  const intakeResult = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir,
    fields: {
      tool: "pdf-editor",
      operations: JSON.stringify([{ kind: "blank", width: 640, height: 1100, rotation: 0, images: [], textBoxes }]),
    },
    files: [],
  });
  const job = db.getJob(intakeResult.ids[0]);
  await worker.processJob(job);
  const completed = db.getJob(job.id);
  assert.equal(completed.status, "completed");
  const result = JSON.parse(completed.result_json);
  const document = await getDocument({ data: new Uint8Array(await fs.readFile(result.path)), disableWorker: true }).promise;
  const content = await document.getPage(1).then((page) => page.getTextContent({ disableCombineTextItems: true }));
  const extractedText = content.items.map((item) => item.str).join(" ");
  for (const font of PDF_TEXT_BOX_FONTS) {
    if (font.value.startsWith("Noto")) assert.match(extractedText, /करण/, font.value);
    else {
      const labelPattern = font.label.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
      assert.match(extractedText, new RegExp(labelPattern), font.value);
    }
  }
});

test("PDF editor embeds multiple images on one blank page", async (t) => {
  const sourcePath = path.join(testRoot, "multi-image-source.pdf");
  await createPdf(sourcePath, "Multiple images", [[420, 560]]);
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) {
    t.skip("ImageMagick is required for the inserted-image fixtures.");
    return;
  }
  const imageOnePath = path.join(testRoot, "inserted-one.png");
  const imageTwoPath = path.join(testRoot, "inserted-two.png");
  const convertCommand = imageTool === "magick" ? "magick" : "convert";
  await command(convertCommand, ["-size", "80x40", "xc:tomato", imageOnePath]);
  await command(convertCommand, ["-size", "50x70", "xc:royalblue", imageTwoPath]);
  const jobDir = path.join(testRoot, "pdf-multi-image-job");
  await fs.mkdir(jobDir, { recursive: true });
  const manifestPath = path.join(jobDir, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify({
    pdfs: [{ path: sourcePath, name: "multi-image-source.pdf", size: (await fs.stat(sourcePath)).size }],
    pages: [
      { kind: "blank", width: 420, height: 560, rotation: 270, images: [
        { path: imageOnePath, name: "inserted-one.png", mime: "image/png", placement: { x: -25, y: 500, width: 160, height: 80 } },
        { path: imageTwoPath, name: "inserted-two.png", mime: "image/png", placement: { x: 220, y: 300, width: 100, height: 140 } },
      ] },
      { kind: "source", pdfIndex: 0, pageIndex: 0, width: 420, height: 560, rotation: 90, images: [
        { path: imageOnePath, name: "inserted-one.png", mime: "image/png", placement: { x: 360, y: -20, width: 160, height: 80 } },
      ] },
    ],
  }));
  const job = await createJob({ tool: "pdf-editor", sourcePath: manifestPath, sourceName: "PDF editor project", options: { pdfCount: 1, pageCount: 2 } });
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const outputBytes = await fs.readFile(result.path);
  const output = await PDFDocument.load(outputBytes);
  const editable = await readEditablePdfProject(outputBytes);
  assert.equal(completed.status, "completed");
  assert.equal(output.getPageCount(), 2);
  assert.equal(result.pageCount, 2);
  assert.equal(output.getPage(0).getRotation().angle, 270);
  assert.equal(output.getPage(1).getRotation().angle, 90);
  assert.equal(editable.assets.length, 3);
  assert.equal(editable.project.pages[0].images.length, 2);
  assert.equal(editable.project.pages[1].images.length, 1);
});

test("PDF editor preserves arbitrary image rotation in the exported PDF", async (t) => {
  const imageTool = await firstAvailable(["magick", "convert"]);
  if (!imageTool) {
    t.skip("ImageMagick is required for the rotated-image fixture.");
    return;
  }
  const imagePath = path.join(testRoot, "rotated-image.png");
  const convertCommand = imageTool === "magick" ? imageTool : "convert";
  await command(convertCommand, ["-size", "80x40", "xc:tomato", imagePath]);
  const jobDir = path.join(testRoot, "pdf-rotated-image-job");
  await fs.mkdir(jobDir, { recursive: true });
  const manifestPath = path.join(jobDir, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify({
    pdfs: [],
    pages: [{ kind: "blank", width: 420, height: 560, rotation: 0, images: [
      { path: imagePath, name: "rotated-image.png", mime: "image/png", placement: { x: 140, y: 180, width: 80, height: 40, rotation: 37 } },
    ] }],
  }));
  const job = await createJob({ tool: "pdf-editor", sourcePath: manifestPath, sourceName: "PDF editor project", options: { pdfCount: 0, pageCount: 1 } });
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const pdfBytes = await fs.readFile(result.path);
  const output = await PDFDocument.load(pdfBytes);
  assert.equal(completed.status, "completed");
  assert.equal(output.getPageCount(), 1);
  const contents = output.context.lookup(output.getPage(0).node.Contents());
  const stream = output.context.lookup(contents.array[0]);
  const content = zlib.inflateSync(Buffer.from(stream.contents)).toString("latin1");
  assert.match(content, /0\.6018150231520483 -0\.6018150231520483/);
});

test("PDF editor merges five PDFs in manifest order and keeps every source unchanged", async () => {
  const sourceFiles = [];
  const sourceHashes = [];
  for (let index = 0; index < 5; index += 1) {
    const filename = path.join(testRoot, `merge-${index + 1}.pdf`);
    await createPdf(filename, `Merge ${index + 1}`, [[300 + index, 400 + index]]);
    sourceFiles.push(filename);
    sourceHashes.push(await sha256(filename));
  }
  const jobDir = path.join(testRoot, "pdf-five-job");
  await fs.mkdir(jobDir, { recursive: true });
  const manifestPath = path.join(jobDir, "manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify({
    pdfs: sourceFiles.map((file, index) => ({ path: file, name: path.basename(file), size: 1 })),
    pages: sourceFiles.map((file, index) => ({ kind: "source", pdfIndex: index, pageIndex: 0 })),
  }));
  const job = await createJob({ tool: "pdf-editor", sourcePath: manifestPath, sourceName: "PDF editor project", options: { pdfCount: 5, pageCount: 5 } });
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const output = await PDFDocument.load(await fs.readFile(result.path));
  assert.equal(completed.status, "completed");
  assert.equal(result.pageCount, 5);
  assert.equal(output.getPageCount(), 5);
  assert.equal(result.filename, "merged_edited.pdf");
  for (const [index, file] of sourceFiles.entries()) assert.equal(await sha256(file), sourceHashes[index]);
});

test("PDF editor rejects a sixth PDF and unsupported inserted images at upload validation", async () => {
  const sourcePath = path.join(testRoot, "validation-source.pdf");
  await createPdf(sourcePath, "Validation", [[300, 400]]);
  const sourceBytes = await fs.readFile(sourcePath);
  const api = await import("../pages/api/jobs/index.js");
  const sixthUpload = multipartBody([
    { name: "tool", data: "pdf-editor" },
    { name: "operations", data: JSON.stringify([{ kind: "source", pdfIndex: 0, pageIndex: 0 }]) },
    ...Array.from({ length: 6 }, (_, index) => ({ name: "pdf", filename: `source-${index + 1}.pdf`, type: "application/pdf", data: sourceBytes })),
  ]);
  const sixthRequest = new PassThrough();
  sixthRequest.method = "POST";
  sixthRequest.headers = { "content-type": `multipart/form-data; boundary=${sixthUpload.boundary}` };
  const sixthResponse = mockJsonResponse();
  const sixthPromise = api.default(sixthRequest, sixthResponse);
  sixthRequest.end(sixthUpload.body);
  await sixthPromise;
  assert.equal(sixthResponse.statusCode, 400);
  assert.match(sixthResponse.payload.error, /up to 5 PDFs/i);

  const invalidImageUpload = multipartBody([
    { name: "tool", data: "pdf-editor" },
    { name: "operations", data: JSON.stringify([{ kind: "blank", width: 300, height: 400, rotation: 0, imageField: "page-image-invalid", image: { x: 0, y: 0, width: 50, height: 50 } }]) },
    { name: "pdf", filename: "source.pdf", type: "application/pdf", data: sourceBytes },
    { name: "page-image-invalid", filename: "notes.txt", type: "text/plain", data: "not an image" },
  ]);
  const invalidRequest = new PassThrough();
  invalidRequest.method = "POST";
  invalidRequest.headers = { "content-type": `multipart/form-data; boundary=${invalidImageUpload.boundary}` };
  const invalidResponse = mockJsonResponse();
  const invalidPromise = api.default(invalidRequest, invalidResponse);
  invalidRequest.end(invalidImageUpload.body);
  await invalidPromise;
  assert.equal(invalidResponse.statusCode, 400);
  assert.match(invalidResponse.payload.error, /not a supported image/i);

  await assert.rejects(
    () => createJobFromMultipart({
      id: crypto.randomUUID(),
      jobDir: testRoot,
      fields: { tool: "pdf-editor", operations: JSON.stringify([{ kind: "source", pdfIndex: 0, pageIndex: 0 }]) },
      files: [{ field: "pdf", name: "oversized.pdf", mime: "application/pdf", path: sourcePath, size: 200 * 1024 * 1024 + 1 }],
    }),
    /200 MB PDF limit/i,
  );

  await assert.rejects(
    () => createJobFromMultipart({
      id: crypto.randomUUID(),
      jobDir: testRoot,
      fields: { tool: "pdf-editor", operations: JSON.stringify([
        { kind: "source", pdfIndex: 0, pageIndex: 0 },
        { kind: "source", pdfIndex: 1, pageIndex: 0 },
      ]) },
      files: [
        { field: "pdf", name: "first.pdf", mime: "application/pdf", path: sourcePath, size: 120 * 1024 * 1024 },
        { field: "pdf", name: "second.pdf", mime: "application/pdf", path: sourcePath, size: 80 * 1024 * 1024 + 1 },
      ],
    }),
    /combined PDF upload.*200 MB limit/i,
  );
});

test("Admin PDF editor intake allows unlimited PDF count and size", async () => {
  const id = crypto.randomUUID();
  const files = Array.from({ length: 6 }, (_, index) => ({
    field: "pdf",
    name: `admin-source-${index + 1}.pdf`,
    mime: "application/pdf",
    path: path.join(testRoot, `admin-source-${index + 1}.pdf`),
    size: 250 * 1024 * 1024,
  }));
  const result = await createJobFromMultipart({
    id,
    jobDir: testRoot,
    fields: {
      tool: "pdf-editor",
      operations: JSON.stringify(files.map((_, pdfIndex) => ({ kind: "source", pdfIndex, pageIndex: 0 }))),
    },
    files,
    unlimitedPdfEditor: true,
  });
  assert.deepEqual(result.ids, [id]);
  assert.equal(JSON.parse(db.getJob(id).options_json).pdfCount, 6);
});

test("PDF browser fallback inspection returns page metadata and rejects invalid files", async () => {
  const sourcePath = path.join(testRoot, "browser-fallback.pdf");
  await createPdf(sourcePath, "Browser fallback", [[1620, 912], [420, 640]]);
  const api = await import("../pages/api/pdf/inspect.js");
  const validUpload = multipartBody([{ name: "pdf", filename: "browser-fallback.pdf", type: "application/pdf", data: await fs.readFile(sourcePath) }]);
  const validRequest = new PassThrough();
  validRequest.method = "POST";
  validRequest.headers = { "content-type": `multipart/form-data; boundary=${validUpload.boundary}` };
  const validResponse = mockJsonResponse();
  const validPromise = api.default(validRequest, validResponse);
  validRequest.end(validUpload.body);
  await validPromise;
  assert.equal(validResponse.statusCode, 200);
  assert.equal(validResponse.payload.pageCount, 2);
  assert.deepEqual(validResponse.payload.pages[0], { width: 1620, height: 912, rotation: 0 });

  const previewApi = await import("../pages/api/pdf/preview.js");
  const previewResponse = new PassThrough();
  const previewHeaders = {};
  previewResponse.setHeader = (name, value) => { previewHeaders[name.toLowerCase()] = String(value); };
  const previewChunks = [];
  previewResponse.on("data", (chunk) => previewChunks.push(chunk));
  const previewEnded = once(previewResponse, "end");
  await previewApi.default({ method: "GET", query: { token: validResponse.payload.previewToken, page: "1", thumbnail: "1" } }, previewResponse);
  await previewEnded;
  assert.equal(previewHeaders["content-type"], "image/png");
  assert.equal(Buffer.concat(previewChunks).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

  const invalidUpload = multipartBody([{ name: "pdf", filename: "not-a-pdf.pdf", type: "application/pdf", data: "not a PDF" }]);
  const invalidRequest = new PassThrough();
  invalidRequest.method = "POST";
  invalidRequest.headers = { "content-type": `multipart/form-data; boundary=${invalidUpload.boundary}` };
  const invalidResponse = mockJsonResponse();
  const invalidPromise = api.default(invalidRequest, invalidResponse);
  invalidRequest.end(invalidUpload.body);
  await invalidPromise;
  assert.equal(invalidResponse.statusCode, 400);
  assert.match(invalidResponse.payload.error, /valid PDF header/i);
});

test("PDF editor fails clearly for an invalid source page and serves a PDF with download headers", async () => {
  const sourcePath = path.join(testRoot, "download-source.pdf");
  await createPdf(sourcePath, "Download", [[320, 480]]);
  const invalidDir = path.join(testRoot, "pdf-invalid-job");
  await fs.mkdir(invalidDir, { recursive: true });
  const invalidManifest = path.join(invalidDir, "manifest.json");
  await fs.writeFile(invalidManifest, JSON.stringify({ pdfs: [{ path: sourcePath, name: "download-source.pdf", size: 1 }], pages: [{ kind: "source", pdfIndex: 0, pageIndex: 4 }] }));
  const invalidJob = await createJob({ tool: "pdf-editor", sourcePath: invalidManifest, sourceName: "PDF editor project", options: {} });
  await worker.processJob(invalidJob);
  const failed = db.getJob(invalidJob.id);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /no longer available/i);

  const validDir = path.join(testRoot, "pdf-download-job");
  await fs.mkdir(validDir, { recursive: true });
  const validManifest = path.join(validDir, "manifest.json");
  await fs.writeFile(validManifest, JSON.stringify({ pdfs: [{ path: sourcePath, name: "download-source.pdf", size: (await fs.stat(sourcePath)).size }], pages: [{ kind: "source", pdfIndex: 0, pageIndex: 0 }] }));
  const validJob = await createJob({ tool: "pdf-editor", sourcePath: validManifest, sourceName: "PDF editor project", options: {} });
  await worker.processJob(validJob);
  const route = await import("../pages/api/jobs/[id]/download.js");
  const response = new PassThrough();
  const headers = {};
  response.setHeader = (name, value) => { headers[name.toLowerCase()] = String(value); };
  const chunks = [];
  response.on("data", (chunk) => chunks.push(chunk));
  const ended = once(response, "end");
  route.default({ method: "GET", query: { id: validJob.id, filename: "my export.exe" }, headers: {} }, response);
  await ended;
  assert.equal(headers["content-type"], "application/pdf");
  assert.match(headers["content-disposition"], /^attachment; filename="my export\.pdf"$/);
  assert.equal(Buffer.concat(chunks).subarray(0, 5).toString(), "%PDF-");

  const previewRoute = await import("../pages/api/jobs/[id]/preview.js");
  const previewOutput = new PassThrough();
  const previewOutputHeaders = {};
  previewOutput.setHeader = (name, value) => { previewOutputHeaders[name.toLowerCase()] = String(value); };
  const previewOutputChunks = [];
  previewOutput.on("data", (chunk) => previewOutputChunks.push(chunk));
  const previewOutputEnded = once(previewOutput, "end");
  await previewRoute.default({ method: "GET", query: { id: validJob.id, page: "1" } }, previewOutput);
  await previewOutputEnded;
  assert.equal(previewOutputHeaders["content-type"], "image/png");
  assert.equal(Buffer.concat(previewOutputChunks).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});

test("PDF text editor intake and worker preserve searchable output and live job state", async () => {
  const sourcePath = path.join(testRoot, "text-edit-source.pdf");
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([360, 240]);
  page.drawText("Server and local worker", { x: 24, y: 180, font, size: 18 });
  await fs.writeFile(sourcePath, await document.save());
  const { extractPdfTextRuns } = await import("../lib/pdf-text-editor.js");
  const extracted = await extractPdfTextRuns(await fs.readFile(sourcePath));
  const run = extracted.pages[0].runs[0];
  const result = await createJobFromMultipart({
    id: crypto.randomUUID(),
    jobDir: testRoot,
    fields: {
      tool: "pdf-text-editor",
      filename: "Client edited text.pdf",
      retention: "keep",
      edits: JSON.stringify([{ pageIndex: 0, operatorOrdinal: 99, runId: "browser-pdfjs-ordinal", originalText: run.text, originalTextHash: run.originalTextHash, replacementText: "Local and server" }]),
    },
    files: [{ field: "source", name: "text-edit-source.pdf", mime: "application/pdf", path: sourcePath, size: (await fs.stat(sourcePath)).size }],
  });
  const job = db.getJob(result.ids[0]);
  await worker.processJob(job);
  const completed = db.getJob(job.id);
  const publicJob = db.getJobForPublic(job.id);
  const output = JSON.parse(completed.result_json);
  assert.equal(completed.status, "completed");
  assert.equal(completed.progress, 100);
  assert.equal(publicJob.logs.some((entry) => entry.message.includes("PDF text editing")), true);
  assert.equal(output.editCount, 1);
  assert.equal(output.filename, "Client edited text.pdf");
  const edited = await extractPdfTextRuns(await fs.readFile(output.path));
  assert.equal(edited.pages[0].runs[0].text, "Local and server");
});

test("video repair recovers a truncated MP4 with a matching reference", async (t) => {
  const ffmpeg = await firstAvailable(["ffmpeg"]);
  const ffprobe = await firstAvailable(["ffprobe"]);
  const untrunc = await firstAvailable([
    path.join(projectDir, "vendor", "untrunc-macos", "untrunc"),
    process.env.UNTRUNC_PATH,
    "/usr/local/bin/untrunc",
  ].filter(Boolean));
  if (!ffmpeg || !ffprobe || !untrunc) {
    t.skip("FFmpeg, ffprobe, and Untrunc are required for the truncated-MP4 recovery test.");
    return;
  }

  const referencePath = path.join(testRoot, "healthy.mp4");
  const brokenPath = path.join(testRoot, "broken.mp4");
  await command(ffmpeg, [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25",
    "-t", "5", "-c:v", "libx264", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", referencePath,
  ]);
  await fs.writeFile(brokenPath, removeTopLevelAtom(await fs.readFile(referencePath), "moov"));
  const sourceHash = await sha256(brokenPath);
  const probe = await runCommand(ffprobe, ["-v", "error", brokenPath]);
  assert.notEqual(probe.code, 0, "The fixture should be missing its moov atom.");

  const job = await createJob({
    tool: "video-repair",
    sourcePath: brokenPath,
    sourceName: "broken.mp4",
    referencePath,
    referenceName: "healthy.mp4",
    options: { hasReference: true },
  });
  await worker.processVideo(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const outputProbe = await runCommand(ffprobe, ["-v", "error", "-show_entries", "format=format_name", "-of", "default=noprint_wrappers=1", result.path]);
  assert.equal(completed.status, "completed");
  assert.equal(result.method, "Reference-based Untrunc recovery");
  assert.equal(outputProbe.code, 0, outputProbe.stderr);
  assert.match(outputProbe.stdout, /mov|mp4/);
  assert.equal(await sha256(brokenPath), sourceHash);
});

test("video repair salvages a recovered container when some H.264 frames are corrupt", async (t) => {
  const ffmpeg = await firstAvailable(["ffmpeg"]);
  const ffprobe = await firstAvailable(["ffprobe"]);
  const untrunc = await firstAvailable([
    path.join(projectDir, "vendor", "untrunc-macos", "untrunc"),
    process.env.UNTRUNC_PATH,
    "/usr/local/bin/untrunc",
  ].filter(Boolean));
  if (!ffmpeg || !ffprobe || !untrunc) {
    t.skip("FFmpeg, ffprobe, and Untrunc are required for the corrupt-frame validation test.");
    return;
  }

  const referencePath = path.join(testRoot, "corrupt-frame-reference.mp4");
  const brokenPath = path.join(testRoot, "corrupt-frame.mp4");
  await command(ffmpeg, [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25",
    "-t", "3", "-c:v", "libx264", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", referencePath,
  ]);
  const missingMoov = removeTopLevelAtom(await fs.readFile(referencePath), "moov");
  const mdat = missingMoov.indexOf(Buffer.from("mdat"));
  assert.notEqual(mdat, -1);
  // Leave the MP4/NAL headers intact and damage the first IDR keyframe
  // payload. The first NAL is usually an SEI message, which decoders may
  // safely ignore, so deliberately skip it.
  const firstNalLengthOffset = mdat + 4;
  const firstNalEnd = firstNalLengthOffset + 4 + missingMoov.readUInt32BE(firstNalLengthOffset);
  const idrLength = missingMoov.readUInt32BE(firstNalEnd);
  for (let index = firstNalEnd + 4 + 100; index < Math.min(firstNalEnd + 4 + idrLength, firstNalEnd + 4 + 4000); index += 1) missingMoov[index] ^= 0xff;
  await fs.writeFile(brokenPath, missingMoov);
  const sourceHash = await sha256(brokenPath);

  const job = await createJob({
    tool: "video-repair",
    sourcePath: brokenPath,
    sourceName: "corrupt-frame.mp4",
    referencePath,
    referenceName: "corrupt-frame-reference.mp4",
    options: { hasReference: true },
  });
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const outputDecode = await runCommand(ffmpeg, ["-hide_banner", "-nostdin", "-xerror", "-v", "error", "-i", result.path, "-map", "0:v:0", "-f", "null", "-"]);
  assert.equal(completed.status, "completed");
  // The bundled FFmpeg may validate the repaired Untrunc container directly;
  // older/system FFmpeg builds may require the H.264/AAC salvage pass.
  assert.match(result.method, /Reference-based Untrunc recovery|H\.264\/AAC transcode/);
  assert.equal(outputDecode.code, 0, outputDecode.stderr);
  if (/H\.264\/AAC transcode/.test(result.method)) assert.equal(completed.warnings_json.includes("re-encoded"), true);
  assert.equal(await sha256(brokenPath), sourceHash);
});

test("video repair salvages the Record Go missing-moov fixture", async (t) => {
  const ffmpeg = await firstAvailable(["ffmpeg"]);
  const ffprobe = await firstAvailable(["ffprobe"]);
  const untrunc = await firstAvailable([
    path.join(projectDir, "vendor", "untrunc-macos", "untrunc"),
    process.env.UNTRUNC_PATH,
    "/usr/local/bin/untrunc",
  ].filter(Boolean));
  const sourceFixtureCandidates = [
    process.env.MEDIA_TOOLBOX_REAL_VIDEO,
    "/Users/amangupta/Movies/Record Go/2026.09.11_2856.mp4.mp4",
    path.join(projectDir, "data", "jobs", "99d355c4-1d37-4298-8673-e9742a24faf2", "source-2026.09.11_2856.mp4.mp4"),
  ].filter(Boolean);
  let sourceFixture = null;
  for (const candidate of sourceFixtureCandidates) {
    if (await fs.stat(candidate).catch(() => null)) {
      sourceFixture = candidate;
      break;
    }
  }
  const referenceFixture = process.env.MEDIA_TOOLBOX_REAL_REFERENCE || "/Users/amangupta/Movies/Record Go/nutritionist session.mp4";
  if (!ffmpeg || !ffprobe || !untrunc || !sourceFixture || !(await fs.stat(referenceFixture).catch(() => null))) {
    t.skip("The local Record Go fixture, matching reference, FFmpeg, ffprobe, and Untrunc are required for this integration test.");
    return;
  }

  const sourcePath = path.join(testRoot, "record-go-2026.09.11_2856.mp4.mp4");
  await fs.copyFile(sourceFixture, sourcePath);
  const sourceHash = await sha256(sourcePath);
  const job = await createJob({
    tool: "video-repair",
    sourcePath,
    sourceName: "2026.09.11_2856.mp4.mp4",
    referencePath: referenceFixture,
    referenceName: path.basename(referenceFixture),
    options: { hasReference: true },
  });
  await worker.processJob(job);

  const completed = db.getJob(job.id);
  assert.equal(completed.status, "completed", completed.error || "The real Record Go fixture was not repaired.");
  const result = JSON.parse(completed.result_json);
  const outputDecode = await runCommand(ffmpeg, ["-hide_banner", "-nostdin", "-xerror", "-v", "error", "-i", result.path, "-map", "0:v:0", "-f", "null", "-"]);
  const outputProbe = await runCommand(ffprobe, ["-v", "error", "-show_entries", "stream=codec_name,codec_type,width,height", "-of", "default=nw=1", result.path]);
  assert.match(result.method, /Reference-based Untrunc recovery/);
  assert.equal(outputDecode.code, 0, outputDecode.stderr);
  assert.equal(outputProbe.code, 0, outputProbe.stderr);
  assert.equal(completed.warnings_json.includes("damaged frames"), false);
  assert.match(outputProbe.stdout, /codec_name=h264/);
  assert.match(outputProbe.stdout, /codec_type=video/);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("video repair losslessly remuxes a readable MP4 with audio", async (t) => {
  const ffmpeg = await firstAvailable(["ffmpeg"]);
  const ffprobe = await firstAvailable(["ffprobe"]);
  if (!ffmpeg || !ffprobe) {
    t.skip("FFmpeg and ffprobe are required for the readable-MP4 recovery test.");
    return;
  }

  const sourcePath = path.join(testRoot, "readable-with-audio.mp4");
  await command(ffmpeg, [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25",
    "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000",
    "-t", "2", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", sourcePath,
  ]);
  const sourceHash = await sha256(sourcePath);
  const job = await createJob({
    tool: "video-repair",
    sourcePath,
    sourceName: "readable-with-audio.mp4",
    options: { hasReference: false },
  });
  await worker.processVideo(job);

  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const streams = await runCommand(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", result.path]);
  assert.equal(completed.status, "completed");
  assert.equal(result.method, "Lossless FFmpeg remux");
  assert.equal(db.getJobForPublic(job.id).conversion.progress, 100);
  assert.match(db.getJobForPublic(job.id).conversion.current, /^\d{2}:\d{2}:\d{2}/);
  assert.equal(streams.code, 0, streams.stderr);
  assert.match(streams.stdout, /video/);
  assert.match(streams.stdout, /audio/);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("completed video results support inline byte-range previews", async (t) => {
  const ffmpeg = await firstAvailable(["ffmpeg"]);
  const ffprobe = await firstAvailable(["ffprobe"]);
  if (!ffmpeg || !ffprobe) {
    t.skip("FFmpeg and ffprobe are required for the video preview test.");
    return;
  }

  const sourcePath = path.join(testRoot, "preview-video.mp4");
  await command(ffmpeg, [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25",
    "-t", "1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", sourcePath,
  ]);
  const job = await createJob({
    tool: "video-repair",
    sourcePath,
    sourceName: "preview-video.mp4",
    options: { hasReference: false },
  });
  await worker.processVideo(job);

  const route = await import("../pages/api/jobs/[id]/download.js");
  const response = new PassThrough();
  const headers = {};
  response.setHeader = (name, value) => { headers[name.toLowerCase()] = String(value); };
  const chunks = [];
  response.on("data", (chunk) => chunks.push(chunk));
  const ended = once(response, "end");
  route.default({ method: "GET", query: { id: job.id, preview: "1" }, headers: { range: "bytes=0-99" } }, response);
  await ended;

  assert.equal(response.statusCode, 206);
  assert.equal(headers["content-type"], "video/mp4");
  assert.match(headers["content-disposition"], /^inline;/);
  assert.equal(headers["accept-ranges"], "bytes");
  assert.equal(headers["content-length"], "100");
  assert.equal(Buffer.concat(chunks).length, 100);
});

test("video repair capability dependencies are discoverable", async () => {
  assert.equal(await commandExists("ffmpeg"), true);
  assert.equal(await commandExists("ffprobe"), true);
});

test("the macOS recovery helper uses the current laptop paths", async (t) => {
  const commandPath = path.resolve(projectDir, "..", "RUN_SCRIPTS", "recover_recording.command");
  const script = await fs.readFile(commandPath, "utf8").catch(() => null);
  if (!script) {
    t.skip("The Desktop recovery helper is not present in this environment.");
    return;
  }

  assert.doesNotMatch(script, /\/Users\/210458\//);
  assert.match(script, /USER_HOME="\$\{HOME:/);
  assert.match(script, /command -v ffmpeg/);
  assert.match(script, /Desktop\/MediaToolbox\/vendor\/untrunc-macos\/untrunc/);
});

test("the web worker has no implicit local Record Go reference", async () => {
  const { config } = await import("../lib/config.js");
  assert.equal(config.untruncReferencePath, "");
});

function storedZipNames(buffer) {
  const names = [];
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    names.push(buffer.subarray(offset + 30, offset + 30 + nameLength).toString("utf8"));
    const compressedSize = buffer.readUInt32LE(offset + 18);
    offset += 30 + nameLength + extraLength + compressedSize;
  }
  return names;
}

test("video compressor creates a playable smaller MP4 copy", async (t) => {
  const ffmpeg = await firstAvailable(["ffmpeg"]);
  const ffprobe = await firstAvailable(["ffprobe"]);
  if (!ffmpeg || !ffprobe) {
    t.skip("FFmpeg and ffprobe are required for the video compressor test.");
    return;
  }
  const sourcePath = path.join(testRoot, "compressor-source.mp4");
  await command(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000", "-t", "2", "-shortest", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", sourcePath]);
  const sourceHash = await sha256(sourcePath);
  const intake = await createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "video-compressor", compressionProfile: "small", retention: "keep", filename: "smaller-copy.mp4" }, files: [{ field: "source", name: "compressor-source.mp4", mime: "video/mp4", path: sourcePath, size: (await fs.stat(sourcePath)).size }] });
  const job = db.getJob(intake.ids[0]);
  await worker.processJob(job);
  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const probe = await runCommand(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "default=nw=1", result.path]);
  assert.equal(completed.status, "completed", completed.error);
  assert.equal(result.filename, "smaller-copy.mp4");
  assert.ok(result.durationMs > 0, "video duration should be detected for progress reporting");
  assert.match(probe.stdout, /codec_type=video/);
  assert.match(probe.stdout, /codec_type=audio/);
  assert.equal(await sha256(sourcePath), sourceHash);
});

test("audio extractor creates the selected audio format and rejects silent videos", async (t) => {
  const ffmpeg = await firstAvailable(["ffmpeg"]);
  const ffprobe = await firstAvailable(["ffprobe"]);
  if (!ffmpeg || !ffprobe) {
    t.skip("FFmpeg and ffprobe are required for the audio extractor test.");
    return;
  }
  const sourcePath = path.join(testRoot, "audio-source.mp4");
  await command(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "1", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", sourcePath]);
  const intake = await createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "audio-extractor", audioFormat: "flac", audioBitrate: "192k", retention: "keep" }, files: [{ field: "source", name: "audio-source.mp4", mime: "video/mp4", path: sourcePath, size: (await fs.stat(sourcePath)).size }] });
  const job = db.getJob(intake.ids[0]);
  await worker.processJob(job);
  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const streams = await runCommand(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "default=nw=1", result.path]);
  assert.equal(completed.status, "completed", completed.error);
  assert.equal(result.format, "flac");
  assert.match(streams.stdout, /codec_type=audio/);
  assert.match(streams.stdout, /codec_name=flac/);
});

test("audio extractor accepts supported media URLs and rejects unsafe sources", async () => {
  const id = crypto.randomUUID();
  await assert.rejects(
    () => createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "audio-extractor", sourceUrl: "https://www.youtube.com/watch?v=video-example" }, files: [] }),
    (error) => error?.code === "admin_required_for_media_url" && error?.statusCode === 403,
  );
  const intake = await createJobFromMultipart({
    id,
    jobDir: testRoot,
    fields: { tool: "audio-extractor", sourceUrl: "https://www.youtube.com/watch?v=video-example", audioFormat: "mp3", audioBitrate: "192k" },
    files: [],
    allowRemoteMediaUrl: true,
  });
  const job = db.getJob(intake.ids[0]);
  const options = JSON.parse(job.options_json);
  assert.equal(options.sourceUrl, "https://www.youtube.com/watch?v=video-example");
  assert.equal(job.source_name, "remote-media");
  assert.equal(job.source_path, path.join(testRoot, "url-source"));
  assert.equal(validateMediaSourceUrl("https://youtu.be/video-example"), "https://www.youtube.com/watch?v=video-example");
  assert.equal(
    validateMediaSourceUrl("https://www.youtube.com/watch?v=video-example&list=RDvideo-example&start_radio=1"),
    "https://www.youtube.com/watch?v=video-example",
  );
  assert.equal(validateMediaSourceUrl("https://media.example.com/video.mp4"), "https://media.example.com/video.mp4");
  await assert.rejects(
    () => createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "audio-extractor", sourceUrl: "http://127.0.0.1:4789/media" }, files: [], allowRemoteMediaUrl: true }),
    /Local and private-network media URLs are not supported/,
  );
  await assert.rejects(
    () => createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "audio-extractor", sourceUrl: "http://[::1]/media" }, files: [], allowRemoteMediaUrl: true }),
    /Local and private-network media URLs are not supported/,
  );
  await assert.rejects(
    () => createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "audio-extractor", sourceUrl: "ftp://media.example.com/video.mp4" }, files: [], allowRemoteMediaUrl: true }),
    /Only public HTTP\(S\) media URLs are supported/,
  );
  await assert.rejects(
    () => createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "audio-extractor", sourceUrl: "https://www.youtube.com/playlist?list=example" }, files: [], allowRemoteMediaUrl: true }),
    /one public media item URL/,
  );
  db.deleteJob(job.id);
});

test("PDF to images creates one numbered image per page in a ZIP archive", async () => {
  const sourcePath = path.join(testRoot, "pages-source.pdf");
  await createPdf(sourcePath, "render", [[300, 200], [200, 300], [240, 240]]);
  const intake = await createJobFromMultipart({ id: crypto.randomUUID(), jobDir: testRoot, fields: { tool: "pdf-to-images", pdfFormat: "png", pdfScale: "1", pdfQuality: "90", retention: "keep" }, files: [{ field: "source", name: "pages-source.pdf", mime: "application/pdf", path: sourcePath, size: (await fs.stat(sourcePath)).size }] });
  const job = db.getJob(intake.ids[0]);
  await worker.processJob(job);
  const completed = db.getJob(job.id);
  const result = JSON.parse(completed.result_json);
  const archive = await fs.readFile(result.path);
  assert.equal(completed.status, "completed", completed.error);
  assert.equal(result.pageCount, 3);
  assert.deepEqual(storedZipNames(archive), ["page-001.png", "page-002.png", "page-003.png"]);
  const direct = await renderPdfToImageArchive(await fs.readFile(sourcePath), { format: "jpg", scale: 1 });
  assert.equal(direct.pageCount, 3);
  assert.deepEqual(storedZipNames(direct.bytes), ["page-001.jpg", "page-002.jpg", "page-003.jpg"]);
});
