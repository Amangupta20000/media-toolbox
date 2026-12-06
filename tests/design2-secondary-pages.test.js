import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { metadataForPathname } from "../lib/site-metadata.js";

const projectDirectory = path.resolve(new URL("..", import.meta.url).pathname);

async function read(relativePath) {
  return fs.readFile(path.join(projectDirectory, relativePath), "utf8");
}

test("secondary and support page families opt into the scoped Design 2 surface", async () => {
  const files = [
    "components/mock-api-page.jsx",
    "components/processing-mode-guide.jsx",
    "components/approval-guide-page.jsx",
    "components/agent-setup-guide.jsx",
    "components/local-agent-setup.jsx",
    "components/sign-pdf-online.jsx",
    "pages/coming-soon.jsx",
    "pages/about.jsx",
    "pages/contact.jsx",
    "pages/privacy.jsx",
    "pages/terms.jsx",
    "pages/offers.jsx",
  ];

  for (const file of files) assert.match(await read(file), /Design2Page/);
});

test("Design 2 keeps the shared overlay treatment scoped and preserves route policy", async () => {
  const design2 = await read("components/design2-page.jsx");
  const analytics = await read("components/analytics.jsx");
  const offers = await read("components/free-access-modal.jsx");
  const processingGuide = await read("components/processing-mode-guide.jsx");

  for (const token of [
    "--design2-gold",
    "--design2-lime",
    ".design2-page",
    ".design2-analytics-consent",
    ".design2-free-access-modal",
    "@media (max-width: 700px)",
    "prefers-reduced-motion",
  ]) assert.match(design2, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  assert.match(analytics, /Design2OverlayStyles/);
  assert.match(analytics, /design2-analytics-consent/);
  assert.match(offers, /Design2OverlayStyles/);
  assert.match(offers, /design2-free-access-modal/);
  assert.doesNotMatch(processingGuide, /#6aa9ee|#55c8c0/);
  assert.doesNotMatch(await read("components/agent-setup-guide.jsx"), /#39b9ba|#8fe0d8|#55bfc0/);
  assert.doesNotMatch(await read("components/mock-api-page.jsx"), /#38d4cf|#81e6c4/);

  assert.equal(metadataForPathname("/sign-pdf-online").noIndex, true);
  assert.equal(metadataForPathname("/sign-pdf-online").noFollow, true);
});
