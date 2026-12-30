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

// Keep the previous source and resolution selection behavior, but do not let
// a chosen audio language fall through to an unfiltered source-default track.
export function videoDownloadFormatSelector({
  fixedMediaSource = false,
  selectedAxis = "height",
  selectedHeight = null,
  selectedLanguage = "",
} = {}) {
  const language = validAudioLanguage(selectedLanguage);
  const audio = language ? `bestaudio[language=${language}]` : "bestaudio";
  if (fixedMediaSource) return "bestvideo*+bestaudio/best";

  const axis = selectedAxis === "width" ? "width" : "height";
  const height = Number(selectedHeight);
  if (!Number.isInteger(height) || height <= 0) return language ? `bestvideo*+${audio}` : "bestvideo*+bestaudio/best";

  const avcVideo = `bestvideo[${axis}<=${height}][vcodec^=avc1]`;
  const video = `bestvideo[${axis}<=${height}]`;
  if (language) return `${avcVideo}+${audio}/${video}+${audio}`;
  return `${avcVideo}+bestaudio/${video}+bestaudio/best[${axis}<=${height}]`;
}
