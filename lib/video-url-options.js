export function selectedVideoOptions(resolutions = [], languages = [], selectedResolution = "", selectedLanguage = "") {
  const selectedFormat = Array.isArray(resolutions)
    ? resolutions.find((resolution) => resolution?.key === selectedResolution)
    : null;
  const selectedAudio = Array.isArray(languages)
    ? languages.find((language) => language?.key === selectedLanguage)
    : null;
  return {
    videoHeight: selectedFormat?.limit ? String(selectedFormat.limit) : "",
    videoAxis: selectedFormat?.axis || "",
    audioLanguage: selectedAudio?.value || "",
  };
}

function validAudioLanguage(value) {
  const language = String(value || "").trim();
  return /^[A-Za-z0-9_-]{1,32}$/.test(language) ? language : "";
}

/**
 * Build a yt-dlp selector that always pairs a video stream with an audio
 * stream. The old selector ended in `best[...]`, which can produce a
 * video-only result when a provider exposes separate streams or when the
 * requested audio language is unavailable.
 */
export function videoDownloadFormatSelector({
  fixedMediaSource = false,
  segmented = false,
  selectedAxis = "height",
  selectedHeight = null,
  selectedLanguage = "",
} = {}) {
  const language = validAudioLanguage(selectedLanguage);
  const audioSelectors = language
    ? [`bestaudio[language=${language}]`, "bestaudio"]
    : ["bestaudio"];

  if (fixedMediaSource) return "bestvideo*+bestaudio/best";

  const axis = selectedAxis === "width" ? "width" : "height";
  const height = Number(selectedHeight);
  const hasHeight = Number.isInteger(height) && height > 0;
  const videoSelectors = hasHeight
    ? [
      `bestvideo[${axis}<=${height}][vcodec^=avc1]`,
      `bestvideo[${axis}<=${height}]`,
    ]
    : ["bestvideo[vcodec^=avc1]", "bestvideo"];
  const selectors = videoSelectors.flatMap((video) => audioSelectors.map((audio) => `${video}+${audio}`));
  // `best` means the best combined format in yt-dlp. Keep it only as the
  // final combined-stream fallback; never fall back to a video-only selector.
  const combinedFallback = hasHeight ? `best[${axis}<=${height}]` : "best";
  if (segmented && !language) selectors.unshift(combinedFallback);
  else selectors.push(combinedFallback);
  return selectors.join("/");
}
