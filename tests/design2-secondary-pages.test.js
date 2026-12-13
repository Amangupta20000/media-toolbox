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
    ".design2-page > :where(.tool-seo-content, .tool-faq-content)",
    ".design2-analytics-consent",
    ".design2-free-access-modal",
    "@media (max-width: 700px)",
    "prefers-reduced-motion",
  ]) assert.match(design2, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  assert.match(analytics, /Design2OverlayStyles/);
  assert.match(analytics, /design2-analytics-consent/);
  assert.match(design2, /radial-gradient\(ellipse at 50% 42%, rgba\(216, 180, 111, 0\.2\)/);
  assert.match(design2, /\.design2-analytics-consent \.secondary-button \{[\s\S]*?background: rgba\(16, 21, 19, 0\.72\)/);
  assert.match(design2, /\.design2-analytics-consent \.analytics-consent-icon \{[\s\S]*?color: #9ed6bd/);
  assert.doesNotMatch(design2, /\.design2-analytics-consent \{[\s\S]*?background: linear-gradient\(135deg, #f4f1e7/);
  assert.match(offers, /Design2OverlayStyles/);
  assert.match(offers, /design2-free-access-modal/);
  assert.doesNotMatch(processingGuide, /#6aa9ee|#55c8c0/);
  assert.doesNotMatch(await read("components/agent-setup-guide.jsx"), /#39b9ba|#8fe0d8|#55bfc0/);
  assert.doesNotMatch(await read("components/mock-api-page.jsx"), /#38d4cf|#81e6c4/);

  assert.equal(metadataForPathname("/sign-pdf-online").noIndex, true);
  assert.equal(metadataForPathname("/sign-pdf-online").noFollow, true);
});

test("public pages remap legacy blue UI tokens to the Design 2 palette", async () => {
  const styles = await read("styles/globals.css");

  for (const token of [
    ".app-shell.design2-public-shell {",
    "--navy: #f4f0e7 !important",
    "--teal-dark: #d3b071 !important",
    ".app-shell.design2-public-shell:not(.home-page-shell):not(.pdf-editor-page-shell)",
    ".app-shell.design2-public-shell .mock-api-page",
    ".mock-api-tabs button.active",
    ".app-footer-logo",
  ]) assert.match(styles, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("local-agent-specific cards use the shared Design 2 palette", async () => {
  const styles = await read("styles/globals.css");
  const localAgent = await read("components/local-agent-setup.jsx");

  assert.match(localAgent, /Design2Page className="design2-local-agent"/);
  for (const token of [
    ".app-shell.design2-public-shell .design2-local-agent .agent-status-card",
    ".app-shell.design2-public-shell .design2-local-agent :is(\n  .agent-status-card",
    ".agent-session-row",
    ".app-shell.design2-public-shell .design2-local-agent .agent-https-note",
    ".app-shell.design2-public-shell .design2-local-agent .agent-macos-note",
  ]) assert.ok(styles.includes(token), `missing ${token}`);

  assert.match(styles, /\.app-shell\.design2-public-shell \.design2-local-agent[\s\S]*?background:[\s\S]*?rgba\(211, 176, 113/);
  assert.match(styles, /\.app-shell\.design2-public-shell \.design2-local-agent \.agent-status-card\.connected[\s\S]*?border-color: #9ed6bd/);
  assert.doesNotMatch(styles, /\.app-shell\.design2-public-shell \.design2-local-agent \.agent-status-card\.connected[\s\S]*?background: #f2fbfa/);
});

test("secondary-page copy keeps readable contrast in the final Design 2 cascade", async () => {
  const styles = await read("styles/globals.css");

  assert.match(styles, /Final cascade guard for public-page contrast/);
  assert.match(
    styles,
    /Final cascade guard for public-page contrast[\s\S]*?\.app-shell\.design2-public-shell:not\(\.home-page-shell\):not\(\.pdf-editor-page-shell\) \.app-footer[\s\S]*?\.app-footer-brand p[\s\S]*?color: #596056 !important/,
  );
  assert.match(
    styles,
    /Final cascade guard for public-page contrast[\s\S]*?\.design2-local-agent :is\([\s\S]*?\.agent-status-copy small[\s\S]*?color: #d0cbbf !important/,
  );
  assert.match(
    styles,
    /Final cascade guard for public-page contrast[\s\S]*?\.design2-agent-guide :is\([\s\S]*?\.agent-guide-help p[\s\S]*?color: #d0cbbf !important/,
  );
});

test("helpful guides use the page canvas instead of a second outer background", async () => {
  const styles = await read("styles/globals.css");

  assert.match(
    styles,
    /\.app-shell\.design2-public-shell:not\(\.home-page-shell\):not\(\.pdf-editor-page-shell\) \.design2-guide-content \{[\s\S]*?background: transparent !important[\s\S]*?border-color: transparent !important[\s\S]*?box-shadow: none !important/,
  );
  assert.match(
    styles,
    /\.app-shell\.design2-public-shell:not\(\.home-page-shell\):not\(\.pdf-editor-page-shell\) \.design2-guide-content::before[\s\S]*?display: none !important/,
  );
});

test("conditional public states also stay on the Design 2 palette", async () => {
  const styles = await read("styles/globals.css");

  for (const token of [
    "Final Design 2 audit: conditional and low-priority states",
    ".app-shell.design2-public-shell :is(\n  .conversion-progress-track span",
    ".app-shell.design2-public-shell :is(\n  .pdf-editor-shell.pdf-drop-active",
    ".app-shell.design2-public-shell :is(\n  .mock-api-tabs",
    ".app-shell.design2-public-shell .json-beautifier-actions button:hover",
    ".app-shell.design2-public-shell .mock-api-page :is(\n  .mock-api-section-heading .section-kicker",
    "background: #efff59 !important",
  ]) assert.ok(styles.includes(token), `missing ${token}`);
});
