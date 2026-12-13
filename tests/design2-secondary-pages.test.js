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
  assert.match(await read("components/agent-setup-guide.jsx"), /#(?:9ed6bd|d8b46f)/);
  assert.match(await read("components/mock-api-page.jsx"), /#(?:9ed6bd|d8b46f)/);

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

test("browser and local-agent guide contains no legacy blue palette tokens", async () => {
  const styles = await read("styles/globals.css");
  const guide = await read("components/processing-mode-guide.jsx");
  const legacyPalette = /#(?:102230|102a43|102c3d|122536|132b3a|173b53|1b4e54|2f4859|315267|4f7c98|6ea8c7|718695|7aa7c3|86c5d5|8ce9d1|8fe0d8|9aafbd|9bf2d9|9ed5c1|a5b6c4|afc4ce|c9e5ef|d8eeee|dcebf2|e5f3fa|55bfc0|168b8e)\b/i;

  assert.match(await read("pages/browser-vs-local-agent.jsx"), /ProcessingModeGuide/);
  assert.match(guide, /Design2Page className="design2-mode-guide"/);
  assert.match(styles, /\.app-shell\.design2-public-shell \.mode-guide-page \{/);
  assert.match(styles, /--mode-guide-gold: #d8b46f/);
  assert.match(styles, /--mode-guide-lime: #efff4f/);
  assert.doesNotMatch(styles, legacyPalette);
  assert.doesNotMatch(guide, legacyPalette);
});

test("production stylesheets contain no legacy blue palette tokens", async () => {
  const legacyPalette = /#(?:102230|102a43|102c3d|122536|132b3a|173b53|1b4e54|2f4859|315267|4f7c98|6ea8c7|718695|7aa7c3|86c5d5|8ce9d1|8fe0d8|9aafbd|9bf2d9|9ed5c1|a5b6c4|afc4ce|c9e5ef|d8eeee|dcebf2|e5f3fa|55bfc0|168b8e)\b/i;
  const stylesheets = [
    "styles/globals.css",
    "agent/dashboard.css",
    "agent/dashboard-legal.css",
    "agent/dashboard-updates.css",
  ];

  for (const file of stylesheets) assert.doesNotMatch(await read(file), legacyPalette, file);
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
    /\.app-shell\.design2-public-shell \.design2-guide-content \{[\s\S]*?background: transparent !important[\s\S]*?border-color: transparent !important[\s\S]*?box-shadow: none !important/,
  );
  assert.match(
    styles,
    /\.app-shell\.design2-public-shell \.design2-guide-content::before[\s\S]*?display: none !important/,
  );
});

test("About and Guides heroes align with the page content grid", async () => {
  const styles = await read("components/design2-page.jsx");

  assert.match(
    styles,
    /\.design2-page :where\(\.about-hero, \.approval-guide-hero\) \{[\s\S]*?max-width: none;[\s\S]*?margin-inline: 0;/,
  );
});

test("Contact CTA uses the shared Design 2 primary action palette", async () => {
  const styles = await read("components/design2-page.jsx");
  const contactPage = await read("pages/contact.jsx");

  assert.match(contactPage, /className="contact-email-link"/);
  assert.ok(
    styles.includes(
      ".design2-page :where(.primary-button, .secondary-button, .contact-email-link, button:not(.json-beautifier-fold-placeholder))",
    ),
  );
  assert.match(
    styles,
    /\.design2-page :where\(\.primary-button, \.contact-email-link\) \{[\s\S]*?background: var\(--design2-lime\) !important;[\s\S]*?color: #25291f !important;/,
  );
  assert.match(
    styles,
    /\.design2-page :where\(\.primary-button, \.contact-email-link\):hover \{[\s\S]*?background: #fffda0 !important;[\s\S]*?color: #171b16 !important;/,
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

test("public controls cannot fall back to the legacy blue palette", async () => {
  const styles = await read("styles/globals.css");

  for (const token of [
    "Last-mile Design 2 guard for controls",
    "body .app-shell.design2-public-shell :where(\n  button:not(.json-beautifier-fold-placeholder)",
    ".contact-email-link",
    ".home-panel-link",
    ".mode-guide-text-link",
    ".agent-guide-mode-link",
    ".history-delete-button",
    ".mock-sidebar-endpoint-delete",
    "background: #efff59 !important",
    "color: #d8b46f !important",
  ]) assert.ok(styles.includes(token), `missing ${token}`);
});
