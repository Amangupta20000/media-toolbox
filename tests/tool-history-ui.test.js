import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const projectDirectory = path.resolve(new URL("..", import.meta.url).pathname);

async function read(relativePath) {
  return fs.readFile(path.join(projectDirectory, relativePath), "utf8");
}

test("History supports selecting and deleting multiple visible results", async () => {
  const history = await read("components/tool-history.jsx");
  const styles = await read("styles/globals.css");
  assert.match(history, /import \{ AdsterraResponsiveBanner \} from "\.\/adsterra-responsive-banner\.jsx"/);
  assert.match(history, /import \{[^}]*Star[^}]*\} from "lucide-react"/);
  assert.match(history, /return <>\s*\{adsEnabled && <AdsterraResponsiveBanner \/>}\s*<section className=\{`history-panel\$\{isPdfTool \? " pdf-history-panel" : ""\}`\}/);
  assert.match(history, /const \[selectedIds, setSelectedIds\] = useState\(\(\) => new Set\(\)\)/);
  assert.match(history, /const selectedItems = items\.filter\(\(item\) => selectedIds\.has\(item\.id\)\)/);
  assert.match(history, /Select visible history results/);
  assert.match(history, /Delete selected \(\$\{selectedItems\.length\}\)/);
  assert.match(history, /Promise\.allSettled\(targets\.map\(\(item\) => item\.storage === "server" \? deleteServerHistory\(item\.id\) : deleteLocalHistory\(item\.id\)\)\)/);
  assert.match(history, /const deletedIds = new Set\(targets\.filter\(\(_, index\) => results\[index\]\.status === "fulfilled"\)/);
  assert.match(history, /checked=\{selectedIds\.has\(item\.id\)\}/);
  assert.match(history, /className="icon-button history-edit-button"/);
  assert.match(history, /onClick=\{\(\) => editItem\(item\)\}/);
  assert.match(history, /if \(isHistoryItemPinned\(tool, item, pinnedIds\)\)/);
  assert.match(history, /nextPins\.add\(historyPinKey\(tool, item\)\)/);
  assert.match(history, /value="saved">Saved<\/option>/);
  assert.match(history, /value="completed">Completed<\/option>/);
  assert.match(history, /item\.historyStatus \|\| "completed"/);
  assert.match(history, /function historyTimestamp\(item\)/);
  assert.match(history, /return Number\(item\.createdAt \|\| item\.updatedAt \|\| 0\)/);
  assert.match(history, /sortBy === "oldest"\) return historyTimestamp\(left\) - historyTimestamp\(right\)/);
  assert.match(history, /return historyTimestamp\(right\) - historyTimestamp\(left\)/);
  assert.match(history, /const HISTORY_PINS_STORAGE_KEY = "media-toolbox-history-pins"/);
  assert.match(history, /historyPinKey\(tool, item\)/);
  assert.match(history, /isHistoryItemPinned\(tool, item, pinnedIds\)/);
  assert.match(history, /historyPinTokens\(tool, item\)/);
  assert.match(history, /storedPins\.has\(stableKey\) \|\| storedPins\.has\(String\(item\.id\)\)/);
  assert.match(history, /function readHistoryPins\(tool\)/);
  assert.match(history, /const leftPinned = isHistoryItemPinned\(tool, left, pinnedIds\)/);
  assert.match(history, /function writeHistoryPins\(tool, pinnedIds\)/);
  assert.match(history, /className=\{`icon-button history-pin-button/);
  assert.match(history, /aria-pressed=\{isPinned\}/);
  assert.match(history, /title=\{isPinned \? "Remove pin" : "Pin to top"\}/);
  assert.match(history, /className=\{`history-item\$\{isPinned \? " is-pinned" : ""\}`\}/);
  assert.match(history, /className="history-pin-badge">Pinned/);
  assert.match(history, /const isPdfResult = tool === "pdf-editor"/);
  assert.match(history, /function pdfIframeUrl\(source\)/);
  assert.match(history, /function pdfViewerUrl\(source\)/);
  assert.match(history, /fetch\(pdfIframeUrl\(previewUrl\), \{ cache: "no-store", credentials: "omit", signal: controller\.signal \}\)/);
  assert.match(history, /URL\.createObjectURL\(pdfBlob\)/);
  assert.match(history, /<iframe className="history-preview-pdf" src=\{pdfIframeSrc\}/);
  assert.match(history, /historyDate\(item\.createdAt \|\| item\.updatedAt\)/);
  assert.doesNotMatch(history, /durationFilter/);
  assert.doesNotMatch(history, /Any duration/);
  assert.doesNotMatch(history, /formatDuration/);
  assert.doesNotMatch(history, /value="duration">Longest duration<\/option>/);
  assert.doesNotMatch(history, /sortBy === "duration"/);
  assert.match(styles, /\.history-selection-bar \{/);
  assert.match(styles, /\.history-item-select \{/);
  assert.match(styles, /\.history-bulk-delete \{/);
  assert.match(styles, /\.history-edit-button \{/);
  assert.match(styles, /\.history-pin-button \{/);
  assert.match(styles, /\.history-pin-button:hover, \.history-pin-button\.is-pinned/);
  assert.match(styles, /\.history-item\.is-pinned \{/);
  assert.match(styles, /\.history-pin-badge \{/);
  assert.match(styles, /\.history-preview-pdf \{ width: 100%; height: min\(68vh, 680px\)/);
  assert.match(styles, /\.history-preview-body \.preview-loading \{ margin: 0; padding: 28px/);
});

test("history pin identity follows a replaced saved result", async () => {
  const pins = await read("components/history-pins.js");
  assert.match(pins, /createdAt = String\(item\?\.createdAt \|\| item\?\.updatedAt \|\| ""\)/);
  assert.match(pins, /filename = String\(result\.filename \|\| ""\)/);
  assert.match(pins, /lineage:\$\{lineage\}/);
  assert.match(pins, /tokens\.add\(id\)/);
});
