import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { toolSeoAdPlan } from "../lib/ad-placement.js";

const projectDirectory = path.resolve(new URL("..", import.meta.url).pathname);

async function read(relativePath) {
  return fs.readFile(path.join(projectDirectory, relativePath), "utf8");
}

function count(source, pattern) {
  return source.match(pattern)?.length || 0;
}

function sliceBetween(source, startMarker, endMarker = "") {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `Missing source marker: ${startMarker}`);
  const end = endMarker ? source.indexOf(endMarker, start + startMarker.length) : source.length;
  assert.notEqual(end, -1, `Missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

const pageAdStates = [
  { name: "home page", file: "pages/index.jsx", start: "export default function HomePage()", native: 0, responsive: 1 },
  { name: "guides hub", file: "components/approval-guide-page.jsx", start: "export function ApprovalGuidesHub()", native: 1, responsive: 0 },
  { name: "browser versus local-agent guide", file: "components/processing-mode-guide.jsx", start: "export function ProcessingModeGuide()", native: 1, responsive: 0 },
  { name: "setup guide", file: "components/agent-setup-guide.jsx", start: "export function AgentSetupGuide()", native: 0, responsive: 1 },
  { name: "mock API guide", file: "components/mock-api-page.jsx", native: 1, responsive: 0 },
  { name: "processing options", file: "components/processing-options.jsx", native: 1, responsive: 0 },
  { name: "local processing result", file: "components/local-processing-tool-page.jsx", native: 1, responsive: 0 },
  { name: "PDF editor result and guide", file: "components/pdf-editor.jsx", native: 1, responsive: 0 },
  { name: "PDF text editor result", file: "components/pdf-text-editor.jsx", native: 1, responsive: 0 },
  { name: "single-file result", file: "components/tool-page.jsx", start: "export function JobStatusCard(", end: "function ConversionProgress(", native: 1, responsive: 0 },
  { name: "batch result", file: "components/tool-page.jsx", start: "function BatchJobStatusCard(", end: "function BatchDownloadAction(", native: 1, responsive: 0 },
];

test("each ad widget keeps exactly one provider iframe inside its own labeled wrapper", async () => {
  const native = await read("components/adsterra-native-banner.jsx");
  const responsive = await read("components/adsterra-responsive-banner.jsx");
  const lifecycle = await read("components/ad-lifecycle.js");

  assert.equal(count(native, /<iframe\b/g), 1);
  assert.match(native, /const banner = <aside[\s\S]*className="adsterra-native-ad" data-ad-type="native" data-ad-state=\{status\}[\s\S]*<iframe[\s\S]*srcDoc=\{adDocument\}/);
  assert.match(native, /createPortal\(banner, mobileDock\)/);
  assert.match(native, /getElementById\("\$\{ADSTERRA_CONTAINER_ID\}"\)[\s\S]*getBoundingClientRect\(\)/);
  assert.match(native, /https:\/\/bauval\.org\/21\/52b2a9d313e02d8d8ea31a538b04248f/);
  assert.match(native, /useAdLifecycle\(mounted\)/);
  assert.match(native, /loading="eager"/);
  assert.match(native, /type:"native-ad-status",loaded:loaded/);
  assert.match(native, /name="referrer" content="origin"/);
  assert.match(native, /referrerpolicy="origin"/);
  assert.match(native, /function hasCreative\(doc,depth\)/);
  assert.match(native, /hasCreative\(node\.contentDocument,0\)/);
  assert.match(native, /naturalWidth>2&&node\.naturalHeight>2/);
  assert.doesNotMatch(native, /dataset\.adLoadComplete/);
  assert.doesNotMatch(native, /if\(container&&container\.childElementCount\)/);
  assert.match(native, /markLoaded\(\)/);
  assert.match(native, /markEmpty\(\)/);
  assert.match(native, /if\(lastStatus===loaded\)return/);
  assert.match(native, /if\(lastStatus===null\)post\(false\)/);
  assert.match(native, /if\(lastStatus!==true&&poll\)clearInterval\(poll\)/);

  assert.equal(count(responsive, /<iframe\b/g), 1);
  assert.match(responsive, /return <aside[\s\S]*className="adsterra-standard-ad" data-ad-type="responsive" data-ad-state=\{status\}[\s\S]*<iframe[\s\S]*srcDoc=\{adDocument\}/);
  assert.match(responsive, /https:\/\/bauval\.org\/22\/4dded9c08ff44c0a1065bbfc746caf0c/);
  assert.match(responsive, /https:\/\/bauval\.org\/22\/294fa97b1cd4086e19b0d065698254cb/);
  assert.match(responsive, /https:\/\/bauval\.org\/22\/764e8a37d547c9836174b45a9aa6392c/);
  assert.match(responsive, /https:\/\/bauval\.org\/22\/02cdbbb30585ac335349d4b678e1a9ec/);
  assert.match(responsive, /responsive-ad-status/);
  assert.match(responsive, /name="referrer" content="origin"/);
  assert.match(responsive, /referrerpolicy="origin"/);
  assert.match(responsive, /function hasCreative\(doc,depth\)/);
  assert.match(responsive, /hasCreative\(node\.contentDocument,0\)/);
  assert.match(responsive, /naturalWidth>2&&node\.naturalHeight>2/);
  assert.doesNotMatch(responsive, /dataset\.adLoadComplete/);
  assert.match(responsive, /useAdLifecycle\(true\)/);
  assert.match(responsive, /if \(placementId && shouldRender\) markLoading\(\)/);
  assert.match(responsive, /loading="eager"/);
  assert.match(responsive, /if\(lastStatus===loaded\)return/);
  assert.match(responsive, /if\(lastStatus===null\)post\(false\)/);
  assert.match(responsive, /if\(lastStatus!==true&&poll\)clearInterval\(poll\)/);

  assert.match(lifecycle, /AD_REFRESH_INTERVAL_MS = 60_000/);
  assert.match(lifecycle, /AD_RENDER_TIMEOUT_MS = 15_000/);
  assert.match(lifecycle, /AD_LAZY_LOAD_VIEWPORTS = 3/);
  assert.match(lifecycle, /rootMargin: `\$\{Math\.max\(1, Math\.ceil\(viewportHeight\(\) \* AD_LAZY_LOAD_VIEWPORTS\)\)\}px 0px`/);
  assert.match(lifecycle, /try \{[\s\S]*new IntersectionObserver/);
  assert.match(lifecycle, /catch \{[\s\S]*observer = undefined/);
  assert.doesNotMatch(lifecycle, /document\.visibilityState !== "visible"/);
  assert.match(lifecycle, /const refreshIfInViewport = \(\) =>/);
  assert.match(lifecycle, /rect\.bottom >= 0 && rect\.top <= height/);
  assert.doesNotMatch(lifecycle, /dataset\.adState !== "empty"/);
});

test("an iframe load event alone does not count as a rendered ad", async () => {
  for (const file of ["components/adsterra-native-banner.jsx", "components/adsterra-responsive-banner.jsx"]) {
    const source = await read(file);
    assert.doesNotMatch(source, /adLoadComplete/);
    assert.match(source, /node\.addEventListener\("load",inspect,true\)/);
    assert.match(source, /naturalWidth>2&&node\.naturalHeight>2/);
    assert.match(source, /hasCreative\(node\.contentDocument,0\)/);
  }
});

test("each page state has no more than one widget of either ad type", async () => {
  for (const state of pageAdStates) {
    const source = await read(state.file);
    const pageState = sliceBetween(source, state.start || "", state.end);
    const nativeCount = count(pageState, /<AdsterraNativeBanner\s*\/>/g);
    const responsiveCount = count(pageState, /<AdsterraResponsiveBanner\s*\/>/g);

    assert.equal(nativeCount, state.native, `${state.name} native ad placement count`);
    assert.equal(responsiveCount, state.responsive, `${state.name} responsive ad placement count`);
    assert.ok(nativeCount + responsiveCount <= 1, `${state.name} must render at most one ad widget total`);
    assert.ok(nativeCount <= 1, `${state.name} must not mount a second native ad widget`);
    assert.ok(responsiveCount <= 1, `${state.name} must not mount a second responsive ad widget`);
  }
});

test("guide pages render the primary and secondary ad slots and result pages switch to the result ad", async () => {
  const toolSeo = await read("components/tool-seo-content.jsx");
  assert.equal(count(toolSeo, /<AdsterraResponsiveBanner\s*\/>/g), 1, "the primary responsive slot is available to a guide");
  assert.equal(count(toolSeo, /<AdsterraResponsiveBanner variant="secondary"\s*\/>/g), 1, "the secondary responsive slot is available to a guide");
  assert.equal(count(toolSeo, /<AdsterraNativeBanner\s*\/>/g), 1, "one native slot is available to the Local agent guide");
  assert.match(toolSeo, /const adPlan = toolSeoAdPlan\(normalizedPath, \{ showResponsiveAd \}\)/);
  assert.match(toolSeo, /adPlan\.responsive && <AdsterraResponsiveBanner \/>/);
  assert.match(toolSeo, /adPlan\.native && key === nativeAdAfter && <AdsterraNativeBanner \/>/);
  assert.match(toolSeo, /const secondaryAdAfter = Math\.ceil\(guideWidgets\.length \/ 2\)/);
  assert.match(toolSeo, /adPlan\.secondary && index \+ 1 === secondaryAdAfter && <AdsterraResponsiveBanner variant="secondary" \/>/);

  const routeAdPlans = [
    ["/local-agent", {}, { native: true, responsive: false, secondary: false }],
    ["/image-converter", {}, { native: false, responsive: true, secondary: true }],
    ["/pdf-editor", { showResponsiveAd: false }, { native: false, responsive: false, secondary: false }],
  ];
  for (const [route, options, expected] of routeAdPlans) {
    const plan = toolSeoAdPlan(route, options);
    assert.deepEqual(plan, expected, `${route} ad plan`);
    assert.ok(Number(plan.native) + Number(plan.responsive) + Number(plan.secondary) <= 2, `${route} must select at most two guide ad slots`);
  }

  const toolPage = await read("components/tool-page.jsx");
  const pdfEditor = await read("components/pdf-editor.jsx");
  const pdfTextEditor = await read("components/pdf-text-editor.jsx");
  const svgTool = await read("components/svg-to-png-tool.jsx");
  const localTool = await read("components/local-processing-tool-page.jsx");
  for (const [name, source] of [["tool", toolPage], ["PDF editor", pdfEditor], ["PDF text editor", pdfTextEditor], ["SVG converter", svgTool], ["local tool", localTool]]) {
    assert.match(source, /showResponsiveAd=\{!Boolean\([\s\S]*?\)\}/, `${name} suppresses the guide slot while its result ad is active`);
  }
});

test("ad widgets collapse until a creative is rendered and expose a responsive mobile placement", async () => {
  const styles = await read("styles/globals.css");
  const shell = await read("components/app-shell.jsx");
  const lifecycle = await read("components/ad-lifecycle.js");

  assert.match(styles, /\.adsterra-native-ad \{[^}]*min-height: 340px/);
  assert.match(styles, /\.adsterra-standard-ad \{[^}]*min-height: 101px/);
  assert.match(styles, /\.adsterra-native-ad\[data-ad-state="idle"\], \.adsterra-standard-ad\[data-ad-state="idle"\] \{ height: 0; min-height: 0; margin-block: 0; padding: 0/);
  assert.doesNotMatch(styles, /data-ad-state="loading"[^}]*height: 0; min-height: 0; margin-block: 0/);
  assert.match(styles, /data-ad-state="empty"\]\s*\{[^}]*height: 0; min-height: 0; margin-block: 0/);
  assert.match(lifecycle, /if \(!rect\.width \|\| !height\) return;/);
  assert.match(styles, /@media \(max-width: 680px\)\s*\{\s*\.adsterra-standard-ad \{ min-height: 91px; \}/);
  assert.match(styles, /Design 2 final ad surface pass: keep the creative untouched[\s\S]*?\.adsterra-standard-ad,[\s\S]*?radial-gradient\(ellipse 90% 140% at 50% 50%, rgba\(211, 176, 113, \.18\)/);
  assert.match(styles, /Design 2 final ad surface pass:[\s\S]*?linear-gradient\(145deg, #0d1110 0%, #151713 50%, #101211 100%\)/);
  assert.match(styles, /Design 2 final ad surface pass:[\s\S]*?border-color: rgba\(211, 176, 113, \.42\) !important/);
  assert.match(styles, /Design 2 final ad surface pass:[\s\S]*?\.adsterra-standard-ad-label,[\s\S]*?color: #d3b071 !important/);
  assert.match(styles, /\.adsterra-standard-ad\[data-ad-state="idle"\],[\s\S]*?background: transparent !important;[\s\S]*?border-color: transparent !important/);
  assert.match(shell, /id="mobile-native-ad-dock"[\s\S]*<AppFooter \/>/);
  assert.match(styles, /\.mobile-native-ad-dock \{[^}]*display: none/);
  assert.match(styles, /\.mobile-native-ad-dock \{ display: block; width: 100%; padding: 0 14px; \}/);
  assert.ok(
    styles.indexOf(".mobile-native-ad-dock { display: none; }") < styles.indexOf(".mobile-native-ad-dock { display: block; width: 100%; padding: 0 14px; }"),
    "the base hidden rule must precede the mobile dock override so mobile ads can render",
  );
  assert.doesNotMatch(styles, /adsterra-gutter-ad|160x600/);
  assert.doesNotMatch(shell, /AdsterraGutterBanner|adsterra-gutter-ad/);
});

const AD_ROUTES = [
  "/",
  "/image-converter",
  "/svg-to-png",
  "/video-repair",
  "/video-compressor",
  "/audio-extractor",
  "/pdf-compressor",
  "/pdf-editor",
  "/pdf-text-editor",
  "/pdf-to-images",
  "/guides",
  "/browser-vs-local-agent",
  "/local-agent",
  "/how-to-setup-agent",
  "/mock-api",
];

const PAGE_ERROR_MARKERS = [
  /Application error/i,
  /Internal Server Error/i,
  /missing required error components/i,
  /Hydration failed/i,
];

async function fetchWithTimeout(url, headers) {
  return fetch(url, { headers, signal: AbortSignal.timeout(2500) });
}

const AD_TEST_VIEWPORTS = [
  {
    name: "desktop",
    headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36" },
  },
  {
    name: "mobile",
    headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36" },
  },
];

test("ad-bearing pages return successful desktop and mobile HTML without an error", async (t) => {
  const baseUrl = (process.env.ADS_TEST_BASE_URL || "http://localhost:3300").replace(/\/$/, "");
  try {
    await fetchWithTimeout(`${baseUrl}/`, AD_TEST_VIEWPORTS[0].headers);
  } catch {
    t.skip(`Live page smoke test skipped: ${baseUrl} is not running. Set ADS_TEST_BASE_URL to a running app URL.`);
    return;
  }

  for (const viewport of AD_TEST_VIEWPORTS) {
    for (const route of AD_ROUTES) {
      const response = await fetchWithTimeout(`${baseUrl}${route}`, viewport.headers);
      const html = await response.text();
      assert.equal(response.status, 200, `${viewport.name} ${route} should return HTTP 200`);
      for (const marker of PAGE_ERROR_MARKERS) assert.doesNotMatch(html, marker, `${viewport.name} ${route} should not contain ${marker}`);
      const serverRenderedSlots = html.match(/class="adsterra-(?:native|standard)-ad"/g) || [];
      assert.ok(serverRenderedSlots.length <= 2, `${viewport.name} ${route} must not render more than two ad widgets (found ${serverRenderedSlots.length})`);
    }
  }
});
