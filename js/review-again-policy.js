// Threshold policy is pure so the boundary and retry set stay testable.
export const DEFAULT_REVIEW_AGAIN_THRESHOLD = 80;

export function normalizeReviewAgainThreshold(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : DEFAULT_REVIEW_AGAIN_THRESHOLD;
}

export function collectFinalGrades(gradedEntries) {
  const finalGrades = new Map();
  for (const entry of gradedEntries || []) {
    if (entry && entry.key && Number.isFinite(entry.grade)) finalGrades.set(entry.key, entry.grade);
  }
  return finalGrades;
}

// Keys that got at least one Again press in the round (any occurrence).
export function collectAgainKeys(gradedEntries) {
  const keys = new Set();
  for (const entry of gradedEntries || []) {
    if (entry && entry.key && entry.grade === 1) keys.add(entry.key);
  }
  return keys;
}

// Again re-queues the card, so a finished round rarely ends a word on Again.
// A word saves when its final grade is Again, or its final grade is Hard and
// either it got an Again press in the round (Again then Hard) or it had the
// "hard" vocab status when the session started (hardKeys). Again then
// Good/Easy does not save.
export function selectReviewAgainKeys(originalKeys, finalGrades, accuracyPercent, threshold, hardKeys, againKeys) {
  const hard = hardKeys instanceof Set ? hardKeys : new Set(hardKeys || []);
  const again = againKeys instanceof Set ? againKeys : new Set(againKeys || []);
  const limit = normalizeReviewAgainThreshold(threshold);
  const keys = [...new Set(originalKeys || [])];
  if (!(Number(accuracyPercent) < limit)) return keys;
  return keys.filter(key => {
    const grade = finalGrades instanceof Map ? finalGrades.get(key) : finalGrades?.[key];
    return grade === 1 || (grade === 2 && (again.has(key) || hard.has(key)));
  });
}

export function selectReviewAgainItems(originalItems, gradedEntries, accuracyPercent, threshold, keyOf, hardKeys) {
  const finalGrades = collectFinalGrades(gradedEntries);
  const key = typeof keyOf === 'function' ? keyOf : item => item?.key || '';
  const originalKeys = (originalItems || []).map(key);
  const belowThreshold = Number(accuracyPercent) < normalizeReviewAgainThreshold(threshold);
  if (!belowThreshold) return { belowThreshold: false, items: [] };
  const selected = new Set(selectReviewAgainKeys(originalKeys, finalGrades, accuracyPercent, threshold, hardKeys, collectAgainKeys(gradedEntries)));
  return { belowThreshold: true, items: (originalItems || []).filter(item => selected.has(key(item))) };
}
