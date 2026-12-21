function historyPinLineage(tool, item) {
  const result = item?.result || {};
  const createdAt = String(item?.createdAt || item?.updatedAt || "");
  const filename = String(result.filename || "");
  return JSON.stringify([String(tool || ""), createdAt, filename]);
}

export function historyPinKey(tool, item) {
  const id = String(item?.id || "");
  const lineage = historyPinLineage(tool, item);
  return lineage === JSON.stringify([String(tool || ""), "", ""]) && id
    ? `job:${id}`
    : `lineage:${lineage}`;
}

export function historyPinTokens(tool, item) {
  const tokens = new Set([historyPinKey(tool, item)]);
  const id = String(item?.id || "");
  if (id) tokens.add(id);
  return tokens;
}

export function isHistoryItemPinned(tool, item, pinnedValues) {
  const pinned = pinnedValues instanceof Set ? pinnedValues : new Set(pinnedValues || []);
  return [...historyPinTokens(tool, item)].some((token) => pinned.has(token));
}
