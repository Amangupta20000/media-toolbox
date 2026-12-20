const { contextBridge } = require("electron");

const runtimeErrors = [];
const webVitalEntries = {
  paint: [],
  lcp: [],
  layoutShifts: [],
  longTasks: [],
};
const webVitalSupport = {};

function rememberEntry(collection, entry, fields) {
  if (!entry || collection.length >= 500) return;
  collection.push(Object.fromEntries(fields.map((field) => [field, entry[field]])));
}

function flushBufferedEntries(collection, type, fields) {
  if (!webVitalSupport[type] || typeof performance?.getEntriesByType !== "function") return;
  try {
    for (const entry of performance.getEntriesByType(type)) rememberEntry(collection, entry, fields);
  } catch {
    // Performance buffers are best-effort; the observer remains authoritative.
  }
}

function observe(type, collection, fields) {
  try {
    const supported = globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type) === true;
    webVitalSupport[type] = supported;
    if (!supported) return;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) rememberEntry(collection, entry, fields);
    });
    observer.observe({ type, buffered: true });
  } catch {
    // Some Chromium versions expose the entry type but reject buffered observers.
    webVitalSupport[type] = false;
  }
}

// Start before the application bundle runs. LCP is a final candidate selected
// from the whole page lifetime; attaching only after did-finish-load misses it
// in hidden automation windows.
observe("paint", webVitalEntries.paint, ["name", "startTime"]);
observe("largest-contentful-paint", webVitalEntries.lcp, ["startTime", "size", "renderTime", "loadTime"]);
observe("layout-shift", webVitalEntries.layoutShifts, ["startTime", "value", "hadRecentInput"]);
observe("longtask", webVitalEntries.longTasks, ["startTime", "duration"]);

function record(error) {
  const message = typeof error === "string" ? error : error?.message || String(error || "Unknown runtime error");
  runtimeErrors.push({ category: "runtime", message: message.slice(0, 2000) });
}

window.addEventListener("error", (event) => record(event.error || event.message));
window.addEventListener("unhandledrejection", (event) => record(event.reason));

contextBridge.exposeInMainWorld("__pageAutomation", {
  getErrors: () => runtimeErrors.slice(),
  getWebVitals: () => ({
    ...(() => {
      flushBufferedEntries(webVitalEntries.paint, "paint", ["name", "startTime"]);
      flushBufferedEntries(webVitalEntries.lcp, "largest-contentful-paint", ["startTime", "size", "renderTime", "loadTime"]);
      flushBufferedEntries(webVitalEntries.layoutShifts, "layout-shift", ["startTime", "value", "hadRecentInput"]);
      flushBufferedEntries(webVitalEntries.longTasks, "longtask", ["startTime", "duration"]);
      return {};
    })(),
    paint: webVitalEntries.paint.slice(),
    lcp: webVitalEntries.lcp.slice(),
    layoutShifts: webVitalEntries.layoutShifts.slice(),
    longTasks: webVitalEntries.longTasks.slice(),
    supported: { ...webVitalSupport },
  }),
});
