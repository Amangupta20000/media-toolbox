"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Download, Eye, LoaderCircle, LockKeyhole, Pause, Play, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { AppShell } from "./app-shell.jsx";
import { Design2Page } from "./design2-page.jsx";
import { Toast } from "./toast.jsx";
import { formatBytes } from "./file-dropzone.jsx";
import { ToolHistory, ToolViewTabs } from "./tool-history.jsx";
import { downloadFilename, downloadUrlWithFilename, filenameStem, ResultFilenameField } from "./result-filename.jsx";
import { deleteProcessingJob, getProcessingJob, probeLocalAgent, probeLocalCapturedVideo, probeLocalVideoUrl, probeProcessingLocations, requestLocalWebsiteAdminHandoff, requestVideoCaptureJson, requestVideoUrlAdminGrant, setProcessingJobPaused, uploadWithProgress } from "./processing-client.js";
import { selectedVideoOptions } from "../lib/video-url-options.js";
import styles from "../styles/admin-video-url-to-mp4.module.css";

const TOOL_ID = "video-url-to-mp4";
const CAPTURE_SESSION_PATH = "/video-capture/sessions";

function capturedMediaPriority(item) {
  return /manifest/i.test(item?.kind) ? 0 : /video file/i.test(item?.kind) ? 1 : /stream segment/i.test(item?.kind) ? 3 : 2;
}

function compareCapturedMedia(left, right) {
  return capturedMediaPriority(left) - capturedMediaPriority(right)
    || (Number(right?.lastSeenAt) || 0) - (Number(left?.lastSeenAt) || 0)
    || (Number(right?.firstSeenAt) || 0) - (Number(left?.firstSeenAt) || 0);
}

function uniqueCapturedMedia(media) {
  const labels = new Set();
  return media.filter((item) => {
    const label = String(item?.label || item?.kind || "Preview stream");
    if (labels.has(label)) return false;
    labels.add(label);
    return true;
  });
}

function durationLabel(milliseconds) {
  const seconds = Math.max(0, Math.round(Number(milliseconds || 0) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function sizeChangeLabel(inputBytes, outputBytes) {
  const input = Number(inputBytes);
  const output = Number(outputBytes);
  if (!Number.isFinite(input) || input <= 0 || !Number.isFinite(output)) return "Unavailable";
  const difference = output - input;
  if (difference === 0) return "No size change";
  const percent = Math.round(Math.abs(difference / input) * 100);
  return difference < 0
    ? `${formatBytes(Math.abs(difference))} smaller (${percent}% less)`
    : `${formatBytes(difference)} larger (${percent}% more)`;
}

function resolutionSizeLabel(bytes) {
  const value = Number(bytes);
  return Number.isFinite(value) && value > 0 ? ` · ~${formatBytes(value)}` : "";
}

function formatLogTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "--:--:--" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function progressValue(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.max(0, Math.min(100, Math.round(number))) : null;
}

function readableTime(value) {
  const match = String(value || "").match(/^(\d+):(\d{2}):(\d{2})(?:\.\d+)?$/);
  if (!match) return value || "";
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (hours) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function VideoJobLog({ logs = [] }) {
  return <div className="job-log-panel admin-video-job-log">
    <div className="job-log-heading"><span><span className="log-live-dot" /> Worker log</span><span>{logs.length} events</span></div>
    <div className="job-log-list" aria-live="polite">
      {logs.length ? logs.map((entry, index) => <div className={`job-log-entry ${entry.level === "error" ? "error" : ""}`} key={`${entry.time}-${index}`}><time>{formatLogTime(entry.time)}</time><span>{entry.message}</span></div>) : <div className="job-log-empty">Waiting for the worker to report progress…</div>}
    </div>
  </div>;
}

function NotFoundPage() {
  useEffect(() => {
    let active = true;
    probeLocalAgent().then(async (status) => {
      if (!active || status.authorization?.mode !== "admin") return;
      try {
        await requestLocalWebsiteAdminHandoff();
        if (active) window.location.reload();
      } catch {
        // Keep the real 404 for non-admin users and older agents.
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  return <AppShell hideAds skipAccessChecks><Design2Page className={styles.page}><section className="video-admin-not-found" aria-labelledby="video-admin-not-found-title"><span className="section-kicker"><span className="kicker-line" /> Page not found</span><h1 id="video-admin-not-found-title">404 · Page not found</h1><p>The page you requested could not be found.</p><Link className="secondary-button" href="/">Return to NativeMedia Agent</Link></section></Design2Page></AppShell>;
}

export function AdminVideoUrlToMp4({ websiteAdmin = false, localAgentAdmin = false }) {
  const [locations, setLocations] = useState(null);
  const [activeView, setActiveView] = useState("tool");
  const [mode, setMode] = useState("local");
  const [sourceUrl, setSourceUrl] = useState("");
  const [filenameStemValue, setFilenameStemValue] = useState("downloaded-video");
  const [permissionConfirmed, setPermissionConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState("");
  const [resolutionProbe, setResolutionProbe] = useState({ status: "idle", sourceUrl: "", mode: "", resolutions: [], languages: [], message: "" });
  const [selectedResolution, setSelectedResolution] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState("");
  const [jobId, setJobId] = useState("");
  const [jobMode, setJobMode] = useState("local");
  const [job, setJob] = useState(null);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [captureUrl, setCaptureUrl] = useState("");
  const [captureSessions, setCaptureSessions] = useState([]);
  const [captureSessionId, setCaptureSessionId] = useState("");
  const [captureMediaId, setCaptureMediaId] = useState("");
  const [captureVariantLabel, setCaptureVariantLabel] = useState("");
  const [captureBusy, setCaptureBusy] = useState(false);
  const [jobFilename, setJobFilename] = useState("");

  useEffect(() => {
    if (!websiteAdmin && !localAgentAdmin) return undefined;
    let active = true;
    const refresh = async () => {
      let value;
      try {
        value = await probeProcessingLocations({ tool: TOOL_ID });
      } catch {
        value = { local: { available: false }, server: { available: false } };
      }
      if (active) {
        setLocations(value);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [websiteAdmin, localAgentAdmin]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    if (new URLSearchParams(window.location.search).get("automationProcessingMode") === "local") setMode("local");
    return undefined;
  }, []);

  useEffect(() => {
    if (!jobId) return undefined;
    let active = true;
    let timer;
    const poll = async () => {
      try {
        const current = await getProcessingJob(jobMode, jobId);
        if (!active) return;
        setJob(current);
        setJobFilename(current.result?.filename || "");
        if (["queued", "processing", "paused", "cancelled"].includes(current.status)) timer = window.setTimeout(poll, 1200);
        else setCancelRequested(false);
      } catch (pollError) {
        if (!active) return;
        if (pollError?.status === 404 && cancelRequested) {
          setJob({ id: jobId, status: "cancelled", progress: 100, stage: "Cancelled", message: "The conversion was stopped and temporary files were removed.", logs: [], warnings: [], result: null });
          setCancelRequested(false);
        } else if (pollError?.status === 404) {
          setError("This processing job is no longer available. Submit the video URL again.");
        } else {
          setError(pollError instanceof Error ? pollError.message : "The conversion status could not be read.");
          timer = window.setTimeout(poll, 2500);
        }
      }
    };
    poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [jobId, jobMode, cancelRequested]);

  const canAccess = websiteAdmin || localAgentAdmin;
  const localCapability = locations?.local?.capabilities?.video?.videoUrlToMp4 === true;
  const localReady = Boolean(locations?.local?.connected && localCapability);
  const localCaptureReady = Boolean(localReady && locations?.local?.capabilities?.video?.videoCapture === true);
  // URL conversion is deliberately performed by the Local Agent only. The
  // website never receives the source URL as a server-side processing job.
  const processingMode = "local";
  const chosenModeReady = localReady;
  const normalizedSourceUrl = sourceUrl.trim();
  const activeSession = captureSessions.find((session) => session.id === captureSessionId) || captureSessions[0] || null;
  const activeMedia = (activeSession?.media || []).slice().sort(compareCapturedMedia);
  const captureMediaChoices = uniqueCapturedMedia(activeMedia.filter((item) => !/stream segment|media request/i.test(item.kind || "")));
  const captureVariantChoices = Array.isArray(activeSession?.variants) ? activeSession.variants : [];
  const selectedMedia = captureMediaChoices.find((item) => item.id === captureMediaId) || captureMediaChoices[0] || activeMedia[0] || null;
  const captureMatchesSource = processingMode === "local"
    && activeSession
    && selectedMedia
    && captureUrl.trim() === normalizedSourceUrl;
  const isWorking = Boolean(job && ["queued", "processing", "cancelled"].includes(job.status));
  const completeFilename = useMemo(() => job?.result ? downloadFilename(filenameStemValue || filenameStem(job.result.filename), job.result.filename) : "", [filenameStemValue, job?.result]);
  const completedJob = job?.status === "completed";
  const failedJob = job?.status === "failed";
  const cancelledJob = job?.status === "cancelled" && !cancelRequested;
  const notification = error
    ? { type: "error", message: error, key: `error:${error}` }
    : completedJob
      ? { type: "success", message: job.message || "The MP4 is ready.", key: `success:${job.id}:${job.updatedAt || job.status}` }
      : failedJob
        ? { type: "error", message: job.error || "The video could not be converted.", key: `failed:${job.id}:${job.error || job.status}` }
        : cancelledJob
          ? { type: "error", message: job.message || "The conversion was cancelled.", key: `cancelled:${job.id}:${job.updatedAt || job.status}` }
          : null;
  const toast = notification && <Toast className={`pdf-save-toast ${notification.type === "success" ? "pdf-save-toast-success" : "pdf-save-toast-error"}`} toastKey={notification.key} role={notification.type === "error" ? "alert" : "status"}>{notification.type === "success" ? <CheckCircle2 size={17} /> : <AlertTriangle size={18} />}<span>{notification.message}</span></Toast>;
  const resolutionProbeReady = resolutionProbe.status === "ready"
    && resolutionProbe.sourceUrl === normalizedSourceUrl
    && resolutionProbe.mode === processingMode;

  const checkSourceFormats = async () => {
    if (!normalizedSourceUrl) { setError("Enter one video URL first."); return; }
    if (!processingMode || !chosenModeReady) { setError("Connect the Local Agent with video URL converter support first."); return; }
    const probeKey = normalizedSourceUrl;
    const probeMode = processingMode;
    const sourcePath = (() => {
      try { return new URL(normalizedSourceUrl).pathname.toLocaleLowerCase(); } catch { return normalizedSourceUrl.toLocaleLowerCase(); }
    })();
    const looksLikeDirectMedia = /\.(?:mp4|m4v|mov|webm|mkv|avi|m3u8|mpd)(?:$|[?#])/i.test(sourcePath);
    const isYouTubePage = /^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(normalizedSourceUrl);
    const probeTimeoutMs = isYouTubePage ? 150000 : 30000;
    setResolutionProbe({ status: "probing", sourceUrl: probeKey, mode: probeMode, resolutions: [], languages: [], message: "Checking the source formats before downloading…" });
    setSelectedResolution("");
    setSelectedLanguage("");
    setError("");
    try {
      const value = await probeLocalVideoUrl(normalizedSourceUrl, { websiteAdmin, timeoutMs: probeTimeoutMs });
      if (processingMode === "local" && localCaptureReady && value?.hasVideo !== true && !looksLikeDirectMedia) {
        setResolutionProbe({ status: "capture", sourceUrl: normalizedSourceUrl, mode: "local", resolutions: [], languages: [], message: "This page uses an embedded player. The Local Agent capture window is opening automatically." });
        setError("");
        await openCaptureWindow(normalizedSourceUrl);
        return;
      }
      setResolutionProbe({ status: "ready", sourceUrl: probeKey, mode: probeMode, resolutions: Array.isArray(value.resolutions) ? value.resolutions : [], languages: Array.isArray(value.languages) ? value.languages : [], message: value.message || "No selectable video resolution or audio language was reported. The converter will use the source default." });
    } catch (probeError) {
      const detail = probeError instanceof Error ? probeError.message : "";
      if (processingMode === "local" && localCaptureReady && !looksLikeDirectMedia) {
        setResolutionProbe({ status: "capture", sourceUrl: normalizedSourceUrl, mode: "local", resolutions: [], languages: [], message: "This page uses an embedded player. The Local Agent capture window is opening automatically." });
        setError("");
        await openCaptureWindow(normalizedSourceUrl);
        return;
      }
      setResolutionProbe({ status: "error", sourceUrl: probeKey, mode: probeMode, resolutions: [], languages: [], message: "" });
      setError(detail || "The video formats could not be checked.");
    }
  };

  useEffect(() => {
    const sessionId = activeSession?.id;
    if (!localCaptureReady || !sessionId || captureBusy || isWorking) return undefined;
    let active = true;
    const refresh = async () => {
      try {
        const payload = await requestVideoCaptureJson(CAPTURE_SESSION_PATH, {}, { websiteAdmin });
        if (!active) return;
        const sessions = Array.isArray(payload.sessions) ? payload.sessions : [];
        setCaptureSessions(sessions);
        setCaptureSessionId((current) => sessions.some((session) => session.id === current) ? current : sessions[0]?.id || "");
      } catch {
        // The capture window may close while the user is working in it.
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [activeSession?.id, captureBusy, isWorking, localCaptureReady, websiteAdmin]);

  const openCaptureWindow = async (requestedUrl = "") => {
    const target = requestedUrl.trim() || captureUrl.trim() || sourceUrl.trim();
    if (!target) { setError("Enter a video page URL before opening a Local Agent capture window."); return; }
    setCaptureBusy(true);
    setError("");
    try {
      const payload = await requestVideoCaptureJson(CAPTURE_SESSION_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceUrl: target }),
      }, { websiteAdmin });
      const opened = payload.session;
      if (opened) {
        setCaptureSessions((current) => [opened, ...current.filter((session) => session.id !== opened.id)]);
        setCaptureSessionId(opened.id);
        setCaptureMediaId("");
        setCaptureVariantLabel("");
        setCaptureUrl(target);
      }
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "The Local Agent capture window could not be opened.");
    } finally {
      setCaptureBusy(false);
    }
  };

  const continueCapture = async () => {
    if (!localCaptureReady) { setError("Connect the Local Agent capture support before continuing."); return; }
    setCaptureBusy(true);
    setError("");
    try {
      const payload = await requestVideoCaptureJson(CAPTURE_SESSION_PATH, {}, { websiteAdmin });
      const sessions = Array.isArray(payload.sessions) ? payload.sessions : [];
      const session = sessions.find((item) => item.id === captureSessionId) || sessions.find((item) => item.id === activeSession?.id) || sessions[0];
      const media = (session?.media || []).slice().sort(compareCapturedMedia)[0] || null;
      setCaptureSessions(sessions);
      if (!session || !media) {
        setError("No media has been detected yet. Start playback in the open preview, then click Continue again.");
        return;
      }
      setCaptureSessionId(session.id);
      setCaptureMediaId(media.id);
      setCaptureVariantLabel("");
      const value = await probeLocalCapturedVideo(session.id, media.id, { websiteAdmin });
      setSelectedResolution("");
      setSelectedLanguage("");
      setResolutionProbe({ status: "ready", sourceUrl: normalizedSourceUrl, mode: "local", resolutions: Array.isArray(value.resolutions) ? value.resolutions : [], languages: Array.isArray(value.languages) ? value.languages : [], message: value.message || "Choose an optional resolution or audio language, then click Convert to MP4." });
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "The open capture session could not be continued.");
    } finally {
      setCaptureBusy(false);
    }
  };

  const closeCaptureWindow = async (sessionId = captureSessionId) => {
    if (!sessionId) return;
    await requestVideoCaptureJson(`${CAPTURE_SESSION_PATH}/${encodeURIComponent(sessionId)}`, { method: "DELETE" }, { websiteAdmin });
    setCaptureSessions((current) => current.filter((session) => session.id !== sessionId));
    setCaptureSessionId((current) => current === sessionId ? "" : current);
    setCaptureMediaId("");
    setCaptureVariantLabel("");
  };

  const selectCapturedVariant = async (event) => {
    const label = event.target.value;
    setCaptureVariantLabel(label);
    if (!label || !activeSession) return;
    setCaptureBusy(true);
    setError("");
    try {
      const selected = await requestVideoCaptureJson(`${CAPTURE_SESSION_PATH}/${encodeURIComponent(activeSession.id)}/select`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label }),
      }, { websiteAdmin });
      if (!selected.mediaId) throw new Error("The selected preview stream was not detected. Play the video again and retry.");
      setCaptureMediaId(selected.mediaId);
      const value = await probeLocalCapturedVideo(activeSession.id, selected.mediaId, { websiteAdmin });
      setSelectedResolution("");
      setSelectedLanguage("");
      setResolutionProbe({ status: "ready", sourceUrl: normalizedSourceUrl, mode: "local", resolutions: Array.isArray(value.resolutions) ? value.resolutions : [], languages: Array.isArray(value.languages) ? value.languages : [], message: `Using ${label} from the preview. The download will use this exact player selection.` });
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "The selected preview version could not be used.");
    } finally {
      setCaptureBusy(false);
    }
  };

  const beginJob = (id, selectedMode) => {
    setJobMode(selectedMode);
    setJobId(id);
    setJob({ id, status: "queued", progress: 0, stage: "Queued", message: "Waiting for the worker.", logs: [], warnings: [], result: null });
    setCancelRequested(false);
    setPauseBusy(false);
    setActiveView("tool");
  };

  const submitDirectUrl = async (event) => {
    event.preventDefault();
    if (!canAccess) return;
    if (!permissionConfirmed) { setError("Confirm that you have permission to download and convert this video."); return; }
    if (!sourceUrl.trim()) { setError("Enter one video URL."); return; }
    if (!processingMode || !chosenModeReady) { setError("Select an available Server or Local Agent processing mode."); return; }
    if (processingMode === "local" && resolutionProbe.status === "capture" && !captureMatchesSource) {
      setError("The Local Agent capture window is open. Start playback and try again when the media has been detected.");
      return;
    }
    if (processingMode === "local" && captureMatchesSource) {
      await submitCapturedStream();
      return;
    }
    if (processingMode === "local" && !resolutionProbeReady && resolutionProbe.status !== "capture") {
      const sourcePath = (() => {
        try { return new URL(normalizedSourceUrl).pathname.toLocaleLowerCase(); } catch { return normalizedSourceUrl.toLocaleLowerCase(); }
      })();
      const looksLikeDirectMedia = /\.(?:mp4|m4v|mov|webm|mkv|avi|m3u8|mpd)(?:$|[?#])/i.test(sourcePath);
      const isYouTubePage = /^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(normalizedSourceUrl);
      try {
        await probeLocalVideoUrl(normalizedSourceUrl, { websiteAdmin, timeoutMs: isYouTubePage ? 150000 : 30000 });
      } catch (probeError) {
        if (!looksLikeDirectMedia) {
          setResolutionProbe({ status: "capture", sourceUrl: normalizedSourceUrl, mode: "local", resolutions: [], languages: [], message: "This page uses an embedded player. The Local Agent capture window is opening automatically." });
          setError("");
          await openCaptureWindow(normalizedSourceUrl);
          return;
        }
      }
    }
    const selectedOptions = selectedVideoOptions(resolutionProbe.resolutions, resolutionProbe.languages, selectedResolution, selectedLanguage);
    setBusy(true);
    setError("");
    setUploadProgress(1);
    try {
      const form = new FormData();
      form.append("tool", TOOL_ID);
      form.append("sourceUrl", normalizedSourceUrl);
      form.append("filename", filenameStemValue);
      if (selectedOptions.videoHeight) form.append("videoHeight", selectedOptions.videoHeight);
      if (selectedOptions.videoAxis) form.append("videoAxis", selectedOptions.videoAxis);
      if (selectedOptions.audioLanguage) form.append("audioLanguage", selectedOptions.audioLanguage);
      form.append("retention", "keep");
      form.append("historyStatus", "completed");
      const needsLocalGrant = websiteAdmin && !localAgentAdmin;
      const adminGrant = needsLocalGrant ? await requestVideoUrlAdminGrant() : "";
      const result = await uploadWithProgress(form, processingMode, setUploadProgress, { adminGrant });
      beginJob(result.jobId || result.jobIds?.[0], processingMode);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The video URL could not be submitted.");
    } finally {
      setBusy(false);
      setUploadProgress(0);
    }
  };

  const submitCapturedStream = async (session = activeSession, media = selectedMedia) => {
    if (!media || !session) { setError("No detected video stream is available yet. Start playback in the capture window, then continue."); return; }
    if (!permissionConfirmed) { setError("Confirm that you have permission to download and convert this video."); return; }
    setCaptureBusy(true);
    setError("");
    try {
      const selectedOptions = selectedVideoOptions(resolutionProbe.resolutions, resolutionProbe.languages, selectedResolution, selectedLanguage);
      const payload = await requestVideoCaptureJson(`${CAPTURE_SESSION_PATH}/${encodeURIComponent(session.id)}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: media.id, captureMode: "browser-full", filename: filenameStemValue, ...selectedOptions }),
      }, { websiteAdmin });
      beginJob(payload.jobId, "local");
      await closeCaptureWindow(session.id).catch(() => undefined);
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "The detected video stream could not be submitted.");
    } finally {
      setCaptureBusy(false);
    }
  };

  const cancelJob = async () => {
    if (!jobId || !job) return;
    setCancelRequested(true);
    setJob((current) => current ? { ...current, status: "cancelled", stage: "Cancelling", message: "Stopping the download and cleaning temporary files…" } : current);
    try {
      const response = await deleteProcessingJob(jobMode, jobId);
      if (response.status === "deleted") {
        setJob({ id: jobId, status: "cancelled", progress: 100, stage: "Cancelled", message: "The conversion was stopped and temporary files were removed.", logs: [], warnings: [], result: null });
        setCancelRequested(false);
      }
    } catch (cancelError) {
      setCancelRequested(false);
      setError(cancelError instanceof Error ? cancelError.message : "The conversion could not be cancelled.");
    }
  };

  const togglePause = async () => {
    if (!jobId || !job || pauseBusy || !["processing", "paused"].includes(job.status)) return;
    const shouldPause = job.status === "processing";
    setPauseBusy(true);
    setError("");
    setJob((current) => current ? { ...current, status: shouldPause ? "paused" : "processing", message: shouldPause ? "Pausing download and keeping the partial source…" : "Resuming download from the saved partial source…" } : current);
    try {
      const current = await setProcessingJobPaused(jobMode, jobId, shouldPause);
      setJob(current);
    } catch (pauseError) {
      setError(pauseError instanceof Error ? pauseError.message : "The download could not be paused or resumed.");
      try { setJob(await getProcessingJob(jobMode, jobId)); } catch { /* the normal poll will report the final state */ }
    } finally {
      setPauseBusy(false);
    }
  };

  if (!canAccess) {
    return <NotFoundPage />;
  }

  if (activeView === "history") {
    return <AppShell hideAds><Design2Page className={styles.page}><div className="tool-page-layout admin-video-tool-page">
      <div className="admin-video-heading"><div><span className="section-kicker"><span className="kicker-line" /> Private administrator tool</span><h1>Video URL to MP4</h1><p>Convert one permitted public video URL to an MP4 file.</p></div><span className="admin-access-badge"><LockKeyhole size={15} /> Admin access</span></div>
      <ToolViewTabs value={activeView} onChange={setActiveView} />
      <ToolHistory tool={TOOL_ID} includeServer={false} adsEnabled={false} />
      {toast}
    </div></Design2Page></AppShell>;
  }

  return <AppShell hideAds><Design2Page className={styles.page}><div className="tool-page-layout admin-video-tool-page">
    <div className="admin-video-heading"><div><span className="section-kicker"><span className="kicker-line" /> Private administrator tool</span><h1>Video URL to MP4</h1><p>Convert one supported video page, direct video URL, HLS manifest, or DASH manifest to MP4.</p></div><span className="admin-access-badge"><LockKeyhole size={15} /> Admin access</span></div>
    <ToolViewTabs value={activeView} onChange={setActiveView} />
    {activeView === "processing" ? <section className="tool-card admin-video-modes">
      <h2>Processing options</h2>
      <p>Video URL processing runs on the Local Agent. The website does not download, store, or convert the source video.</p>
      <ModeChoices mode={mode} setMode={setMode} localReady={localReady} />
    </section> : <>
      {job ? <VideoJobCard job={job} mode={jobMode} cancelRequested={cancelRequested} pauseBusy={pauseBusy} filename={completeFilename} onFilenameChange={setFilenameStemValue} onCancel={cancelJob} onPauseToggle={togglePause} onReset={() => { setJobId(""); setJob(null); setCancelRequested(false); setPauseBusy(false); setError(""); }} /> : <>
      <section className="admin-video-notice"><ShieldCheck size={18} /><p>Use this tool only for videos you own or have permission to download. It respects source access controls and throttling. DRM-protected or restricted sources are not processed.</p></section>
      <form className="admin-video-form tool-card" onSubmit={submitDirectUrl} data-error-message={error || undefined} data-processing-mode={processingMode || "unavailable"} data-probe-status={resolutionProbe.status} data-probe-source-url={resolutionProbe.sourceUrl || undefined} data-probe-message={resolutionProbe.message || undefined}>
        <div className="card-heading"><div><span className="card-index">01</span><h2>Video source</h2></div><span className="required-label">One video</span></div>
        <label className="field-label" htmlFor="admin-video-url">Video URL</label>
        <input id="admin-video-url" className="url-input" type="url" inputMode="url" autoComplete="url" placeholder="https://example.com/video or .m3u8 / .mpd" value={sourceUrl} onChange={(event) => { setSourceUrl(event.target.value); setCaptureUrl(event.target.value); setResolutionProbe({ status: "idle", sourceUrl: "", mode: "", resolutions: [], languages: [], message: "" }); setSelectedResolution(""); setSelectedLanguage(""); setError(""); }} disabled={busy || isWorking} required />
        <p className="admin-video-helper">Single video only. Playlist or collection URLs, private-network addresses, and unsafe redirects are rejected.</p>
        <div className="admin-video-probe-row"><button className="secondary-button" type="button" onClick={() => checkSourceFormats()} disabled={busy || isWorking || resolutionProbe.status === "probing" || !normalizedSourceUrl || !chosenModeReady}>{resolutionProbe.status === "probing" ? <><LoaderCircle className="spin" size={17} /> Checking formats…</> : <><RefreshCw size={17} /> Check formats (optional)</>}</button><span>{chosenModeReady ? "Checked by Local Agent" : "Connect the Local Agent first"}</span></div>
        {resolutionProbe.status === "probing" && <p className="admin-video-helper">Reading the available video formats. Nothing is being downloaded yet.</p>}
        {resolutionProbeReady && captureMatchesSource && captureVariantChoices.length > 0 && <CapturedVariantPicker variants={captureVariantChoices} selectedLabel={captureVariantLabel} onChange={selectCapturedVariant} disabled={busy || captureBusy || isWorking} />}
        {resolutionProbe.status === "capture" && <div className="admin-video-capture-fallback"><p className="admin-video-helper">{resolutionProbe.message} Use the existing preview window to choose the language and resolution, then click Continue here.</p><button className="secondary-button" type="button" onClick={continueCapture} disabled={!localCaptureReady || captureBusy || isWorking}>{captureBusy ? <><LoaderCircle className="spin" size={17} /> Checking preview…</> : <><RefreshCw size={17} /> Continue</>}</button></div>}
        {resolutionProbeReady && !(captureMatchesSource && captureVariantChoices.length > 0) && <FormatPicker resolutions={resolutionProbe.resolutions} languages={resolutionProbe.languages} selectedResolution={selectedResolution} setSelectedResolution={setSelectedResolution} selectedLanguage={selectedLanguage} setSelectedLanguage={setSelectedLanguage} disabled={busy || isWorking} message={resolutionProbe.message} />}
        <label className="field-label" htmlFor="admin-video-filename">MP4 file name</label>
        <div className="admin-video-filename"><input id="admin-video-filename" className="url-input" value={filenameStemValue} onChange={(event) => setFilenameStemValue(event.target.value)} disabled={busy || isWorking} /><strong>.mp4</strong></div>
        <label className="consent-checkbox"><input type="checkbox" checked={permissionConfirmed} onChange={(event) => setPermissionConfirmed(event.target.checked)} disabled={busy || isWorking} /><span>I own this content or have permission to download and convert it.</span></label>
        <ModeChoices mode={mode} setMode={setMode} localReady={localReady} />
        <p className="admin-video-helper">No application file-size limit is imposed. Downloads still follow the source provider’s access controls, available disk space, and permitted concurrency.</p>
        <div className="admin-video-actions"><button className="primary-button" type="submit" disabled={busy || isWorking || !chosenModeReady || !permissionConfirmed}>{busy ? <><LoaderCircle className="spin" size={18} /> Submitting {uploadProgress}%</> : <><Sparkles size={18} /> Convert to MP4</>}</button><span>{chosenModeReady ? "Local Agent" : "Connect a ready Local Agent"}</span></div>
      </form>
      </>}
      {toast}
    </>}
  </div></Design2Page></AppShell>;
}

function ModeChoices({ mode, setMode, localReady }) {
  useEffect(() => {
    const handleAutomationMode = (event) => {
      const nextMode = String(event.detail || "");
      if (nextMode === "local" && localReady) setMode("local");
    };
    window.addEventListener("media-toolbox:select-video-processing-mode", handleAutomationMode);
    return () => window.removeEventListener("media-toolbox:select-video-processing-mode", handleAutomationMode);
  }, [localReady, setMode]);
  const chooseMode = (nextMode, available = true) => {
    if (available) setMode(nextMode);
  };
  return <fieldset className="admin-video-mode-picker"><legend>Processing mode</legend>
    <label className={`${mode === "local" ? "selected" : ""} ${!localReady ? "unavailable" : ""}`} data-processing-mode-option="local" onClick={() => chooseMode("local", localReady)}><input type="radio" name="video-url-processing-mode" checked={mode === "local"} onChange={() => chooseMode("local", localReady)} disabled={!localReady} /><span><strong>Local Agent</strong><small>{localReady ? "Runs on this computer" : "Connect Agent with video URL converter support"}</small></span></label>
  </fieldset>;
}

function FormatPicker({ resolutions = [], languages = [], selectedResolution, setSelectedResolution, selectedLanguage, setSelectedLanguage, disabled, message }) {
  return <div className="admin-video-format-picker">
    {resolutions.length > 0 && <div className="admin-video-resolution-picker"><label className="field-label" htmlFor="admin-video-resolution">Video resolution <small>(optional)</small></label><select id="admin-video-resolution" className="select-input" value={selectedResolution} onChange={(event) => setSelectedResolution(event.target.value)} disabled={disabled}><option value="">Use source default</option>{resolutions.map((resolution) => <option key={resolution.key} value={resolution.key} data-estimated-size-bytes={resolution.estimatedSizeBytes || 0}>{resolution.label}{resolutionSizeLabel(resolution.estimatedSizeBytes)}</option>)}</select></div>}
    {languages.length > 0 && <div className="admin-video-language-picker"><label className="field-label" htmlFor="admin-video-language">Audio language <small>(optional)</small></label><select id="admin-video-language" className="select-input" value={selectedLanguage} onChange={(event) => setSelectedLanguage(event.target.value)} disabled={disabled}><option value="">Use source default</option>{languages.map((language) => <option key={language.key} value={language.value}>{language.label}</option>)}</select></div>}
    <p className="admin-video-helper">{message}</p>
  </div>;
}

function CapturedVariantPicker({ variants = [], selectedLabel, onChange, disabled }) {
  return <div className="admin-video-capture-row">
    <label className="field-label" htmlFor="admin-video-capture-variant">Preview language and resolution</label>
    <select id="admin-video-capture-variant" className="select-input" value={selectedLabel} onChange={onChange} disabled={disabled}>
      <option value="">Use the current preview selection</option>
      {variants.map((variant) => <option key={variant.label} value={variant.label}>{variant.label}</option>)}
    </select>
    <p className="admin-video-helper">Choose the same language and resolution shown in the embedded player. The Local Agent will select that player option and download the resulting stream.</p>
  </div>;
}

function VideoJobCard({ job, mode, cancelRequested, pauseBusy, filename, onFilenameChange, onCancel, onPauseToggle, onReset }) {
  const completed = job.status === "completed";
  const failed = job.status === "failed";
  const paused = job.status === "paused";
  const cancelled = job.status === "cancelled" && !cancelRequested;
  const canPause = !completed && !failed && !cancelled && Number(job.downloadedBytes || 0) <= 0 && ["processing", "paused"].includes(job.status);
  const result = job.result;
  const overallProgress = progressValue(job.progress) ?? 0;
  const phase = job.phase || {};
  const conversion = job.conversion || {};
  const conversionProgress = progressValue(conversion.progress);
  const phaseProgress = progressValue(phase.progress);
  const conversionActive = conversionProgress !== null || /conversion|remux/i.test(`${phase.label || ""} ${job.stage || ""}`);
  const detailLabel = conversionActive ? "Conversion progress" : `${phase.label || "Current phase"} progress`;
  const detailProgress = conversionActive ? conversionProgress : phaseProgress;
  const detailMessage = conversionActive
    ? (conversion.current && conversion.total ? `${readableTime(conversion.current)} of ${readableTime(conversion.total)}` : phase.message || "Preparing conversion…")
    : phase.message || job.message || "Working…";
  const downloadUrl = result ? downloadUrlWithFilename(result.downloadUrl, filename || result.filename) : "";
  const previewUrl = result?.previewUrl || (result?.downloadUrl ? `${result.downloadUrl}${result.downloadUrl.includes("?") ? "&" : "?"}preview=1` : "");
  return <section className={`job-card admin-video-job-card ${completed ? "success" : failed ? "failed" : ""}`}>
    <div className="job-topline"><span className="job-status-pill">{completed ? <CheckCircle2 size={15} /> : failed ? <AlertTriangle size={15} /> : paused ? <Play size={15} /> : <LoaderCircle className="spin" size={15} />}{completed ? "Complete" : failed ? "Needs attention" : cancelled ? "Cancelled" : paused ? "Paused" : cancelRequested ? "Cancelling" : job.status === "queued" ? "Queued" : "Processing"}</span><span className="job-id">{mode === "server" ? "Server" : "Local Agent"}</span></div>
    <h2>{completed ? "Your MP4 is ready" : failed ? "The video could not be converted" : cancelled ? "Conversion cancelled" : paused ? "Download paused" : job.stage || "Downloading video"}</h2>
    <p className="job-message">{failed ? job.error : job.message}</p>
    {!completed && !failed && !cancelled && <div className="admin-video-progress-stack">
      <div className="admin-video-progress-block">
        <div className="progress-meta"><span>Overall job progress</span><strong>{overallProgress}%</strong></div>
        <div className="progress-track"><span style={{ width: `${overallProgress}%` }} /></div>
      </div>
      <div className={`admin-video-progress-block admin-video-phase-progress ${detailProgress === null ? "indeterminate" : ""}`}>
        <div className="progress-meta"><span>{detailLabel}</span><strong>{detailProgress === null ? "In progress" : `${detailProgress}%`}</strong></div>
        <div className="progress-track"><span style={{ width: detailProgress === null ? "42%" : `${detailProgress}%` }} /></div>
        <div className="admin-video-progress-detail"><span>{detailMessage}</span>{conversionActive && conversion.current && conversion.total && <strong>{readableTime(conversion.current)} / {readableTime(conversion.total)}</strong>}</div>
      </div>
    </div>}
    {Number(job.downloadedBytes) > 0 && <div className="admin-video-downloaded-size"><span>Downloaded before conversion</span><strong>{formatBytes(job.downloadedBytes)}</strong></div>}
    <VideoJobLog logs={job.logs || []} />
    {completed && result && <>
      <div className="admin-video-preview"><div className="preview-heading"><span>MP4 preview</span><small>Review before saving the output</small></div><video controls preload="metadata" playsInline aria-label={`Preview of ${result.filename}`}><source src={previewUrl} type="video/mp4" /></video></div>
      <div className="result-summary"><div><span>Output</span><strong>{filename || result.filename}</strong></div><div><span>Source size</span><strong>{formatBytes(result.inputBytes)}</strong></div><div><span>Converted size</span><strong>{formatBytes(result.bytes)}</strong></div><div><span>Size change</span><strong>{sizeChangeLabel(result.inputBytes, result.bytes)}</strong></div>{result.durationMs != null && <div><span>Duration</span><strong>{durationLabel(result.durationMs)}</strong></div>}<div><span>Method</span><strong>{result.method || "MP4 conversion"}</strong></div></div>
      <ResultFilenameField originalFilename={result.filename} value={filenameStem(filename || result.filename)} onChange={onFilenameChange} />
      <div className="admin-video-result-actions"><a className="primary-button" href={downloadUrl} download={filename || result.filename}><Download size={17} /> Download MP4</a><a className="secondary-button" href={previewUrl} target="_blank" rel="noreferrer"><Eye size={16} /> Open preview</a></div>
      <p className="admin-video-helper">This result stays in the Local Agent Results folder until you remove it. Downloading it here removes the current result after the download completes; downloading it from History does not remove it.</p>
    </>}
    {(failed || cancelled || completed) && <button className="secondary-button" type="button" onClick={onReset}>Convert another video</button>}
    {!completed && !failed && !cancelled && <div className="admin-video-job-actions">{canPause && <button className="secondary-button" type="button" onClick={onPauseToggle} disabled={pauseBusy || cancelRequested}>{pauseBusy ? "Updating…" : paused ? <><Play size={17} /> Continue download</> : <><Pause size={17} /> Pause download</>}</button>}<button className="secondary-button" type="button" onClick={onCancel} disabled={cancelRequested}>{cancelRequested ? "Cancelling…" : "Cancel conversion"}</button></div>}
  </section>;
}
