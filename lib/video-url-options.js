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
