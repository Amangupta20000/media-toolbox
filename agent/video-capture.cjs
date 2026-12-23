const { randomUUID } = require("node:crypto");

function mediaKind(rawUrl, resourceType = "") {
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    if (/\.m3u8$/.test(pathname)) return "HLS manifest";
    if (/\.mpd$/.test(pathname)) return "DASH manifest";
    if (/\.(?:mp4|m4v|mov|webm|mkv)$/.test(pathname)) return "Video file";
    if (/\.(?:m4s|ts|m4a|aac|cmfv|cmfa)$/.test(pathname)) return "Stream segment";
  } catch { /* ignore malformed request URLs */ }
  return resourceType === "media" ? "Media stream" : "Media request";
}

function isMediaRequest(details) {
  if (details.resourceType === "media") return true;
  try {
    return /\.(?:mp4|m4v|mov|webm|mkv|m3u8|mpd|m4s|ts|m4a|aac|cmfv|cmfa)(?:$|\?)/i.test(details.url);
  } catch {
    return false;
  }
}

function contentTypeKind(contentType) {
  const value = String(contentType || "").toLowerCase();
  if (/mpegurl|vnd\.apple\.mpegurl/.test(value)) return "HLS manifest";
  if (/dash\+xml/.test(value)) return "DASH manifest";
  if (/^video\//.test(value)) return "Video file";
  if (/^audio\//.test(value)) return "Audio stream";
  return "Media stream";
}

function safeOrigin(value) {
  try {
    const parsed = new URL(String(value || ""));
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    return `${parsed.origin}/`;
  } catch {
    return "";
  }
}

function createVideoCaptureHost({ BrowserWindow, session, validatePublicUrl, createPublicProxy }) {
  const windows = new Map();
  const idleTimer = setInterval(() => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const entry of windows.values()) {
      if (entry.lastUsedAt < cutoff && !entry.window.isDestroyed()) entry.window.close();
    }
  }, 5 * 60 * 1000);
  idleTimer.unref?.();

  async function open(rawUrl) {
    if (windows.size >= 20) throw new Error("Close an unused capture window before opening another.");
    const parsed = await validatePublicUrl(rawUrl);
    const id = randomUUID();
    const partition = `video-capture-${id}`;
    const browserSession = session.fromPartition(partition);
    const proxy = await createPublicProxy();
    try {
      await browserSession.setProxy({ proxyRules: `http=${proxy.url};https=${proxy.url}`, proxyBypassRules: "<-loopback>" });
    } catch (error) {
      await proxy.close().catch(() => undefined);
      throw error;
    }
    const media = [];
    const byUrl = new Map();
    const entry = { id, origin: parsed.origin, initialUrl: parsed.toString(), media, window: null, lastUsedAt: Date.now(), partition, proxy, session: browserSession };
    let window;
    try {
      window = new BrowserWindow({
        width: 1120,
        height: 780,
        show: true,
        title: "NativeMedia Agent · Video capture",
        webPreferences: { partition, contextIsolation: true, sandbox: true, nodeIntegration: false },
      });
    } catch {
      await proxy.close().catch(() => undefined);
      await browserSession.clearStorageData().catch(() => undefined);
      throw new Error("The Local Agent capture window could not be created.");
    }
    entry.window = window;
    windows.set(id, entry);
    const rememberMedia = (details, forcedKind = "") => {
      if (!forcedKind && !isMediaRequest(details)) return;
      const existing = byUrl.get(details.url);
      if (existing) {
        existing.lastSeenAt = Date.now();
        existing.resourceType = details.resourceType || existing.resourceType;
        if (forcedKind) existing.kind = forcedKind;
        return;
      }
      if (media.length >= 300) return;
      const item = { id: randomUUID(), url: details.url, kind: forcedKind || mediaKind(details.url, details.resourceType), resourceType: details.resourceType || "other", firstSeenAt: Date.now(), lastSeenAt: Date.now() };
      media.push(item);
      byUrl.set(details.url, item);
    };
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, targetUrl) => {
      try {
        const destination = new URL(targetUrl);
        if (!["http:", "https:"].includes(destination.protocol)) event.preventDefault();
      } catch { event.preventDefault(); }
    });
    browserSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
      Promise.resolve(validatePublicUrl(details.url))
        .then(() => {
          rememberMedia(details);
          callback({});
        })
        .catch(() => callback({ cancel: true }));
    });
    if (typeof browserSession.webRequest.onHeadersReceived === "function") {
      browserSession.webRequest.onHeadersReceived({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
        const contentType = Object.entries(details.responseHeaders || {})
          .find(([name]) => name.toLowerCase() === "content-type")?.[1]?.[0] || "";
        if (/mpegurl|vnd\.apple\.mpegurl|dash\+xml|^(?:video|audio)\//i.test(String(contentType))) {
          rememberMedia(details, contentTypeKind(contentType));
        }
        callback({ responseHeaders: details.responseHeaders });
      });
    }
    browserSession.webRequest.onBeforeSendHeaders({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
      if (isMediaRequest(details)) {
        const item = byUrl.get(details.url);
        if (item) {
          const allowed = new Set(["user-agent", "accept", "accept-language"]);
          const headers = {};
          for (const [name, value] of Object.entries(details.requestHeaders || {})) {
            const lowerName = name.toLowerCase();
            const safeValue = String(value || "").replace(/[\r\n\u0000]/g, "").slice(0, 8192);
            if (allowed.has(lowerName) && safeValue) headers[name] = safeValue;
          }
          const referer = safeOrigin(details.requestHeaders?.Referer || details.requestHeaders?.referer);
          const origin = safeOrigin(details.requestHeaders?.Origin || details.requestHeaders?.origin);
          if (referer) headers.Referer = referer;
          if (origin) headers.Origin = origin;
          item.headers = headers;
        }
      }
      callback({ requestHeaders: details.requestHeaders });
    });
    window.on("focus", () => { entry.lastUsedAt = Date.now(); });
    window.webContents.on("did-navigate", () => { entry.lastUsedAt = Date.now(); });
    window.on("closed", () => {
      windows.delete(id);
      proxy.close().catch(() => undefined);
      browserSession.clearStorageData().catch(() => undefined);
    });
    try {
      await window.loadURL(parsed.toString());
    } catch (error) {
      if (!window.isDestroyed()) window.close();
      await proxy.close().catch(() => undefined);
      throw new Error(error instanceof Error ? "The video page could not be opened in the capture window." : "The video page could not be opened in the capture window.");
    }
    return describe(entry);
  }

  function describe(entry) {
    if (!entry || entry.window.isDestroyed()) return null;
    entry.lastUsedAt = Date.now();
    const title = String(entry.window.webContents.getTitle() || "Video page").replace(/[\r\n\u0000-\u001f]/g, " ").slice(0, 120);
    let origin = entry.origin;
    try { origin = new URL(entry.window.webContents.getURL() || entry.initialUrl).origin; } catch { /* use original origin */ }
    return {
      id: entry.id,
      title,
      origin,
      media: entry.media.map(({ id, kind, resourceType, firstSeenAt, lastSeenAt }) => ({ id, kind, resourceType, firstSeenAt, lastSeenAt })),
    };
  }

  return {
    open,
    async automate(windowId) {
      const entry = windows.get(String(windowId || ""));
      if (!entry || entry.window.isDestroyed()) throw new Error("The Local Agent capture window is no longer open.");
      entry.lastUsedAt = Date.now();
      if (!entry.window.webContents || entry.window.webContents.isDestroyed?.()) throw new Error("The Local Agent capture page is no longer available.");
      return entry.window.webContents.executeJavaScript(`(async()=>{
        const videos=[...document.querySelectorAll("video")];
        const results=[];
        const playTimeout=(video)=>new Promise((resolve)=>setTimeout(()=>resolve({timedOut:true}),4000));
        for(const video of videos){
          try{video.muted=true;const outcome=await Promise.race([video.play().then(()=>({timedOut:false})).catch((error)=>({error:String(error?.message||"Playback did not start.").slice(0,160)})),playTimeout(video)]);results.push({playing:!video.paused,duration:Number(video.duration)||0,...outcome});}
          catch(error){results.push({playing:false,message:String(error?.message||"Playback did not start.").slice(0,160)});}
        }
        return {videoCount:videos.length,playingCount:results.filter((item)=>item.playing).length,results};
      })()`, true);
    },
    list() { return [...windows.values()].map(describe).filter(Boolean); },
    async source(windowId, mediaId, { preferManifest = false } = {}) {
      const entry = windows.get(String(windowId || ""));
      if (!entry || entry.window.isDestroyed()) throw new Error("The Local Agent capture window is no longer open.");
      entry.lastUsedAt = Date.now();
      let found = entry.media.find((item) => item.id === String(mediaId || ""));
      if (!found) throw new Error("That media stream is no longer available. Play the video again and refresh the detected sources.");
      if (preferManifest && /stream segment|media request/i.test(found.kind)) {
        const manifest = entry.media.find((item) => /^(?:HLS|DASH) manifest$/i.test(item.kind));
        if (manifest) found = manifest;
      }
      const cookies = await entry.session.cookies.get({ url: found.url });
      return { url: found.url, kind: found.kind, headers: found.headers || {}, cookies };
    },
    close(windowId) {
      const entry = windows.get(String(windowId || ""));
      if (!entry) return false;
      if (!entry.window.isDestroyed()) entry.window.close();
      windows.delete(entry.id);
      return true;
    },
    closeAll() {
      clearInterval(idleTimer);
      for (const entry of windows.values()) if (!entry.window.isDestroyed()) entry.window.close();
      windows.clear();
    },
  };
}

module.exports = { createVideoCaptureHost };
