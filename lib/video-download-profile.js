const manifestKinds = new Set(["HLS manifest", "DASH manifest"]);

export function videoDownloadProfile({ sourceUrl = "", sourceKind = "", captureMode = "direct" } = {}) {
  const manifestUrl = /\.(?:m3u8|mpd)(?:$|[?#])/i.test(String(sourceUrl || ""));
  const segmented = manifestUrl || manifestKinds.has(String(sourceKind || ""));
  if (segmented) {
    return {
      segmented: true,
      concurrentFragments: captureMode === "direct" ? 6 : 8,
      description: "detected HLS/DASH media segments",
    };
  }
  return {
    segmented: false,
    concurrentFragments: 4,
    description: "provider-compatible stream concurrency",
  };
}
