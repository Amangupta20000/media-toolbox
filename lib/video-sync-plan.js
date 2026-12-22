function durationMs(stream) {
  const value = Number(stream?.duration);
  return Number.isFinite(value) && value >= 0 ? value * 1000 : null;
}

export function videoSyncPlan({ formatName = "", videoCodec = "", audioCodec = "", videoStream = {}, audioStream = {} } = {}) {
  const sourceIsMp4 = /(?:^|,)\s*(?:mov|mp4|m4a|3gp|3g2|mj2)(?:,|$)/i.test(String(formatName || ""));
  const canCopyVideo = sourceIsMp4 && videoCodec === "h264";
  const canCopyAudio = !audioCodec || audioCodec === "aac";
  const videoDurationMs = durationMs(videoStream);
  const audioDurationMs = durationMs(audioStream);
  const durationDeltaMs = videoDurationMs !== null && audioDurationMs !== null
    ? Math.abs(videoDurationMs - audioDurationMs)
    : 0;
  const needsAudioSync = Boolean(audioCodec) && canCopyVideo && canCopyAudio && durationDeltaMs > 250;
  if (needsAudioSync) {
    return {
      mode: "audio-sync",
      videoDurationMs,
      audioDurationMs,
      durationDeltaMs,
      targetDurationMs: videoDurationMs,
      label: "Audio-synchronized MP4 mux",
      method: "Timestamp-corrected MP4 mux",
    };
  }
  if (canCopyVideo && canCopyAudio) {
    return {
      mode: "fast-remux",
      videoDurationMs,
      audioDurationMs,
      durationDeltaMs,
      targetDurationMs: videoDurationMs,
      label: "MP4 remux",
      method: "Fast MP4 remux",
    };
  }
  return {
    mode: "transcode",
    videoDurationMs,
    audioDurationMs,
    durationDeltaMs,
    targetDurationMs: videoDurationMs,
    label: "H.264/AAC MP4 conversion",
    method: "FFmpeg H.264/AAC MP4 conversion",
  };
}
