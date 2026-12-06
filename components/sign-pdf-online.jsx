"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Download, Eraser, FileImage, FileText, FolderOpen, Globe2, Laptop, LoaderCircle, Maximize2, Pencil, Plus, RotateCcw, Server as ServerIcon, Trash2, Type, Upload, X, ZoomIn, ZoomOut } from "lucide-react";
import { PDFDocument } from "pdf-lib";
import { AppShell } from "./app-shell.jsx";
import { Design2Page } from "./design2-page.jsx";
import { FileDropzone, formatBytes } from "./file-dropzone.jsx";
import { ToolHistory } from "./tool-history.jsx";
import { ProcessingMode } from "./processing-mode.jsx";
import { DismissibleMessage } from "./dismissible-message.jsx";
import { getProcessingJob, getLocalSignatures, deleteLocalSignature, saveLocalSignature, isProcessingLocationReady, preferredProcessingMode, probeProcessingLocations, uploadWithProgress } from "./processing-client.js";
import { SIGNATURE_BROWSER_IMAGE_MAX_BYTES, SIGNATURE_BROWSER_PDF_MAX_BYTES, SIGNATURE_TOOL, makeSignatureId, normalizeSignatureAsset, normalizeSignaturePlacement, signedImageBlob, signedPdfBlob, validateSignatureAsset } from "../lib/signing.js";
import { calculatePreviewPageLayout, previewViewportLimits } from "../lib/pdf-preview-layout.js";
import { filenameStem } from "./result-filename.jsx";

const BROWSER_SIGNATURES_KEY = "media-toolbox-signatures-v1";

function readBrowserSignatures() {
  if (typeof window === "undefined") return [];
  try { return JSON.parse(window.localStorage.getItem(BROWSER_SIGNATURES_KEY) || "[]").map(normalizeSignatureAsset).filter((item) => item.dataUrl); } catch { return []; }
}

function persistBrowserSignatures(items) {
  try { window.localStorage.setItem(BROWSER_SIGNATURES_KEY, JSON.stringify(items)); return true; } catch { return false; }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("The signature image could not be read."));
    reader.readAsDataURL(file);
  });
}

function dataUrlDimensions(dataUrl) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
    image.onerror = () => resolve({ width: 1, height: 1 });
    image.src = dataUrl;
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, encoded = ""] = String(dataUrl || "").split(",", 2);
  const mime = /data:([^;]+)/i.exec(header)?.[1] || "image/png";
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

function signatureFile(asset) {
  const extension = asset.mime === "image/jpeg" ? "jpg" : "png";
  return new File([dataUrlToBlob(asset.dataUrl)], `${asset.name || "signature"}.${extension}`, { type: asset.mime });
}

function makeTypedSignature(text) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 320;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#173b53";
  context.font = "italic 150px cursive";
  context.textBaseline = "middle";
  context.fillText(text || "Signature", 48, canvas.height / 2);
  return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
}

function createPlacement(signatureId, asset) {
  const ratio = Math.max(0.25, Math.min(4, (asset?.height || 1) / Math.max(1, asset?.width || 1)));
  const width = 0.28;
  return normalizeSignaturePlacement({ signatureId, x: 0.36, y: 0.38, width, height: Math.min(0.3, width * ratio) });
}

function displayName(file) {
  return file?.name || "Untitled file";
}

function sourceId(file, index) {
  return `${file?.name || "source"}-${file?.size || 0}-${file?.lastModified || index}`;
}

function updatePlacementsForImage(setter, id, updater) {
  setter((current) => ({ ...current, [id]: updater(current[id] || []) }));
}

function useImageRecords(files) {
  const [records, setRecords] = useState([]);
  useEffect(() => {
    let active = true;
    const objectUrls = files.map((file) => URL.createObjectURL(file));
    const initial = files.map((file, index) => ({ id: sourceId(file, index), file, url: objectUrls[index], width: 1, height: 1 }));
    setRecords(initial);
    Promise.all(files.map((file, index) => fileToDataUrl(file).then((url) => ({ url })).catch(() => ({ url: objectUrls[index] })))).then((sources) => {
      if (!active) return;
      Promise.all(sources.map((source, index) => new Promise((resolve) => {
      const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
        image.onerror = () => resolve({ width: 1, height: 1 });
        image.src = source.url;
      }))).then((dimensions) => { if (active) setRecords(initial.map((record, index) => ({ ...record, ...sources[index], ...dimensions[index] }))); });
    });
    return () => { active = false; objectUrls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [files]);
  return records;
}

function SignaturePreview({ asset, className = "" }) {
  return asset?.dataUrl ? <img className={`sign-signature-preview ${className}`} src={asset.dataUrl} alt={asset.name} /> : null;
}

function SignatureCreator({ onCreate }) {
  const [kind, setKind] = useState("draw");
  const [name, setName] = useState("My signature");
  const [typed, setTyped] = useState("");
  const [upload, setUpload] = useState(null);
  const [drawing, setDrawing] = useState(false);
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = "#173b53";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
  }, [kind]);

  const point = (event) => {
    const bounds = canvasRef.current.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * (canvasRef.current.width / bounds.width), y: (event.clientY - bounds.top) * (canvasRef.current.height / bounds.height) };
  };
  const beginDraw = (event) => { if (kind !== "draw") return; const context = canvasRef.current.getContext("2d"); const next = point(event); context.beginPath(); context.moveTo(next.x, next.y); setDrawing(true); canvasRef.current.setPointerCapture?.(event.pointerId); };
  const draw = (event) => { if (!drawing || kind !== "draw") return; const next = point(event); const context = canvasRef.current.getContext("2d"); context.lineTo(next.x, next.y); context.stroke(); };
  const finishDraw = () => setDrawing(false);
  const clearDraw = () => canvasRef.current?.getContext("2d")?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);

  const create = async () => {
    let data;
    if (kind === "draw") data = { dataUrl: canvasRef.current.toDataURL("image/png"), width: canvasRef.current.width, height: canvasRef.current.height, source: "draw" };
    else if (kind === "type") data = { ...makeTypedSignature(typed), source: "type" };
    else if (upload) {
      const dataUrl = await fileToDataUrl(upload);
      const dimensions = await dataUrlDimensions(dataUrl);
      data = { dataUrl, ...dimensions, mime: upload.type, source: "upload" };
    }
    if (!data?.dataUrl || (kind === "type" && !typed.trim())) return;
    onCreate(normalizeSignatureAsset({ ...data, id: makeSignatureId(), name }));
  };

  return <section className="sign-creator sign-panel">
    <div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> Create signature</span><h2>Make a signature once, reuse it anywhere</h2></div><span className="sign-beta-pill">Visible mark only</span></div>
    <div className="sign-creator-tabs" role="tablist" aria-label="Signature source"><button type="button" className={kind === "draw" ? "active" : ""} onClick={() => setKind("draw")}><Pencil size={16} /> Draw</button><button type="button" className={kind === "type" ? "active" : ""} onClick={() => setKind("type")}><Type size={16} /> Type</button><button type="button" className={kind === "upload" ? "active" : ""} onClick={() => setKind("upload")}><Upload size={16} /> Upload</button></div>
    {kind === "draw" && <div className="sign-draw-wrap"><canvas ref={canvasRef} className="sign-draw-canvas" width="720" height="220" onPointerDown={beginDraw} onPointerMove={draw} onPointerUp={finishDraw} onPointerCancel={finishDraw} aria-label="Draw your signature" /><button type="button" className="sign-clear-button" onClick={clearDraw}><Eraser size={15} /> Clear</button></div>}
    {kind === "type" && <label className="sign-field">Signature text<input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Type your name" autoComplete="off" /></label>}
    {kind === "upload" && <FileDropzone file={upload} onFile={setUpload} onClear={() => setUpload(null)} accept="image/*,.png,.jpg,.jpeg,.gif,.webp" label="Upload a signature image" hint="PNG or JPG · hover here and paste an image" variant="image" pasteImage />}
    <div className="sign-creator-footer"><label className="sign-field"><span>Signature name</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} /></label><button className="primary-button" type="button" onClick={create} disabled={kind === "type" ? !typed.trim() : kind === "upload" ? !upload : false}><Plus size={17} /> Save signature</button></div>
  </section>;
}

function SignatureLibrary({ signatures, activeId, onSelect, onDelete, onRename, onCreate }) {
  const [renameId, setRenameId] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const startRename = (asset) => { setRenameId(asset.id); setRenameValue(asset.name); };
  const commitRename = (asset) => {
    const name = renameValue.trim();
    if (name) onRename(asset, name);
    setRenameId("");
  };
  return <section className="sign-library sign-panel"><div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> Saved signatures</span><h2>Choose a signature to place</h2></div><span className="sign-library-count">{signatures.length} saved</span></div>{signatures.length ? <div className="sign-library-grid">{signatures.map((asset) => <div className={`sign-library-card ${asset.id === activeId ? "selected" : ""}`} key={asset.id}><button type="button" className="sign-library-select" onClick={() => onSelect(asset.id)}><SignaturePreview asset={asset} /><strong>{asset.name}</strong><small>{asset.source === "history" ? "Local history" : asset.source}</small></button><div className="sign-library-actions">{renameId === asset.id ? <form className="sign-library-rename" onSubmit={(event) => { event.preventDefault(); commitRename(asset); }}><input value={renameValue} onChange={(event) => setRenameValue(event.target.value)} maxLength={80} autoFocus aria-label={`Rename ${asset.name}`} /><button type="submit" aria-label="Save signature name"><Check size={14} /></button></form> : <button type="button" className="sign-library-rename-button" onClick={() => startRename(asset)} aria-label={`Rename ${asset.name}`} title={`Rename ${asset.name}`}><Pencil size={14} /></button>}<button type="button" className="sign-library-delete" onClick={() => onDelete(asset)} aria-label={`Delete ${asset.name}`} title={`Delete ${asset.name}`}><Trash2 size={14} /></button></div></div>)}</div> : <div className="sign-empty-library">Create or upload a signature above. Saved signatures stay on this device or in the connected Local agent.</div>}{onCreate && <button type="button" className="secondary-button sign-library-add" onClick={onCreate}><Plus size={15} /> Create another signature</button>}</section>;
}

function PlacementControls({ placement, asset, onChange, onRemove }) {
  if (!placement) return <div className="sign-placement-empty">Select a placed signature to adjust its size or rotation.</div>;
  return <div className="sign-placement-controls">
    <div className="sign-placement-heading"><strong>{asset?.name || "Signature"}</strong><button type="button" className="sign-icon-button" onClick={() => onRemove(placement.id)} aria-label="Remove placed signature"><X size={15} /></button></div>
    <label>Size<input type="range" min="0.08" max="0.75" step="0.01" value={placement.width} onChange={(event) => { const width = Number(event.target.value); const ratio = Math.max(0.25, Math.min(1.2, (asset?.height || 1) / Math.max(1, asset?.width || 1))); onChange({ width, height: Math.max(0.03, Math.min(0.6, width * ratio)) }); }} /></label>
    <div className="sign-range-meta"><span>{Math.round(placement.width * 100)}% wide</span><span>{Math.round(placement.rotation)}°</span></div>
    <div className="sign-placement-buttons"><button type="button" className="secondary-button" onClick={() => onChange({ rotation: (placement.rotation + 15) % 360 })}><RotateCcw size={15} /> Rotate</button><button type="button" className="secondary-button" onClick={() => onChange({ rotation: (placement.rotation + 345) % 360 })}>Rotate back</button></div>
  </div>;
}

const SIGN_PREVIEW_ZOOM_STEPS = [0.6, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

function useSignPreviewSurface({ width, height, zoom }) {
  const frameRef = useRef(null);
  const [surfaceSize, setSurfaceSize] = useState(null);

  useEffect(() => {
    const frame = frameRef.current;
    const sourceWidth = Number(width);
    const sourceHeight = Number(height);
    if (!frame || !Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) {
      setSurfaceSize(null);
      return undefined;
    }

    const update = () => {
      const frameStyle = window.getComputedStyle(frame);
      const paddingWidth = (Number.parseFloat(frameStyle.paddingLeft) || 0) + (Number.parseFloat(frameStyle.paddingRight) || 0);
      const availableWidth = Math.max(1, frame.clientWidth - paddingWidth);
      const { maxPreviewHeight } = previewViewportLimits({ viewportWidth: window.innerWidth, viewportHeight: window.innerHeight });
      const layout = calculatePreviewPageLayout({ pageWidth: sourceWidth, pageHeight: sourceHeight, availableWidth, maxPreviewHeight, zoom });
      setSurfaceSize((previous) => previous && Math.abs(previous.width - layout.width) < 0.1 && Math.abs(previous.height - layout.height) < 0.1 && previous.isZoomed === layout.isZoomed
        ? previous
        : { width: layout.width, height: layout.height, isZoomed: layout.isZoomed });
    };

    update();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    observer?.observe(frame);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [height, width, zoom]);

  return { frameRef, surfaceSize };
}

function previewZoomIndex(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return SIGN_PREVIEW_ZOOM_STEPS.indexOf(1);
  const exact = SIGN_PREVIEW_ZOOM_STEPS.findIndex((step) => Math.abs(step - numeric) < 0.001);
  if (exact >= 0) return exact;
  return SIGN_PREVIEW_ZOOM_STEPS.reduce((best, step, index) => Math.abs(step - numeric) < Math.abs(SIGN_PREVIEW_ZOOM_STEPS[best] - numeric) ? index : best, 0);
}

function StageZoomControls({ zoom, onChange }) {
  const currentIndex = previewZoomIndex(zoom);
  return <div className="sign-zoom-controls" aria-label="Preview zoom">
    <span>Preview zoom</span>
    <button type="button" className="sign-zoom-button" onClick={() => onChange(SIGN_PREVIEW_ZOOM_STEPS[Math.max(0, currentIndex - 1)])} disabled={currentIndex <= 0} aria-label="Zoom out" title="Zoom out"><ZoomOut size={15} /></button>
    <button type="button" className="sign-zoom-reset" onClick={() => onChange(1)} aria-label="Reset preview zoom" title="Reset preview zoom">{Math.round(zoom * 100)}%</button>
    <button type="button" className="sign-zoom-button" onClick={() => onChange(SIGN_PREVIEW_ZOOM_STEPS[Math.min(SIGN_PREVIEW_ZOOM_STEPS.length - 1, currentIndex + 1)])} disabled={currentIndex >= SIGN_PREVIEW_ZOOM_STEPS.length - 1} aria-label="Zoom in" title="Zoom in"><ZoomIn size={15} /></button>
    <button type="button" className="sign-zoom-fit" onClick={() => onChange(1)} aria-label="Fit preview" title="Fit preview"><Maximize2 size={14} /> Fit</button>
  </div>;
}

function SignStage({ source, placements, signatures, selectedId, onSelect, onChange, zoom = 1 }) {
  const scrollRef = useRef(null);
  const stageRef = useRef(null);
  const centerRef = useRef(null);
  const dragRef = useRef(null);
  const { frameRef, surfaceSize } = useSignPreviewSurface({ width: source?.width, height: source?.height, zoom });
  const signatureMap = useMemo(() => new Map(signatures.map((item) => [item.id, item])), [signatures]);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return undefined;
    const center = () => {
      if (zoom > 1) centerRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
      else scroll.scrollLeft = 0;
    };
    center();
    const frame = window.requestAnimationFrame(center);
    const timer = window.setTimeout(center, 100);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(center);
    observer?.observe(scroll);
    if (scroll.firstElementChild) observer?.observe(scroll.firstElementChild);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [source?.height, source?.url, source?.width, zoom]);
  useEffect(() => {
    const move = (event) => {
      const drag = dragRef.current;
      const bounds = stageRef.current?.getBoundingClientRect();
      if (!drag || !bounds) return;
      const x = drag.start.x + (event.clientX - drag.start.clientX) / bounds.width;
      const y = drag.start.y + (event.clientY - drag.start.clientY) / bounds.height;
      onChange(drag.id, { x: Math.max(0, Math.min(1 - drag.placement.width, x)), y: Math.max(0, Math.min(1 - drag.placement.height, y)) });
    };
    const end = () => { dragRef.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); };
  }, [onChange]);
  if (!source) return <div className="sign-stage-empty">Add an image or PDF to preview it here.</div>;
  return <div ref={(element) => { scrollRef.current = element; frameRef.current = element; }} className="sign-stage-scroll" data-preview-zoomed={surfaceSize?.isZoomed ? "true" : "false"}><div ref={stageRef} className="sign-stage" style={{ aspectRatio: `${source.width} / ${source.height}`, ...(surfaceSize ? { width: `${surfaceSize.width}px`, height: `${surfaceSize.height}px` } : { width: "100%" }) }}><span ref={centerRef} className="sign-stage-center-anchor" aria-hidden="true" /><img className="sign-stage-source" src={source.url} alt={source.name || "Source preview"} draggable="false" />{placements.map((placement) => { const asset = signatureMap.get(placement.signatureId); if (!asset) return null; return <button type="button" key={placement.id} className={`sign-stage-placement ${selectedId === placement.id ? "selected" : ""}`} style={{ left: `${placement.x * 100}%`, top: `${placement.y * 100}%`, width: `${placement.width * 100}%`, height: `${placement.height * 100}%`, transform: `rotate(${placement.rotation}deg)` }} onPointerDown={(event) => { event.preventDefault(); onSelect(placement.id); dragRef.current = { id: placement.id, clientX: event.clientX, clientY: event.clientY, start: { x: placement.x, y: placement.y }, placement }; }}><img src={asset.dataUrl} alt={asset.name} draggable="false" /></button>; })}</div></div>;
}

function PdfPreview({ file, page, placements, signatures, selectedId, onSelect, onChange, zoom = 1 }) {
  const scrollRef = useRef(null);
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const centerRef = useRef(null);
  const dragRef = useRef(null);
  const { frameRef, surfaceSize } = useSignPreviewSurface({ width: page?.width, height: page?.height, zoom });
  const signatureMap = useMemo(() => new Map(signatures.map((item) => [item.id, item])), [signatures]);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return undefined;
    const center = () => {
      if (zoom > 1) centerRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
      else scroll.scrollLeft = 0;
    };
    center();
    const frame = window.requestAnimationFrame(center);
    const timer = window.setTimeout(center, 100);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(center);
    observer?.observe(scroll);
    if (scroll.firstElementChild) observer?.observe(scroll.firstElementChild);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [page?.height, page?.pageIndex, page?.width, zoom]);
  useEffect(() => {
    let active = true;
    if (!file || !page) return undefined;
    (async () => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      if (pdfjs.GlobalWorkerOptions) pdfjs.GlobalWorkerOptions.workerSrc = "/api/pdf/worker";
      const document = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      const pdfPage = await document.getPage(page.pageIndex + 1);
      const viewport = pdfPage.getViewport({ scale: 1.35 });
      const canvas = canvasRef.current;
      if (!active || !canvas) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      await document.destroy();
    })().catch(() => undefined);
    return () => { active = false; };
  }, [file, page]);
  useEffect(() => {
    const move = (event) => {
      const drag = dragRef.current;
      const bounds = stageRef.current?.getBoundingClientRect();
      if (!drag || !bounds) return;
      onChange(drag.id, { x: Math.max(0, Math.min(1 - drag.placement.width, drag.start.x + (event.clientX - drag.clientX) / bounds.width)), y: Math.max(0, Math.min(1 - drag.placement.height, drag.start.y + (event.clientY - drag.clientY) / bounds.height)) });
    };
    const end = () => { dragRef.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); };
  }, [onChange]);
  if (!page) return <div className="sign-stage-empty">Add a PDF to preview its pages here.</div>;
  return <div ref={(element) => { scrollRef.current = element; frameRef.current = element; }} className="sign-stage-scroll" data-preview-zoomed={surfaceSize?.isZoomed ? "true" : "false"}><div ref={stageRef} className="sign-stage sign-pdf-stage" style={{ aspectRatio: `${page.width} / ${page.height}`, ...(surfaceSize ? { width: `${surfaceSize.width}px`, height: `${surfaceSize.height}px` } : { width: "100%" }) }}><span ref={centerRef} className="sign-stage-center-anchor" aria-hidden="true" /><canvas ref={canvasRef} className="sign-stage-source" />{placements.map((placement) => { const asset = signatureMap.get(placement.signatureId); if (!asset) return null; return <button type="button" key={placement.id} className={`sign-stage-placement ${selectedId === placement.id ? "selected" : ""}`} style={{ left: `${placement.x * 100}%`, top: `${placement.y * 100}%`, width: `${placement.width * 100}%`, height: `${placement.height * 100}%`, transform: `rotate(${placement.rotation}deg)` }} onPointerDown={(event) => { event.preventDefault(); onSelect(placement.id); dragRef.current = { id: placement.id, clientX: event.clientX, clientY: event.clientY, start: { x: placement.x, y: placement.y }, placement }; }}><img src={asset.dataUrl} alt={asset.name} draggable="false" /></button>; })}</div></div>;
}

function ResultList({ results, onClear }) {
  if (!results.length) return null;
  return <section className="sign-results sign-panel"><div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> Results</span><h2>Your signed files are ready</h2></div><button type="button" className="secondary-button" onClick={onClear}><X size={15} /> Clear</button></div><div className="sign-result-list">{results.map((result) => <div className="sign-result-row" key={result.id}><div><strong>{result.filename}</strong><span>{result.bytes ? formatBytes(result.bytes) : "Local-agent result"}</span></div><a className="primary-button" href={result.url} download={result.filename}><Download size={16} /> Download</a></div>)}</div></section>;
}

export default function SignPdfOnline() {
  const [activeMode, setActiveMode] = useState("pdf");
  const [processingMode, setProcessingMode] = useState("browser");
  const [imageFiles, setImageFiles] = useState([]);
  const imageRecords = useImageRecords(imageFiles);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [imagePlacements, setImagePlacements] = useState({});
  const [pdfFile, setPdfFile] = useState(null);
  const [pdfPages, setPdfPages] = useState([]);
  const [selectedPageIndex, setSelectedPageIndex] = useState(0);
  const [pdfPlacements, setPdfPlacements] = useState({});
  const [previewZoom, setPreviewZoom] = useState(1);
  const [signatures, setSignatures] = useState([]);
  const [activeSignatureId, setActiveSignatureId] = useState("");
  const [selectedPlacementId, setSelectedPlacementId] = useState("");
  const [locations, setLocations] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState([]);
  const [jobMode, setJobMode] = useState("");
  const [jobIds, setJobIds] = useState([]);
  const [localJobs, setLocalJobs] = useState([]);
  const [showCreator, setShowCreator] = useState(true);
  const [localSignaturesLoaded, setLocalSignaturesLoaded] = useState(false);

  useEffect(() => {
    setSignatures(readBrowserSignatures());
    probeProcessingLocations({ tool: SIGNATURE_TOOL }).then((value) => { setLocations(value); setProcessingMode(preferredProcessingMode(value) || "browser"); }).catch(() => setLocations({ browser: { available: true, connected: true, ready: true }, local: { available: false }, server: { available: false } }));
  }, []);

  useEffect(() => {
    if (!locations?.local || !isProcessingLocationReady(locations, "local") || localSignaturesLoaded) return;
    getLocalSignatures().then((items) => { setSignatures((current) => [...current, ...items.map((item) => normalizeSignatureAsset({ ...item, source: "history" }))].filter((item, index, values) => values.findIndex((candidate) => candidate.id === item.id) === index)); setLocalSignaturesLoaded(true); }).catch(() => undefined);
  }, [locations, localSignaturesLoaded]);

  useEffect(() => {
    if (!pdfFile) { setPdfPages([]); return; }
    let active = true;
    (async () => { const pdf = await PDFDocument.load(await pdfFile.arrayBuffer()); if (!active) return; setPdfPages(pdf.getPages().map((page, pageIndex) => ({ pageIndex, width: page.getWidth(), height: page.getHeight(), placements: [] }))); setSelectedPageIndex(0); })().catch(() => { if (active) setError("This PDF could not be opened in the browser. Use the Local agent for this file."); });
    return () => { active = false; };
  }, [pdfFile]);

  const activeImage = imageRecords[selectedImageIndex];
  const activePdfPage = pdfPages[selectedPageIndex];
  const activePlacements = activeMode === "images" ? imagePlacements[activeImage?.id] || [] : pdfPlacements[selectedPageIndex] || [];
  const selectedPlacement = activePlacements.find((item) => item.id === selectedPlacementId);
  const selectedAsset = signatures.find((item) => item.id === selectedPlacement?.signatureId);
  const localReady = isProcessingLocationReady(locations, "local");
  const processingReady = isProcessingLocationReady(locations, processingMode);

  const addSignature = async (asset) => {
    try {
      const normalized = validateSignatureAsset(asset);
      setSignatures((current) => [normalized, ...current.filter((item) => item.id !== normalized.id)]);
      setActiveSignatureId(normalized.id);
      setShowCreator(false);
      if (!persistBrowserSignatures([normalized, ...signatures.filter((item) => item.id !== normalized.id && item.source !== "history")])) setMessage("Signature created for this session, but browser storage is full. Download or delete an older saved signature to persist it.");
      if (localReady) await saveLocalSignature(normalized).catch(() => undefined);
      setMessage(`${normalized.name} is saved and ready to place.`);
    } catch (saveError) { setError(saveError.message); }
  };

  const deleteSignature = async (asset) => {
    setSignatures((current) => current.filter((item) => item.id !== asset.id));
    persistBrowserSignatures(signatures.filter((item) => item.id !== asset.id && item.source !== "history"));
    if (localReady) await deleteLocalSignature(asset.id).catch(() => undefined);
    if (activeSignatureId === asset.id) setActiveSignatureId("");
  };

  const renameSignature = async (asset, name) => {
    const renamed = normalizeSignatureAsset({ ...asset, name });
    setSignatures((current) => current.map((item) => item.id === asset.id ? renamed : item));
    persistBrowserSignatures(signatures.map((item) => item.id === asset.id ? renamed : item).filter((item) => item.source !== "history"));
    if (localReady) {
      try { await saveLocalSignature(renamed); } catch (renameError) { setError(renameError.message); return; }
    }
    setMessage(`${renamed.name} was renamed.`);
  };

  const addPlacement = () => {
    if (!activeSignatureId) { setError("Create or select a signature before placing it."); return; }
    const asset = signatures.find((item) => item.id === activeSignatureId);
    const placement = createPlacement(activeSignatureId, asset);
    if (activeMode === "images" && activeImage) {
      updatePlacementsForImage(setImagePlacements, activeImage.id, (current) => [...current, placement]);
    } else if (activeMode === "pdf" && activePdfPage) {
      setPdfPlacements((current) => ({ ...current, [selectedPageIndex]: [...(current[selectedPageIndex] || []), placement] }));
    } else { setError(activeMode === "images" ? "Add an image first." : "Add a PDF first."); return; }
    setSelectedPlacementId(placement.id);
  };

  const updateActivePlacement = (id, changes) => {
    if (activeMode === "images" && activeImage) updatePlacementsForImage(setImagePlacements, activeImage.id, (current) => current.map((item) => item.id === id ? { ...item, ...changes } : item));
    if (activeMode === "pdf") setPdfPlacements((current) => ({ ...current, [selectedPageIndex]: (current[selectedPageIndex] || []).map((item) => item.id === id ? { ...item, ...changes } : item) }));
  };

  const removeActivePlacement = (id) => {
    if (activeMode === "images" && activeImage) updatePlacementsForImage(setImagePlacements, activeImage.id, (current) => current.filter((item) => item.id !== id));
    if (activeMode === "pdf") setPdfPlacements((current) => ({ ...current, [selectedPageIndex]: (current[selectedPageIndex] || []).filter((item) => item.id !== id) }));
    setSelectedPlacementId("");
  };

  const resetProject = () => { setImageFiles([]); setImagePlacements({}); setPdfFile(null); setPdfPages([]); setPdfPlacements({}); setResults([]); setJobIds([]); setJobMode(""); setLocalJobs([]); setError(""); setMessage(""); };

  const downloadBrowserResults = async () => {
    setBusy(true); setError(""); setMessage(""); setResults([]);
    try {
      if (activeMode === "images") {
        if (!imageRecords.length) throw new Error("Add at least one image first.");
        const output = [];
        for (const record of imageRecords) {
          const blob = await signedImageBlob(record.file, imagePlacements[record.id] || [], signatures);
          const url = URL.createObjectURL(blob.blob);
          output.push({ id: record.id, filename: `${filenameStem(record.file.name)}_signed${/\.png$/i.test(record.file.name) ? ".png" : ".jpg"}`, url, bytes: blob.blob.size });
        }
        setResults(output); setMessage(`${output.length} signed image${output.length === 1 ? " is" : "s are"} ready.`);
      } else {
        if (!pdfFile) throw new Error("Add a PDF first.");
        const output = await signedPdfBlob(pdfFile, pdfPages.map((page, index) => ({ ...page, placements: pdfPlacements[index] || [] })), signatures, { onProgress: setProgress });
        const url = URL.createObjectURL(output.blob);
        setResults([{ id: "pdf", filename: `${filenameStem(pdfFile.name)}_signed.pdf`, url, bytes: output.blob.size }]); setMessage("Your signed PDF is ready.");
      }
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : "The files could not be signed."); } finally { setBusy(false); setProgress(0); }
  };

  const submitProcessing = async () => {
    if (!processingReady) { setError(processingMode === "local" ? "Start and authorize the Local agent before processing." : "Server processing is not currently available."); return; }
    setBusy(true); setError(""); setProgress(0); setLocalJobs([]); setJobIds([]); setJobMode(processingMode);
    try {
      const form = new FormData();
      form.append("tool", SIGNATURE_TOOL); form.append("retention", "keep"); form.append("historyStatus", "saved");
      const signatureManifest = signatures.map((asset) => ({ id: asset.id, name: asset.name, mime: asset.mime, fileField: `signature-${asset.id}` }));
      signatures.forEach((asset) => form.append(`signature-${asset.id}`, signatureFile(asset), `${asset.name}.png`));
      let project;
      if (activeMode === "images") {
        if (!imageFiles.length) throw new Error("Add at least one image first.");
        project = { mode: "images", signatures: signatureManifest, documents: imageFiles.map((file, index) => ({ sourceIndex: index, placements: imagePlacements[sourceId(file, index)] || [] })) };
        imageFiles.forEach((file) => form.append("source", file, file.name));
      } else {
        if (!pdfFile) throw new Error("Add a PDF first.");
        project = { mode: "pdf", signatures: signatureManifest, pages: pdfPages.map((page, index) => ({ pageIndex: index, width: page.width, height: page.height, placements: pdfPlacements[index] || [] })) };
        form.append("pdf", pdfFile, pdfFile.name);
      }
      form.append("project", JSON.stringify(project));
      const response = await uploadWithProgress(form, processingMode, setProgress);
      const ids = response.jobIds || (response.jobId ? [response.jobId] : []);
      if (!ids.length) throw new Error(`${processingMode === "local" ? "The Local agent" : "The server"} did not return a signing job.`);
      setJobIds(ids); setMessage(`${processingMode === "local" ? "Local agent" : "Server"} signing started. Keep this page open while it works.`);
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : "The signing job could not be submitted."); setBusy(false); }
  };

  useEffect(() => {
    if (!jobIds.length || !jobMode) return undefined;
    let active = true;
    const poll = async () => {
      try {
        const jobs = await Promise.all(jobIds.map((id) => getProcessingJob(jobMode, id)));
        if (!active) return;
        setLocalJobs(jobs);
        if (jobs.every((job) => ["completed", "failed"].includes(job.status))) {
          setBusy(false);
          const completed = jobs.filter((job) => job.status === "completed" && job.result).map((job) => ({ id: job.id, filename: job.result.filename, url: job.result.downloadUrl, bytes: job.result.bytes }));
          setResults(completed);
          if (jobs.some((job) => job.status === "failed")) setError(jobs.find((job) => job.status === "failed")?.error || "The Local agent could not sign the file.");
          return;
        }
        window.setTimeout(poll, 900);
      } catch (pollError) { if (active) { setError(pollError.message); setBusy(false); } }
    };
    poll();
    return () => { active = false; };
  }, [jobIds, jobMode]);

  const browserBlockedReason = activeMode === "images"
    ? imageFiles.some((file) => file.size > SIGNATURE_BROWSER_IMAGE_MAX_BYTES)
      ? "One or more images exceed the 5 MB browser limit. Use the Local agent to process them."
      : imageFiles.some((file) => !/^image\/(png|jpeg)$/i.test(file.type || "") && !/\.(png|jpe?g)$/i.test(file.name || ""))
        ? "One or more images use a format the browser cannot edit. Use the Local agent for this file."
        : ""
    : pdfFile?.size > SIGNATURE_BROWSER_PDF_MAX_BYTES
      ? "This PDF exceeds the 50 MB browser limit. Use the Local agent to process it."
      : "";

  const activeSource = activeMode === "images" ? activeImage : null;
  return <AppShell>
    <Design2Page className="design2-sign-pdf"><div className="page-heading sign-page-heading"><div><div className="section-kicker"><span className="kicker-line" /> Beta · visible signatures</div><h1>Sign PDFs and images online</h1><p>Create, save, and place visible signatures directly in your browser. Files stay on this device in Browser mode; larger files can use the Local agent.</p></div><div className="heading-note"><Globe2 size={16} /><span>Browser mode is free</span></div></div>
    <section className="sign-disclaimer"><span><FileText size={17} /><strong>Important:</strong> this tool adds a visual signature mark. It does not verify identity or create a cryptographic digital signature.</span></section>
    <div className="sign-mode-tabs" role="tablist" aria-label="Choose signing workflow"><button type="button" className={activeMode === "images" ? "active" : ""} onClick={() => { setActiveMode("images"); setSelectedPlacementId(""); }}><FileImage size={18} /> Sign images</button><button type="button" className={activeMode === "pdf" ? "active" : ""} onClick={() => { setActiveMode("pdf"); setSelectedPlacementId(""); }}><FileText size={18} /> Sign a PDF</button></div>
    <ProcessingMode value={processingMode} onChange={setProcessingMode} locations={locations} tool={SIGNATURE_TOOL} />
    {error && <DismissibleMessage className="error-banner" resetKey={error}><X size={17} /><span>{error}</span></DismissibleMessage>}
    {message && <DismissibleMessage className="success-banner" resetKey={message}><Check size={17} /><span>{message}</span></DismissibleMessage>}
        <div className="sign-layout">
      <div className="sign-main-column">
        <section className="sign-panel sign-input-panel"><div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> 01 · Add files</span><h2>{activeMode === "images" ? "Choose one or more images" : "Choose a PDF"}</h2></div><span className="sign-limit">Browser limit: {activeMode === "images" ? "5 MB per image" : "50 MB per PDF"}</span></div>{activeMode === "images" ? <FileDropzone files={imageFiles} onFiles={(files) => setImageFiles((current) => [...current, ...files].slice(0, 10))} onRemoveFile={(index) => setImageFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))} accept="image/*,.png,.jpg,.jpeg,.heic,.heif,.tif,.tiff,.gif,.bmp" label="Drop images here" hint="PNG/JPG work in the browser · other formats use Local agent · hover here and paste an image" variant="image" pasteImage multiple /> : <FileDropzone file={pdfFile} onFile={setPdfFile} onClear={() => setPdfFile(null)} accept="application/pdf,.pdf" label="Drop a PDF here" hint="Select pages and place signatures below" variant="pdf" />}</section>
        {showCreator && <SignatureCreator onCreate={addSignature} />}
            <SignatureLibrary signatures={signatures} activeId={activeSignatureId} onSelect={setActiveSignatureId} onDelete={deleteSignature} onRename={renameSignature} onCreate={() => setShowCreator(true)} />
        <section className="sign-panel sign-editor-panel"><div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> 02 · Place signatures</span><h2>{activeMode === "images" ? "Select an image and place your marks" : "Select pages and place your marks"}</h2></div><button type="button" className="primary-button" onClick={addPlacement} disabled={!activeSignatureId || (activeMode === "images" ? !activeImage : !activePdfPage)}><Plus size={17} /> Place selected signature</button></div>{activeMode === "images" && imageRecords.length > 0 && <div className="sign-source-tabs" role="tablist" aria-label="Images"><button type="button" className="sign-cycle-button" onClick={() => setSelectedImageIndex((index) => Math.max(0, index - 1))} disabled={selectedImageIndex === 0}><ChevronLeft size={16} /></button>{imageRecords.map((record, index) => <button type="button" key={record.id} className={index === selectedImageIndex ? "active" : ""} onClick={() => { setSelectedImageIndex(index); setSelectedPlacementId(""); }}>{index + 1}. {displayName(record.file)}</button>)}<button type="button" className="sign-cycle-button" onClick={() => setSelectedImageIndex((index) => Math.min(imageRecords.length - 1, index + 1))} disabled={selectedImageIndex === imageRecords.length - 1}><ChevronRight size={16} /></button></div>}{activeMode === "pdf" && pdfPages.length > 0 && <div className="sign-source-tabs" role="tablist" aria-label="PDF pages"><button type="button" className="sign-cycle-button" onClick={() => setSelectedPageIndex((index) => Math.max(0, index - 1))} disabled={selectedPageIndex === 0}><ChevronLeft size={16} /></button>{pdfPages.map((page, index) => <button type="button" key={page.pageIndex} className={index === selectedPageIndex ? "active" : ""} onClick={() => { setSelectedPageIndex(index); setSelectedPlacementId(""); }}>Page {index + 1}</button>)}<button type="button" className="sign-cycle-button" onClick={() => setSelectedPageIndex((index) => Math.min(pdfPages.length - 1, index + 1))} disabled={selectedPageIndex === pdfPages.length - 1}><ChevronRight size={16} /></button></div>}<StageZoomControls zoom={previewZoom} onChange={setPreviewZoom} />{activeMode === "images" ? <SignStage source={activeSource ? { ...activeSource, name: activeSource.file.name } : null} placements={activePlacements} signatures={signatures} selectedId={selectedPlacementId} onSelect={setSelectedPlacementId} onChange={updateActivePlacement} zoom={previewZoom} /> : <PdfPreview file={pdfFile} page={activePdfPage} placements={activePlacements} signatures={signatures} selectedId={selectedPlacementId} onSelect={setSelectedPlacementId} onChange={updateActivePlacement} zoom={previewZoom} />}<PlacementControls placement={selectedPlacement} asset={selectedAsset} onChange={(changes) => updateActivePlacement(selectedPlacement.id, changes)} onRemove={removeActivePlacement} /></section>
        <section className="sign-panel sign-export-panel"><div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> 03 · Export</span><h2>Download a new signed copy</h2></div><span className="sign-processing-badge">{processingMode === "browser" ? <><Globe2 size={14} /> Browser mode</> : processingMode === "local" ? <><Laptop size={14} /> Local agent</> : <><ServerIcon size={14} /> Server mode</>}</span></div><p className="sign-export-note">Your original files remain unchanged. Browser exports are created in this tab and are not uploaded.</p>{browserBlockedReason && processingMode === "browser" && <div className="sign-fallback-note"><Laptop size={16} /><span>{browserBlockedReason} Select Local agent or Server mode above to continue.</span></div>}<div className="sign-export-actions">{processingMode === "browser" ? <button type="button" className="primary-button" onClick={downloadBrowserResults} disabled={busy || Boolean(browserBlockedReason)}><Download size={17} /> {busy && !jobIds.length ? "Signing…" : "Sign in browser"}</button> : <button type="button" className="primary-button" onClick={submitProcessing} disabled={busy || !processingReady}><Download size={17} /> {processingMode === "local" ? "Sign with Local agent" : "Sign on server"}</button>}<button type="button" className="secondary-button" onClick={resetProject} disabled={busy}><RotateCcw size={16} /> Start over</button></div>{busy && jobIds.length > 0 && <div className="sign-progress"><div><span>{jobMode === "local" ? "Local agent signing" : "Server signing"}</span><strong>{localJobs.length ? `${Math.max(...localJobs.map((job) => Number(job.progress) || 0))}%` : `${progress}%`}</strong></div><div className="progress-track"><span style={{ width: `${Math.max(progress, ...localJobs.map((job) => Number(job.progress) || 0))}%` }} /></div></div>}</section>
      </div>
      <aside className="sign-side-column"><section className="sign-panel sign-help-panel"><div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> How it works</span><h2>Private by default</h2></div><ShieldIcon /></div><ol><li>Create or choose a saved signature.</li><li>Place it on one or more pages or images.</li><li>Download a new copy without changing the original.</li></ol><div className="sign-side-note"><FolderOpen size={15} /> Browser keeps files here; Local agent saves signed results in local history; Server mode sends files to the configured server.</div></section></aside>
    </div>
    <ResultList results={results} onClear={() => { results.forEach((result) => { if (result.url.startsWith("blob:")) URL.revokeObjectURL(result.url); }); setResults([]); }} />
    {localJobs.length > 0 && <section className="sign-panel sign-local-history-panel"><div className="sign-panel-heading"><div><span className="section-kicker"><span className="kicker-line" /> Local processing</span><h2>Signing job status</h2></div><span>{localJobs.filter((job) => job.status === "completed").length}/{localJobs.length} complete</span></div><div className="sign-job-list">{localJobs.map((job) => <div key={job.id}><span>{job.status === "completed" ? <Check size={15} /> : <LoaderCircle className={job.status === "failed" ? "" : "spin"} size={15} />}</span><strong>{job.result?.filename || job.message || job.stage}</strong><small>{job.status}</small></div>)}</div></section>}
    <ToolHistory tool={SIGNATURE_TOOL} />
    </Design2Page></AppShell>;
}

function ShieldIcon() { return <span className="sign-shield-icon"><Check size={17} /></span>; }
