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
  const preview = await read("components/pdf-result-preview.jsx");
  const styles = await read("styles/globals.css");
  assert.match(history, /import \{ AdsterraResponsiveBanner \} from "\.\/adsterra-responsive-banner\.jsx"/);
  assert.match(history, /import \{[^}]*Star[^}]*\} from "lucide-react"/);
  assert.match(history, /return <>\s*<AdsterraResponsiveBanner \/>\s*<section className=\{`history-panel\$\{isPdfTool \? " pdf-history-panel" : ""\}`\}/);
  assert.match(history, /const \[selectedIds, setSelectedIds\] = useState\(\(\) => new Set\(\)\)/);
  assert.match(history, /const selectedItems = items\.filter\(\(item\) => selectedIds\.has\(item\.id\)\)/);
  assert.match(history, /Select visible history results/);
  assert.match(history, /Delete selected \(\$\{selectedItems\.length\}\)/);
  assert.match(history, /Promise\.allSettled\(targets\.map\(\(item\) => deleteLocalHistory\(item\.id\)\)\)/);
  assert.match(history, /const deletedIds = new Set\(targets\.filter\(\(_, index\) => results\[index\]\.status === "fulfilled"\)/);
  assert.match(history, /checked=\{selectedIds\.has\(item\.id\)\}/);
  assert.match(history, /className="icon-button history-edit-button"/);
  assert.match(history, /onClick=\{\(\) => editItem\(item\)\}/);
  assert.match(history, /value="saved">Saved<\/option>/);
  assert.match(history, /value="completed">Completed<\/option>/);
  assert.match(history, /item\.historyStatus \|\| "completed"/);
  assert.match(history, /function historyTimestamp\(item\)/);
  assert.match(history, /return Number\(item\.createdAt \|\| item\.updatedAt \|\| 0\)/);
  assert.match(history, /sortBy === "oldest"\) return historyTimestamp\(left\) - historyTimestamp\(right\)/);
  assert.match(history, /return historyTimestamp\(right\) - historyTimestamp\(left\)/);
  assert.match(history, /const HISTORY_PINS_STORAGE_KEY = "media-toolbox-history-pins"/);
  assert.match(history, /function readHistoryPins\(tool\)/);
  assert.match(history, /const leftPinned = pinnedIds\.has\(String\(left\.id\)\)/);
  assert.match(history, /function writeHistoryPins\(tool, pinnedIds\)/);
  assert.match(history, /className=\{`icon-button history-pin-button/);
  assert.match(history, /aria-pressed=\{isPinned\}/);
  assert.match(history, /title=\{isPinned \? "Remove pin" : "Pin to top"\}/);
  assert.match(history, /className=\{`history-item\$\{isPinned \? " is-pinned" : ""\}`\}/);
  assert.match(history, /className="history-pin-badge">Pinned/);
  assert.match(history, /import \{ PdfResultPreview \} from "\.\/pdf-result-preview\.jsx"/);
  assert.match(history, /const isPdfResult = tool === "pdf-editor"/);
  assert.match(history, /<PdfResultPreview result=\{\{ \.\.\.result, previewUrl \}\}/);
  assert.doesNotMatch(history, /<iframe className="history-preview-pdf"/);
  assert.match(preview, /fetch\(sourceUrl, \{ cache: "no-store", signal: controller\.signal \}\)/);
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
  assert.match(styles, /\.history-preview-body > \.pdf-result-preview \{ width: min\(100%, 820px\)/);
  assert.match(styles, /\.history-preview-body > \.pdf-result-preview \.pdf-result-preview-scroll \{ max-height: min\(64vh, 620px\)/);
});
