import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { browserSupportsTool } from "../components/browser-processing.js";
import { pastedImageExtension, pastedImageName } from "../lib/image-paste.js";
import { metadataForPathname, routePolicyForPathname } from "../lib/site-metadata.js";
import { dataUrlBytes, normalizeSignatureAsset, normalizeSignaturePlacement, SIGNATURE_TOOL } from "../lib/signing.js";

const root = new URL("../", import.meta.url);
const read = (file) => fs.readFile(new URL(file, root), "utf8");

test("visible signing has browser support and a deferred beta route", () => {
  assert.equal(SIGNATURE_TOOL, "sign-images-pdfs");
  assert.equal(browserSupportsTool(SIGNATURE_TOOL), true);
  assert.equal(metadataForPathname("/sign-pdf-online").noIndex, true);
  assert.equal(metadataForPathname("/sign-pdf-online").noFollow, true);
  assert.equal(routePolicyForPathname("/sign-pdf-online").indexable, false);
  assert.equal(routePolicyForPathname("/sign-pdf-online").loadAdsense, false);
});
test("signature assets and placements are normalized safely", () => {
  const asset = normalizeSignatureAsset({ id: "signature-a", name: "  My / signature  ", mime: "image/jpeg", dataUrl: "data:image/jpeg;base64,abc", width: 100, height: 25, source: "upload" });
  assert.equal(asset.name, "My _ signature");
  assert.equal(asset.mime, "image/jpeg");
  assert.equal(asset.source, "upload");
  assert.equal(dataUrlBytes(asset.dataUrl), 2);
  const placement = normalizeSignaturePlacement({ signatureId: asset.id, x: 4, y: -1, width: 0, height: 2, rotation: -15 });
  assert.equal(placement.x, 1);
  assert.equal(placement.y, 0);
  assert.equal(placement.width, 0.02);
  assert.equal(placement.height, 1);
  assert.equal(placement.rotation, 345);
});

test("hover paste names clipboard images without changing their type", () => {
  assert.equal(pastedImageExtension("image/jpeg"), "jpg");
  assert.equal(pastedImageExtension("image/webp"), "webp");
  assert.equal(pastedImageExtension("image/png"), "png");
  assert.equal(pastedImageName("image/jpeg", 123), "pasted-image-123.jpg");
});

test("signing UI and Local-agent contracts expose the beta workflow", async () => {
  const page = await read("components/sign-pdf-online.jsx");
  const comingSoon = await read("pages/coming-soon.jsx");
  const intake = await read("lib/job-intake.js");
  const worker = await read("worker/index.js");
  const agent = await read("agent/server.js");
  const client = await read("components/processing-client.js");
  const history = await read("components/tool-history.jsx");
  assert.match(comingSoon, /\["Sign images & PDFs"[^\n]+"Beta"[^\n]+"\/sign-pdf-online"\]/);
  assert.match(page, /Draw/);
  assert.match(page, /Type/);
  assert.match(page, /Upload/);
  assert.match(page, /renameSignature/);
  assert.match(page, /Rename/);
  assert.match(page, /one or more images|multiple images/i);
  assert.match(page, /Select pages and place your marks/);
  assert.match(page, /signedImageBlob/);
  assert.match(page, /signedPdfBlob/);
  assert.match(page, /StageZoomControls/);
  assert.match(page, /previewZoomIndex/);
  assert.match(page, /2\.5, 3/);
  assert.match(page, /Zoom out/);
  assert.match(page, /Zoom in/);
  assert.match(page, /sign-stage-center-anchor/);
  assert.match(page, /scrollIntoView\(\{ block: "nearest", inline: "center" \}\)/);
  assert.match(page, /useSignPreviewSurface/);
  assert.match(page, /calculatePreviewPageLayout/);
  assert.match(page, /data-preview-zoomed/);
  assert.match(page, /width: `\$\{surfaceSize\.width\}px`/);
  assert.match(await read("styles/globals.css"), /\.sign-stage-scroll \{ width: 100%; max-width: 100%;/);
  assert.match(page, /ProcessingMode/);
  assert.match(page, /submitProcessing/);
  assert.match(page, /Server mode/);
  assert.match(page, /useState\("pdf"\)/);
  assert.doesNotMatch(page, /sign-agent-panel/);
  assert.match(page, /pasteImage/);
  assert.match(await read("components/file-dropzone.jsx"), /paste-ready/);
  assert.match(await read("components/file-dropzone.jsx"), /window\.addEventListener\("paste"/);
  assert.match(intake, /SIGNATURE_TOOL/);
  assert.match(intake, /createSigningJob/);
  assert.match(worker, /processSigning/);
  assert.match(worker, /processSigningImage/);
  assert.match(worker, /processSigningPdf/);
  assert.match(agent, /v1\/signatures/);
  assert.match(client, /getLocalSignatures/);
  assert.match(client, /saveLocalSignature/);
  assert.match(client, /deleteLocalSignature/);
  assert.match(history, /"sign-images-pdfs": "Signed images and PDFs"/);
});
