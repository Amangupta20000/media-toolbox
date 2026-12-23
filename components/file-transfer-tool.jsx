"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { sha256 } from "@noble/hashes/sha2.js";
import { AlertTriangle, Camera, CheckCircle2, Clipboard, Download, FileDown, Link2, LoaderCircle, LockKeyhole, Pause, RotateCcw, ScanLine, ShieldCheck, Smartphone, Wifi, X } from "lucide-react";
import { AppShell } from "./app-shell.jsx";
import { Design2Page } from "./design2-page.jsx";
import { formatBytes } from "./file-dropzone.jsx";
import { pushAnalyticsEvent } from "../lib/analytics.js";
import {
  FILE_TRANSFER_SESSION_TTL_MS,
  assembleTransferFrames,
  browserSupportsFileTransfer,
  bytesToHuman,
  confirmationCode,
  createAnswerPayload,
  createOfferPayload,
  createOfferQrFrames,
  createTransferNonce,
  createTransferSessionId,
  encodeAnswerPayload,
  isTransferSecureContext,
  normalizeTransferFileMetadata,
  parseTransferInput,
  splitPayloadFrame,
  transferProgressLabel,
} from "../lib/file-transfer-protocol.js";
import {
  FILE_TRANSFER_SIGNAL_POLL_TIMEOUT_MS,
  FILE_TRANSFER_SIGNAL_POLL_MS,
  cancelSignalingSession,
  claimSignalingSession,
  createSignalingSession,
  pairingCodeFromLocation,
  pairingUrl,
  submitSignalingAnswer,
  waitForSignalingAnswer,
} from "../lib/file-transfer-signaling.js";
import {
  applyAnswer,
  channelMessage,
  closeTransferConnection,
  createAnswerConnection,
  createOfferConnection,
  sendControl,
  sendFileChunks,
  waitForOfferChannels,
} from "../lib/file-transfer-webrtc.js";
import { createReceiverWriter, downloadTransferResult, revokeTransferResult } from "../lib/file-transfer-storage.js";

const EMPTY_PROGRESS = { bytes: 0, total: 0, speed: 0, eta: 0 };

function errorMessage(error, fallback = "The transfer could not continue.") {
  if (error?.name === "AbortError") return "The save dialog was canceled.";
  return error instanceof Error ? error.message : fallback;
}
function hashHex(hash) {
  return Array.from(hash.digest()).map((value) => value.toString(16).padStart(2, "0")).join("");
}
function formatSpeed(bytesPerSecond) {
  if (!bytesPerSecond) return "Waiting for data";
  return bytesToHuman(bytesPerSecond) + "/s";
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "Calculating ETA";
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60);
  return minutes ? minutes + "m " + remainder + "s remaining" : remainder + "s remaining";
}

function modeLabel(mode) {
  return mode === "wifi" ? "Same Wi‑Fi" : "Internet P2P";
}

function transferStage(status) {
  if (status === "completed") return 4;
  if (status === "transferring" || status === "verifying") return 3;
  if (status === "waiting-answer" || status === "waiting-sender" || status === "offer-ready") return 2;
  if (status === "pairing" || status === "receiving-offer" || status === "receiving-code") return 1;
  return 0;
}

function QrCanvas({ value, label }) {
  const canvasRef = useRef(null);
  const [renderError, setRenderError] = useState("");
  useEffect(() => {
    let active = true;
    if (!value || !canvasRef.current) return undefined;
    QRCode.toCanvas(canvasRef.current, value, { width: 286, margin: 2, errorCorrectionLevel: "M", color: { dark: "#102034", light: "#ffffff" } }, (error) => {
      if (active && error) setRenderError("This QR code could not be rendered. Use Copy code below.");
    });
    return () => { active = false; };
  }, [value]);
  return <div className="file-transfer-qr-wrap" data-transfer-code={value || undefined}>
    {renderError ? <div className="file-transfer-qr-error"><AlertTriangle size={17} />{renderError}</div> : <canvas ref={canvasRef} aria-label={label} />}
  </div>;
}

function QrScanner({ onDecoded, onClose }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const frameRef = useRef(0);
  const streamRef = useRef(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const scan = () => {
      if (!active) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video?.readyState >= 2 && canvas) {
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (width && height) {
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(video, 0, 0, width, height);
          const result = jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: "attemptBoth" });
          if (result?.data) {
            active = false;
            onDecoded(result.data);
            return;
          }
        }
      }
      frameRef.current = requestAnimationFrame(scan);
    };
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera scanning is unavailable in this browser. Use the image or copy/paste fallback.");
      return undefined;
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false }).then((stream) => {
      if (!active) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => undefined);
      }
      frameRef.current = requestAnimationFrame(scan);
    }).catch((cameraError) => setError(cameraError?.name === "NotAllowedError" ? "Camera permission was denied. Use the image or copy/paste fallback." : "The camera could not be opened."));
    return () => {
      active = false;
      cancelAnimationFrame(frameRef.current);
      streamRef.current?.getTracks?.().forEach((track) => track.stop());
    };
  }, [onDecoded]);

  return <div className="file-transfer-scanner" role="dialog" aria-modal="true" aria-label="Scan answer QR code">
    <div className="file-transfer-scanner-card">
      <div className="file-transfer-scanner-heading"><div><span className="section-kicker"><span className="kicker-line" /> Scan answer</span><h2>Point the camera at the receiver’s QR</h2></div><button className="icon-button" type="button" onClick={onClose} aria-label="Close scanner"><X size={18} /></button></div>
      {error ? <div className="error-banner"><AlertTriangle size={17} /><span>{error}</span></div> : <div className="file-transfer-camera"><video ref={videoRef} playsInline muted aria-label="QR scanner camera" /><div className="file-transfer-camera-frame"><ScanLine size={35} /></div></div>}
      <canvas ref={canvasRef} className="file-transfer-hidden-canvas" />
      <p className="file-transfer-scanner-note">If the camera is unavailable, close this window and use Upload QR image or Paste answer code.</p>
      <button className="secondary-button" type="button" onClick={onClose}>Close scanner</button>
    </div>
  </div>;
}

function Stepper({ status }) {
  const current = transferStage(status);
  const steps = [["01", "Choose", "Select a file"], ["02", "Pair", "Exchange QR codes"], ["03", "Transfer", "Stream the file"], ["04", "Finish", "Verify the result"]];
  return <div className="file-transfer-stepper" aria-label="Transfer progress">
    {steps.map(([number, title, description], index) => <div className={"file-transfer-step " + (index < current ? "complete " : "") + (index === current ? "active" : "")} key={number}><span>{index < current ? <CheckCircle2 size={15} /> : number}</span><div><strong>{title}</strong><small>{description}</small></div></div>)}
  </div>;
}

function CodeActions({ value }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      window.prompt("Copy this transfer code", value);
    }
  };
  return <div className="file-transfer-code-actions"><button className="secondary-button" type="button" onClick={copy}><Clipboard size={16} /> Copy code</button></div>;
}

export function FileTransferTool() {
  const [source, setSource] = useState(null);
  const [mode, setMode] = useState("internet");
  const [role, setRole] = useState("sender");
  const [status, setStatus] = useState("idle");
  const [offerPayload, setOfferPayload] = useState(null);
  const [incomingOffer, setIncomingOffer] = useState(null);
  const [offerFrames, setOfferFrames] = useState([]);
  const [answerFrames, setAnswerFrames] = useState([]);
  const [frameIndex, setFrameIndex] = useState(0);
  const [answerInput, setAnswerInput] = useState("");
  const [pairingInput, setPairingInput] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [signalTransport, setSignalTransport] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [peerConfirmed, setPeerConfirmed] = useState(false);
  const [channelsReady, setChannelsReady] = useState(false);
  const [progress, setProgress] = useState(EMPTY_PROGRESS);
  const [result, setResult] = useState(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [error, setError] = useState("");
  const [frameNotice, setFrameNotice] = useState("");
  const [lastEvent, setLastEvent] = useState("");
  const peerRef = useRef(null);
  const channelsRef = useRef(null);
  const answerPeerRef = useRef(null);
  const signalingCredentialsRef = useRef(null);
  const signalPollAbortRef = useRef(null);
  const pairingAutoClaimRef = useRef("");
  const writerRef = useRef(null);
  const abortRef = useRef(null);
  const sourceRef = useRef(null);
  const offerPayloadRef = useRef(null);
  const incomingOfferRef = useRef(null);
  const answerPayloadRef = useRef(null);
  const confirmationRef = useRef("");
  const confirmedRef = useRef(false);
  const peerConfirmedRef = useRef(false);
  const transferStartedRef = useRef(false);
  const answerFramesRef = useRef([]);
  const receiveQueueRef = useRef(Promise.resolve());
  const receivedBytesRef = useRef(0);
  const receiveHashRef = useRef(null);
  const sendHashRef = useRef(null);
  const progressStartRef = useRef(0);
  const lastProgressRenderRef = useRef(0);

  const currentQr = offerFrames.length && role === "sender" ? offerFrames[frameIndex % offerFrames.length] : answerFrames[frameIndex % Math.max(1, answerFrames.length)];
  const currentQrLabel = role === "sender" ? "QR code containing the file transfer offer" : "QR code containing the file transfer answer";
  const currentFile = source || incomingOffer?.file;
  useEffect(() => {
    sourceRef.current = source;
    offerPayloadRef.current = offerPayload;
    incomingOfferRef.current = incomingOffer;
    confirmedRef.current = confirmed;
    peerConfirmedRef.current = peerConfirmed;
    confirmationRef.current = confirmation;
  }, [source, offerPayload, incomingOffer, confirmed, peerConfirmed, confirmation]);

  useEffect(() => {
    if (offerFrames.length < 2 && answerFrames.length < 2) return undefined;
    const timer = window.setInterval(() => setFrameIndex((value) => value + 1), 2200);
    return () => window.clearInterval(timer);
  }, [answerFrames.length, offerFrames.length]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    try {
      const code = pairingCodeFromLocation(window.location.href);
      if (code) {
        setRole("receiver");
        setPairingInput(code);
        setStatus("receiving-code");
        return undefined;
      }
      const parsed = parseTransferInput(window.location.href);
      if (parsed.kind === "offer") {
        setRole("receiver");
        setIncomingOffer(parsed.payload);
        setMode(parsed.payload.mode);
        setStatus("receiving-offer");
        return undefined;
      }
      if (parsed.kind === "frame") {
        const key = "media-toolbox-transfer-frame-" + parsed.frame.frameId;
        const prior = JSON.parse(window.sessionStorage.getItem(key) || "[]");
        const frames = [...prior, parsed.frame];
        const assembled = assembleTransferFrames(frames);
        window.sessionStorage.setItem(key, JSON.stringify(frames.slice(-assembled?.total || 20)));
        setRole("receiver");
        if (!assembled?.complete) {
          setStatus("receiving-offer");
          setFrameNotice("Scan frame " + parsed.frame.index + " of " + parsed.frame.total + " with the same phone.");
          return undefined;
        }
        const completed = parseTransferInput(assembled.value);
        if (completed.kind !== "offer") throw new Error("The QR frames did not contain a file offer.");
        setIncomingOffer(completed.payload);
        setMode(completed.payload.mode);
        setStatus("receiving-offer");
      }
    } catch (parseError) {
      if (window.location.hash) setError(errorMessage(parseError, "This QR code could not be opened."));
    }
    return undefined;
  }, []);

  useEffect(() => () => {
    abortRef.current?.abort?.();
    writerRef.current?.abort?.().catch?.(() => undefined);
    if (result) revokeTransferResult(result);
    closeTransferConnection(peerRef.current, channelsRef.current?.controlChannel, channelsRef.current?.fileChannel);
    closeTransferConnection(answerPeerRef.current);
  }, [result]);

  const reset = () => {
    signalPollAbortRef.current?.abort?.();
    if (signalingCredentialsRef.current?.senderToken) cancelSignalingSession(signalingCredentialsRef.current).catch(() => undefined);
    abortRef.current?.abort?.();
    writerRef.current?.abort?.().catch?.(() => undefined);
    if (result) revokeTransferResult(result);
    closeTransferConnection(peerRef.current, channelsRef.current?.controlChannel, channelsRef.current?.fileChannel);
    closeTransferConnection(answerPeerRef.current);
    peerRef.current = null;
    answerPeerRef.current = null;
    channelsRef.current = null;
    signalingCredentialsRef.current = null;
    pairingAutoClaimRef.current = "";
    transferStartedRef.current = false;
    answerFramesRef.current = [];
    writerRef.current = null;
    setSource(null);
    setOfferPayload(null);
    setIncomingOffer(null);
    setOfferFrames([]);
    setAnswerFrames([]);
    setFrameIndex(0);
    setAnswerInput("");
    setPairingInput("");
    setPairingCode("");
    setSignalTransport("");
    setConfirmation("");
    setConfirmed(false);
    setPeerConfirmed(false);
    setChannelsReady(false);
    setProgress(EMPTY_PROGRESS);
    setResult(null);
    setError("");
    setFrameNotice("");
    setLastEvent("");
    setStatus("idle");
    setRole("sender");
    if (typeof window !== "undefined") window.history.replaceState(null, "", "/file-transfer");
  };

  const chooseFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setSource(file);
    setError("");
    setLastEvent("");
    pushAnalyticsEvent("file_transfer_input_selected", { tool: "file-transfer", mode, role: "sender" });
  };

  const applySenderAnswer = async (answer) => {
    if (!offerPayloadRef.current || answer.sessionId !== offerPayloadRef.current.sessionId || answer.nonce !== offerPayloadRef.current.nonce || answer.mode !== offerPayloadRef.current.mode) throw new Error("This answer belongs to a different transfer.");
    await applyAnswer(peerRef.current, answer.sdp);
    answerPayloadRef.current = answer;
    const code = confirmationCode(offerPayloadRef.current.sessionId, offerPayloadRef.current.sdp, answer.sdp);
    setConfirmation(code);
    confirmationRef.current = code;
    setStatus("waiting-answer");
    setAnswerInput("");
    setScannerOpen(false);
    await attachSenderChannels(channelsRef.current);
    sendSenderReady();
  };

  const pollHostedAnswer = (credentials, offer) => {
    signalPollAbortRef.current?.abort?.();
    const controller = new AbortController();
    signalPollAbortRef.current = controller;
    waitForSignalingAnswer(credentials, {
      signal: controller.signal,
      pollMs: FILE_TRANSFER_SIGNAL_POLL_MS,
      timeoutMs: FILE_TRANSFER_SIGNAL_POLL_TIMEOUT_MS,
      onPending: () => setLastEvent("Waiting for the recipient to enter the pairing code…"),
    }).then(({ answer }) => applySenderAnswer({
      sessionId: offer.sessionId,
      nonce: offer.nonce,
      expiresAt: offer.expiresAt,
      mode: offer.mode,
      sdp: answer.sdp,
    })).catch((pollError) => {
      if (pollError?.name === "AbortError") return;
      setStatus("offer-ready");
      setError(errorMessage(pollError, "The recipient could not be reached. Create a new pairing code."));
    });
  };

  const createOffer = async () => {
    if (!source) {
      setError("Choose a file first.");
      return;
    }
    if (!browserSupportsFileTransfer()) {
      setError("This browser does not support direct browser transfers. Try a current Chrome, Edge, Firefox, or Safari browser.");
      return;
    }
    if (!isTransferSecureContext()) {
      setError("File transfer requires an HTTPS website or localhost.");
      return;
    }
    setError("");
    setRole("sender");
    setStatus("pairing");
    try {
      const sessionId = createTransferSessionId();
      const nonce = createTransferNonce();
      const expiresAt = Date.now() + FILE_TRANSFER_SESSION_TTL_MS;
      const connection = await createOfferConnection({ mode, sessionId, nonce, file: source });
      peerRef.current = connection.peerConnection;
      channelsRef.current = { controlChannel: connection.controlChannel, fileChannel: connection.fileChannel };
      const payload = createOfferPayload({ sessionId, nonce, expiresAt, mode, file: source, sdp: connection.sdp });
      let hosted = null;
      try {
        hosted = await createSignalingSession(payload);
        if (!hosted?.sessionId || !hosted?.pairingCode || !hosted?.senderToken) throw new Error("The pairing service returned an incomplete session.");
      } catch (signalError) {
        const qr = createOfferQrFrames(payload);
        setSignalTransport("manual");
        setOfferPayload(payload);
        offerPayloadRef.current = payload;
        setOfferFrames(qr.frames);
        setFrameIndex(0);
        setStatus("offer-ready");
        setError("Short-code pairing is unavailable right now. Use the manual QR fallback below.");
        pushAnalyticsEvent("file_transfer_pairing_started", { tool: "file-transfer", mode, role: "sender", transport: "manual" });
        connection.peerConnection.addEventListener("connectionstatechange", () => {
          if (["failed", "disconnected", "closed"].includes(connection.peerConnection.connectionState)) setError("Direct connection unavailable without relay. Create a new pair and try again.");
        });
        return;
      }
      const hostedPayload = { ...payload, expiresAt: Number(hosted.expiresAt || payload.expiresAt) };
      const url = pairingUrl(hosted.pairingCode);
      setSignalTransport("hosted");
      setPairingCode(hosted.pairingCode);
      setOfferPayload(hostedPayload);
      offerPayloadRef.current = hostedPayload;
      setOfferFrames([url]);
      setFrameIndex(0);
      setStatus("offer-ready");
      signalingCredentialsRef.current = { sessionId: hosted.sessionId, senderToken: hosted.senderToken };
      pollHostedAnswer(signalingCredentialsRef.current, hostedPayload);
      pushAnalyticsEvent("file_transfer_pairing_started", { tool: "file-transfer", mode, role: "sender", transport: "hosted" });
      connection.peerConnection.addEventListener("connectionstatechange", () => {
        if (["failed", "disconnected", "closed"].includes(connection.peerConnection.connectionState)) setError("Direct connection unavailable without relay. Create a new pair and try again.");
      });
    } catch (createError) {
      setStatus("idle");
      setError(errorMessage(createError, "The transfer offer could not be created."));
    }
  };

  const attachSenderChannels = async (connection) => {
    channelsRef.current = connection;
    await waitForOfferChannels(connection.controlChannel, connection.fileChannel);
    setChannelsReady(true);
    channelMessage(connection.controlChannel, (data) => {
      const message = JSON.parse(String(data || "{}"));
      if (message.type === "receiver-ready" && message.code === confirmationRef.current) {
        setPeerConfirmed(true);
        peerConfirmedRef.current = true;
      }
      if (message.type === "complete-ack") {
        setStatus("completed");
        setLastEvent("The receiver verified the file.");
        pushAnalyticsEvent("file_transfer_completed", { tool: "file-transfer", mode: offerPayloadRef.current?.mode || mode, role: "sender" });
      }
      if (message.type === "error") setError(message.message || "The receiver stopped the transfer.");
    });
  };

  const sendSenderReady = () => {
    const channels = channelsRef.current;
    if (!channels || !confirmedRef.current || !confirmationRef.current) return;
    sendControl(channels.controlChannel, { type: "sender-ready", code: confirmationRef.current });
  };

  const startSenderTransfer = async () => {
    if (transferStartedRef.current || role !== "sender" || !sourceRef.current || !channelsRef.current || !confirmedRef.current || !peerConfirmedRef.current) return;
    transferStartedRef.current = true;
    setStatus("transferring");
    abortRef.current = new AbortController();
    sendHashRef.current = sha256.create();
    progressStartRef.current = Date.now();
    sendControl(channelsRef.current.controlChannel, { type: "file-meta", file: normalizeTransferFileMetadata(sourceRef.current) });
    try {
      const bytes = await sendFileChunks({
        file: sourceRef.current,
        fileChannel: channelsRef.current.fileChannel,
        signal: abortRef.current.signal,
        onChunk: (chunk) => sendHashRef.current.update(chunk),
        onProgress: updateProgress,
      });
      setStatus("verifying");
      sendControl(channelsRef.current.fileChannel, { type: "complete", bytes, hash: hashHex(sendHashRef.current) });
      setLastEvent("All chunks sent. Waiting for receiver verification.");
    } catch (sendError) {
      if (sendError?.name === "AbortError") return;
      setStatus("idle");
      setError(errorMessage(sendError, "The file could not be sent."));
      sendControl(channelsRef.current?.controlChannel, { type: "error", message: errorMessage(sendError) });
      pushAnalyticsEvent("file_transfer_failed", { tool: "file-transfer", mode: offerPayloadRef.current?.mode || mode, role: "sender" });
    }
  };

  const handleSenderAnswer = async (value) => {
    try {
      const parsed = parseTransferInput(value);
      if (parsed.kind !== "answer") throw new Error("Paste the recipient’s answer QR code.");
      await applySenderAnswer(parsed.payload);
    } catch (answerError) {
      setError(errorMessage(answerError, "The answer QR could not be read."));
    }
  };

  const handleQrImage = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const image = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      image.close?.();
      const decoded = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "attemptBoth" });
      if (!decoded?.data) throw new Error("No readable QR code was found in that image.");
      handleScannedValue(decoded.data);
    } catch (imageError) {
      setError(errorMessage(imageError, "The QR image could not be read."));
    }
  };

  const handleScannedValue = (value) => {
    try {
      if (role === "sender") {
        const parsed = parseTransferInput(value);
        if (parsed.kind === "frame") {
          answerFramesRef.current = [...answerFramesRef.current, parsed.frame];
          const assembled = assembleTransferFrames(answerFramesRef.current);
          if (!assembled?.complete) {
            setFrameNotice("Scan answer frame " + parsed.frame.index + " of " + parsed.frame.total + ".");
            return;
          }
          handleSenderAnswer(assembled.value);
          return;
        }
        handleSenderAnswer(value);
      }
    } catch (scanError) {
      setError(errorMessage(scanError, "The answer QR could not be read."));
    }
  };

  const startReceiver = async () => {
    if (!incomingOffer) return;
    setError("");
    setStatus("pairing");
    try {
      const writer = await createReceiverWriter({ filename: incomingOffer.file.name, type: incomingOffer.file.type, size: incomingOffer.file.size });
      writerRef.current = writer;
      receiveHashRef.current = sha256.create();
      const answerConnection = await createAnswerConnection({ mode: incomingOffer.mode, offerSdp: incomingOffer.sdp, sessionId: incomingOffer.sessionId, nonce: incomingOffer.nonce });
      answerPeerRef.current = answerConnection.peerConnection;
      const answer = createAnswerPayload({ sessionId: incomingOffer.sessionId, nonce: incomingOffer.nonce, expiresAt: incomingOffer.expiresAt, mode: incomingOffer.mode, sdp: answerConnection.sdp });
      answerPayloadRef.current = answer;
      const code = confirmationCode(incomingOffer.sessionId, incomingOffer.sdp, answer.sdp);
      setConfirmation(code);
      confirmationRef.current = code;
      if (signalTransport === "hosted" && signalingCredentialsRef.current?.receiverToken) {
        await submitSignalingAnswer({ sessionId: incomingOffer.sessionId, receiverToken: signalingCredentialsRef.current.receiverToken, answer: { sdp: answer.sdp, mode: answer.mode } });
        setAnswerFrames([]);
        setLastEvent("Answer sent. Waiting for the sender’s direct connection…");
      } else {
        setAnswerFrames(splitPayloadFrame(encodeAnswerPayload(answer)));
      }
      setFrameIndex(0);
      setStatus("waiting-sender");
      answerConnection.channelsPromise.then(async (channels) => {
        await waitForOfferChannels(channels.controlChannel, channels.fileChannel);
        channelsRef.current = channels;
        setChannelsReady(true);
        channelMessage(channels.controlChannel, (data) => handleReceiverControl(data, channels));
        attachReceiverFileChannel();
      }).catch((channelError) => setError(errorMessage(channelError, "Direct connection unavailable without relay. Create a new pairing code and try again.")));
      pushAnalyticsEvent("file_transfer_pairing_started", { tool: "file-transfer", mode: incomingOffer.mode, role: "receiver" });
    } catch (receiverError) {
      writerRef.current?.abort?.().catch?.(() => undefined);
      writerRef.current = null;
      setStatus("receiving-offer");
      setError(errorMessage(receiverError, "The receiver could not prepare a save location."));
    }
  };

  const claimPairing = async () => {
    const code = String(pairingInput || "").replace(/\D/g, "").slice(0, 6);
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the six-digit pairing code.");
      return;
    }
    pairingAutoClaimRef.current = code;
    setError("");
    setStatus("pairing");
    try {
      const claimed = await claimSignalingSession(code);
      signalingCredentialsRef.current = { sessionId: claimed.sessionId, receiverToken: claimed.receiverToken };
      setPairingCode(code);
      setSignalTransport("hosted");
      setRole("receiver");
      setIncomingOffer(claimed.offer);
      setMode(claimed.offer.mode);
      setStatus("receiving-offer");
      setLastEvent("Pairing code accepted. Review the incoming file before accepting.");
    } catch (claimError) {
      pairingAutoClaimRef.current = "";
      setStatus("receiving-code");
      setError(errorMessage(claimError, "That pairing code could not be found."));
    }
  };

  useEffect(() => {
    if (pairingInput.length === 6 && status === "receiving-code" && pairingAutoClaimRef.current !== pairingInput) claimPairing();
  }, [pairingInput, status, claimPairing]);

  const cancelTransfer = () => {
    signalPollAbortRef.current?.abort?.();
    if (signalingCredentialsRef.current?.senderToken) cancelSignalingSession(signalingCredentialsRef.current).catch(() => undefined);
    abortRef.current?.abort?.();
    setStatus("idle");
    setLastEvent("Transfer canceled.");
  };

  const sendReceiverReady = () => {
    if (!channelsRef.current || !confirmedRef.current || !confirmationRef.current) return;
    sendControl(channelsRef.current.controlChannel, { type: "receiver-ready", code: confirmationRef.current });
  };

  const handleReceiverControl = (data, channels) => {
    const message = JSON.parse(String(data || "{}"));
    if (message.type === "sender-ready" && message.code === confirmationRef.current) {
      setPeerConfirmed(true);
      peerConfirmedRef.current = true;
      sendReceiverReady();
    }
    if (message.type === "file-meta") {
      setStatus("transferring");
      receiveHashRef.current = sha256.create();
      receivedBytesRef.current = 0;
      progressStartRef.current = Date.now();
    }
    if (message.type === "complete") {
      receiveQueueRef.current = receiveQueueRef.current.then(async () => {
        setStatus("verifying");
        const actualHash = hashHex(receiveHashRef.current);
        if (Number(message.bytes) !== receivedBytesRef.current || String(message.hash) !== actualHash) throw new Error("The received file failed integrity verification.");
        const saved = await writerRef.current.close();
        setResult(saved);
        setStatus("completed");
        setLastEvent("The receiver verified the file.");
        sendControl(channels.controlChannel, { type: "complete-ack" });
        pushAnalyticsEvent("file_transfer_completed", { tool: "file-transfer", mode: incomingOfferRef.current?.mode || mode, role: "receiver" });
      }).catch((receiveError) => {
        setStatus("idle");
        setError(errorMessage(receiveError, "The received file could not be verified."));
        sendControl(channels.controlChannel, { type: "error", message: errorMessage(receiveError) });
        writerRef.current?.abort?.().catch?.(() => undefined);
        pushAnalyticsEvent("file_transfer_failed", { tool: "file-transfer", mode: incomingOfferRef.current?.mode || mode, role: "receiver" });
      });
    }
    if (message.type === "error") setError(message.message || "The sender stopped the transfer.");
  };

  const attachReceiverFileChannel = () => {
    const channel = channelsRef.current?.fileChannel;
    if (!channel || channel.__mediaToolboxAttached) return;
    channel.__mediaToolboxAttached = true;
    channelMessage(channel, (data) => {
      if (typeof data === "string") {
        handleReceiverControl(data, channelsRef.current);
        return;
      }
      receiveQueueRef.current = receiveQueueRef.current.then(async () => {
        const chunk = data instanceof ArrayBuffer ? new Uint8Array(data) : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(data);
        const total = incomingOfferRef.current?.file?.size || 0;
        if (receivedBytesRef.current + chunk.byteLength > total) throw new Error("The sender sent more data than the selected file size.");
        await writerRef.current.write(chunk);
        receiveHashRef.current?.update(chunk);
        receivedBytesRef.current += chunk.byteLength;
        updateProgress(receivedBytesRef.current, total);
      }).catch((receiveError) => {
        setError(errorMessage(receiveError, "The received file could not be written."));
        sendControl(channelsRef.current?.controlChannel, { type: "error", message: errorMessage(receiveError) });
      });
    });
  };

  useEffect(() => {
    if (role === "receiver" && channelsReady) {
      attachReceiverFileChannel();
      if (confirmed && confirmation) sendReceiverReady();
    }
    if (role === "sender" && channelsReady && confirmed && peerConfirmed) startSenderTransfer();
  }, [channelsReady, confirmed, peerConfirmed, role]);

  const updateProgress = (bytes, total) => {
    const now = Date.now();
    if (bytes !== total && now - lastProgressRenderRef.current < 220) return;
    lastProgressRenderRef.current = now;
    const elapsed = Math.max(0.001, (now - (progressStartRef.current || now)) / 1000);
    const speed = bytes / elapsed;
    setProgress({ bytes, total, speed, eta: speed ? Math.max(0, (total - bytes) / speed) : 0 });
  };

  const confirmPairing = (event) => {
    const nextValue = event?.target?.checked ?? true;
    setConfirmed(nextValue);
    confirmedRef.current = nextValue;
    if (!nextValue) return;
    if (role === "sender") sendSenderReady();
    else sendReceiverReady();
  };

  const downloadResult = () => downloadTransferResult(result);

  const readyToCreateOffer = Boolean(source) && status === "idle";
  const receiverReady = Boolean(incomingOffer && status === "receiving-offer");
  const statusCopy = {
    idle: "Choose a file to begin.",
    pairing: "Preparing a direct connection…",
    "receiving-code": "Enter the sender’s six-digit code.",
    "offer-ready": signalTransport === "hosted" ? "Share the small QR or six-digit code with the receiver." : "Show this QR to the receiver.",
    "waiting-answer": "Waiting for the direct connection to open.",
    "receiving-offer": "Review the incoming file before accepting it.",
    "waiting-sender": signalTransport === "hosted" ? "Answer sent. Waiting for the direct connection to open." : "Show this answer QR to the sender.",
    transferring: "Streaming the file directly between browsers.",
    verifying: "Checking the received bytes and final hash.",
    completed: "Transfer complete and verified.",
  }[status] || "Ready";

  return <AppShell>
    <Design2Page className="design2-file-transfer"><div className="tool-page-layout file-transfer-page">
      <div className="page-heading"><div><div className="section-kicker"><span className="kicker-line" /> Private peer-to-peer sharing</div><h1>Transfer a file with a small code</h1><p>Connect two browsers directly and stream the file as it is read. Nothing is uploaded to this website, and a 3 GB file is never held as one giant browser blob.</p></div><div className="heading-note"><LockKeyhole size={16} /><span>No file upload or storage server</span></div></div>
      <Stepper status={status} />
      <section className="file-transfer-privacy-note"><ShieldCheck size={18} /><div><strong>Direct connection privacy</strong><span>The file is sent directly between the two devices. Your browsers may see each other’s network address, and Internet mode uses public STUN only to discover that address. The file does not pass through STUN.</span></div></section>

      {role === "sender" && status === "idle" && <div className="file-transfer-workspace">
        <section className="tool-card file-transfer-card"><div className="card-heading"><div><span className="card-index">01</span><h2>Choose a file</h2></div><span className="required-label">Required</span></div><label className="file-transfer-picker"><FileDown size={25} /><strong>{source ? source.name : "Select any file"}</strong><span>{source ? formatBytes(source.size) + " · ready to pair" : "Your file stays on this device"}</span><input type="file" onChange={chooseFile} /></label>{source && <button className="file-transfer-clear" type="button" onClick={() => setSource(null)}><X size={14} /> Remove file</button>}<div className="file-transfer-mode-heading"><h3>How are the devices connected?</h3><span>Choose before generating the code</span></div><div className="file-transfer-mode-grid"><button type="button" className={mode === "internet" ? "selected" : ""} onClick={() => setMode("internet")}><Wifi size={19} /><strong>Internet P2P</strong><small>For devices on different networks. Direct-only; some restrictive networks may block it.</small></button><button type="button" className={mode === "wifi" ? "selected" : ""} onClick={() => setMode("wifi")}><Smartphone size={19} /><strong>Same Wi‑Fi</strong><small>For nearby devices on one trusted Wi‑Fi network. Pairing metadata is temporary; the file remains direct.</small></button></div><div className="info-note"><ShieldCheck size={16} /><span>The small QR contains only a short-lived pairing code, never the file contents. It expires after ten minutes.</span></div></section>
        <section className="tool-card file-transfer-start-card"><div className="file-transfer-start-icon"><Link2 size={24} /></div><h2>Ready to pair</h2><p>Generate a small one-time QR and six-digit code. The recipient approves the file, then both browsers connect directly.</p><button className="primary-button" type="button" onClick={createOffer} disabled={!readyToCreateOffer}><Link2 size={18} /> Generate pairing code</button><button className="secondary-button" type="button" onClick={() => { setRole("receiver"); setStatus("receiving-code"); }}><Smartphone size={17} /> I’m receiving a file</button></section>
      </div>}

      {role === "receiver" && !incomingOffer && ["idle", "receiving-code", "pairing"].includes(status) && <section className="tool-card file-transfer-incoming-card file-transfer-code-entry"><div className="card-heading"><div><span className="card-index">01</span><h2>Enter pairing code</h2></div><span className="required-label">Receiver</span></div><p className="card-description">Scan the sender’s small QR or enter the six-digit code shown on their screen.</p><label className="file-transfer-paste-label" htmlFor="pairing-code">Six-digit code</label><input id="pairing-code" className="file-transfer-short-code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={pairingInput} onChange={(event) => setPairingInput(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000 000" /><button className="primary-button" type="button" onClick={claimPairing} disabled={pairingInput.replace(/\D/g, "").length !== 6 || status === "pairing"}><Link2 size={18} /> Find incoming file</button><button className="secondary-button" type="button" onClick={reset}><RotateCcw size={16} /> Send a file instead</button></section>}

      {role === "receiver" && incomingOffer && ["receiving-offer", "pairing"].includes(status) && <section className="tool-card file-transfer-incoming-card"><div className="card-heading"><div><span className="card-index">01</span><h2>Incoming file</h2></div><span className="required-label">Review first</span></div><div className="file-transfer-incoming-file"><FileDown size={25} /><div><strong>{incomingOffer.file.name}</strong><span>{bytesToHuman(incomingOffer.file.size)} · {modeLabel(incomingOffer.mode)}</span></div></div><p className="card-description">This file has not been received yet. Accepting creates an encrypted direct connection with the sender’s browser.</p><div className="file-transfer-warning"><AlertTriangle size={17} /><span>Only accept files from someone you trust. Direct connections can reveal network addresses to both participants.</span></div><button className="primary-button" type="button" onClick={startReceiver} disabled={!receiverReady}><ShieldCheck size={18} /> {signalTransport === "hosted" ? "Accept and connect directly" : "Accept and create answer QR"}</button></section>}

      {((role === "sender" && offerFrames.length && ["offer-ready", "waiting-answer", "verifying", "completed"].includes(status)) || (role === "receiver" && (answerFrames.length || signalTransport === "hosted") && ["waiting-sender", "verifying", "completed"].includes(status))) && <section className="file-transfer-pairing-layout">
        <section className="tool-card file-transfer-qr-card"><div className="card-heading"><div><span className="card-index">02</span><h2>{role === "sender" ? (signalTransport === "hosted" ? "Share this pairing QR" : "Share this offer QR") : "Send this answer QR"}</h2></div><span className="optional-label">{modeLabel(role === "sender" ? mode : incomingOffer?.mode)}</span></div>{role === "receiver" && signalTransport === "hosted" ? <div className="file-transfer-signal-waiting"><CheckCircle2 size={28} /><strong>Answer sent automatically</strong><span>The sender’s browser is receiving your answer.</span></div> : <><QrCanvas value={currentQr} label={currentQrLabel} /><strong className="file-transfer-qr-caption">{signalTransport === "hosted" && role === "sender" ? "Small QR · enter code manually if needed" : (offerFrames.length > 1 || answerFrames.length > 1 ? "QR " + ((frameIndex % (offerFrames.length || answerFrames.length)) + 1) + " of " + (offerFrames.length || answerFrames.length) : "One-time pairing code")}</strong>{(offerFrames.length > 1 || answerFrames.length > 1) && <p className="file-transfer-frame-note">Keep scanning each numbered QR frame with the same device. The receiver page will assemble them automatically.</p>}{signalTransport === "hosted" && role === "sender" && <div className="file-transfer-short-code" data-pairing-code={pairingCode}><span>Pairing code</span><strong>{pairingCode.slice(0, 3) + " " + pairingCode.slice(3)}</strong></div>}<CodeActions value={signalTransport === "hosted" && role === "sender" ? pairingCode : (currentQr || "")} /></>}</section>
        <section className="tool-card file-transfer-pairing-card">{role === "sender" && signalTransport === "hosted" ? <><div className="card-heading"><div><span className="card-index">03</span><h2>Waiting for recipient</h2></div><span className="optional-label">Automatic signaling</span></div><p className="card-description">The recipient can scan the small QR or enter the six-digit code. Their answer will arrive automatically.</p></> : role === "sender" ? <><div className="card-heading"><div><span className="card-index">03</span><h2>Scan the answer</h2></div><span className="optional-label">Sender action</span></div><p className="card-description">After the recipient accepts, scan the answer QR shown on their device.</p><button className="primary-button" type="button" onClick={() => setScannerOpen(true)} disabled={status !== "offer-ready" && status !== "waiting-answer"}><Camera size={18} /> Scan answer QR</button><label className="file-transfer-image-input"><ScanLine size={15} /> Upload QR image<input type="file" accept="image/*" onChange={handleQrImage} /></label><label className="file-transfer-paste-label" htmlFor="answer-code">Or paste answer code</label><textarea id="answer-code" className="file-transfer-code-input" value={answerInput} onChange={(event) => setAnswerInput(event.target.value)} placeholder="mt1a:…" rows={3} /><button className="secondary-button" type="button" onClick={() => handleScannedValue(answerInput)} disabled={!answerInput.trim()}><Clipboard size={16} /> Use pasted answer</button></> : <><div className="card-heading"><div><span className="card-index">03</span><h2>Waiting for sender</h2></div><span className="optional-label">Receiver action</span></div><p className="card-description">{signalTransport === "hosted" ? "Keep this page open while the sender’s browser completes the direct connection." : "Keep this page open while the sender scans your answer QR."}</p></>}{confirmation && <div className="file-transfer-confirmation"><span>Matching confirmation code</span><strong>{confirmation.slice(0, 3) + " " + confirmation.slice(3)}</strong><label><input type="checkbox" checked={confirmed} onChange={confirmPairing} /> I verified this code with the other person.</label></div>}{frameNotice && <div className="info-note"><ScanLine size={16} /><span>{frameNotice}</span></div>}</section>
      </section>}

      {["transferring", "verifying", "completed"].includes(status) && <section className="tool-card file-transfer-progress-card"><div className="card-heading"><div><span className="card-index">03</span><h2>{status === "completed" ? "Transfer complete" : "Transferring file"}</h2></div><span className="optional-label">{modeLabel(role === "sender" ? mode : incomingOffer?.mode)}</span></div><div className="file-transfer-progress-heading"><strong>{currentFile?.name || "File"}</strong><span>{transferProgressLabel(progress.bytes, progress.total || currentFile?.size)}</span></div><div className="progress-track"><span style={{ width: transferProgressLabel(progress.bytes, progress.total || currentFile?.size) }} /></div><div className="progress-meta"><span>{bytesToHuman(progress.bytes)} of {bytesToHuman(progress.total || currentFile?.size)}</span><strong>{formatSpeed(progress.speed)}</strong></div><div className="file-transfer-eta">{status === "completed" ? <><CheckCircle2 size={17} /> Integrity verified</> : <><LoaderCircle className="spin" size={17} /> {formatEta(progress.eta)}</>}</div>{lastEvent && <p className="file-transfer-last-event">{lastEvent}</p>}{status !== "completed" && <button className="secondary-button" type="button" onClick={cancelTransfer}><Pause size={16} /> Cancel transfer</button>}</section>}

      {status === "completed" && result && <section className="tool-card file-transfer-result-card"><CheckCircle2 size={23} /><div><h2>Ready to keep</h2><p>{result.saved ? "The file was saved to the location you selected." : "The received file is ready in this browser. Download it before closing this page."}</p></div>{!result.saved && <button className="primary-button" type="button" onClick={downloadResult}><Download size={17} /> Download {result.filename}</button>}<button className="secondary-button" type="button" onClick={reset}><RotateCcw size={16} /> Transfer another file</button></section>}

      {error && <div className="error-banner"><AlertTriangle size={18} /><span>{error}</span><button className="dismiss-message" type="button" onClick={() => setError("")} aria-label="Dismiss error"><X size={15} /></button></div>}
      {status === "idle" && <div className="file-transfer-trust-row"><div><LockKeyhole size={16} /> No file upload</div><div><Wifi size={16} /> Direct browser connection</div><div><ShieldCheck size={16} /> Hash verified</div></div>}
      <section className="file-transfer-help"><div><span className="section-kicker"><span className="kicker-line" /> How it works</span><h2>One file, two browsers, no file storage server</h2></div><div className="file-transfer-help-grid"><article><b>1</b><strong>Pair with a small code</strong><p>Vercel exchanges only temporary WebRTC connection metadata.</p></article><article><b>2</b><strong>Stream in chunks</strong><p>The sender reads only the next small chunk while the receiver writes it.</p></article><article><b>3</b><strong>Verify and save</strong><p>Both sides check the final size and hash before completion.</p></article></div></section>
      {scannerOpen && <QrScanner onDecoded={handleScannedValue} onClose={() => setScannerOpen(false)} />}
    </div></Design2Page>
  </AppShell>;
}
