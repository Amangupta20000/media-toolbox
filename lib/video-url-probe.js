import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { firstAvailable, runCommand } from "./command.js";
import { validateVideoUrlSource } from "./job-intake.js";
import { startPublicFetchProxy } from "./video-url-security.js";

function commandDetail(result) {
  return `${result.stderr || ""}\n${result.stdout || ""}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
    .join(" ")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[video URL]")
    .slice(0, 500);
}

function parseInfo(stdout) {
  const lines = String(stdout || "").trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object") return value;
    } catch {
      // yt-dlp can write informational lines before its JSON response.
    }
  }
  throw new Error("The video source did not return readable format information.");
}

function resolutionLabel(limit, axis, width, height) {
  const standard = width >= 3840 || limit >= 2160 ? "4K" : `${limit}p`;
  const orientation = axis === "width" ? " portrait" : "";
  const dimensions = width && height ? ` · ${width}×${height}` : "";
  return `${standard}${orientation}${dimensions}`;
}

function safeHeaderArgs(headers) {
  return Object.entries(headers || {})
    .filter(([name, value]) => /^(?:user-agent|referer|origin|accept|accept-language)$/i.test(name)
      && String(value || "").length <= 8192
      && !/[\r\n\u0000]/.test(String(value || "")))
    .slice(0, 8)
    .flatMap(([name, value]) => ["--add-headers", `${name}: ${value}`]);
}

function cookieJar(cookies) {
  const lines = ["# Netscape HTTP Cookie File"];
  for (const cookie of Array.isArray(cookies) ? cookies : []) {
    const domain = String(cookie.domain || "").replace(/[\r\n\t]/g, "");
    const name = String(cookie.name || "").replace(/[\r\n\t]/g, "");
    const value = String(cookie.value || "").replace(/[\r\n\t]/g, "");
    const cookiePath = String(cookie.path || "/").replace(/[\r\n\t]/g, "") || "/";
    if (!domain || !name || !/^[.]?[a-z0-9.-]+$/i.test(domain)) continue;
    lines.push(`${domain}\t${domain.startsWith(".") ? "TRUE" : "FALSE"}\t${cookiePath.startsWith("/") ? cookiePath : `/${cookiePath}`}\t${cookie.secure ? "TRUE" : "FALSE"}\t${cookie.session ? 0 : Math.max(0, Math.floor(Number(cookie.expirationDate) || 0))}\t${name}\t${value}`);
  }
  return `${lines.join("\n")}\n`;
}

function languageLabel(value) {
  const key = String(value || "").trim();
  const names = new Intl.DisplayNames(["en"], { type: "language" });
  try {
    const label = names.of(key.toLowerCase()) || key;
    return `${label[0]?.toUpperCase() || ""}${label.slice(1)} (${key})`;
  } catch {
    return key;
  }
}

function estimatedSizeBytes(format, durationSeconds) {
  const exact = Number(format?.filesize);
  if (Number.isFinite(exact) && exact > 0) return Math.round(exact);
  const approximate = Number(format?.filesize_approx);
  if (Number.isFinite(approximate) && approximate > 0) return Math.round(approximate);
  const bitrateKbps = Number(format?.tbr);
  const fragmentDuration = Array.isArray(format?.fragments)
    ? format.fragments.reduce((total, fragment) => total + (Number(fragment?.duration) > 0 ? Number(fragment.duration) : 0), 0)
    : 0;
  const duration = Number(format?.duration) > 0
    ? Number(format.duration)
    : Number(durationSeconds) > 0
      ? Number(durationSeconds)
      : fragmentDuration;
  if (Number.isFinite(bitrateKbps) && bitrateKbps > 0 && Number.isFinite(duration) && duration > 0) {
    return Math.round((bitrateKbps * 1000 / 8) * duration);
  }
  return 0;
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= 10000 ? number : 0;
}

export function videoFormatDimensions(format = {}) {
  let width = positiveNumber(format.width);
  let height = positiveNumber(format.height);
  const resolutionText = [format.resolution, format.quality_label, format.format_note, format.format_id, format.format]
    .map((value) => String(value || ""))
    .find((value) => /\d/.test(value)) || "";
  const dimensions = resolutionText.match(/(\d{2,5})\s*[x×]\s*(\d{2,5})/i);
  if (dimensions) {
    width ||= positiveNumber(dimensions[1]);
    height ||= positiveNumber(dimensions[2]);
  }
  if (!height) {
    const heightLabel = resolutionText.match(/(?:^|\D)(\d{2,5})\s*p(?:\b|\D)/i);
    if (heightLabel) height = positiveNumber(heightLabel[1]);
  }
  return { width, height };
}

export function videoFormatHasVideo(format = {}) {
  const codec = String(format.vcodec || "").trim().toLowerCase();
  const { width, height } = videoFormatDimensions(format);
  return Boolean((codec && codec !== "none" && codec !== "unknown") || width > 0 || height > 0);
}

function parseJson(stdout) {
  const text = String(stdout || "").trim();
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object") return value;
  } catch {
    // Continue below for command output with informational lines around JSON.
  }
  const lines = text.split(/\r?\n/).reverse();
  for (const line of lines) {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object") return value;
    } catch {
      // ffprobe/yt-dlp may write informational lines before their JSON output.
    }
  }
  return null;
}

function retryableProbeFailure(result) {
  const detail = commandDetail(result);
  return result?.code === 124 || /failed to fetch|unable to (?:download|connect)|timed out|temporary|connection (?:reset|refused|closed)|network is unreachable|http error (?:429|5\d\d)/i.test(detail);
}

async function probeDirectVideoFile(ffprobe, validatedUrl, proxy) {
  if (!ffprobe) return null;
  const result = await runCommand(ffprobe, [
    "-v", "error",
    "-show_entries", "format=duration,size:stream=codec_type,width,height,tags",
    "-of", "json",
    validatedUrl,
  ], {
    timeoutMs: 30000,
    env: {
      ...process.env,
      http_proxy: proxy?.url || "",
      https_proxy: proxy?.url || "",
      all_proxy: proxy?.url || "",
      HTTP_PROXY: proxy?.url || "",
      HTTPS_PROXY: proxy?.url || "",
      ALL_PROXY: proxy?.url || "",
      no_proxy: "",
      NO_PROXY: "",
    },
  });
  if (result.code !== 0) return null;
  const value = parseJson(result.stdout);
  const video = Array.isArray(value?.streams) ? value.streams.find((stream) => stream?.codec_type === "video" && Number(stream.width) > 0 && Number(stream.height) > 0) : null;
  if (!video) return null;
  const audioLanguages = Array.isArray(value?.streams)
    ? value.streams
      .filter((stream) => stream?.codec_type === "audio")
      .map((stream) => stream?.tags?.language || stream?.tags?.LANGUAGE)
      .filter(Boolean)
    : [];
  return {
    width: Number(video.width),
    height: Number(video.height),
    filesize: Number(value?.format?.size) > 0 ? Number(value.format.size) : 0,
    duration: Number(value?.format?.duration) > 0 ? Number(value.format.duration) : 0,
    audioLanguages,
  };
}

export async function probeVideoUrl(sourceUrl, { headers = {}, cookies = [] } = {}) {
  const validatedUrl = validateVideoUrlSource(sourceUrl);
  const downloader = await firstAvailable(["yt-dlp"]);
  const deno = await firstAvailable(["deno"]);
  const ffprobe = await firstAvailable(["ffprobe"]);

  let proxy;
  let cookieDirectory;
  let cookiesPath;
  try {
    proxy = await startPublicFetchProxy();
    if (Array.isArray(cookies) && cookies.length) {
      cookieDirectory = await fsp.mkdtemp(path.join(os.tmpdir(), "media-toolbox-video-probe-"));
      cookiesPath = path.join(cookieDirectory, "cookies.txt");
      await fsp.writeFile(cookiesPath, cookieJar(cookies), { mode: 0o600 });
    }
    // Captured embedded players commonly expose a concrete MP4/WebM URL. Probe
    // those files directly first; sending an already-resolved media file back
    // through yt-dlp can wait on provider retries and leaves the UI stuck on
    // the capture screen even though the media is readable.
    const directMediaPath = (() => {
      try { return new URL(validatedUrl).pathname; } catch { return ""; }
    })();
    let directFileProbe = null;
    if (ffprobe && /\.(?:mp4|m4v|mov|webm|mkv|ogg)(?:$|[?#])/i.test(directMediaPath)) {
      directFileProbe = await probeDirectVideoFile(ffprobe, validatedUrl, proxy).catch(() => null);
    }
    if (!directFileProbe && !downloader) throw new Error("Video format checking requires the verified yt-dlp downloader. Update the Local Agent or Server runtime.");
    const probeArgs = [
      "--ignore-config",
      "--no-playlist",
      "--dump-single-json",
      "--skip-download",
      "--no-warnings",
      "--retries", "3",
      "--fragment-retries", "3",
      "--proxy", proxy.url,
      ...(deno ? ["--js-runtimes", `deno:${deno}`] : []),
      ...safeHeaderArgs(headers),
      ...(cookiesPath ? ["--cookies", cookiesPath] : []),
      validatedUrl,
    ];
    const probeOptions = {
      timeoutMs: 45000,
      env: {
        ...process.env,
        http_proxy: "",
        https_proxy: "",
        all_proxy: "",
        HTTP_PROXY: "",
        HTTPS_PROXY: "",
        ALL_PROXY: "",
        no_proxy: "",
        NO_PROXY: "",
      },
    };
    let info;
    if (directFileProbe) {
      info = { width: directFileProbe.width, height: directFileProbe.height, duration: directFileProbe.duration, formats: [] };
    } else {
      let result;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        result = await runCommand(downloader, probeArgs, probeOptions);
        if (result.code === 0 || !retryableProbeFailure(result) || attempt === 2) break;
        await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
      }
      if (result.code !== 0) {
        const detail = commandDetail(result);
        if (/sign in to confirm|confirm you're not a bot|use --cookies-from-browser|use --cookies/i.test(detail)) {
          throw new Error("This video provider requires an authenticated browser session before its formats can be checked. Use Local Agent browser capture from a signed-in tab.");
        }
        if (/drm|widevine|encrypted|protected content/i.test(detail)) throw new Error("This video uses protected or DRM media, so its available resolution cannot be checked.");
        throw new Error(`The video formats could not be checked. ${detail || "The provider did not return format information."}`);
      }
      info = parseInfo(result.stdout);
    }
    const formats = [
      ...(Array.isArray(info.formats) ? info.formats : []),
      ...(Array.isArray(info.requested_formats) ? info.requested_formats : []),
    ];
    const candidates = formats
      .filter((format) => format && videoFormatHasVideo(format))
      .map((format) => {
        const dimensions = videoFormatDimensions(format);
        const width = dimensions.width;
        const height = dimensions.height;
        const hasDimensions = Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0;
        const axis = hasDimensions && height > width ? "width" : "height";
        const limit = axis === "width" ? width : height;
        return {
          axis,
          limit,
          width: hasDimensions ? width : 0,
          height: hasDimensions ? height : 0,
          estimatedSizeBytes: estimatedSizeBytes(format, info.duration),
        };
      })
      .filter((format) => Number.isInteger(format.limit) && format.limit > 0 && format.limit <= 10000);
    const directDimensions = videoFormatDimensions(info);
    const directWidth = directDimensions.width;
    const directHeight = directDimensions.height;
    if (Number.isInteger(directWidth) && directWidth > 0 && Number.isInteger(directHeight) && directHeight > 0) {
      const axis = directHeight > directWidth ? "width" : "height";
      candidates.push({ axis, limit: axis === "width" ? directWidth : directHeight, width: directWidth, height: directHeight, estimatedSizeBytes: estimatedSizeBytes(info, info.duration) });
    } else if (Number.isInteger(directHeight) && directHeight > 0 && directHeight <= 10000) {
      candidates.push({ axis: "height", limit: directHeight, width: 0, height: directHeight, estimatedSizeBytes: estimatedSizeBytes(info, info.duration) });
    }
    if (!candidates.length && ffprobe && !directFileProbe) {
      directFileProbe = await probeDirectVideoFile(ffprobe, validatedUrl, proxy).catch(() => null);
      if (directFileProbe) {
        const axis = directFileProbe.height > directFileProbe.width ? "width" : "height";
        candidates.push({
          axis,
          limit: axis === "width" ? directFileProbe.width : directFileProbe.height,
          width: directFileProbe.width,
          height: directFileProbe.height,
          estimatedSizeBytes: directFileProbe.filesize || estimatedSizeBytes(directFileProbe, directFileProbe.duration),
        });
      }
    }
    const resolutionMap = new Map();
    for (const candidate of candidates) {
      const key = `${candidate.axis}:${candidate.limit}`;
      const current = resolutionMap.get(key);
      if (!current || candidate.width * candidate.height > current.width * current.height || candidate.estimatedSizeBytes > current.estimatedSizeBytes) resolutionMap.set(key, candidate);
    }
    const resolutions = [...resolutionMap.values()]
      .sort((left, right) => right.limit - left.limit || right.width * right.height - left.width * left.height)
      .map((resolution) => ({
        key: `${resolution.axis}:${resolution.limit}`,
        limit: resolution.limit,
        axis: resolution.axis,
        label: resolutionLabel(resolution.limit, resolution.axis, resolution.width, resolution.height),
        estimatedSizeBytes: resolution.estimatedSizeBytes || 0,
      }));
    const languageMap = new Map();
    const addLanguage = (value) => {
      const key = String(value || "").trim();
      if (!key || key.length > 32 || !/^[A-Za-z0-9_-]+$/.test(key)) return;
      languageMap.set(key.toLowerCase(), key);
    };
    formats.filter((format) => format && format.acodec && format.acodec !== "none").forEach((format) => addLanguage(format.language || format.language_code));
    addLanguage(info.language || info.language_code);
    for (const language of directFileProbe?.audioLanguages || []) addLanguage(language);
    const languages = [...languageMap.values()]
      .sort((left, right) => left.localeCompare(right))
      .map((value) => ({ key: value, value, label: languageLabel(value) }));
    return {
      sourceUrl: validatedUrl,
      title: typeof info.title === "string" ? info.title.slice(0, 240) : "",
      resolutions,
      languages,
      hasVideo: resolutions.length > 0 || videoFormatHasVideo(info),
      message: resolutions.length && languages.length
        ? "Resolution and audio-language selection are optional."
        : resolutions.length
          ? "Resolution selection is optional. No separate audio languages were reported."
          : languages.length
            ? "No selectable resolution was reported. Audio-language selection is optional."
            : "No selectable resolution or audio language was reported. The converter will use the source default.",
    };
  } finally {
    await proxy?.close().catch(() => undefined);
    if (cookieDirectory) await fsp.rm(cookieDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
}
