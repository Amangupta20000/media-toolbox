import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import http from "node:http";
import test from "node:test";
import { validateVideoUrlSource } from "../lib/job-intake.js";
import { selectedVideoOptions, videoDownloadFormatSelector } from "../lib/video-url-options.js";
import { isPrivateNetworkAddress, isPrivateNetworkHostname, resolvePublicAddress, startPublicFetchProxy, validatePublicHttpUrl } from "../lib/video-url-security.js";
import { metadataForPathname, PUBLIC_ROUTES } from "../lib/site-metadata.js";
import { createAdminVideoUrlGrant, verifyAdminVideoUrlGrant } from "../pages/api/admin/session.js";
import videoUrlJobsHandler from "../pages/api/admin/video-url-jobs.js";
import { DENO_RELEASES, DENO_VERSION } from "../scripts/download-deno.mjs";
import { YT_DLP_VERSION } from "../scripts/download-yt-dlp.mjs";
import { videoDownloadProfile } from "../lib/video-download-profile.js";
import { separateTracksMergeContainers } from "../lib/video-source-merge.js";
import { videoSyncPlan } from "../lib/video-sync-plan.js";
import { videoFormatDimensions, videoFormatHasVideo } from "../lib/video-url-probe.js";

const require = createRequire(import.meta.url);
const { createVideoCaptureHost } = require("../agent/video-capture.cjs");

test("accepts one public video page, direct file, HLS, or DASH URL", () => {
  assert.equal(validateVideoUrlSource("https://youtu.be/abc123"), "https://www.youtube.com/watch?v=abc123");
  assert.equal(validateVideoUrlSource("https://www.youtube.com/shorts/abc123?feature=share"), "https://www.youtube.com/watch?v=abc123");
  assert.equal(validateVideoUrlSource("https://youtube.com/live/abc123"), "https://www.youtube.com/watch?v=abc123");
  assert.equal(validateVideoUrlSource("https://www.youtube.com/watch?v=abc123&list=collection"), "https://www.youtube.com/watch?v=abc123");
  assert.equal(validateVideoUrlSource("https://cdn.example.test/video.mp4?token=opaque#player"), "https://cdn.example.test/video.mp4?token=opaque");
  assert.equal(validateVideoUrlSource("https://cdn.example.test/live/master.m3u8?sig=opaque"), "https://cdn.example.test/live/master.m3u8?sig=opaque");
  assert.equal(validateVideoUrlSource("https://cdn.example.test/live/manifest.mpd"), "https://cdn.example.test/live/manifest.mpd");
});

test("preserves the selected resolution and audio language for job submission", () => {
  assert.deepEqual(selectedVideoOptions([
    { key: "height:1080", limit: 1080, axis: "height", label: "1080p" },
    { key: "height:240", limit: 240, axis: "height", label: "240p" },
  ], [{ key: "ta", value: "ta", label: "Tamil (ta)" }], "height:240", "ta"), {
    videoHeight: "240",
    videoAxis: "height",
    audioLanguage: "ta",
  });
  assert.deepEqual(selectedVideoOptions([{ key: "height:240", limit: 240, axis: "height" }], [], "", ""), {
    videoHeight: "",
    videoAxis: "",
    audioLanguage: "",
  });
});

test("requires an audio stream in every yt-dlp video selector", () => {
  assert.equal(videoDownloadFormatSelector(), "bestvideo*+bestaudio/best");
  assert.equal(videoDownloadFormatSelector({ selectedLanguage: "ta" }), "bestvideo*+bestaudio[language=ta]/bestvideo*+bestaudio/best");
  const selected = videoDownloadFormatSelector({ selectedAxis: "height", selectedHeight: 720, selectedLanguage: "ta" });
  assert.equal(selected, "bestvideo[height<=720][vcodec^=avc1]+bestaudio[language=ta]/bestvideo[height<=720][vcodec^=avc1]+bestaudio/bestvideo[height<=720]+bestaudio[language=ta]/bestvideo[height<=720]+bestaudio/best[height<=720]");
  assert.match(videoDownloadFormatSelector({ selectedAxis: "width", selectedHeight: 1080, selectedLanguage: "ta" }), /bestaudio\[language=ta\]/);
  assert.ok(videoDownloadFormatSelector({ selectedHeight: 720 }).split("/").every((branch) => branch.includes("+") || /^best\[/.test(branch)));
  assert.equal(videoDownloadFormatSelector({ fixedMediaSource: true }), "bestvideo*+bestaudio/best");
});

test("merges compatible separate tracks into MP4 before falling back to MKV", () => {
  assert.deepEqual(separateTracksMergeContainers({ streams: [{ codec_type: "video", codec_name: "h264" }] }, { streams: [{ codec_type: "audio", codec_name: "aac" }] }), ["mp4", "mkv"]);
  assert.deepEqual(separateTracksMergeContainers({ streams: [{ codec_type: "video", codec_name: "vp9" }] }, { streams: [{ codec_type: "audio", codec_name: "opus" }] }), ["mkv"]);
});

test("recognizes HLS and DASH video resolutions from alternate yt-dlp fields", () => {
  assert.deepEqual(videoFormatDimensions({ resolution: "1920x1080" }), { width: 1920, height: 1080 });
  assert.deepEqual(videoFormatDimensions({ quality_label: "720p" }), { width: 0, height: 720 });
  assert.deepEqual(videoFormatDimensions({ format_note: "DASH video 480p" }), { width: 0, height: 480 });
  assert.deepEqual(videoFormatDimensions({ format_id: "hls-360p" }), { width: 0, height: 360 });
  assert.equal(videoFormatHasVideo({ vcodec: "none", resolution: "audio only" }), false);
  assert.equal(videoFormatHasVideo({ vcodec: "unknown", quality_label: "1080p" }), true);
});

test("uses bounded parallel fragments for captured manifests and a conservative profile otherwise", () => {
  assert.deepEqual(videoDownloadProfile({ sourceUrl: "https://cdn.example.test/master.m3u8", captureMode: "browser-full" }), {
    segmented: true,
    concurrentFragments: 8,
    description: "detected HLS/DASH media segments",
  });
  assert.equal(videoDownloadProfile({ sourceUrl: "https://cdn.example.test/video.mp4", sourceKind: "Video file", captureMode: "browser-full" }).concurrentFragments, 4);
});

test("repairs a material audio/video duration mismatch instead of copy-remuxing it", () => {
  const plan = videoSyncPlan({
    formatName: "mov,mp4,m4a,3gp,3g2,mj2",
    videoCodec: "h264",
    audioCodec: "aac",
    videoStream: { duration: "8285.458333" },
    audioStream: { duration: "8275.392000" },
  });
  assert.equal(plan.mode, "audio-sync");
  assert.ok(plan.durationDeltaMs > 10000);
  assert.ok(Math.abs(plan.targetDurationMs - 8285458.333) < 0.01);
  assert.equal(videoSyncPlan({ formatName: "mov,mp4,m4a,3gp,3g2,mj2", videoCodec: "h264", audioCodec: "aac", videoStream: { duration: "120" }, audioStream: { duration: "120.1" } }).mode, "fast-remux");
});

test("rejects playlist-only YouTube URLs, unsafe schemes, private hosts, and custom ports", () => {
  assert.throws(() => validateVideoUrlSource("https://www.youtube.com/playlist?list=abc123"), /one video/i);
  assert.throws(() => validateVideoUrlSource("https://www.youtube.com/watch?list=abc123"), /one video/i);
  assert.throws(() => validatePublicHttpUrl("file:///etc/passwd"), /HTTP\(S\)/i);
  assert.throws(() => validatePublicHttpUrl("https://user:pass@example.test/video.mp4"), /HTTP\(S\)/i);
  assert.throws(() => validatePublicHttpUrl("http://127.0.0.1/video.mp4"), /private-network/i);
  assert.throws(() => validatePublicHttpUrl("http://192.168.1.2/video.mp4"), /private-network/i);
  assert.throws(() => validatePublicHttpUrl("http://[::ffff:7f00:1]/video.mp4"), /private-network/i);
  assert.throws(() => validatePublicHttpUrl("https://example.test:8443/video.mp4"), /standard ports/i);
});

test("detects private and non-global IPv4/IPv6 addresses", () => {
  for (const address of ["0.0.0.1", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.1.1", "172.20.0.1", "192.0.2.4", "192.88.99.1", "192.168.1.1", "198.18.0.1", "203.0.113.5", "224.0.0.1", "::", "::1", "::ffff:7f00:1", "fc00::1", "fe80::1", "2001:db8::1", "2002:7f00:1::1"]) {
    assert.equal(isPrivateNetworkAddress(address), true, address);
  }
  assert.equal(isPrivateNetworkAddress("8.8.8.8"), false);
  assert.equal(isPrivateNetworkAddress("2606:4700:4700::1111"), false);
  assert.equal(isPrivateNetworkHostname("video.example"), false);
  assert.equal(isPrivateNetworkHostname("host.local"), true);
});

test("rejects a DNS response containing any private address", async () => {
  const lookup = async () => [
    { address: "93.184.216.34", family: 4 },
    { address: "10.0.0.8", family: 4 },
  ];
  await assert.rejects(resolvePublicAddress("mixed.example", lookup), /private network/i);
  const publicAddress = await resolvePublicAddress("public.example", async () => [{ address: "93.184.216.34", family: 4 }]);
  assert.deepEqual(publicAddress, { address: "93.184.216.34", family: 4 });
});

test("the outbound fetch proxy blocks a host that resolves to loopback", async (context) => {
  const proxy = await startPublicFetchProxy({ lookup: async () => [{ address: "127.0.0.1", family: 4 }] });
  context.after(() => proxy.close());
  const target = new URL(proxy.url);
  const response = await new Promise((resolve, reject) => {
    const request = http.request({
      hostname: target.hostname,
      port: Number(target.port),
      method: "GET",
      path: "http://private.test/secret",
      headers: { host: "private.test" },
    }, resolve);
    request.on("error", reject);
    request.end();
  });
  assert.equal(response.statusCode, 403);
  response.resume();
});

test("video Admin grants are tool-scoped and short-lived", () => {
  const grant = createAdminVideoUrlGrant({ challenge: "challenge-id", origin: "https://native-media-agent.vercel.app" });
  assert.deepEqual(verifyAdminVideoUrlGrant(grant), {
    challenge: "challenge-id",
    origin: "https://native-media-agent.vercel.app",
    expiresAt: verifyAdminVideoUrlGrant(grant).expiresAt,
  });
  assert.equal(verifyAdminVideoUrlGrant("invalid"), null);
});

test("legacy server video URL job creation route is disabled", async () => {
  const response = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.payload = value; return this; },
  };
  await videoUrlJobsHandler({ method: "POST", headers: {}, body: { sourceUrl: "https://example.test/video.mp4" } }, response);
  assert.equal(response.statusCode, 404);
  assert.equal(response.headers["X-Robots-Tag"], "noindex, nofollow");
  assert.equal(response.headers["Cache-Control"], "private, no-store");
});

test("the admin tool route stays private and is exposed in Tools only for verified Admin sessions", async () => {
  const route = await fs.readFile(new URL("../pages/admin/video-url-to-mp4.jsx", import.meta.url), "utf8");
  const probeRoute = await fs.readFile(new URL("../pages/api/admin/video-url-probe.js", import.meta.url), "utf8");
  const tool = await fs.readFile(new URL("../components/admin-video-url-to-mp4.jsx", import.meta.url), "utf8");
  const worker = await fs.readFile(new URL("../worker/index.js", import.meta.url), "utf8");
  const shell = await fs.readFile(new URL("../components/app-shell.jsx", import.meta.url), "utf8");
  const processingClient = await fs.readFile(new URL("../components/processing-client.js", import.meta.url), "utf8");
  const electronMain = await fs.readFile(new URL("../agent/electron-main.cjs", import.meta.url), "utf8");
  const probeSource = await fs.readFile(new URL("../lib/video-url-probe.js", import.meta.url), "utf8");
  const videoOptions = await fs.readFile(new URL("../lib/video-url-options.js", import.meta.url), "utf8");
  const sourceMerge = await fs.readFile(new URL("../lib/video-source-merge.js", import.meta.url), "utf8");
  const agentServer = await fs.readFile(new URL("../agent/server.js", import.meta.url), "utf8");
  const jobIntake = await fs.readFile(new URL("../lib/job-intake.js", import.meta.url), "utf8");
  const dashboard = await fs.readFile(new URL("../agent/dashboard.html", import.meta.url), "utf8");
  const dashboardRenderer = await fs.readFile(new URL("../agent/dashboard-renderer.js", import.meta.url), "utf8");
  const robots = await fs.readFile(new URL("../pages/robots.txt.js", import.meta.url), "utf8");
  assert.equal(metadataForPathname("/admin/video-url-to-mp4").noIndex, true);
  assert.equal(metadataForPathname("/admin/video-url-to-mp4").noFollow, true);
  assert.equal(PUBLIC_ROUTES.some((item) => item.path === "/admin/video-url-to-mp4"), false);
  assert.match(route, /X-Robots-Tag/);
  assert.doesNotMatch(probeRoute, /probeVideoUrl/);
  assert.match(probeRoute, /return response\.status\(404\)/);
  assert.doesNotMatch(tool, /createAdminVideoUrlJob|probeAdminVideoUrl|data-processing-mode-option="server"/);
  assert.match(tool, /<ToolHistory tool=\{TOOL_ID\} includeServer=\{false\}/);
  assert.match(jobIntake, /deleteAfterCurrentDownload: true/);
  assert.match(agentServer, /job\.tool === "video-url-to-mp4" \|\| options\.retention === "keep"/);
  assert.match(agentServer, /options\.deleteAfterCurrentDownload === true && !historyOnlySession/);
  assert.match(route, /if \(!websiteAdmin && !localAgentAdmin\) res\.statusCode = 404/);
  assert.match(tool, /function VideoJobLog\(\{ logs = \[\] \}\)/);
  assert.match(tool, /<VideoJobLog logs=\{job\.logs \|\| \[\]\} \/>/);
  assert.match(tool, /import \{ Toast \} from "\.\/toast\.jsx"/);
  assert.match(tool, /pdf-save-toast-success/);
  assert.match(tool, /pdf-save-toast-error/);
  assert.match(tool, /<span>Converted size<\/span>/);
  assert.match(tool, /Downloaded before conversion/);
  assert.match(tool, /Overall job progress/);
  assert.match(tool, /Conversion progress/);
  assert.match(tool, /Pause download/);
  assert.match(tool, /Continue download/);
  assert.match(tool, /Check formats \(optional\)/);
  assert.match(tool, /media-toolbox:select-video-processing-mode/);
  assert.match(tool, /data-processing-mode-option="local"/);
  assert.match(tool, /Audio language/);
  assert.match(tool, /This page uses an embedded player/);
  assert.match(tool, /admin-video-capture-fallback/);
  assert.match(tool, /await openCaptureWindow\(normalizedSourceUrl\);/);
  assert.match(tool, /Continue/);
  assert.match(tool, /probeLocalCapturedVideo/);
  assert.doesNotMatch(tool, /capture-video-url/);
  assert.doesNotMatch(tool, /capture-window/);
  assert.doesNotMatch(tool, /capture-media-source/);
  assert.match(tool, /resolutionProbeReady/);
  assert.match(tool, /captureMatchesSource/);
  assert.match(tool, /respects source access controls/);
  assert.match(tool, /setInterval\(refresh, 2500\)/);
  assert.match(worker, /Converted size:/);
  assert.match(worker, /Downloaded video size before conversion:/);
  assert.match(worker, /audioLanguage/);
  assert.match(worker, /phaseProgress/);
  assert.match(worker, /progressRange/);
  assert.match(worker, /overallDownloadProgress/);
  assert.match(worker, /--continue/);
  assert.match(worker, /fixedMediaSource/);
  assert.match(worker, /videoDownloadFormatSelector/);
  assert.match(worker, /prepareDownloadedVideoSource/);
  assert.match(worker, /video-source-with-audio\.\$\{container\}/);
  assert.match(worker, /avoid_negative_ts/);
  assert.match(worker, /mergeContainer/);
  assert.match(sourceMerge, /separateTracksMergeContainers/);
  assert.match(sourceMerge, /\["mp4", "mkv"\]/);
  assert.match(worker, /if \(!audioStream\)/);
  assert.match(worker, /if \(!outputAudioStream\)/);
  assert.match(videoOptions, /bestvideo\*\+bestaudio\/best/);
  assert.doesNotMatch(worker, /--abort-on-unavailable-fragments/);
  assert.match(worker, /pauseRequested/);
  assert.match(worker, /function humanReadableDuration\(value\)/);
  assert.match(worker, /time \$\{readableTime\}/);
  assert.match(shell, /import \{ getLocalAdminSession \} from "\.\/license-client\.js"/);
  assert.match(shell, /const showAdminVideoTool = websiteAdmin \|\| authorization\?\.mode === "admin"/);
  assert.match(shell, /const visibleWorkspaceToolGroups = showAdminVideoTool/);
  assert.match(shell, /toolGroups=\{visibleWorkspaceToolGroups\}/);
  assert.doesNotMatch(shell, /<a href="\/admin\/video-url-to-mp4" className=\{`tool-nav-item/);
  assert.match(shell, /window\.addEventListener\("media-toolbox-admin-auth", refreshWebsiteAdmin\)/);
  assert.ok(electronMain.lastIndexOf('agent = await import("./server.js")') < electronMain.indexOf('if (typeof agent.setVideoCaptureHost === "function")'), "Capture setup must run after the agent server module has loaded.");
  assert.match(electronMain, /const developmentInstance = BUILD_CONFIG\.mode === "dev"/);
  assert.match(probeSource, /estimatedSizeBytes/);
  assert.match(probeSource, /filesize_approx/);
  assert.match(probeSource, /retryableProbeFailure/);
  assert.match(processingClient, /probeLocalAgentJson|probeLocalVideoUrl/);
  assert.match(processingClient, /150000/);
  assert.match(dashboard, /page-flow-video-password-field/);
  assert.match(dashboard, /page-flow-video-password/);
  assert.match(dashboardRenderer, /updatePageFlowCredentials/);
  assert.match(dashboardRenderer, /pageFlowAdminPassword/);
  assert.match(dashboardRenderer, /Enter the Admin password before running the Video URL to MP4 access flow/);
  assert.match(robots, /Allow: \/admin\/video-url-to-mp4/);
});

test("Local Agent capture keeps credentials private and clears its temporary browser session", async () => {
  let beforeRequest;
  let beforeSendHeaders;
  let closedHandler;
  let proxyClosed = false;
  let storageCleared = false;
  const webContentsHandlers = new Map();
  const windowHandlers = new Map();
  const browserSession = {
    setProxy: async () => undefined,
    clearStorageData: async () => { storageCleared = true; },
    cookies: { get: async () => [{ domain: ".example.test", name: "session", value: "private-cookie", path: "/", secure: true, session: true }] },
    webRequest: {
      onBeforeRequest: (_filter, handler) => { beforeRequest = handler; },
      onBeforeSendHeaders: (_filter, handler) => { beforeSendHeaders = handler; },
    },
  };
  class BrowserWindow {
    constructor() {
      this.webContents = {
        setWindowOpenHandler: () => undefined,
        on: (name, handler) => webContentsHandlers.set(name, handler),
        getTitle: () => "Capture window",
        getURL: () => "https://page.example.test/watch",
        loadURL: async () => undefined,
      };
    }
    on(name, handler) { windowHandlers.set(name, handler); }
    isDestroyed() { return false; }
    loadURL() { return Promise.resolve(); }
    close() { closedHandler?.(); }
  }
  const host = createVideoCaptureHost({
    BrowserWindow,
    session: { fromPartition: () => browserSession },
    validatePublicUrl: async (value) => new URL(value),
    createPublicProxy: async () => ({ url: "http://127.0.0.1:12345", close: async () => { proxyClosed = true; } }),
  });
  const opened = await host.open("https://page.example.test/watch");
  closedHandler = windowHandlers.get("closed");
  const mediaUrl = "https://cdn.example.test/master.m3u8?signature=private-value";
  await new Promise((resolve) => beforeRequest({ url: mediaUrl, resourceType: "media" }, resolve));
  await new Promise((resolve) => beforeSendHeaders({
    url: mediaUrl,
    requestHeaders: {
      "User-Agent": "Capture test browser",
      Referer: "https://page.example.test/watch?session=private-page-value",
      Cookie: "session=private-cookie",
      Authorization: "Bearer private-token",
    },
  }, resolve));
  const listed = host.list();
  assert.equal(JSON.stringify(listed).includes("private-value"), false);
  const source = await host.source(opened.id, listed[0].media[0].id);
  assert.equal(source.url, mediaUrl);
  assert.equal(source.headers["User-Agent"], "Capture test browser");
  assert.equal(source.headers.Referer, "https://page.example.test/");
  assert.equal("Cookie" in source.headers, false);
  assert.equal("Authorization" in source.headers, false);
  assert.equal(source.cookies[0].value, "private-cookie");
  const segmentUrl = "https://cdn.example.test/segment-001.m4s?signature=private-segment-value";
  await new Promise((resolve) => beforeRequest({ url: segmentUrl, resourceType: "media" }, resolve));
  const withSegment = host.list()[0];
  const segment = withSegment.media.find((item) => item.kind === "Stream segment");
  assert.ok(segment);
  const promoted = await host.source(opened.id, segment.id, { preferManifest: true });
  assert.equal(promoted.url, mediaUrl);
  host.closeAll();
  assert.equal(proxyClosed, true);
  assert.equal(storageCleared, true);
});

test("uses a pinned downloader version for packaged video conversion", () => {
  assert.match(YT_DLP_VERSION, /^\d{4}\.\d{2}\.\d{2}$/);
  assert.equal(DENO_VERSION, "2.9.9");
  assert.deepEqual(Object.keys(DENO_RELEASES).sort(), ["darwin", "linux", "win32"]);
  for (const architectures of Object.values(DENO_RELEASES)) {
    assert.ok(architectures.x64.sha256.length === 64 && architectures.arm64.sha256.length === 64);
  }
});
