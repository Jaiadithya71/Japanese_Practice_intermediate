/* Home card: JLPT N3 Grammar 119 Points (his own list). Flashcards only.
   Items reuse the grammar card renderer in study.js; progress keys G119:<n>. */
import { state } from './state.js';
import { peekItemStatus } from './srs.js?v=20261116-lag1';
import { beginGistReviewSession } from './gist-sync.js?v=20261120-sync-retry';
import { renderCard } from './study.js?v=20261207-g119';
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

export async function renderGrammar119() {
  const grid = document.getElementById('g119-grid');
  if (!grid) return;
  await load();
  grid.innerHTML = '';
  GROUPS.forEach(([a, b], i) => {
    const pts = groupPoints(i);
    const mastered = pts.filter(p => peekItemStatus(`G119:${p.n}`) === 'mastered').length;
    const hasHard = pts.some(p => peekItemStatus(`G119:${p.n}`) === 'hard');
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'home-lesson-tile g119-tile' + (selected.has(i) ? ' selected' : '') + (hasHard ? ' has-hard' : '');
    tile.setAttribute('aria-pressed', String(selected.has(i)));
    tile.innerHTML = `<span class="home-lesson-tile-num">G${i + 1}</span><span class="home-lesson-tile-count">${pts.length} pts</span><span class="home-lesson-tile-progress">${a}–${b} · ${mastered} ✓</span>`;
    tile.onclick = () => { selected.has(i) ? selected.delete(i) : selected.add(i); renderGrammar119(); };
    grid.appendChild(tile);
  });
  const n = [...selected].reduce((s, i) => s + groupPoints(i).length, 0);
  const sum = document.getElementById('g119-count');
  if (sum) sum.textContent = `${selected.size} set${selected.size === 1 ? '' : 's'} selected · ${n} points`;
  const btn = document.getElementById('g119-start');
  if (btn) btn.disabled = !selected.size;
  const phase = getReviewPhase();
  document.querySelectorAll('#g119-phase button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.phase === phase)));
}

export function g119SelectAll() { GROUPS.forEach((_, i) => selected.add(i)); renderGrammar119(); }
export function g119Clear() { selected.clear(); renderGrammar119(); }
export function g119SetPhase(phase) {
  import('./review-phase.js').then(m => { m.setReviewPhasePreference(phase); renderGrammar119(); if (window.renderHomeView) { /* keep vocab card switch in sync */ } document.querySelectorAll('#home-review-phase button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.phase === phase))); });
}

export async function startGrammar119() {
  await load();
  if (!selected.size) { alert('Select at least one grammar set first.'); return; }
  const learn = getReviewPhase() === 'learn';
  const items = [...selected].sort((a, b) => a - b).flatMap(i => groupPoints(i)).map(p => ({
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

Object.assign(window, { renderGrammar119, g119SelectAll, g119Clear, g119SetPhase, startGrammar119 });
