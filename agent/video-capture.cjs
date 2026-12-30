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

const previewLanguageNames = new Map([
  ["en", "English"], ["eng", "English"], ["english", "English"],
  ["hi", "Hindi"], ["hin", "Hindi"], ["hindi", "Hindi"],
  ["bn", "Bengali"], ["ben", "Bengali"], ["bengali", "Bengali"],
  ["ta", "Tamil"], ["tam", "Tamil"], ["tamil", "Tamil"],
  ["te", "Telugu"], ["tel", "Telugu"], ["telugu", "Telugu"],
  ["ml", "Malayalam"], ["mal", "Malayalam"], ["malayalam", "Malayalam"],
  ["kn", "Kannada"], ["kan", "Kannada"], ["kannada", "Kannada"],
  ["mr", "Marathi"], ["mar", "Marathi"], ["marathi", "Marathi"],
  ["gu", "Gujarati"], ["guj", "Gujarati"], ["gujarati", "Gujarati"],
  ["pa", "Punjabi"], ["pan", "Punjabi"], ["punjabi", "Punjabi"],
]);

function previewMediaLabel(rawUrl, kind) {
  const fallback = kind === "HLS manifest"
    ? "Current HLS preview"
    : kind === "DASH manifest"
      ? "Current DASH preview"
      : kind === "Video file"
        ? "Current video preview"
        : "Current preview stream";
  let text = "";
  try {
    const parsed = new URL(rawUrl);
    text = `${parsed.pathname} ${[...parsed.searchParams.values()].join(" ")}`.toLowerCase();
  } catch {
    text = String(rawUrl || "").toLowerCase();
  }
  const language = [...previewLanguageNames.entries()]
    .sort((left, right) => right[0].length - left[0].length)
    .find(([value]) => new RegExp(`(?:^|[^a-z])${value.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}(?:$|[^a-z])`, "i").test(text))?.[1];
  const resolution = text.match(/(?:^|[^0-9])((?:144|240|360|480|540|576|720|1080|1440|2160)p)(?:$|[^a-z0-9])/i)?.[1]
    || text.match(/(?:^|[^0-9])(?:height|quality|resolution)[=_-]?(144|240|360|480|540|576|720|1080|1440|2160)(?:$|[^0-9])/i)?.[1] && `${text.match(/(?:^|[^0-9])(?:height|quality|resolution)[=_-]?(144|240|360|480|540|576|720|1080|1440|2160)(?:$|[^0-9])/i)[1]}p`;
  return [language, resolution].filter(Boolean).join(" · ") || fallback;
}

function latestManifest(media) {
  return media
    .filter((item) => /^(?:HLS|DASH) manifest$/i.test(item.kind))
    .sort((left, right) => (Number(right.lastSeenAt) || 0) - (Number(left.lastSeenAt) || 0)
      || (Number(right.firstSeenAt) || 0) - (Number(left.firstSeenAt) || 0))[0] || null;
}

async function readPreviewVariants(entry) {
  const frames = entry?.window?.webContents?.mainFrame?.framesInSubtree || [];
  const variants = new Set();
  for (const frame of frames) {
    try {
      const labels = await frame.executeJavaScript(`(()=>{
        const languages="English|Hindi|Bengali|Tamil|Telugu|Malayalam|Kannada|Marathi|Gujarati|Punjabi|Urdu|Spanish|French|German|Japanese|Korean";
        const languagePattern=new RegExp("\\\\b("+languages+")\\\\b","i");
        const resolutionPattern=/\\b(144|240|360|480|540|576|720|1080|1440|2160)p\\b/i;
        const labels=new Set();
        for(const node of document.querySelectorAll("body *")){
          const text=String(node.innerText||node.textContent||"").replace(/\\s+/g," ").trim();
          if(!text||text.length>80)continue;
          const language=text.match(languagePattern);
          const resolution=text.match(resolutionPattern);
          if(language&&resolution){
            const name=language[1][0].toUpperCase()+language[1].slice(1).toLowerCase();
            labels.add(name+" · "+resolution[1]+"p");
          }
        }
        return [...labels];
      })()`, false);
      for (const label of Array.isArray(labels) ? labels : []) variants.add(String(label));
    } catch {
      // A frame may disappear while the embedded player navigates.
    }
  }
  return [...variants].map((label) => ({ label }));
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
    const parsed = await validatePublicUrl(rawUrl);
    const existing = [...windows.values()].find((entry) => entry.initialUrl === parsed.toString() && entry.window && !entry.window.isDestroyed());
    if (existing) return { ...describe(existing), variants: await readPreviewVariants(existing) };
    if (windows.size >= 20) throw new Error("Close an unused capture window before opening another.");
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
      media: entry.media.map(({ id, url, kind, resourceType, firstSeenAt, lastSeenAt }) => ({ id, kind, label: previewMediaLabel(url, kind), resourceType, firstSeenAt, lastSeenAt })),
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
    async describe(windowId) {
      const entry = windows.get(String(windowId || ""));
      if (!entry || entry.window.isDestroyed()) return null;
      return { ...describe(entry), variants: await readPreviewVariants(entry) };
    },
    async selectVariant(windowId, label) {
      const entry = windows.get(String(windowId || ""));
      if (!entry || entry.window.isDestroyed()) throw new Error("The Local Agent capture window is no longer open.");
      const wanted = String(label || "").trim();
      if (!wanted || wanted.length > 80) throw new Error("Choose a valid language and resolution from the preview list.");
      const frames = entry.window.webContents.mainFrame.framesInSubtree || [];
      let clicked = false;
      for (const frame of frames) {
        try {
          const result = await frame.executeJavaScript(`(()=>{
            const wanted=${JSON.stringify(wanted)};
            const normalize=(value)=>String(value||"").replace(/[^a-z0-9]+/gi," ").replace(/\\s+/g," ").trim().toLowerCase();
            const target=normalize(wanted);
            const nodes=[...document.querySelectorAll("button,[role=option],option,li,body *")]
              .map((node)=>({node,text:normalize(node.innerText||node.textContent)}))
              .filter((item)=>item.text===target||item.text.includes(target))
              .sort((left,right)=>left.text.length-right.text.length);
            const match=nodes[0]?.node;
            if(!match)return false;
            match.click();
            return true;
          })()`, true);
          if (result) { clicked = true; break; }
        } catch {
          // Try the next player frame.
        }
      }
      if (!clicked) throw new Error("That language and resolution is not available in the open preview.");
      const before = Math.max(...entry.media.map((item) => Number(item.lastSeenAt) || 0), 0);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const selected = entry.media
        .filter((item) => /^(?:HLS|DASH) manifest$/i.test(item.kind) && (Number(item.lastSeenAt) || 0) >= before)
        .sort((left, right) => (Number(right.lastSeenAt) || 0) - (Number(left.lastSeenAt) || 0))[0]
        || latestManifest(entry.media);
      if (!selected) throw new Error("The selected preview stream was not detected. Play the video again and retry.");
      return { mediaId: selected.id, variants: await readPreviewVariants(entry) };
    },
    async source(windowId, mediaId, { preferManifest = false } = {}) {
      const entry = windows.get(String(windowId || ""));
      if (!entry || entry.window.isDestroyed()) throw new Error("The Local Agent capture window is no longer open.");
      entry.lastUsedAt = Date.now();
      let found = entry.media.find((item) => item.id === String(mediaId || ""));
      if (!found) throw new Error("That media stream is no longer available. Play the video again and refresh the detected sources.");
      if (preferManifest && /stream segment|media request/i.test(found.kind)) {
        const manifest = latestManifest(entry.media);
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
