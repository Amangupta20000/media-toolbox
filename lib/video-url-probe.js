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

export async function probeVideoUrl(sourceUrl, { headers = {}, cookies = [] } = {}) {
  const validatedUrl = validateVideoUrlSource(sourceUrl);
  const downloader = await firstAvailable(["yt-dlp"]);
  const deno = await firstAvailable(["deno"]);
  if (!downloader) throw new Error("Video format checking requires the verified yt-dlp downloader. Update the Local Agent or Server runtime.");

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
    const result = await runCommand(downloader, [
      "--ignore-config",
      "--no-playlist",
      "--dump-single-json",
      "--skip-download",
      "--no-warnings",
      "--proxy", proxy.url,
      ...(deno ? ["--js-runtimes", `deno:${deno}`] : []),
      ...safeHeaderArgs(headers),
      ...(cookiesPath ? ["--cookies", cookiesPath] : []),
      validatedUrl,
    ], {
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
    });
    if (result.code !== 0) {
      const detail = commandDetail(result);
      if (/sign in to confirm|confirm you're not a bot|use --cookies-from-browser|use --cookies/i.test(detail)) {
        throw new Error("This video provider requires an authenticated browser session before its formats can be checked. Use Local Agent browser capture from a signed-in tab.");
      }
      if (/drm|widevine|encrypted|protected content/i.test(detail)) throw new Error("This video uses protected or DRM media, so its available resolution cannot be checked.");
      throw new Error(`The video formats could not be checked. ${detail || "The provider did not return format information."}`);
    }

    const info = parseInfo(result.stdout);
    const formats = Array.isArray(info.formats) ? info.formats : [];
    const candidates = formats
      .filter((format) => format && format.vcodec && format.vcodec !== "none")
      .map((format) => {
        const width = Number(format.width);
        const height = Number(format.height);
        const hasDimensions = Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0;
        const axis = hasDimensions && height > width ? "width" : "height";
        const limit = axis === "width" ? width : height;
        return { axis, limit, width: hasDimensions ? width : 0, height: hasDimensions ? height : 0 };
      })
      .filter((format) => Number.isInteger(format.limit) && format.limit > 0 && format.limit <= 10000);
    const directWidth = Number(info.width);
    const directHeight = Number(info.height);
    if (Number.isInteger(directWidth) && directWidth > 0 && Number.isInteger(directHeight) && directHeight > 0) {
      const axis = directHeight > directWidth ? "width" : "height";
      candidates.push({ axis, limit: axis === "width" ? directWidth : directHeight, width: directWidth, height: directHeight });
    } else if (Number.isInteger(directHeight) && directHeight > 0 && directHeight <= 10000) {
      candidates.push({ axis: "height", limit: directHeight, width: 0, height: directHeight });
    }
    const resolutionMap = new Map();
    for (const candidate of candidates) {
      const key = `${candidate.axis}:${candidate.limit}`;
      const current = resolutionMap.get(key);
      if (!current || candidate.width * candidate.height > current.width * current.height) resolutionMap.set(key, candidate);
    }
    const resolutions = [...resolutionMap.values()]
      .sort((left, right) => right.limit - left.limit || right.width * right.height - left.width * left.height)
      .map((resolution) => ({
        key: `${resolution.axis}:${resolution.limit}`,
        limit: resolution.limit,
        axis: resolution.axis,
        label: resolutionLabel(resolution.limit, resolution.axis, resolution.width, resolution.height),
      }));
    const languageMap = new Map();
    const addLanguage = (value) => {
      const key = String(value || "").trim();
      if (!key || key.length > 32 || !/^[A-Za-z0-9_-]+$/.test(key)) return;
      languageMap.set(key.toLowerCase(), key);
    };
    formats.filter((format) => format && format.acodec && format.acodec !== "none").forEach((format) => addLanguage(format.language || format.language_code));
    addLanguage(info.language || info.language_code);
    const languages = [...languageMap.values()]
      .sort((left, right) => left.localeCompare(right))
      .map((value) => ({ key: value, value, label: languageLabel(value) }));
    return {
      sourceUrl: validatedUrl,
      title: typeof info.title === "string" ? info.title.slice(0, 240) : "",
      resolutions,
      languages,
      hasVideo: resolutions.length > 0 || Boolean(info.vcodec && info.vcodec !== "none"),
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
