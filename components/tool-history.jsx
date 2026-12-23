"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Archive, Download, Eye, FileImage, FileMusic, FileText, FileVideo, Film, FolderOpen, Image as ImageIcon, Pencil, RefreshCw, Send, Star, Trash2, X } from "lucide-react";
import { formatBytes } from "./file-dropzone.jsx";
import { DismissibleMessage } from "./dismissible-message.jsx";
import { historyReopenMode, rememberHistoryEdit } from "./history-edit.js";
import { historyPinKey, historyPinTokens, isHistoryItemPinned } from "./history-pins.js";
import { deleteLocalHistory, deleteServerHistory, getLocalHistory, getServerHistory, openLocalResultsFolder } from "./processing-client.js";
import { AdsterraResponsiveBanner } from "./adsterra-responsive-banner.jsx";
import { writeFileTransferPrefill } from "../lib/file-transfer-prefill.js";

const toolNames = {
  "image-converter": "Image conversion",
  "svg-to-png": "SVG to PNG conversion",
  "video-repair": "Video repair",
  "video-compressor": "Video compression",
  "audio-extractor": "Audio extraction",
  "video-url-to-mp4": "Video URL to MP4",
  "pdf-to-images": "PDF to images",
  "pdf-editor": "PDF editing",
  "pdf-text-editor": "PDF text editing",
  "pdf-compressor": "PDF compression",
  "sign-images-pdfs": "Signed images and PDFs",
};

const toolIcons = {
  "image-converter": ImageIcon,
  "svg-to-png": ImageIcon,
  "video-repair": Film,
  "video-compressor": FileVideo,
  "audio-extractor": FileMusic,
  "video-url-to-mp4": FileVideo,
  "pdf-to-images": FileImage,
  "pdf-editor": FileText,
  "pdf-text-editor": FileText,
  "pdf-compressor": Archive,
  "sign-images-pdfs": FileText,
};

const HISTORY_PINS_STORAGE_KEY = "media-toolbox-history-pins";

function historyPinsStorageKey(tool) {
  return `${HISTORY_PINS_STORAGE_KEY}:${tool}`;
}

function readHistoryPins(tool) {
  if (typeof window === "undefined") return new Set();
  try {
    const stored = JSON.parse(window.localStorage.getItem(historyPinsStorageKey(tool)) || "[]");
    return new Set(Array.isArray(stored) ? stored.map(String) : []);
  } catch {
    return new Set();
  }
}

function writeHistoryPins(tool, pinnedIds) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(historyPinsStorageKey(tool), JSON.stringify([...pinnedIds]));
  } catch {
    // Browser storage can be unavailable in private or restricted contexts.
  }
}

export function ToolViewTabs({ value, onChange, disabledTabs = [] }) {
  const openGuide = () => {
    onChange("guide");
    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => document.getElementById("tool-guide")?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
    }
  };

  return <div className="tool-view-tabs" role="tablist" aria-label="Tool views">
    <button type="button" role="tab" aria-selected={value === "tool"} className={value === "tool" ? "active" : ""} onClick={() => onChange("tool")}>Tool</button>
    <button type="button" role="tab" aria-selected={value === "processing"} className={value === "processing" ? "active" : ""} onClick={() => onChange("processing")}>Processing options</button>
    <button type="button" role="tab" aria-selected={value === "history"} className={value === "history" ? "active" : ""} onClick={() => onChange("history")} disabled={disabledTabs.includes("history")} title={disabledTabs.includes("history") ? "History is available in Local agent mode only" : undefined}>History</button>
    <button type="button" role="tab" aria-selected={value === "guide"} className={value === "guide" ? "active" : ""} onClick={openGuide}>Helpful guide</button>
  </div>;
}

function historyDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function historyTimestamp(item) {
  return Number(item.createdAt || item.updatedAt || 0);
}

async function loadLocalHistory(tool) {
  try {
    const payload = await getLocalHistory(tool);
    return { status: "ready", items: Array.isArray(payload.items) ? payload.items : [], message: "" };
  } catch (error) {
    if (error?.status === 404) {
      return { status: "unsupported", items: [], message: "This installed Local agent does not support History. Update the agent application to the latest release." };
    }
    if (error?.status === 401 || error?.status === 402 || error?.status === 403) {
      return { status: "unavailable", items: [], message: error.message || "Accept the legal documents in the Local agent dashboard to view saved history." };
    }
    return { status: "error", items: [], message: error instanceof Error ? error.message : "Local history could not be loaded." };
  }
}

export function ToolHistory({ tool, includeServer = false, adsEnabled = true }) {
  const [local, setLocal] = useState({ status: "loading", items: [], message: "" });
  const [server, setServer] = useState({ status: includeServer ? "loading" : "unavailable", items: [], message: "" });
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [deletingIds, setDeletingIds] = useState(() => new Set());
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [previewItem, setPreviewItem] = useState(null);
  const [openingResults, setOpeningResults] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sizeFilter, setSizeFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");
  const [pinnedIds, setPinnedIds] = useState(() => new Set());
  const selectVisibleRef = useRef(null);
  const Icon = toolIcons[tool] || FileText;

  const loadHistory = async () => {
    setLoading(true);
    setMessage("");
    setSelectedIds(new Set());
    setPinnedIds(new Set());
    const [localResult, serverResult] = await Promise.all([
      loadLocalHistory(tool),
      includeServer
        ? getServerHistory(tool).then((payload) => ({ status: "ready", items: Array.isArray(payload.items) ? payload.items : [], message: "" })).catch((error) => ({ status: "error", items: [], message: error instanceof Error ? error.message : "Server history could not be loaded." }))
        : Promise.resolve({ status: "unavailable", items: [], message: "" }),
    ]);
    setLocal(localResult);
    setServer(serverResult);
    if (localResult.status === "ready" || serverResult.status === "ready") {
      const storedPins = readHistoryPins(tool);
      const validPins = new Set();
      [...(localResult.status === "ready" ? localResult.items : []), ...(serverResult.status === "ready" ? serverResult.items : [])].forEach((item) => {
        const stableKey = historyPinKey(tool, item);
        if (storedPins.has(stableKey) || storedPins.has(String(item.id))) validPins.add(stableKey);
      });
      writeHistoryPins(tool, validPins);
      setPinnedIds(validPins);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadHistory().catch(() => undefined);
  }, [tool, includeServer]);

  const items = [
    ...(local.status === "ready" ? local.items : []).map((item) => ({ ...item, storage: "local" })),
    ...(server.status === "ready" ? server.items : []).map((item) => ({ ...item, storage: "server" })),
  ];

  const filteredItems = useMemo(() => {
    const search = query.trim().toLowerCase();
    const filtered = items.filter((item) => {
      const result = item.result || {};
      const bytes = Number(result.bytes || 0);
      const haystack = `${result.filename || ""} ${item.location || ""} ${item.storage || ""}`.toLowerCase();
      const sizeMatches = sizeFilter === "all" || (sizeFilter === "small" && bytes < 1024 * 1024) || (sizeFilter === "medium" && bytes >= 1024 * 1024 && bytes < 10 * 1024 * 1024) || (sizeFilter === "large" && bytes >= 10 * 1024 * 1024);
      return (!search || haystack.includes(search)) && (statusFilter === "all" || (item.historyStatus || "completed") === statusFilter) && sizeMatches;
    });
    return filtered.sort((left, right) => {
      const leftPinned = isHistoryItemPinned(tool, left, pinnedIds);
      const rightPinned = isHistoryItemPinned(tool, right, pinnedIds);
      if (leftPinned !== rightPinned) return leftPinned ? -1 : 1;
      const leftResult = left.result || {};
      const rightResult = right.result || {};
      if (sortBy === "oldest") return historyTimestamp(left) - historyTimestamp(right);
      if (sortBy === "name") return String(leftResult.filename || "").localeCompare(String(rightResult.filename || ""));
      if (sortBy === "size") return Number(rightResult.bytes || 0) - Number(leftResult.bytes || 0);
      return historyTimestamp(right) - historyTimestamp(left);
    });
  }, [items, pinnedIds, query, statusFilter, sizeFilter, sortBy]);

  const selectedItems = items.filter((item) => selectedIds.has(item.id));
  const allVisibleSelected = filteredItems.length > 0 && filteredItems.every((item) => selectedIds.has(item.id));
  const someVisibleSelected = filteredItems.some((item) => selectedIds.has(item.id));

  useEffect(() => {
    if (selectVisibleRef.current) selectVisibleRef.current.indeterminate = someVisibleSelected && !allVisibleSelected;
  }, [someVisibleSelected, allVisibleSelected]);

  const toggleSelected = (id) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleVisibleSelection = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) filteredItems.forEach((item) => next.delete(item.id));
      else filteredItems.forEach((item) => next.add(item.id));
      return next;
    });
  };

  const removeItems = async (itemsToRemove) => {
    const targets = itemsToRemove.filter((item) => ["local", "server"].includes(item.storage) && item.id);
    if (!targets.length || bulkDeleting) return;
    const prompt = targets.length === 1
      ? `Delete ${targets[0].result?.filename || "this result"} from ${targets[0].storage === "local" ? "this device" : "server history"}?`
      : `Delete ${targets.length} selected results from their current storage?`;
    if (!window.confirm(prompt)) return;
    setDeletingId(targets.length === 1 ? targets[0].id : "");
    setDeletingIds(new Set(targets.map((item) => item.id)));
    setBulkDeleting(true);
    setMessage("");
    try {
      const results = await Promise.allSettled(targets.map((item) => item.storage === "server" ? deleteServerHistory(item.id) : deleteLocalHistory(item.id)));
      const deletedIds = new Set(targets.filter((_, index) => results[index].status === "fulfilled").map((item) => item.id));
      const failed = results.filter((result) => result.status === "rejected");
      setLocal((current) => ({ ...current, items: current.items.filter((entry) => !deletedIds.has(entry.id)) }));
      setServer((current) => ({ ...current, items: current.items.filter((entry) => !deletedIds.has(entry.id)) }));
      setSelectedIds((current) => {
        const next = new Set(current);
        deletedIds.forEach((id) => next.delete(id));
        return next;
      });
      setPinnedIds((current) => {
        const next = new Set(current);
        targets.filter((item) => deletedIds.has(item.id)).forEach((item) => historyPinTokens(tool, item).forEach((token) => next.delete(token)));
        writeHistoryPins(tool, next);
        return next;
      });
      setPreviewItem((current) => current && deletedIds.has(current.id) ? null : current);
      if (failed.length) setMessage(`${deletedIds.size} result${deletedIds.size === 1 ? "" : "s"} deleted. ${failed.length} could not be deleted.`);
      else setMessage(`${deletedIds.size} result${deletedIds.size === 1 ? "" : "s"} deleted.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The saved result could not be deleted.");
    } finally {
      setDeletingId("");
      setDeletingIds(new Set());
      setBulkDeleting(false);
    }
  };

  const removeItem = (item) => removeItems([item]);

  const togglePinned = (item) => {
    const stableKey = historyPinKey(tool, item);
    const tokens = historyPinTokens(tool, item);
    setPinnedIds((current) => {
      const next = new Set(current);
      if ([...tokens].some((token) => next.has(token))) tokens.forEach((token) => next.delete(token));
      else next.add(stableKey);
      writeHistoryPins(tool, next);
      return next;
    });
  };

  const localReady = local.status === "ready";
  const serverReady = server.status === "ready";
  const historyReady = localReady || serverReady;
  const isPdfTool = tool.startsWith("pdf-");
  const historyState = loading ? "loading" : !historyReady ? (includeServer ? server.status : local.status) : !items.length ? "empty" : filteredItems.length ? "ready" : "filtered-empty";

  const openResultsFolder = async () => {
    setOpeningResults(true);
    setMessage("");
    try {
      const value = await openLocalResultsFolder();
      setMessage(`Opened the Results folder${value.path ? `: ${value.path}` : "."}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The Results folder could not be opened.");
    } finally {
      setOpeningResults(false);
    }
  };

  const editItem = (item) => {
    const result = item.result || {};
    if (tool === "svg-to-png") {
      setMessage("SVG to PNG history results are download-only. Upload the original SVG to start a new conversion.");
      return;
    }
    if (!result.downloadUrl) {
      setMessage("This saved result is no longer available for editing.");
      return;
    }
    if (isHistoryItemPinned(tool, item, pinnedIds)) {
      const nextPins = readHistoryPins(tool);
      historyPinTokens(tool, item).forEach((token) => nextPins.delete(token));
      nextPins.add(historyPinKey(tool, item));
      writeHistoryPins(tool, nextPins);
    }
    rememberHistoryEdit({ tool, downloadUrl: result.downloadUrl, filename: result.filename, mime: result.mime, retainedJobId: item.id, reopenMode: historyReopenMode(tool, result) });
    window.location.assign(tool === "pdf-editor" ? "/pdf-editor" : tool === "pdf-text-editor" ? "/pdf-text-editor" : tool === "pdf-compressor" ? "/pdf-compressor" : tool === "sign-images-pdfs" ? "/sign-pdf-online" : tool === "video-repair" ? "/video-repair" : tool === "svg-to-png" ? "/svg-to-png" : "/image-converter");
  };

  const sendItemWithFileTransfer = (item) => {
    const result = item?.result || {};
    if (!result.downloadUrl || !writeFileTransferPrefill({ downloadUrl: result.downloadUrl, filename: result.filename, mime: result.mime, size: result.bytes })) {
      setMessage("This saved result could not be opened in File Transfer.");
      return;
    }
    window.location.assign("/file-transfer");
  };

  return <>
    {adsEnabled && <AdsterraResponsiveBanner />}
    <section className={`history-panel${isPdfTool ? " pdf-history-panel" : ""}`} data-design={isPdfTool ? "design-2" : undefined} data-history-state={historyState} aria-labelledby={`${tool}-history-title`}>
    <div className="history-panel-heading">
      <div><span className="section-kicker"><span className="kicker-line" /> Saved results</span><h2 id={`${tool}-history-title`}><Icon size={21} /> {toolNames[tool] || "Tool"} history</h2><p>{includeServer ? "Review results saved by the Local Agent or server." : "Download or remove results kept by the Local agent."}</p></div>
      <div className="history-heading-actions">{localReady && <button className="secondary-button" type="button" onClick={openResultsFolder} disabled={openingResults || bulkDeleting}><FolderOpen size={16} /> {openingResults ? "Opening…" : "Open Results folder"}</button>}{selectedItems.length > 0 && <button className="secondary-button history-bulk-delete" type="button" onClick={() => removeItems(selectedItems)} disabled={bulkDeleting}><Trash2 size={16} /> {bulkDeleting ? "Deleting…" : `Delete selected (${selectedItems.length})`}</button>}<button className="secondary-button" type="button" onClick={loadHistory} disabled={loading || bulkDeleting}><RefreshCw className={loading ? "spin" : ""} size={16} /> Refresh</button></div>
    </div>
    {loading && <div className="history-empty"><RefreshCw className="spin" size={24} /><strong>Loading history</strong><span>Checking saved results on this device and server.</span></div>}
    {!loading && !historyReady && <div className="history-empty"><AlertTriangle size={22} /><strong>History is unavailable</strong><span>{local.message || "Authorize the Local agent to view saved results."}</span><Link className="secondary-button" href="/local-agent">Open Local agent setup</Link></div>}
    {!loading && !localReady && (serverReady || includeServer) && <div className="history-source-note"><strong>{local.status === "unsupported" ? "Local history unavailable" : "Local agent"}</strong><span>{local.message || "Pair the Local agent to view files saved on this device."}</span><Link href="/local-agent">Open setup</Link></div>}
    {!loading && historyReady && !items.length && <div className="history-empty"><Icon size={25} /><strong>No saved results yet</strong><span>Results created with the Local agent appear here automatically.</span></div>}
    {!loading && historyReady && items.length > 0 && <div className="history-filters" aria-label="History filters"><label>Search<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filename or location" /></label><label>Status<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="saved">Saved</option><option value="completed">Completed</option></select></label><label>File size<select value={sizeFilter} onChange={(event) => setSizeFilter(event.target.value)}><option value="all">Any size</option><option value="small">Under 1 MB</option><option value="medium">1–10 MB</option><option value="large">10 MB or more</option></select></label><label>Sort<select value={sortBy} onChange={(event) => setSortBy(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name</option><option value="size">Largest file</option></select></label></div>}
    {!loading && historyReady && filteredItems.length > 0 && <div className="history-selection-bar"><label><input ref={selectVisibleRef} type="checkbox" checked={allVisibleSelected} onChange={toggleVisibleSelection} disabled={bulkDeleting} aria-label="Select visible history results" /> <span>Select visible</span></label><span>{selectedIds.size ? `${selectedIds.size} selected` : "Select results to delete them together."}</span></div>}
    {!loading && historyReady && items.length > 0 && !filteredItems.length && <div className="history-empty history-filter-empty"><Icon size={25} /><strong>No matching results</strong><span>Change the search or filters to see saved results.</span></div>}
    {!loading && filteredItems.length > 0 && <div className="history-list">{filteredItems.map((item) => {
      const result = item.result || {};
      const isPinned = isHistoryItemPinned(tool, item, pinnedIds);
      return <article className={`history-item${isPinned ? " is-pinned" : ""}`} key={`${item.storage}-${item.id}`}>
        <label className="history-item-select"><input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelected(item.id)} disabled={bulkDeleting} aria-label={`Select ${result.filename || "saved result"}`} /></label><div className="history-item-icon"><Icon size={19} /></div>
        <div className="history-item-copy"><strong title={result.filename}>{result.filename || "Saved result"}</strong><span>{historyDate(item.createdAt || item.updatedAt)} · {formatBytes(result.bytes || 0)} · {item.storage === "local" ? "Local" : "Saved result"}</span><small>{isPinned && <span className="history-pin-badge">Pinned</span>}<span className="history-status-badge">{(item.historyStatus || "completed") === "saved" ? "Saved" : "Completed"}</span><span className="history-item-location">{item.location || (item.storage === "local" ? "Local agent Results folder" : "Temporary processing storage")}</span></small></div>
        <div className="history-item-actions"><button className={`icon-button history-pin-button${isPinned ? " is-pinned" : ""}`} type="button" onClick={() => togglePinned(item)} disabled={bulkDeleting} aria-pressed={isPinned} aria-label={`${isPinned ? "Unpin" : "Pin"} ${result.filename || "saved result"}`} title={isPinned ? "Remove pin" : "Pin to top"}><Star size={17} fill={isPinned ? "currentColor" : "none"} /></button>{!["pdf-compressor", "video-compressor", "audio-extractor", "pdf-to-images", "video-url-to-mp4"].includes(tool) && <button className="icon-button history-edit-button" type="button" onClick={() => editItem(item)} disabled={bulkDeleting} aria-label={`Edit ${result.filename || "saved result"}`} title="Edit file"><Pencil size={17} /></button>}<button className="icon-button history-preview-button" type="button" onClick={() => setPreviewItem(item)} disabled={bulkDeleting} aria-label={`Preview ${result.filename || "saved result"}`} title="Preview"><Eye size={17} /></button><a className="secondary-button" href={result.downloadUrl} download={result.filename} aria-disabled={bulkDeleting} onClick={(event) => { if (bulkDeleting) event.preventDefault(); }}><Download size={16} /> Download</a><button className="icon-button history-delete-button" type="button" onClick={() => removeItem(item)} disabled={deletingIds.has(item.id)} aria-label={`Delete ${result.filename || "saved result"}`} title={item.storage === "local" ? "Delete from device" : "Delete result"}><Trash2 size={17} /></button></div>
      </article>;
    })}</div>}
    {!loading && <p className="history-note">Delete removes the selected result from its current storage. If the file is missing or the Local agent is unavailable, the history listing stays.</p>}
    {message && <DismissibleMessage className="error-banner" resetKey={message}><AlertTriangle size={17} /><span>{message}</span></DismissibleMessage>}
    {previewItem && <HistoryPreviewModal item={previewItem} onClose={() => setPreviewItem(null)} onDelete={() => removeItem(previewItem)} onEdit={() => editItem(previewItem)} onTransfer={() => sendItemWithFileTransfer(previewItem)} deleting={deletingId === previewItem.id} />}
    </section>
  </>;
}

function previewUrlFor(result) {
  if (result?.previewUrl) return result.previewUrl;
  if (!result?.downloadUrl) return "";
  return `${result.downloadUrl}${result.downloadUrl.includes("?") ? "&" : "?"}preview=1`;
}

function pdfIframeUrl(source) {
  if (!source || /^(blob:|data:)/i.test(source)) return source;
  const hashIndex = source.indexOf("#");
  const base = hashIndex === -1 ? source : source.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : source.slice(hashIndex);
  if (/[?&]preview=/i.test(base)) {
    return base.replace(/([?&]preview=)[^&#]*/i, (_match, prefix) => `${prefix}1`) + hash;
  }
  return `${base}${base.includes("?") ? "&" : "?"}preview=1${hash}`;
}

function pdfViewerUrl(source) {
  const normalized = pdfIframeUrl(source);
  if (!normalized) return "";
  const separator = normalized.includes("#") ? "&" : "#";
  return `${normalized}${separator}toolbar=1&navpanes=0&view=FitH`;
}

function HistoryPreviewModal({ item, onClose, onDelete, onEdit, onTransfer, deleting }) {
  const result = item.result || {};
  const previewUrl = previewUrlFor(result);
  const [previewError, setPreviewError] = useState(false);
  const [pdfIframeSrc, setPdfIframeSrc] = useState("");
  const [pdfPreviewError, setPdfPreviewError] = useState("");
  const [portalRoot, setPortalRoot] = useState(null);
  const tool = item.tool;
  const isPdfResult = tool === "pdf-editor"
    || tool === "pdf-text-editor"
    || tool === "pdf-compressor"
    || (tool === "sign-images-pdfs" && /\.pdf$/i.test(result.filename || ""));

  useEffect(() => {
    if (!isPdfResult || !previewUrl) {
      setPdfIframeSrc("");
      setPdfPreviewError("");
      return undefined;
    }

    const directUrl = pdfViewerUrl(previewUrl);
    if (/^(blob:|data:)/i.test(previewUrl)) {
      setPdfIframeSrc(directUrl);
      setPdfPreviewError("");
      return undefined;
    }

    const controller = new AbortController();
    let objectUrl = "";
    setPdfIframeSrc("");
    setPdfPreviewError("");
    // The Local Agent authenticates this history URL with its access_token
    // query parameter. Do not send browser credentials cross-origin: the
    // agent deliberately does not opt into credentialed CORS responses.
    fetch(pdfIframeUrl(previewUrl), { cache: "no-store", credentials: "omit", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`The saved PDF preview could not be loaded (HTTP ${response.status}).`);
        return response.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        const pdfBlob = blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
        objectUrl = URL.createObjectURL(pdfBlob);
        setPdfIframeSrc(pdfViewerUrl(objectUrl));
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setPdfPreviewError(error instanceof Error ? error.message : "The saved PDF preview could not be rendered.");
      });

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isPdfResult, previewUrl]);

  useEffect(() => {
    // Mount the preview outside the page shell so the sticky navigation cannot
    // create a competing stacking context above the dialog controls.
    setPortalRoot(document.body);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const handleDelete = () => {
    onDelete();
  };

  if (!portalRoot) return null;

  return createPortal(<div className="history-preview-portal pdf-editor-page-shell">
    <div className="history-preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="history-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="history-preview-title">
      <div className="history-preview-header"><div><span>Saved result preview</span><strong id="history-preview-title" title={result.filename}>{result.filename || "Saved result"}</strong><small>{item.storage === "local" ? "Local agent result" : "Saved result"} · {formatBytes(result.bytes || 0)}</small></div><button className="icon-button history-preview-close" type="button" onClick={onClose} aria-label="Close preview" title="Close preview"><X size={20} /></button></div>
      <div className="history-preview-body">
        {!previewUrl && <DismissibleMessage className="preview-unavailable" resetKey="missing-preview"><AlertTriangle size={18} /><span>This saved result is no longer available for preview.</span></DismissibleMessage>}
        {previewUrl && (tool === "image-converter" || tool === "svg-to-png" || (tool === "sign-images-pdfs" && !/\.pdf$/i.test(result.filename || ""))) && (previewError ? <DismissibleMessage className="preview-unavailable" resetKey={`${result.filename}-image-preview`}><AlertTriangle size={18} /><span>This image cannot be previewed in this browser, but it can still be downloaded.</span></DismissibleMessage> : <img className="history-preview-image" src={previewUrl} alt={`Preview of ${result.filename || "saved image"}`} onError={() => setPreviewError(true)} />)}
        {previewUrl && (tool === "video-repair" || tool === "video-compressor" || tool === "video-url-to-mp4") && (previewError ? <DismissibleMessage className="preview-unavailable" resetKey={`${result.filename}-video-preview`}><AlertTriangle size={18} /><span>This video cannot be previewed in this browser, but it can still be downloaded.</span></DismissibleMessage> : <video className="history-preview-video" controls autoPlay={false} preload="metadata" playsInline onError={() => setPreviewError(true)} aria-label={`Preview of ${result.filename || "saved video"}`}><source src={previewUrl} /></video>)}
        {previewUrl && tool === "audio-extractor" && (previewError ? <DismissibleMessage className="preview-unavailable" resetKey={`${result.filename}-audio-preview`}><AlertTriangle size={18} /><span>This audio cannot be previewed in this browser, but it can still be downloaded.</span></DismissibleMessage> : <audio className="history-preview-audio" controls preload="metadata" onError={() => setPreviewError(true)} aria-label={`Preview of ${result.filename || "saved audio"}`}><source src={previewUrl} /></audio>)}
        {tool === "pdf-to-images" && <DismissibleMessage className="preview-unavailable" resetKey={`${result.filename}-archive-preview`}><FileImage size={18} /><span>This result is a ZIP archive containing {result.pageCount || "the"} numbered page images. Download it to view the images.</span></DismissibleMessage>}
        {previewUrl && isPdfResult && (pdfPreviewError ? <DismissibleMessage className="preview-unavailable" resetKey={`${result.filename}-pdf-preview`}><AlertTriangle size={18} /><span>{pdfPreviewError} Download the PDF to view it.</span></DismissibleMessage> : pdfIframeSrc ? <iframe className="history-preview-pdf" src={pdfIframeSrc} title={`Preview of ${result.filename || "saved PDF"}`} loading="eager" referrerPolicy="no-referrer" /> : <p className="preview-loading">Loading PDF preview…</p>)}
      </div>
      <div className="history-preview-actions"><button className="secondary-button history-modal-delete" type="button" onClick={handleDelete} disabled={deleting}><Trash2 size={16} /> {deleting ? "Deleting…" : "Delete file"}</button><a className="primary-button" href={result.downloadUrl} download={result.filename}><Download size={17} /> Download</a>{["audio-extractor", "video-url-to-mp4"].includes(tool) && <button className="secondary-button" type="button" onClick={onTransfer}><Send size={16} /> Send with File Transfer</button>}{!["pdf-compressor", "video-compressor", "audio-extractor", "pdf-to-images", "video-url-to-mp4"].includes(tool) && <button className="secondary-button" type="button" onClick={onEdit}><Pencil size={16} /> Edit file</button>}</div>
      </div>
    </div>
  </div>, portalRoot);
}
