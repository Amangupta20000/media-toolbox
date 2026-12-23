function streamOf(info, type) {
  return Array.isArray(info?.streams)
    ? info.streams.find((stream) => stream.codec_type === type)
    : null;
}

/**
 * H.264/AAC can be copied into an MP4 container without re-encoding. Other
 * codecs stay on the MKV fallback path, where the later MP4 planner can
 * perform the required conversion.
 */
export function separateTracksMergeContainers(videoInfo = {}, audioInfo = {}) {
  const video = streamOf(videoInfo, "video");
  const audio = streamOf(audioInfo, "audio");
  if (video?.codec_name === "h264" && audio?.codec_name === "aac") return ["mp4", "mkv"];
  return ["mkv"];
}
