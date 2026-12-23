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
 * Build a yt-dlp selector that pairs a video stream with an audio stream.
 * Keep the source-default selector compatible with captured HLS pages, while
 * using explicit video/audio pairs when the user chose a resolution.
 */
export function videoDownloadFormatSelector({
  fixedMediaSource = false,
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
  // Keep the original selector for the normal/source-default path. Captured
  // HLS pages often expose a combined or non-AVC video representation that
  // the narrower `bestvideo[...]` selector cannot resolve reliably.
  if (!hasHeight) {
    return language
      ? `bestvideo*+bestaudio[language=${language}]/bestvideo*+bestaudio/best`
      : "bestvideo*+bestaudio/best";
  }
  const videoSelectors = [
    `bestvideo[${axis}<=${height}][vcodec^=avc1]`,
    `bestvideo[${axis}<=${height}]`,
  ];
  const selectors = videoSelectors.flatMap((video) => audioSelectors.map((audio) => `${video}+${audio}`));
  // `best` means the best combined format in yt-dlp. Keep it only as the
  // final combined-stream fallback; never fall back to a video-only selector.
  const combinedFallback = `best[${axis}<=${height}]`;
  selectors.push(combinedFallback);
  return selectors.join("/");
}
