/* Words card: JLPT N3 Grammar 119 Points (his own list). Flashcards only.
   The four set tiles (G1-G4) render inside the words "Select lessons" grid,
   after the lesson tiles, instead of a separate card. Items reuse the grammar
   card renderer in study.js; progress keys G119:<n>. */
import { state } from './state.js';
import { peekItemStatus } from './srs.js?v=20261116-lag1';
import { beginGistReviewSession } from './gist-sync.js?v=20261207-rlog';
import { renderCard } from './study.js?v=20261207-rlog';
import { showView } from './navigation.js';
import { getReviewPhase } from './review-phase.js';

const GROUPS = [[1, 30], [31, 60], [61, 90], [91, 119]];
let points = null;
const selected = new Set();

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function load() {
  if (points) return points;
  const res = await fetch('data/grammar/n3_119_points.json');
  points = (await res.json()).points;
  return points;
}

function groupPoints(i) { return (points || []).filter(p => p.n >= GROUPS[i][0] && p.n <= GROUPS[i][1]); }

// Appends the grammar set tiles to the shared lessons grid. home.js rebuilds
// that grid on every vocab render, so this re-appends after each rebuild.
export async function renderGrammar119() {
  const grid = document.getElementById('home-lesson-grid');
  if (!grid) return;
  await load();
  grid.querySelectorAll('.g119-tile').forEach(t => t.remove());
  GROUPS.forEach(([a, b], i) => {
    const pts = groupPoints(i);
    const mastered = pts.filter(p => peekItemStatus(`G119:${p.n}`) === 'mastered').length;
    const hasHard = pts.some(p => peekItemStatus(`G119:${p.n}`) === 'hard');
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'home-lesson-tile g119-tile' + (selected.has(i) ? ' selected' : '') + (hasHard ? ' has-hard' : '');
    tile.setAttribute('aria-pressed', String(selected.has(i)));
    tile.title = `Grammar points ${a}–${b} · ${pts.length} points · ${mastered} mastered`;
    tile.innerHTML = `<span class="home-lesson-tile-num">G${i + 1}</span><span class="home-lesson-tile-count">文法 ${pts.length} pts</span><span class="home-lesson-tile-progress">${a}–${b} · ${mastered} ✓</span>`;
    tile.onclick = () => {
      selected.has(i) ? selected.delete(i) : selected.add(i);
      renderGrammar119();
      if (window.__homeUpdateControls) window.__homeUpdateControls();
    };
    grid.appendChild(tile);
  });
}

export function g119HasSelection() { return selected.size > 0; }

export function g119SummarySuffix() {
  if (!selected.size || !points) return '';
  const n = [...selected].reduce((s, i) => s + groupPoints(i).length, 0);
  return `${selected.size} grammar set${selected.size === 1 ? '' : 's'} · ${n} points`;
}

// Session-shaped grammar items for the shared flashcard runner (the same shape
// the standalone grammar card used).
export async function g119SelectedItems() {
  await load();
  const learn = getReviewPhase() === 'learn';
  return [...selected].sort((a, b) => a - b).flatMap(i => groupPoints(i)).map(p => ({
    id: `G119-${p.n}`,
    type: 'grammar',
    book: 'grammar',
    key: `G119:${p.n}`,
    g119: true,
    sectionLabel: `Grammar 119 · G${GROUPS.findIndex(([a, b]) => p.n >= a && p.n <= b) + 1} · ${p.n}`,
    pattern: p.pattern,
    pattern_ruby: esc(p.pattern),
    meaning_en: esc(p.meaning),
    meaning_ja_ruby: p.connection ? `接続: ${esc(p.connection)}` : '',
    example_ja: esc(p.example),
    example_en: '',
    reviewPhase: 'test',
    learnNew: learn, learned: false
  }));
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

Object.assign(window, { renderGrammar119, g119HasSelection, g119SummarySuffix, g119SelectedItems, startGrammar119 });
