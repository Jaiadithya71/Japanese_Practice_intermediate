/* Words card: JLPT N3 Grammar 119 Points (his own list). The four set tiles
   (G1-G4) sit in the words "Select lessons" grid after the lesson tiles and
   behave like word lessons: A/B parts, Learn/Test, hard-only drill, Review due,
   Review Again, status box and activity.
   A = pattern first (key G119:<n>, the original progress key).
   B = English meaning first, recall the pattern (key G119:<n>:en).
   Each set is a pseudo lesson id G1..G4 for the shared review code. */
import { state } from './state.js';
import { peekItemStatus } from './srs.js?v=20261210-overlaps';
import { beginGistReviewSession } from './gist-sync.js?v=20261207-rlog';
import { renderCard } from './study.js?v=20261210-g119kana';
import { showView } from './navigation.js';
import { getReviewPhase } from './review-phase.js';
import { patternRomajiKana, patternSpeech } from './grammar-kana.js?v=20261210-g119kana';

const GROUPS = [[1, 30], [31, 60], [61, 90], [91, 119]];
let points = null;
let examplesEn = {};
let rubyData = {};
let loading = null;
const selected = new Set(); // 'i' (part A) and 'i|B' (part B)

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const stripTags = s => String(s ?? '').replace(/<rt>.*?<\/rt>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

function load() {
  if (loading) return loading;
  loading = (async () => {
    const get = async url => { try { return await (await fetch(url)).json(); } catch (_) { return null; } };
    const [pts, en, rb] = await Promise.all([
      get('data/grammar/n3_119_points.json'),
      get('data/grammar/n3_119_examples_en.json'),
      get('data/grammar/n3_119_ruby.json')
    ]);
    points = pts?.points || [];
    examplesEn = en || {};
    rubyData = rb || {};
    return points;
  })();
  return loading;
}
load().then(() => { try { window.renderGrammar119?.(); window.__homeRefreshG119?.(); } catch (_) {} });

export const g119GroupOf = n => GROUPS.findIndex(([a, b]) => n >= a && n <= b);
export const g119ChapterOf = n => `G${g119GroupOf(n) + 1}`;
function groupPoints(i) { return (points || []).filter(p => p.n >= GROUPS[i][0] && p.n <= GROUPS[i][1]); }
const keyFor = (n, part) => part === 'B' ? `G119:${n}:en` : `G119:${n}`;

// One session-shaped card for the shared runner. part B recalls the pattern
// from its English meaning.
export function g119BuildItem(p, part = 'A') {
  const rb = rubyData[p.n] || {};
  const B = part === 'B';
  const g = g119GroupOf(p.n) + 1;
  const kana = String(rb.example_kana || '').replace(/\s+([、。，．])/g, '$1');
  return {
    id: `G119-${p.n}${B ? '-en' : ''}`,
    type: 'grammar',
    book: 'grammar',
    key: keyFor(p.n, part),
    g119: true,
    g119n: p.n,
    chapter: `G${g}`,
    kanaFirst: B,
    enFirst: B,
    sectionLabel: `Grammar 119 · G${g} · ${p.n}${B ? ' · B' : ''}`,
    pattern: p.pattern,
    pattern_plain: String(p.pattern || '').replace(/\n/g, ' '),
    pattern_ruby: (rb.pattern_ruby || esc(String(p.pattern || '').replace(/\n/g, ' '))),
    pattern_kana: patternRomajiKana(rb.pattern_ruby || p.pattern),
    pattern_speech: patternSpeech(rb.pattern_ruby || p.pattern, p.pattern),
    meaning_en: esc(p.meaning),
    meaning_ja_ruby: p.connection ? `接続: ${esc(p.connection)}` : '',
    example_ja: rb.example_ruby || esc(p.example),
    example_plain: p.example,
    example_en: esc(examplesEn[p.n] || ''),
    example_kana: kana,
    reviewPhase: 'test'
  };
}

// Sync lookup for the shared SRS resolver (Review due, Review Again).
export function g119ItemForKey(key) {
  const m = /^G119:(\d+)(:en)?$/.exec(String(key));
  if (!m) return null;
  const n = Number(m[1]);
  const p = (points || []).find(x => x.n === n);
  if (!p) return { id: key, key, type: 'grammar', book: 'grammar', g119: true, g119n: n, chapter: g119ChapterOf(n), kanaFirst: !!m[2], enFirst: !!m[2], pattern: '', meaning_en: '' };
  return g119BuildItem(p, m[2] ? 'B' : 'A');
}

export function g119ChapterIds() { return GROUPS.map((_, i) => `G${i + 1}`); }

// Status counts for the Home status box. part: 'A' | 'B'.
export function g119StatusCounts(part) {
  const c = { mastered: 0, learning: 0, hard: 0, unseen: 0, total: 0 };
  for (const p of points || []) {
    c.total++;
    const st = peekItemStatus(keyFor(p.n, part));
    c[st === 'mastered' || st === 'hard' || st === 'learning' ? st : 'unseen']++;
  }
  return c;
}

const hardOnly = () => Boolean(document.getElementById('home-hard-only')?.checked);

function partCounts(i, part) {
  const pts = groupPoints(i);
  let mastered = 0, hasHard = false, hard = 0;
  for (const p of pts) {
    const st = peekItemStatus(keyFor(p.n, part));
    if (st === 'mastered') mastered++;
    else if (st === 'hard') { hasHard = true; hard++; }
  }
  return { total: pts.length, mastered, hasHard, hard };
}

// Appends the grammar set tiles to the shared lessons grid. home.js rebuilds
// that grid on every vocab render, so this re-appends after each rebuild.
export async function renderGrammar119() {
  const grid = document.getElementById('home-lesson-grid');
  if (!grid) return;
  await load();
  grid.querySelectorAll('.g119-tile').forEach(t => t.remove());
  GROUPS.forEach(([a, b], i) => {
    const A = partCounts(i, 'A'), B = partCounts(i, 'B');
    const aSel = selected.has(String(i)), bSel = selected.has(`${i}|B`);
    const tile = document.createElement('div');
    tile.className = 'home-lesson-tile home-lesson-tile-ab g119-tile' + (aSel || bSel ? ' selected' : '');
    const hardN = (aSel ? A.hard : 0) + (bSel ? B.hard : 0) || A.hard;
    const countText = hardOnly() ? `${aSel || bSel ? hardN : A.hard} pts` : `${A.total} pts`;
    const seg = (part, c, sel, label) => `<button type="button" class="home-lesson-ab-seg${part === 'B' ? ' home-lesson-ab-seg-b' : ''}${sel ? ' selected' : ''}${c.hasHard ? ' has-hard' : ''}${c.mastered === c.total ? ' all-done' : ''}" aria-pressed="${sel}" aria-label="Grammar set G${i + 1} part ${part} (${label})${sel ? ', selected' : ''}" title="Grammar points ${a}–${b} part ${part} (${label}) · ${c.total} points · ${c.mastered} mastered" data-sel="${part === 'B' ? i + '|B' : i}">${part}<span class="home-lesson-ab-dot" aria-hidden="true"></span></button>`;
    tile.innerHTML = `<span class="home-lesson-tile-num">G${i + 1}</span><span class="home-lesson-tile-count">文法 ${countText}</span><span class="home-lesson-ab">${seg('A', A, aSel, 'pattern first')}${seg('B', B, bSel, 'English first')}</span>`;
    tile.querySelectorAll('.home-lesson-ab-seg').forEach(btn => {
      btn.onclick = () => {
        const k = btn.dataset.sel;
        selected.has(k) ? selected.delete(k) : selected.add(k);
        renderGrammar119();
        if (window.__homeUpdateControls) window.__homeUpdateControls();
      };
    });
    grid.appendChild(tile);
  });
}

export function g119HasSelection() { return selected.size > 0; }

export function g119SummarySuffix() {
  if (!selected.size || !points) return '';
  const sets = new Set([...selected].map(k => k.split('|')[0]));
  let n = 0;
  for (const k of selected) {
    const i = Number(k.split('|')[0]);
    const part = k.endsWith('|B') ? 'B' : 'A';
    n += hardOnly() ? partCounts(i, part).hard : groupPoints(i).length;
  }
  return `${sets.size} grammar set${sets.size === 1 ? '' : 's'} · ${n} points`;
}

export async function g119SelectedItems() {
  await load();
  const learn = getReviewPhase() === 'learn';
  const items = [];
  for (const k of [...selected].sort()) {
    const i = Number(k.split('|')[0]);
    const part = k.endsWith('|B') ? 'B' : 'A';
    for (const p of groupPoints(i)) {
      if (hardOnly() && peekItemStatus(keyFor(p.n, part)) !== 'hard') continue;
      items.push({ ...g119BuildItem(p, part), learnNew: learn, learned: false });
    }
  }
  return items;
}

// Grammar-only start (no vocab lessons selected). Mixed selections are run by
// home.js startSelectedLessonRun, which appends these items to the word pool.
export async function startGrammar119() {
  const items = await g119SelectedItems();
  if (!items.length) { alert('Select at least one grammar set first.'); return; }
  items.sort(() => Math.random() - 0.5);
  state.studyMode = 'flashcard';
  state.studyIsDrillHard = false;
  state.drillOrigin = 'home';
  state.isDueReviewMode = false;
  state.learnUnit = null;
  state.homeRunQueue = [];
  state.sessionItems = items;
  state.sessionIdx = 0;
  state.sessionRight = 0;
  state.sessionTotalAnswered = 0;
  state.sessionTotalInitial = items.length;
  state.sessionTotal = items.length;
  state.cardFlipped = false;
  beginGistReviewSession();
  showView('study');
  renderCard();
}

Object.assign(window, { renderGrammar119, g119HasSelection, g119SummarySuffix, g119SelectedItems, startGrammar119, g119ItemForKey, g119StatusCounts, g119ChapterIds });
