import assert from "node:assert/strict";
import test from "node:test";
import { historyPinKey, historyPinTokens, isHistoryItemPinned } from "../components/history-pins.js";

test("history pin key stays stable when a saved result is replaced", () => {
  const original = { id: "original-job", createdAt: 1234, result: { filename: "report.pdf" } };
  const replacement = { id: "replacement-job", createdAt: 1234, result: { filename: "report.pdf" } };
  assert.equal(historyPinKey("pdf-editor", original), historyPinKey("pdf-editor", replacement));
  assert.equal(isHistoryItemPinned("pdf-editor", replacement, new Set([historyPinKey("pdf-editor", original)])), true);
});

test("history pin checks continue to accept legacy job-id pins", () => {
  const item = { id: "legacy-job", createdAt: 1234, result: { filename: "report.pdf" } };
  assert.equal(isHistoryItemPinned("pdf-editor", item, new Set([item.id])), true);
  assert.deepEqual([...historyPinTokens("pdf-editor", item)], [historyPinKey("pdf-editor", item), item.id]);
});
