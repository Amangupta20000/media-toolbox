import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { PDFDocument, PDFName } from "pdf-lib";

const testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "media-toolbox-signing-test-"));
process.env.DATA_DIR = path.join(testRoot, "data");

const sharpModule = await import("sharp");
const sharp = sharpModule.default || sharpModule;
const db = await import("../lib/db.js");
const worker = await import("../worker/index.js");
const { createJobFromMultipart } = await import("../lib/job-intake.js");

after(async () => {
  await fs.rm(testRoot, { recursive: true, force: true });
});

async function signatureAsset(directory) {
  const file = path.join(directory, "signature.png");
  await sharp({ create: { width: 80, height: 24, channels: 4, background: { r: 20, g: 120, b: 200, alpha: 1 } } }).png().toFile(file);
  return file;
}

async function sourceImage(directory) {
  const file = path.join(directory, "source.png");
  await sharp({ create: { width: 240, height: 160, channels: 4, background: { r: 240, g: 240, b: 240, alpha: 1 } } }).png().toFile(file);
  return file;
}

function signatureManifest() {
  return [{ id: "signature-test1234", name: "Test signature", mime: "image/png", fileField: "signature-signature-test1234" }];
}

function placement() {
  return { id: "placement-test1234", signatureId: "signature-test1234", x: 0.1, y: 0.15, width: 0.35, height: 0.2, rotation: 0 };
}

async function createPdf(filename) {
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 240]);
  pdf.addPage([240, 320]);
  await fs.writeFile(filename, await pdf.save());
}

async function processIntake(input) {
  const result = await createJobFromMultipart(input);
  assert.equal(result.ids.length, 1);
  const job = db.getJob(result.ids[0]);
  await worker.processJob(job);
  return db.getJob(job.id);
}

test("Local signing worker flattens an image without changing the source", async () => {
  const inputDirectory = path.join(testRoot, "image-input");
  const jobDirectory = path.join(testRoot, "image-job");
  await fs.mkdir(inputDirectory, { recursive: true });
  const source = await sourceImage(inputDirectory);
  const signature = await signatureAsset(inputDirectory);
  const sourceHash = crypto.createHash("sha256").update(await fs.readFile(source)).digest("hex");
  const completed = await processIntake({
    id: crypto.randomUUID(),
    jobDir: jobDirectory,
    fields: {
      tool: "sign-images-pdfs",
      retention: "keep",
      project: JSON.stringify({ mode: "images", signatures: signatureManifest(), documents: [{ sourceIndex: 0, placements: [placement()] }] }),
    },
    files: [
      { field: "source", name: "source.png", mime: "image/png", path: source, size: (await fs.stat(source)).size },
      { field: "signature-signature-test1234", name: "signature.png", mime: "image/png", path: signature, size: (await fs.stat(signature)).size },
    ],
  });
  const result = JSON.parse(completed.result_json);
  assert.equal(completed.status, "completed");
  assert.equal(result.filename, "source_signed.png");
  assert.equal(await fs.stat(result.path).then((stat) => stat.isFile()), true);
  assert.notEqual(result.bytes, result.inputBytes);
  assert.equal(crypto.createHash("sha256").update(await fs.readFile(source)).digest("hex"), sourceHash);
  db.deleteJob(completed.id);
});

test("Local signing worker preserves every PDF page and signs only planned pages", async () => {
  const inputDirectory = path.join(testRoot, "pdf-input");
  const jobDirectory = path.join(testRoot, "pdf-job");
  await fs.mkdir(inputDirectory, { recursive: true });
  const source = path.join(inputDirectory, "source.pdf");
  await createPdf(source);
  const signature = await signatureAsset(inputDirectory);
  const sourceHash = crypto.createHash("sha256").update(await fs.readFile(source)).digest("hex");
  const completed = await processIntake({
    id: crypto.randomUUID(),
    jobDir: jobDirectory,
    fields: {
      tool: "sign-images-pdfs",
      retention: "keep",
      project: JSON.stringify({
        mode: "pdf",
        signatures: signatureManifest(),
        pages: [
          { pageIndex: 0, width: 320, height: 240, placements: [placement()] },
          { pageIndex: 1, width: 240, height: 320, placements: [] },
        ],
      }),
    },
    files: [
      { field: "pdf", name: "source.pdf", mime: "application/pdf", path: source, size: (await fs.stat(source)).size },
      { field: "signature-signature-test1234", name: "signature.png", mime: "image/png", path: signature, size: (await fs.stat(signature)).size },
    ],
  });
  const result = JSON.parse(completed.result_json);
  const signedPdf = await PDFDocument.load(await fs.readFile(result.path));
  assert.equal(completed.status, "completed");
  assert.equal(result.filename, "source_signed.pdf");
  assert.equal(result.pageCount, 2);
  assert.equal(signedPdf.getPageCount(), 2);
  assert.ok(signedPdf.getPage(0).node.get(PDFName.of("Resources")));
  assert.equal(crypto.createHash("sha256").update(await fs.readFile(source)).digest("hex"), sourceHash);
  db.deleteJob(completed.id);
});
