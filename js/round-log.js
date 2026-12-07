/* Last review rounds: per-word grades and why a word was saved to Review Again.
   Phone-local (n3_round_log_v1) and mirrored to its own Gist file
   (nihongo-n3-round-log.json), merged across devices by union on round id. */
export const ROUND_LOG_KEY = 'n3_round_log_v1';
export const MAX_ROUNDS = 5;

function store() {
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}
function valid(r) {
  return r && typeof r === 'object' && typeof r.id === 'string' && r.id && Number.isFinite(r.ts) && Array.isArray(r.words);
}
export function loadRounds() {
  const s = store();
  if (!s) return [];
  try {
    const list = JSON.parse(s.getItem(ROUND_LOG_KEY) || '[]');
    return Array.isArray(list) ? list.filter(valid).sort((a, b) => a.ts - b.ts) : [];
  } catch (_) { return []; }
}
function saveRounds(list) {
  const s = store();
  if (!s) return;
  try { s.setItem(ROUND_LOG_KEY, JSON.stringify(list.slice(-MAX_ROUNDS))); } catch (_) {}
}
export function addRound(round) {
  if (!valid(round)) return false;
  const list = loadRounds().filter(r => r.id !== round.id);
  list.push(round);
  list.sort((a, b) => a.ts - b.ts);
  saveRounds(list);
  return true;
}
export function parseRoundsText(text) {
  if (!text) return [];
  try { const list = JSON.parse(text); return Array.isArray(list) ? list.filter(valid) : []; } catch (_) { return []; }
}
export function mergeRounds(remote) {
  const local = loadRounds();
  const ids = new Set(local.map(r => r.id));
  const extra = (remote || []).filter(r => !ids.has(r.id));
  if (!extra.length) return false;
  const before = JSON.stringify(local.slice(-MAX_ROUNDS));
  saveRounds([...local, ...extra].sort((a, b) => a.ts - b.ts));
  return JSON.stringify(loadRounds()) !== before;
}

const GRADE = ['', 'Again', 'Hard', 'Good', 'Easy'];
export function gradeName(g) { return GRADE[g] || '-'; }

// Pure: build one round record from the queue and each occurrence's grade.
// occurrences: [{ key, grade }] in queue order (originals, then Again copies).
export function buildRound({ id, ts, originals, occurrences, hardKeys, savedKeys, belowThreshold, threshold, accuracyPercent, answered, againClicks, lesson, part }) {
  const hard = hardKeys instanceof Set ? hardKeys : new Set(hardKeys || []);
  const saved = savedKeys instanceof Set ? savedKeys : new Set(savedKeys || []);
  const seqs = new Map();
  for (const o of occurrences || []) {
    if (!o || !o.key) continue;
    if (!seqs.has(o.key)) seqs.set(o.key, []);
    if (Number.isFinite(o.grade)) seqs.get(o.key).push(o.grade);
  }
  const words = [];
  const seen = new Set();
  for (const item of originals || []) {
    if (!item || !item.key || seen.has(item.key)) continue;
    seen.add(item.key);
    const g = seqs.get(item.key) || [];
    const f = g.length ? g[g.length - 1] : 0;
    const isSaved = saved.has(item.key);
    let why;
    if (!g.length) why = 'not answered';
    else if (!belowThreshold) why = 'round passed';
    else if (isSaved) why = f === 1 ? 'final Again' : (g.includes(1) ? 'pressed Again, then Hard' : 'final Hard, in hard list');
    else if (f === 2) why = 'Hard, not in hard list';
    else if (g.includes(1)) why = 'pressed Again, then ' + gradeName(f) + ' (not saved)';
    else why = 'final ' + gradeName(f);
    words.push({ k: item.key, w: item.label || item.key, g, f, s: isSaved ? 1 : 0, h: hard.has(item.key) ? 1 : 0, why });
  }
  return {
    id, ts, lesson: lesson || '', part: part || '', cards: (occurrences || []).length, answered, again: againClicks,
    pct: Math.round(accuracyPercent), threshold, below: !!belowThreshold, saved: words.filter(x => x.s).length, words
  };
}
