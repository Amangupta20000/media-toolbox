const { contextBridge } = require("electron");

const runtimeErrors = [];

function record(error) {
  const message = typeof error === "string" ? error : error?.message || String(error || "Unknown runtime error");
  runtimeErrors.push({ category: "runtime", message: message.slice(0, 2000) });
}

window.addEventListener("error", (event) => record(event.error || event.message));
window.addEventListener("unhandledrejection", (event) => record(event.reason));

contextBridge.exposeInMainWorld("__pageAutomation", {
  getErrors: () => runtimeErrors.slice(),
});
