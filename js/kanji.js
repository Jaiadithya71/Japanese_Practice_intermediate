/* =======================================================
   NIHONGO INTERMEDIATE — kanji.js
   Book 4: Shin Kanzen Master Kanji N3 Interactive Workspace
   - 443 Target Kanji Browser & Flashcard Launcher
   - Practice Exercises Drill Runner (Parts 1 to 5)
   - Bessatsu 300 Review Kanji (N4/N5) Explorer
   - Bessatsu Special Readings (21 irregular items)
   - Mock Exams 1 & 2 Runner (JLPT Q1 & Q2)
   - getKanjiBreakdown(text) Cross-Book Lookup Engine
   ======================================================= */

import { state } from './state.js';
import { startTestSession } from './test.js?v=20261202-class-tests';
import { beginGistReviewSession } from './gist-sync.js?v=20261207-rlog';
import { getKanjiStatus, peekKanjiStatus, toggleKanjiHard, updateItemStats, getItemStatus, peekItemStatus } from './srs.js?v=20261210-overlaps';
import { startStudy, renderCard } from './study.js?v=20261207-againfix2';
import { showView } from './navigation.js';
import { getKanjiBreakdownPills, generateDistractors } from './kanji-words.js';
import { pickDistractors } from './distractors.js?v=20261104-options2';
import { vocabularyKanjiMeanings } from './vocab-kanji-breakdown.js?v=20261207-g119';
import { getDay, getHeatmap30, getCurrentStreak } from './daylog.js';
import { istDateKey } from './time.js';
import { renderHeatmapGridHtml } from './today.js';
import { renderActivityDayHtml } from './activity-detail.js';
import { getReviewPhase, setReviewPhasePreference } from './review-phase.js';

// =======================================================
// 1. MASTER VIEW RENDERER & TAB SWITCHING
// =======================================================

export function renderKanjiView() {
  const tab = state.kanjiActiveTab || 'target';
  
  // Highlight active tab
  document.querySelectorAll('.kanji-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
  });

  const targetPane = document.getElementById('kanji-pane-target');
  const exPane = document.getElementById('kanji-pane-exercises');
  const r300Pane = document.getElementById('kanji-pane-review300');
  const specialPane = document.getElementById('kanji-pane-special');
  const mockPane = document.getElementById('kanji-pane-mock');

  if (targetPane) targetPane.style.display = tab === 'target' ? 'block' : 'none';
  if (exPane) exPane.style.display = tab === 'exercises' ? 'block' : 'none';
  if (r300Pane) r300Pane.style.display = tab === 'review300' ? 'block' : 'none';
  if (specialPane) specialPane.style.display = tab === 'special' ? 'block' : 'none';
  if (mockPane) mockPane.style.display = tab === 'mock' ? 'block' : 'none';

  renderKanjiActivity();
  renderKanjiStatus();
  if (tab === 'target') {
    renderKanjiLessonChips();
    renderKanjiTargetGrid();
    updateKanjiActionButtonLabels();
  } else if (tab === 'exercises') {
    renderKanjiExercises();
  } else if (tab === 'review300') {
    renderKanjiReview300();
  } else if (tab === 'special') {
    renderKanjiSpecialReadings();
  } else if (tab === 'mock') {
    renderKanjiMockTests();
  }
}

export function setKanjiTab(tab) {
  state.kanjiActiveTab = tab;
  renderKanjiView();
}

// =======================================================
// 2. TARGET KANJI (443) BROWSER & MULTI-LESSON FILTERS
// =======================================================

export function setKanjiStudyDirection(dir) {
  state.kanjiStudyDirection = dir;
  updateKanjiStartHint();
  const picker = document.getElementById('kanji-picker-direction');
  if (picker) picker.value = dir;
  ['ja-kana', 'kana-ja', 'ja-meaning', 'mixed'].forEach(d => {
    const btn = document.getElementById(`kdir-${d}`);
    if (btn) btn.classList.toggle('active', d === dir);
  });
  updateKanjiActionButtonLabels();
}

export function setKanjiPart(part) {
  state.kanjiPart = part === 'all' ? 'all' : parseInt(part, 10);
  populateLessonSelector();
  renderKanjiLessonChips();
  renderKanjiTargetGrid();
  updateKanjiActionButtonLabels();
}

export function setKanjiLesson(les) {
  if (les === 'all') {
    selectKanjiLesson('all');
  } else {
    selectKanjiLesson(parseInt(les, 10), 'replace');
  }
}

export function setKanjiFilter(status) {
  state.kanjiFilter = status;
  renderKanjiTargetGrid();
  updateKanjiActionButtonLabels();
}

export function onKanjiSearch(query) {
  state.kanjiSearchQuery = (query || '').trim().toLowerCase();
  renderKanjiTargetGrid();
  updateKanjiActionButtonLabels();
}

export function populateLessonSelector() {
  const sel = document.getElementById('kanji-lesson-select');
  if (!sel) return;
  
  sel.innerHTML = '<option value="all">All Lessons (1–25)</option>';
  const lessons = (state.kanjiLessons || []).filter(l => {
    return state.kanjiPart === 'all' || l.part === state.kanjiPart;
  });

  lessons.forEach(l => {
    const opt = document.createElement('option');
    opt.value = l.lesson_number;
    opt.textContent = `Lesson ${l.lesson_number}: ${l.title_ja}`;
    if (state.kanjiLesson === l.lesson_number) opt.selected = true;
    sel.appendChild(opt);
  });
}

// Per-lesson kanji/word sets for the picker tiles. kanjiDB is static after
// data load, so build once and reuse; the old code re-filtered all 443 kanji
// for each of the 25 tiles on every render (and every tap).
let kanjiLessonDataCache = null;
let kanjiLessonDataSource = null;
function kanjiLessonData(i) {
  if (!kanjiLessonDataCache || kanjiLessonDataSource !== state.kanjiDB) {
    kanjiLessonDataCache = new Map();
    kanjiLessonDataSource = state.kanjiDB;
    for (const k of Object.values(state.kanjiDB || {})) {
      const n = k.lesson_number;
      if (!kanjiLessonDataCache.has(n)) kanjiLessonDataCache.set(n, { kanjiCount: 0, words: new Set() });
      const d = kanjiLessonDataCache.get(n);
      d.kanjiCount++;
      (k.words || []).forEach(w => { const t = (w.term_ja || w.word || '').trim(); if (t) d.words.add(t); });
    }
  }
  return kanjiLessonDataCache.get(i) || { kanjiCount: 0, words: new Set() };
}

// Live tile element refs so a tap updates one tile in place (see home.js).
const kanjiTileEls = new Map();

function updateKanjiTileSelection(lessonNum) {
  const refs = kanjiTileEls.get(lessonNum);
  if (!refs) return;
  const isAll = !state.kanjiSelectionEmpty && state.kanjiSelectedLessons.size === 0;
  const aSel = isAll || state.kanjiSelectedLessons.has(lessonNum);
  const bSel = state.kanjiSelectedLessons.has(`${lessonNum}|B`);
  refs.tile.classList.toggle('selected', aSel || bSel);
  for (const [sel, seg] of [[aSel, refs.segA], [bSel, refs.segB]]) {
    if (!seg) continue;
    seg.classList.toggle('selected', sel);
    seg.setAttribute('aria-pressed', String(sel));
  }
}

export function renderKanjiLessonChips() {
  const container = document.getElementById('kanji-lesson-chips-row');
  if (!container) return;
  container.innerHTML = '';
  kanjiTileEls.clear();
  if (!(state.kanjiSelectedLessons instanceof Set)) state.kanjiSelectedLessons = new Set();
  if (state.kanjiSelectedLessons.size > 0) state.kanjiSelectionEmpty = false;
  const banner = document.getElementById('pb-kanji');
  const picker = document.querySelector('#view-kanji .home-lessons-card');
  if (banner && picker && picker.nextElementSibling !== banner) picker.after(banner);
  const isAll = !state.kanjiSelectionEmpty && state.kanjiSelectedLessons.size === 0;
  for (let i = 1; i <= 25; i++) {
    const lesson = (state.kanjiLessons || []).find(l => l.lesson_number === i);
    const data = kanjiLessonData(i);
    const kanjiCount = data.kanjiCount;
    const lessonWords = data.words;
    // One compact tile per lesson with small A/B selectors inside, so the
    // picker stays short. Part A: kanji-first (existing track, KWR:/KWW:
    // facets). Part B: kana-first (kana on top, meaning on the reveal),
    // tracked separately under KWK:/K::kana.
    const parts = [
      { selKey: i, suffix: 'A', facet: 'KWR', partLabel: 'kanji front' },
      { selKey: `${i}|B`, suffix: 'B', facet: 'KWK', partLabel: 'かな kana front', segClass: ' home-lesson-ab-seg-b' }
    ];
    const tile = document.createElement('div');
    tile.className = 'home-lesson-tile home-lesson-tile-ab';
    if (parts.some(part => (part.suffix === 'A' && isAll) || state.kanjiSelectedLessons.has(part.selKey))) tile.classList.add('selected');
    const segHtml = [];
    for (const part of parts) {
      const selected = (part.suffix === 'A' && isAll) || state.kanjiSelectedLessons.has(part.selKey);
      let hasHard = false, allMastered = lessonWords.size > 0;
      lessonWords.forEach(w => {
        const st = peekItemStatus(`${part.facet}:${w}`);
        if (st === 'hard') hasHard = true;
        if (st !== 'mastered') allMastered = false;
      });
      const title = `${lesson?.title_ja || `Lesson ${i}`} part ${part.suffix} (${part.partLabel}) · ${lessonWords.size} words`;
      const aria = `Lesson ${i} part ${part.suffix} (${part.partLabel}), ${kanjiCount} kanji, ${lessonWords.size} words${selected ? ', selected' : ''}${lesson?.title_ja ? ', ' + lesson.title_ja : ''}`;
      segHtml.push(`<button type="button" class="home-lesson-ab-seg${part.segClass || ''}${selected ? ' selected' : ''}${hasHard ? ' has-hard' : ''}${allMastered ? ' all-done' : ''}" aria-pressed="${selected}" aria-label="${aria}" title="${title}" data-selkey="${part.selKey}">${part.suffix}<span class="home-lesson-ab-dot" aria-hidden="true"></span></button>`);
    }
    tile.innerHTML = `<span class="home-lesson-tile-num">${i}</span><span class="home-lesson-tile-count">${lessonWords.size}w</span><span class="home-lesson-ab">${segHtml.join('')}</span>`;
    const segs = tile.querySelectorAll('.home-lesson-ab-seg');
    segs.forEach(seg => {
      seg.onclick = () => selectKanjiLesson(seg.dataset.selkey, 'toggle');
    });
    kanjiTileEls.set(i, { tile, segA: segs[0], segB: segs[1] });
    container.appendChild(tile);
  }
  document.getElementById('kanji-select-all').onclick = () => selectKanjiLesson('all');
  document.getElementById('kanji-clear-selection').onclick = () => {
    state.kanjiSelectedLessons.clear();
    state.kanjiSelectionEmpty = true;
    state.kanjiLesson = 'all';
    renderKanjiLessonChips();
    renderKanjiTargetGrid();
    updateKanjiActionButtonLabels();
  };
}

export function selectKanjiLesson(lessonNum, mode = 'toggle') {
  if (!(state.kanjiSelectedLessons instanceof Set)) {
    state.kanjiSelectedLessons = new Set();
  }

  if (lessonNum === 'all') {
    state.kanjiSelectionEmpty = false;
    state.kanjiSelectedLessons.clear();
    state.kanjiLesson = 'all';
  } else {
    const key = String(lessonNum).endsWith('|B') ? String(lessonNum) : Number(lessonNum);
    if (mode === 'toggle') {
      if (state.kanjiSelectedLessons.has(key)) {
        state.kanjiSelectedLessons.delete(key);
      } else {
        state.kanjiSelectedLessons.add(key);
      }
    } else {
      state.kanjiSelectedLessons.clear();
      state.kanjiSelectedLessons.add(key);
    }
    state.kanjiSelectionEmpty = state.kanjiSelectedLessons.size === 0;
    state.kanjiLesson = state.kanjiSelectedLessons.size === 1 ? Array.from(state.kanjiSelectedLessons)[0] : 'all';
  }

  // Update tile selection classes in place (25 cheap classList toggles); a
  // full chip rebuild is only needed when the kanji data itself changes.
  // Every tile is refreshed because the isAll state affects all A segments.
  kanjiTileEls.forEach((_, n) => updateKanjiTileSelection(n));
  renderKanjiTargetGrid();
  updateKanjiActionButtonLabels();
  if (typeof window.renderPillarSRS === 'function' && state.kanjiSubTab === 'srs') {
    window.renderPillarSRS('kanji');
  }
}

export function renderKanjiTargetGrid() {
  const grid = document.getElementById('kanji-grid');
  const countEl = document.getElementById('kanji-count-badge');
  if (!grid) return;

  grid.innerHTML = '';
  const allChars = Object.keys(state.kanjiDB || {});
  const query = state.kanjiSearchQuery || '';
  const selLessons = state.kanjiSelectedLessons || new Set();

  const filtered = allChars.filter(char => {
    const k = state.kanjiDB[char];
    if (!k) return false;

    // Part filter
    if (state.kanjiPart !== 'all' && k.part !== state.kanjiPart) return false;

    if (state.kanjiSelectionEmpty) return false;
    // Multi-Lesson selection filter
    const _parts = kanjiSelectedParts();
    if (selLessons.size > 0 && !_parts.a.has(k.lesson_number) && !_parts.b.has(k.lesson_number)) return false;

    // Status filter
    const status = peekKanjiStatus(char);
    if (state.kanjiFilter !== 'all' && status !== state.kanjiFilter) return false;

    // Search query
    if (query) {
      const matchChar = char.includes(query);
      const matchOn = (k.onyomi || []).some(o => o.toLowerCase().includes(query));
      const matchKun = (k.kunyomi || []).some(ku => ku.toLowerCase().includes(query));
      const matchWords = (k.words || []).some(w => {
        return (w.term_ja && w.term_ja.includes(query)) ||
               (w.reading && w.reading.includes(query)) ||
               (w.meaning_en && w.meaning_en.toLowerCase().includes(query));
      });
      if (!matchChar && !matchOn && !matchKun && !matchWords) return false;
    }

    return true;
  });

  if (countEl) countEl.textContent = `${filtered.length} / 443 Kanji`;

  if (filtered.length === 0) {
    grid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; color: var(--text-dim); padding: 3rem;">No Kanji matching the current filters.</div>';
    return;
  }

  filtered.forEach(char => {
    const k = state.kanjiDB[char];
    const status = peekKanjiStatus(char);
    const card = document.createElement('div');
    card.className = 'kanji-card kanji-card-minimal';
    card.onclick = () => openKanjiModal(char);

    const primaryReading = (k.onyomi && k.onyomi[0]) || (k.kunyomi && k.kunyomi[0]) || '';
    const wordCount = (k.words || []).length;

    // Minimal card presentation on the grid (clean, prominent Kanji character)
    card.innerHTML = `
      <span class="kanji-card-lesson-tag">L${k.lesson_number}</span>
      <span class="kanji-card-status-dot ${status}" title="SRS Status: ${status}"></span>
      <div class="kanji-card-char">${char}</div>
      <div class="kanji-card-sub font-ja">${primaryReading || `${wordCount}w`}</div>
    `;
    grid.appendChild(card);
  });
}

// =======================================================
// 3. KANJI DETAIL MODAL & CROSS-BOOK LOOKUP
// =======================================================

export function openKanjiModal(char) {
  state.activeKanjiModal = char;
  const k = state.kanjiDB[char] || (state.kanjiReview300 || []).find(x => x.kanji === char);
  if (!k) return;

  const modal = document.getElementById('kanji-modal');
  if (!modal) return;

  const bigChar = document.getElementById('km-bigchar');
  const title = document.getElementById('km-title');
  const sub = document.getElementById('km-sub');
  const onEl = document.getElementById('km-onyomi');
  const kunEl = document.getElementById('km-kunyomi');
  const wordsBox = document.getElementById('km-words-list');
  const flameBtn = document.getElementById('km-hard-btn');

  if (bigChar) bigChar.textContent = char;
  if (title) title.textContent = `Lesson ${k.lesson_number || 'Review'}: ${k.lesson_title_ja || ''}`;
  if (sub) sub.textContent = `Part ${k.part || 'N4/N5'} · N3 Kanji Mastery`;

  const onStr = (k.onyomi || []).join('、 ') || '—';
  const kunStr = (k.kunyomi || []).join('、 ') || '—';
  if (onEl) onEl.textContent = onStr;
  if (kunEl) kunEl.textContent = kunStr;

  const isHard = peekKanjiStatus(char) === 'hard';
  if (flameBtn) {
    flameBtn.innerHTML = `<i class="fa-solid fa-fire"></i> ${isHard ? 'Struggling (Hard)' : 'Mark as Weak Point'}`;
    flameBtn.className = `btn btn-sm ${isHard ? 'btn-danger' : 'btn-ghost'}`;
  }

  if (wordsBox) {
    wordsBox.innerHTML = '';
    const words = k.words || [];
    if (words.length === 0 && k.examples) {
      // Review 300 structure
      k.examples.forEach(ex => {
        const row = document.createElement('div');
        row.className = 'kanji-word-row';
        row.innerHTML = `
          <div class="kanji-word-term">${ex.example_ruby || ex.example}</div>
          <div class="kanji-word-en">${ex.example_reading}</div>
        `;
        wordsBox.appendChild(row);
      });
    } else {
      words.forEach(w => {
        const row = document.createElement('div');
        row.className = 'kanji-word-row';
        row.innerHTML = `
          <div class="kanji-word-term">${w.ruby_html || w.term_ja}</div>
          <div class="kanji-word-en">${w.meaning_en || ''} ${w.meaning_zh ? `(${w.meaning_zh})` : ''}</div>
        `;
        wordsBox.appendChild(row);
      });
    }
  }

  modal.classList.add('open');
}

export function closeKanjiModal() {
  const modal = document.getElementById('kanji-modal');
  if (modal) modal.classList.remove('open');
  state.activeKanjiModal = null;
}

export function toggleModalKanjiHard() {
  if (!state.activeKanjiModal) return;
  toggleKanjiHard(state.activeKanjiModal);
  openKanjiModal(state.activeKanjiModal);
  renderKanjiTargetGrid();
}

export function drillActiveModalKanji() {
  if (!state.activeKanjiModal) return;
  const char = state.activeKanjiModal;
  closeKanjiModal();
  drillKanjiSingle(char);
}

export function drillKanjiSingle(char) {
  const k = state.kanjiDB[char];
  if (!k) return;
  state.sessionItems = [{ ...k, type: 'kanji', book: 'kanji' }];
  state.sessionIdx = 0;
  state.sessionRight = 0;
  state.sessionTotal = 1;
  state.cardFlipped = false;
  state.studyMode = 'flashcard';
  state.isDueReviewMode = false;
  state.drillOrigin = 'kanji';
  showView('study');
  renderCard();
}

export function buildKanjiStudyItems(kanjiList, direction = state.kanjiStudyDirection || 'ja-kana') {
  const studyItems = [];
  const seenWords = new Set();
  const MIXED_DIRS = ['ja-kana', 'kana-ja'];

  kanjiList.forEach(k => {
    if (k.words && Array.isArray(k.words) && k.words.length > 0) {
      k.words.forEach(w => {
        const word = (w.term_ja || w.word || k.kanji).trim();
        const reading = (w.reading || (k.kunyomi && k.kunyomi[0]) || (k.onyomi && k.onyomi[0]) || '').trim();
        if (!word || seenWords.has(word)) return;
        seenWords.add(word);
        // 'mixed' covers every word in both directions (kanji -> kana+English, kana -> kanji+English); English is on the reveal side only. Each direction keeps its own SRS facet key (KWR:/KWW:)
        const dirs = direction === 'mixed' ? MIXED_DIRS : [direction];
        dirs.forEach(dir => {
          const key = dir === 'kana-ja' ? `KWW:${word}` : (dir === 'ja-meaning' ? `KWM:${word}` : `KWR:${word}`);
          studyItems.push({
            type: 'kanji_word',
            book: 'kanji',
            baseKanji: k.kanji,
            lesson_number: k.lesson_number || 1,
            word: word,
            reading: reading,
            ruby_html: w.ruby_html || word,
            meaning_en: w.meaning_en || '',
            meaning_zh: w.meaning_zh || '',
            onyomi: k.onyomi || [],
            kunyomi: k.kunyomi || [],
            direction: dir,
            hideMeaningFront: direction === 'mixed',
            key: key
          });
        });
      });
    } else {
      // Fallback for bare kanji without mapped words
      studyItems.push({
        type: 'kanji',
        book: 'kanji',
        baseKanji: k.kanji,
        kanji: k.kanji,
        lesson_number: k.lesson_number || 1,
        onyomi: k.onyomi || [],
        kunyomi: k.kunyomi || [],
        words: k.words || [],
        direction: direction,
        key: `K:${k.kanji}`
      });
    }
  });

  return studyItems;
}

// Hard-only items: every facet (reading / writing / meaning) that is flagged hard,
// plus the reading facet of any word whose base kanji is flagged hard (K: key).
export function buildHardKanjiItems(kanjiList) {
  const out = [];
  ['ja-kana', 'kana-ja', 'ja-meaning'].forEach(dir => {
    buildKanjiStudyItems(kanjiList, dir).forEach(it => {
      if (it.type === 'kanji') {
        if (dir === 'ja-kana' && peekItemStatus(it.key) === 'hard') out.push(it);
      } else if (peekItemStatus(it.key) === 'hard' ||
                 (dir === 'ja-kana' && peekKanjiStatus(it.baseKanji) === 'hard')) {
        out.push(it);
      }
    });
  });
  return out;
}

// Selection entries are lesson numbers (part A, kanji-first) or `n|B` strings
// (part B, kana-first). Empty set + not explicitly cleared means every lesson as A.
function kanjiSelectedParts() {
  const sel = state.kanjiSelectedLessons || new Set();
  const a = new Set();
  const b = new Set();
  sel.forEach(key => {
    if (typeof key === 'string' && key.endsWith('|B')) b.add(Number(key.slice(0, -2)));
    else a.add(Number(key));
  });
  const isAll = !state.kanjiSelectionEmpty && sel.size === 0;
  return { a, b, isAll };
}

function selectedKanjiPoolsAB() {
  const { a, b, isAll } = kanjiSelectedParts();
  const poolA = [];
  const poolB = [];
  if (state.kanjiSelectionEmpty) return { poolA, poolB };
  for (const char in (state.kanjiDB || {})) {
    const k = state.kanjiDB[char];
    if (isAll || a.has(k.lesson_number)) poolA.push(k);
    if (b.has(k.lesson_number)) poolB.push(k);
  }
  return { poolA, poolB };
}

// Part B items: kana on top, English meaning on the reveal. Tracked on their own
// facet keys (KWK: kana->meaning; K:<kanji>:kana for bare kanji), never mixing
// with the kanji-first A tracks.
export function buildKanjiKanaFirstItems(kanjiList) {
  const studyItems = [];
  const seenWords = new Set();
  kanjiList.forEach(k => {
    if (k.words && Array.isArray(k.words) && k.words.length > 0) {
      k.words.forEach(w => {
        const word = (w.term_ja || w.word || k.kanji).trim();
        const reading = (w.reading || (k.kunyomi && k.kunyomi[0]) || (k.onyomi && k.onyomi[0]) || '').trim();
        if (!word || !reading || seenWords.has(word)) return;
        seenWords.add(word);
        studyItems.push({
          type: 'kanji_word',
          book: 'kanji',
          baseKanji: k.kanji,
          lesson_number: k.lesson_number || 1,
          word: word,
          reading: reading,
          ruby_html: w.ruby_html || word,
          meaning_en: w.meaning_en || '',
          meaning_zh: w.meaning_zh || '',
          onyomi: k.onyomi || [],
          kunyomi: k.kunyomi || [],
          direction: 'kana-meaning',
          kanaFirst: true,
          key: `KWK:${word}`
        });
      });
    } else {
      studyItems.push({
        type: 'kanji',
        book: 'kanji',
        baseKanji: k.kanji,
        kanji: k.kanji,
        lesson_number: k.lesson_number || 1,
        onyomi: k.onyomi || [],
        kunyomi: k.kunyomi || [],
        words: k.words || [],
        direction: 'kana-meaning',
        kanaFirst: true,
        key: `K:${k.kanji}:kana`
      });
    }
  });
  return studyItems;
}

function selectedKanjiPool() {
  // A-semantics pool: every selected base lesson (used by MCQ quiz + target grid).
  const { a, b, isAll } = kanjiSelectedParts();
  const pool = [];
  if (state.kanjiSelectionEmpty) return pool;
  for (const char in (state.kanjiDB || {})) {
    const k = state.kanjiDB[char];
    if (isAll || a.has(k.lesson_number) || b.has(k.lesson_number)) pool.push(k);
  }
  return pool;
}

export function toggleKanjiHardOnly() {
  state.kanjiHardOnly = !state.kanjiHardOnly;
  updateKanjiActionButtonLabels();
}

export function drillKanjiHard() {
  state.kanjiHardOnly = true;
  drillKanjiSelected();
}

function kanjiRunSize() {
  try {
    const size = localStorage.getItem('n3_kanji_session_size');
    return ['10', '20', '50', 'all'].includes(size) ? size : 'all';
  } catch (_) { return 'all'; }
}

export function setKanjiSessionSize(value) {
  const allowed = ['10', '20', '50', 'all'];
  const selected = allowed.includes(String(value).toLowerCase()) ? String(value).toLowerCase() : 'all';
  try { localStorage.setItem('n3_kanji_session_size', selected); } catch (_) {}
}

export function setKanjiReviewPhase(phase) {
  setReviewPhasePreference(phase);
  updateKanjiActionButtonLabels();
}

// Main Kanji-tab flow (user ask 2026-10-27): one obvious Start button. It runs the
// multiple-choice practice quiz over the whole selected chapter - default both
// directions sequentially: first kanji -> kana, then kana -> kanji, every word.
// Direction/session-size/hard-only subsets stay under Advanced options.
function updateKanjiStartHint() {
  const hint = document.getElementById('kanji-start-hint');
  if (!hint) return;
  if (kanjiSelectedParts().b.size > 0) {
    hint.textContent = 'Flashcards: part A uses the current kanji-first cards; part B shows kana first. Reveal the same answer details, then grade each track separately.';
    return;
  }
  const dir = state.kanjiStudyDirection || 'mixed';
  hint.textContent = dir === 'mixed'
    ? 'Multiple choice, every word in the selected lessons: first kanji \u2192 kana, then kana \u2192 kanji.'
    : dir === 'kana-ja'
      ? 'Multiple choice, every word in the selected lessons: kana \u2192 kanji.'
      : 'Multiple choice, every word in the selected lessons: kanji \u2192 kana.';
}

export function startKanjiActivity() {
  setReviewPhasePreference('test');
  if (!state.kanjiStudyDirection) state.kanjiStudyDirection = 'mixed';
  // B (kana-first) selections must not run the kanji<->kana MCQ on base (A) material:
  // route through drillKanjiSelected, which serves kana-first flip cards for B parts.
  if (kanjiSelectedParts().b.size > 0) {
    drillKanjiSelected();
    return;
  }
  startKanjiQuickQuiz();
}

export function startKanjiLearn() {
  setReviewPhasePreference('learn');
  drillKanjiSelected();
}

function startKanjiBatch() {
  const queue = state.kanjiRunQueue || [];
  if (!queue.length) return;
  const batchSize = state.kanjiRunBatchSize === 'all' ? queue.length : Number(state.kanjiRunBatchSize) || 20;
  const batch = queue.splice(0, batchSize);
  state.kanjiRunQueue = queue;
  state.kanjiRunBatchRun = true;
  state.studyMode = state.kanjiRunMode || 'flashcard';
  state.studyIsDrillHard = false;
  state.drillOrigin = 'kanji';
  state.isDueReviewMode = false;
  state.learnUnit = null;
  state.sessionItems = batch;
  state.sessionIdx = 0;
  state.sessionRight = 0;
  state.sessionTotalAnswered = 0;
  state.sessionTotalInitial = batch.length;
  state.sessionTotal = batch.length;
  state.cardFlipped = false;
  beginGistReviewSession();
  showView('study');
  renderCard();
}

export function startNextKanjiBatch() {
  if (!state.kanjiRunQueue || !state.kanjiRunQueue.length) return;
  startKanjiBatch();
}

/* Compact kanji status above Kanji study activity, mirroring Home's Vocab status.
   Part A counts the reading facet (KWR:, kanji front); Part B counts the kana
   facet (KWK:, kana front) - the same facets the lesson tiles' A/B parts use.
   Counts use non-mutating peeks, so displaying never creates SRS records. */
export function renderKanjiStatus() {
  const el = document.getElementById('kst-rows');
  if (!el) return;
  const words = new Set();
  for (const char in (state.kanjiDB || {})) {
    for (const w of (state.kanjiDB[char].words || [])) {
      const t = (w.term_ja || w.word || '').trim();
      if (t) words.add(t);
    }
  }
  const total = words.size;
  const tracks = [['KWR', 'Part A'], ['KWK', 'Part B \u00b7 kana']];
  el.innerHTML = tracks.map(([facet, label]) => {
    const c = { mastered: 0, learning: 0, hard: 0, unseen: 0 };
    words.forEach(w => {
      const st = peekItemStatus(`${facet}:${w}`);
      c[st === 'mastered' || st === 'hard' || st === 'learning' ? st : 'unseen']++;
    });
    const pct = n => (total ? (n / total) * 100 : 0).toFixed(2);
    const seg = k => `<span class="hvs-seg hvs-${k}" style="width:${pct(c[k])}%"></span>`;
    return `<div class="hvs-row" aria-label="${label}: ${c.mastered} mastered, ${c.learning} learning, ${c.hard} hard, ${c.unseen} new of ${total}">
      <div class="hvs-label">${label}</div>
      <div class="hvs-main"><div class="hvs-bar">${seg('mastered')}${seg('learning')}${seg('hard')}</div>
      <div class="hvs-counts"><span class="hvs-mastered"><b>${c.mastered}</b> mastered</span><span class="hvs-learning"><b>${c.learning}</b> learning</span><span class="hvs-hard"><b>${c.hard}</b> hard</span><span class="hvs-unseen"><b>${c.unseen}</b> new</span></div></div>
    </div>`;
  }).join('');
}

export function updateKanjiProgress() {
  const words = new Set();
  for (const char in (state.kanjiDB || {})) {
    for (const w of (state.kanjiDB[char].words || [])) {
      const t = (w.term_ja || w.word || '').trim();
      if (t) words.add(t);
    }
  }
  let mastered = 0, learning = 0, hard = 0, unseen = 0;
  words.forEach(w => {
    const st = peekItemStatus(`KWR:${w}`);
    if (st === 'mastered') mastered++;
    else if (st === 'hard') hard++;
    else if (st === 'learning') learning++;
    else unseen++;
  });
  let charSeen = 0;
  for (const char in (state.kanjiDB || {})) {
    if (peekKanjiStatus(char) !== 'unseen') charSeen++;
  }
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('kanji-prog-mastered', mastered);
  set('kanji-prog-learning', learning);
  set('kanji-prog-hard', hard);
  set('kanji-prog-unseen', unseen);
  const note = document.getElementById('kanji-prog-note');
  if (note) note.textContent = `${words.size} compound words (reading facet) · ${charSeen} / ${Object.keys(state.kanjiDB || {}).length} kanji started`;
}

export function renderKanjiActivity() {
  const grid = document.getElementById('kanji-activity-heatmap');
  if (!grid) return;
  const days = getHeatmap30().map(day => {
    const reviews = getDay(day.date).pillars.kanji || 0;
    const level = reviews <= 0 ? 0 : reviews < 50 ? 1 : reviews < 100 ? 2 : reviews < 150 ? 3 : reviews < 200 ? 4 : reviews < 300 ? 5 : reviews < 400 ? 6 : reviews < 500 ? 7 : 8;
    return { date: day.date, count: reviews, level };
  });
  const legendSteps = [[0, '0'], [1, '1-49'], [2, '50-99'], [3, '100-149'], [4, '150-199'], [5, '200-299'], [6, '300-399'], [7, '400-499'], [8, '500+']];
  const legend = `<div class="home-heatmap-legend"><span>0</span>${legendSteps.map(([l, t]) => `<i class="heatmap-cell level-${l}" title="${t} kanji reviews"></i>`).join('')}<span>500+</span></div>`;
  grid.innerHTML = renderHeatmapGridHtml(days).replace(/: (\d+) items/g, ': $1 kanji reviews') + legend;
  const detail = document.getElementById('kanji-activity-detail');
  const kanjiDay = date => { const d = getDay(date); return { ...d, reviews: d.pillars.kanji || 0 }; };
  grid.querySelectorAll('.heatmap-cell[data-date]').forEach(cell => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = cell.className;
    button.dataset.date = cell.dataset.date;
    button.title = cell.title;
    button.setAttribute('aria-label', `${cell.dataset.date}: ${cell.dataset.count} kanji reviews. View day details`);
    button.setAttribute('aria-controls', 'kanji-activity-detail');
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => {
      grid.querySelectorAll('button[data-date]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      if (detail) { detail.hidden = false; detail.innerHTML = renderActivityDayHtml(kanjiDay(button.dataset.date)); }
      const hint = document.getElementById('kanji-activity-hint');
      if (hint) hint.hidden = true;
    };
    cell.replaceWith(button);
  });
  if (detail) { detail.hidden = false; detail.innerHTML = renderActivityDayHtml(kanjiDay(istDateKey())); }
  const hint = document.getElementById('kanji-activity-hint');
  if (hint) hint.hidden = false;
  const streak = getCurrentStreak(undefined, 'kanji');
  const streakEl = document.getElementById('kanji-review-streak');
  const todayEl = document.getElementById('kanji-reviews-today');
  if (streakEl) streakEl.textContent = streak;
  if (todayEl) todayEl.textContent = getDay(istDateKey()).pillars.kanji || 0;
}

export function updateKanjiActionButtonLabels() {
  const runnerBtn = document.getElementById('btn-kanji-runner-action');
  const selectedLessons = state.kanjiSelectedLessons || new Set();
  if (runnerBtn) {
    runnerBtn.disabled = selectedLessons.size !== 1;
    runnerBtn.title = selectedLessons.size === 1
      ? 'Start the guided S0-S6 flow for the selected lesson'
      : 'Select exactly one lesson chip to start the guided lesson';
  }
  const hardBtn = document.getElementById('btn-kanji-hard-toggle');
  if (hardBtn) {
    const on = Boolean(state.kanjiHardOnly);
    hardBtn.innerHTML = `<i class="fa-solid fa-fire"></i> Hard only: ${on ? 'ON' : 'OFF'}`;
    hardBtn.style.background = on ? 'rgba(239,68,68,0.22)' : '';
  }
  const btn = document.getElementById('btn-kanji-start');
  if (!btn) return;

  const { poolA, poolB } = selectedKanjiPoolsAB();
  const pool = poolA.concat(poolB);

  const items = state.kanjiHardOnly
    ? buildHardKanjiItems(poolA).concat(buildKanjiKanaFirstItems(poolB))
    : buildKanjiStudyItems(poolA).concat(buildKanjiKanaFirstItems(poolB));
  const wordsCount = items.length;

  const _partsAB = kanjiSelectedParts();
  const lessonCount = state.kanjiSelectionEmpty ? 0 : ((_partsAB.isAll ? 25 : 0) + _partsAB.a.size + _partsAB.b.size);
  const summary = document.getElementById('kanji-picker-summary');
  if (summary) summary.textContent = state.kanjiSelectionEmpty
    ? 'Choose a lesson to begin'
    : `${lessonCount} ${lessonCount === 1 ? 'lesson' : 'lessons'} selected · ${pool.length} kanji · ${wordsCount} cards${state.kanjiHardOnly ? ' · hard only' : ''}`;
  const meta = document.getElementById('kanji-picker-heading-meta');
  if (meta) meta.textContent = `25 lessons · ${Object.keys(state.kanjiDB || {}).length} kanji`;
  const direction = document.getElementById('kanji-picker-direction');
  if (direction) direction.value = state.kanjiStudyDirection || 'mixed';
  const hard = document.getElementById('kanji-picker-hard');
  if (hard) hard.checked = Boolean(state.kanjiHardOnly);
  const sizeSel = document.getElementById('kanji-session-size');
  if (sizeSel) sizeSel.value = kanjiRunSize();
  updateKanjiStartHint();
  btn.disabled = wordsCount === 0;
  const learn = document.getElementById('btn-kanji-learn');
  if (learn) learn.disabled = wordsCount === 0;
  const exam = document.getElementById('btn-kanji-exam');
  if (exam) exam.disabled = wordsCount === 0;
  updateKanjiProgress();
}

export function drillKanjiSelected() {
  // Kanji <-> kana recall is tested as exam-style multiple choice (like the elementary app), never as flips.
  // Only Kanji -> English stays a flip-card drill.
  // Learn phase browses full card info ungraded, so it always runs as flip cards.
  const _dir = state.kanjiStudyDirection || 'ja-kana';
  const _hasB = kanjiSelectedParts().b.size > 0;
  if (!_hasB && getReviewPhase() !== 'learn' && (_dir === 'mixed' || _dir === 'ja-kana' || _dir === 'kana-ja')) {
    return startKanjiQuickQuiz();
  }
  const { poolA, poolB } = selectedKanjiPoolsAB();
  const pool = poolA.concat(poolB);

  if (pool.length === 0) {
    alert('No kanji found for the selected lessons!');
    return;
  }

  const studyItems = (state.kanjiHardOnly
    ? buildHardKanjiItems(poolA).concat(buildKanjiKanaFirstItems(poolB))
    : buildKanjiStudyItems(poolA).concat(buildKanjiKanaFirstItems(poolB)));
  if (studyItems.length === 0) {
    alert(state.kanjiHardOnly ? 'No hard kanji in the selected lessons!' : 'No kanji found for the selected lessons!');
    return;
  }
  studyItems.sort(() => Math.random() - 0.5);

  state.kanjiRunBatchSize = kanjiRunSize();
  state.kanjiRunQueue = studyItems;
  state.kanjiRunMode = 'flashcard';
  startKanjiBatch();
}

export function drillKanjiLesson(lessonNum) {
  if (lessonNum !== undefined && lessonNum !== 'all') {
    selectKanjiLesson(lessonNum, 'replace');
  }
  drillKanjiSelected();
}

/**
 * Universal Cross-Book Kanji Breakdown Lookup:
 * Extracts all kanji characters in a word/sentence and returns their info
 */
export function getKanjiBreakdown(text) {
  if (!text) return [];
  const chars = text.match(/[\u4e00-\u9faf]/g) || [];
  const unique = Array.from(new Set(chars));
  const results = [];

  for (const c of unique) {
    if (state.kanjiDB[c]) {
      results.push({
        char: c,
        isTargetN3: true,
        onyomi: state.kanjiDB[c].onyomi || [],
        kunyomi: state.kanjiDB[c].kunyomi || [],
        lesson: state.kanjiDB[c].lesson_number,
        words: state.kanjiDB[c].words || []
      });
    } else {
      const r = (state.kanjiReview300 || []).find(x => x.kanji === c);
      if (r) {
        results.push({
          char: c,
          isTargetN3: false,
          isReviewN4N5: true,
          examples: r.examples || []
        });
      }
    }
  }
  return results;
}

// =======================================================
// 4. PRACTICE EXERCISES DRILL RUNNER
// =======================================================

export function setExerciseLesson(les) {
  const num = Number(les);
  state.kanjiExerciseLesson = (!isNaN(num) && String(num) === String(les)) ? num : les;
  renderKanjiExercises();
}

export function renderKanjiExercises() {
  const container = document.getElementById('kanji-exercises-container');
  if (!container) return;

  const lNum = state.kanjiExerciseLesson || 1;
  const exercises = state.kanjiExercisesDB[lNum] || [];
  const lessonKeys = Object.keys(state.kanjiExercisesDB || {});
  const activeTitle = (exercises[0] && exercises[0].lesson_title_ja) ? exercises[0].lesson_title_ja : `Lesson ${lNum}`;

  const optionsHtml = lessonKeys.map(k => {
    const exList = state.kanjiExercisesDB[k] || [];
    const label = (exList[0] && exList[0].lesson_title_ja) ? exList[0].lesson_title_ja : `Lesson ${k}`;
    const isSel = String(k) === String(lNum);
    return `<option value="${k}" ${isSel ? 'selected' : ''}>${label}</option>`;
  }).join('');

  let html = `
    <div class="exercise-header-box">
      <div>
        <h3 style="font-size: 1.25rem; color: #fff;">${activeTitle} — Practice Drills</h3>
        <p style="color: var(--text-muted); font-size: 0.85rem;">Shin Kanzen Master Kanji N3 textbook questions transcribed directly.</p>
      </div>
      <div style="display: flex; gap: 0.5rem; align-items: center;">
        <label style="font-size: 0.85rem; color: var(--text-dim);">Section:</label>
        <select class="kanji-select" onchange="setExerciseLesson(this.value)">
          ${optionsHtml}
        </select>
      </div>
    </div>
  `;

  if (exercises.length === 0) {
    html += `<div style="text-align: center; color: var(--text-dim); padding: 3rem;">No exercises loaded yet for Lesson ${lNum}.</div>`;
    container.innerHTML = html;
    return;
  }

  exercises.forEach(ex => {
    html += `
      <div style="margin-top: 1.25rem;">
        <h4 style="color: #f472b6; font-size: 1rem; margin-bottom: 0.75rem;">${ex.title_ja}</h4>
        <div style="display: flex; flex-direction: column; gap: 0.85rem;">
    `;

    (ex.items || []).forEach(it => {
      const qText = it.question_ja || it.sentence || it.target_word || '';
      const hasOpts = Array.isArray(it.options) && it.options.length > 0;
      const key = `K_EX:${it.id}`;
      const savedAns = state.kanjiExerciseAnswers[it.id];

      html += `
        <div class="exercise-item-card" id="card-${it.id}">
          <div style="display: flex; justify-content: space-between; align-items: flex-start;">
            <span class="exercise-q-num">Q${it.item_id || it.id}</span>
            <button class="btn-ghost btn-sm" onclick="drillExerciseItem('${it.id}')" title="Drill in Flashcards" style="padding: 0.2rem 0.5rem; font-size: 0.75rem;">
              <i class="fa-solid fa-play"></i> SRS
            </button>
          </div>
          <div class="exercise-q-text">${qText}</div>
      `;

      if (hasOpts) {
        html += `<div class="exercise-options-grid">`;
        it.options.forEach((opt, idx) => {
          const isSelected = savedAns === opt;
          html += `
            <button class="exercise-opt-btn ${isSelected ? 'selected' : ''}" 
                    id="btn-${it.id}-${idx}"
                    onclick="selectExerciseOption('${it.id}', '${escapeAttr(opt)}')">
              ${opt}
            </button>
          `;
        });
        html += `</div>`;
      } else {
        html += `
          <div class="exercise-input-row">
            <input type="text" class="exercise-input" id="input-${it.id}" 
                   placeholder="Enter reading or answer..." 
                   value="${savedAns || ''}"
                   onkeydown="if(event.key==='Enter')checkExerciseInput('${it.id}')" />
            <button class="btn btn-primary btn-sm" onclick="checkExerciseInput('${it.id}')">Check</button>
          </div>
        `;
      }

      html += `
          <div id="fb-${it.id}" style="display: none;" class="exercise-feedback-box"></div>
        </div>
      `;
    });

    html += `</div></div>`;
  });

  container.innerHTML = html;
}

export function selectExerciseOption(itemId, optText) {
  state.kanjiExerciseAnswers[itemId] = optText;
  const lNum = state.kanjiExerciseLesson || 1;
  const exercises = state.kanjiExercisesDB[lNum] || [];
  let targetItem = null;

  for (const ex of exercises) {
    for (const it of ex.items) {
      if (it.id === itemId) { targetItem = it; break; }
    }
    if (targetItem) break;
  }
  if (!targetItem) return;

  const correctAns = targetItem.answer || targetItem.reading;
  const isRight = (optText === correctAns) || 
                  (targetItem.answers && targetItem.answers.includes(optText));

  const card = document.getElementById(`card-${itemId}`);
  const fb = document.getElementById(`fb-${itemId}`);

  if (card) {
    card.classList.toggle('is-correct', isRight);
    card.classList.toggle('is-incorrect', !isRight);
  }

  if (fb) {
    fb.style.display = 'block';
    fb.className = `exercise-feedback-box ${isRight ? 'correct' : 'incorrect'}`;
    fb.innerHTML = isRight 
      ? `<strong><i class="fa-solid fa-circle-check"></i> 正解！</strong> ${targetItem.explanation || ''}`
      : `<strong><i class="fa-solid fa-circle-xmark"></i> 不正解</strong> <div style="margin-top:.35rem;"><b>Correct answer:</b> ${correctAns}</div>${targetItem.explanation ? `<div style="margin-top:.35rem;">${targetItem.explanation}</div>` : ''}`;
  }

  // Update SRS
  updateItemStats(`K_EX:${itemId}`, isRight ? 3 : 1);
}

export function checkExerciseInput(itemId) {
  const inp = document.getElementById(`input-${itemId}`);
  if (!inp) return;
  const userVal = inp.value.trim();
  if (!userVal) return;

  state.kanjiExerciseAnswers[itemId] = userVal;
  const lNum = state.kanjiExerciseLesson || 1;
  const exercises = state.kanjiExercisesDB[lNum] || [];
  let targetItem = null;

  for (const ex of exercises) {
    for (const it of ex.items) {
      if (it.id === itemId) { targetItem = it; break; }
    }
    if (targetItem) break;
  }
  if (!targetItem) return;

  const correctAns = targetItem.answer || targetItem.reading;
  const isRight = (userVal === correctAns) || 
                  (targetItem.answers && targetItem.answers.includes(userVal));

  const card = document.getElementById(`card-${itemId}`);
  const fb = document.getElementById(`fb-${itemId}`);

  if (card) {
    card.classList.toggle('is-correct', isRight);
    card.classList.toggle('is-incorrect', !isRight);
  }

  if (fb) {
    fb.style.display = 'block';
    fb.className = `exercise-feedback-box ${isRight ? 'correct' : 'incorrect'}`;
    fb.innerHTML = isRight 
      ? `<strong><i class="fa-solid fa-circle-check"></i> 正解！</strong> ${targetItem.explanation || ''}`
      : `<strong><i class="fa-solid fa-circle-xmark"></i> 不正解</strong> <div style="margin-top:.35rem;"><b>Correct answer:</b> ${correctAns}</div>${targetItem.explanation ? `<div style="margin-top:.35rem;">${targetItem.explanation}</div>` : ''}`;
  }

  updateItemStats(`K_EX:${itemId}`, isRight ? 3 : 1);
}

export function drillExerciseItem(itemId) {
  const lNum = state.kanjiExerciseLesson || 1;
  const exercises = state.kanjiExercisesDB[lNum] || [];
  let targetItem = null;
  let targetEx = null;

  for (const ex of exercises) {
    for (const it of ex.items) {
      if (it.id === itemId) {
        targetItem = it;
        targetEx = ex;
        break;
      }
    }
    if (targetItem) break;
  }
  if (!targetItem) return;

  beginGistReviewSession();
  state.sessionItems = [{
    ...targetItem,
    exercise_title: targetEx ? targetEx.title_ja : '',
    type: 'kanji_exercise',
    book: 'kanji_exercise'
  }];
  state.sessionIdx = 0;
  state.sessionRight = 0;
  state.sessionTotal = 1;
  state.cardFlipped = false;
  state.studyMode = 'flashcard';
  state.isDueReviewMode = false;
  state.drillOrigin = 'kanji';
  showView('study');
  renderCard();
}

// =======================================================
// 5. REVIEW 300 (N4/N5) EXPLORER
// =======================================================

export function renderKanjiReview300() {
  const container = document.getElementById('kanji-review300-grid');
  if (!container) return;

  container.innerHTML = '';
  const items = state.kanjiReview300 || [];
  const query = state.kanjiSearchQuery || '';

  const filtered = items.filter(it => {
    if (!query) return true;
    const matchChar = it.kanji.includes(query);
    const matchEx = (it.examples || []).some(ex => {
      return (ex.example && ex.example.includes(query)) ||
             (ex.reading && ex.reading.includes(query)) ||
             (ex.example_reading && ex.example_reading.includes(query));
    });
    return matchChar || matchEx;
  });

  if (filtered.length === 0) {
    container.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; color: var(--text-dim); padding: 3rem;">No review kanji matching filter.</div>';
    return;
  }

  filtered.forEach(it => {
    const card = document.createElement('div');
    card.className = 'kanji-card';
    card.onclick = () => openKanjiModal(it.kanji);

    const firstEx = (it.examples || [])[0] || {};
    card.innerHTML = `
      <span class="kanji-card-lesson-tag">#${it.number}</span>
      <div class="kanji-card-char">${it.kanji}</div>
      <div class="kanji-card-onyomi">${firstEx.reading || '—'}</div>
      <div class="kanji-card-meaning">${firstEx.example || ''}</div>
    `;
    container.appendChild(card);
  });
}

// =======================================================
// 6. SPECIAL READINGS (熟字訓) EXPLORER
// =======================================================

export function renderKanjiSpecialReadings() {
  const container = document.getElementById('kanji-special-list');
  if (!container) return;

  container.innerHTML = '';
  const items = state.kanjiSpecialReadings || [];

  if (items.length === 0) {
    container.innerHTML = '<div style="text-align: center; color: var(--text-dim); padding: 3rem;">No special readings loaded.</div>';
    return;
  }

  items.forEach(it => {
    const card = document.createElement('div');
    card.className = 'exercise-item-card';
    card.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <span class="exercise-q-num">SR #${it.number}</span>
        <span style="color: var(--text-muted); font-size: 0.85rem;">${it.meaning_en || ''}</span>
      </div>
      <div style="display: flex; align-items: center; justify-content: space-between; margin-top: 0.25rem;">
        <div style="font-family: var(--font-jp); font-size: 1.5rem; font-weight: 700; color: #fff;">
          ${it.ruby || it.word}
        </div>
        <div style="color: #f472b6; font-size: 1.1rem; font-weight: 600;">
          ${it.reading}
        </div>
      </div>
    `;
    container.appendChild(card);
  });
}

// =======================================================
// 7. MOCK TESTS RUNNER (実力テスト 1 & 2)
// =======================================================

export function renderKanjiMockTests() {
  const container = document.getElementById('kanji-mock-container');
  if (!container) return;

  const chapters = state.kanjiMockTests || [];
  if (chapters.length === 0) {
    container.innerHTML = '<div style="text-align: center; color: var(--text-dim); padding: 3rem;">No mock tests loaded.</div>';
    return;
  }

  let html = '';
  chapters.forEach(chap => {
    const meta = chap.metadata || {};
    html += `
      <div style="background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 1.25rem; margin-bottom: 1.5rem;">
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 0.75rem; margin-bottom: 1rem;">
          <div>
            <h3 style="color: #fff; font-size: 1.2rem;">${meta.topic_ja || '実力テスト'}</h3>
            <p style="color: var(--text-muted); font-size: 0.85rem;">${meta.topic_en || ''} (Pages ${meta.pages ? meta.pages.join('–') : ''})</p>
          </div>
        </div>
    `;

    (chap.exercises || []).forEach(ex => {
      html += `
        <div style="margin-bottom: 1.25rem;">
          <h4 style="color: #f472b6; font-size: 0.95rem; margin-bottom: 0.75rem;">${ex.title_ja}</h4>
          <div style="display: flex; flex-direction: column; gap: 0.85rem;">
      `;

      (ex.items || []).forEach(it => {
        const itemId = `${ex.exercise_id}_${it.item_id}`;
        html += `
          <div class="exercise-item-card" id="mock-${itemId}">
            <div class="exercise-q-text">${it.item_id}. ${it.question_ja}</div>
            <div class="exercise-options-grid">
              ${(it.options || []).map((opt, i) => `
                <button class="exercise-opt-btn" onclick="checkMockOption('${itemId}', '${i + 1}', '${it.answer}', '${escapeAttr(it.explanation)}')">
                  ${opt}
                </button>
              `).join('')}
            </div>
            <div id="mock-fb-${itemId}" style="display: none;" class="exercise-feedback-box"></div>
          </div>
        `;
      });

      html += `</div></div>`;
    });

    html += `</div>`;
  });

  container.innerHTML = html;
}

export function checkMockOption(itemId, selectedIdx, correctAns, explanation) {
  const isRight = selectedIdx === correctAns;
  const card = document.getElementById(`mock-${itemId}`);
  const fb = document.getElementById(`mock-fb-${itemId}`);

  if (card) {
    card.classList.toggle('is-correct', isRight);
    card.classList.toggle('is-incorrect', !isRight);
  }

  if (fb) {
    fb.style.display = 'block';
    fb.className = `exercise-feedback-box ${isRight ? 'correct' : 'incorrect'}`;
    fb.innerHTML = isRight 
      ? `<strong><i class="fa-solid fa-circle-check"></i> 正解！</strong> ${explanation}`
      : `<strong><i class="fa-solid fa-circle-xmark"></i> 不正解</strong> (正解: ${correctAns}) ${explanation}`;
  }

  updateItemStats(`K_MOCK:${itemId}`, isRight ? 3 : 1);
}

// =======================================================
// 8. QUICK QUIZ (MCQ FAST-REVISION DRILL)
// Elementary-app speed pattern: tap-to-answer options,
// auto-next on correct, mixed direction, same-lesson distractors.
// SRS writes go to the same facet keys (KWR/KWW/KWM) as flashcards.
// =======================================================


// Quick Quiz auto-next delay after a correct answer. 2026-10-26: user asked for
// quick advance (was 2600ms, felt too long); 700ms leaves a readable green flash.
const KANJI_QUIZ_AUTO_NEXT_MS = 700;

export function toggleKanjiAutoNext(checked) {
  state.kanjiAutoNext = Boolean(checked);
  try { localStorage.setItem('n3_kanji_auto_next', checked ? 'true' : 'false'); } catch (e) {}
}

function isKanjiAutoNextOn() {
  if (typeof state.kanjiAutoNext === 'boolean') return state.kanjiAutoNext;
  try { state.kanjiAutoNext = localStorage.getItem('n3_kanji_auto_next') === 'true'; } catch (e) { state.kanjiAutoNext = false; }
  return state.kanjiAutoNext;
}

function quizValueOf(it, dir) {
  if (dir === 'kana-ja') return it.word;
  if (dir === 'ja-meaning') return it.meaning_en;
  return it.reading;
}

function buildKanjiQuizOptions(item, allItems) {
  const dir = item.direction;
  const correct = quizValueOf(item, dir);
  const universe = allItems.map(x => ({ term_ja: x.word, reading: x.reading, lesson: x.lesson_number, meaning_en: x.meaning_en }));
  const kind = dir === 'kana-ja' ? 'writing' : dir === 'ja-meaning' ? 'meaning' : 'reading';
  const distractors = pickDistractors(
    { term_ja: item.word, reading: item.reading, lesson: item.lesson_number, meaning_en: item.meaning_en },
    kind, universe, { pool: universe.filter(x => x.lesson === item.lesson_number) }
  );
  const values = [correct, ...distractors].sort(() => Math.random() - 0.5);
  return { values, correctValue: correct };
}

// A retry attempt gets a new option order so the answer, not its position, is
// what gets memorized (user ask 2026-10-26). Re-shuffles until the order
// actually differs from the previous attempt's; the correct answer's identity
// never changes. The original answered card keeps its own order for an
// accurate Previous review.
function reshuffleKanjiQuizOptions(options) {
  const values = options.values.slice();
  let guard = 0;
  do {
    for (let i = values.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [values[i], values[j]] = [values[j], values[i]];
    }
  } while (values.every((v, i) => v === options.values[i]) && ++guard < 10);
  return { values, correctValue: options.correctValue };
}

// Elementary-style test: writing then reading, no meaning hints before answering.
export function startKanjiExamPractice() {
  const mode = document.getElementById('kanji-exam-mode')?.value || 'mixed';
  const pool = selectedKanjiPool();
  const all = buildKanjiStudyItems(Object.values(state.kanjiDB || {}), 'ja-kana')
    .filter(it => it.type === 'kanji_word' && it.word && it.reading);
  const scope = buildKanjiStudyItems(pool, 'ja-kana')
    .filter(it => it.type === 'kanji_word' && it.word && it.reading);
  const specific = (state.kanjiSelectedLessons?.size || 0) > 0;
  const shuffle = list => list.slice().sort(() => Math.random() - 0.5);
  const section = direction => {
    const facet = direction === 'kana-ja' ? 'KWW:' : 'KWR:';
    const source = scope.filter(it => !state.kanjiHardOnly ||
      peekItemStatus(facet + it.word) === 'hard' || peekKanjiStatus(it.baseKanji) === 'hard');
    const questions = shuffle(source).map(it => {
      const correct = direction === 'kana-ja' ? it.word : it.reading;
      // Exam-style confusable options, never a correct alternative (homophone / other reading)
      const distractors = pickDistractors(
        { term_ja: it.word, reading: it.reading, lesson: it.lesson_number },
        direction === 'kana-ja' ? 'writing' : 'reading',
        all.map(x => ({ term_ja: x.word, reading: x.reading, lesson: x.lesson_number })),
        { pool: all.filter(x => x.lesson_number === it.lesson_number).map(x => ({ term_ja: x.word })) }
      ).filter(v => v !== correct);
      if (distractors.length < 3) return null;
      const options = shuffle([correct, ...distractors]);
      return {
        id: `kanji-exam-${direction}-${it.word}`, category: 'kanji', chapter: it.lesson_number,
        type: 'multiple_choice', key: facet + it.word,
        question: `${direction === 'kana-ja' ? 'Writing · Choose the kanji' : 'Reading · Choose the reading'}<br><br><span style="font-size:2.4rem;line-height:1.4">${direction === 'kana-ja' ? it.reading : it.word}</span>`,
        options, correct: options.indexOf(correct) + 1, correctAnswerText: correct,
        explanation: `${it.word} (${it.reading})${it.meaning_en ? ' · ' + it.meaning_en : ''}`,
        reviewFn: chosen => buildKanjiQuizReviewHtml({
          direction: direction === 'kana-ja' ? 'kana-ja' : 'ja-kana', word: it.word, reading: it.reading,
          meaning_en: it.meaning_en, meaning_zh: it.meaning_zh, lesson_number: it.lesson_number,
          baseKanji: it.baseKanji, options: { correctValue: correct }
        }, chosen, all)
      };
    }).filter(Boolean);
    return specific ? questions : questions.slice(0, 25);
  };
  const questions = [...(mode !== 'writing' ? section('ja-kana') : []),
    ...(mode !== 'reading' ? section('kana-ja') : [])];
  if (!questions.length) { alert('No matching Kanji Test questions. Select lessons or turn off hard-only.'); return; }
  showView('test');
  return startTestSession('kanji-exam-practice', {
    id: 'kanji-exam-practice', category: 'kanji', pillar: 'kanji',
    title: 'Kanji Test', subTitle: mode === 'mixed' ? 'Reading + Writing' : mode === 'reading' ? 'Reading' : 'Writing',
    questionCount: questions.length, questions
  });
}

export function startKanjiQuickQuiz() {
  const selLessons = state.kanjiSelectedLessons || new Set();
  const pool = [];
  for (const char in (state.kanjiDB || {})) {
    const k = state.kanjiDB[char];
    if (!(state.kanjiSelectionEmpty && selLessons.size === 0) && (selLessons.size === 0 || selLessons.has(k.lesson_number))) {
      pool.push(k);
    }
  }

  if (pool.length === 0) {
    alert('No kanji found for the selected lessons!');
    return;
  }

  // Distractors come from the full selected pool; the round covers EVERY word (or every hard word)
  const quizDir = state.kanjiStudyDirection || 'ja-kana';
  const okItem = it => it.type === 'kanji_word' && it.word && it.reading && it.meaning_en;
  const allItems = buildKanjiStudyItems(pool, 'ja-kana').filter(okItem);
  // Mixed = every word twice as multiple choice: kanji -> kana and kana -> kanji (no English before answering)
  const dirItems = buildKanjiStudyItems(pool, quizDir).filter(okItem);
  // Distractors come from every kanji word in the book, so small lesson picks still get look-alike options
  const distractorUniverse = buildKanjiStudyItems(Object.values(state.kanjiDB || {}), 'ja-kana').filter(okItem);
  state._kanjiQuizUniverse = distractorUniverse;
  const roundSource = state.kanjiHardOnly
    ? buildHardKanjiItems(pool).filter(okItem).filter(it => quizDir === 'mixed' ? (it.direction === 'ja-kana' || it.direction === 'kana-ja') : it.direction === quizDir)
    : dirItems;
  if (state.kanjiHardOnly && roundSource.length === 0) {
    alert('No hard kanji words in the selected lessons!');
    return;
  }
  // Mixed runs as two separate sub-sections instead of interleaving directions
  // (user ask 2026-10-27): kanji -> kana (choose the reading) first, then
  // kana -> kanji (choose the kanji), each shuffled within itself, covering
  // every word in the selected lessons.
  let items;
  if (quizDir === 'mixed') {
    const shuffled = list => list.slice().sort(() => Math.random() - 0.5);
    const reading = shuffled(roundSource.filter(it => it.direction === 'ja-kana'));
    const writing = shuffled(roundSource.filter(it => it.direction === 'kana-ja'));
    const sectionCount = (writing.length ? 1 : 0) + (reading.length ? 1 : 0);
    reading.forEach(it => { it.quizSection = 1; it.quizSectionCount = sectionCount; });
    writing.forEach(it => { it.quizSection = sectionCount === 2 ? 2 : 1; it.quizSectionCount = sectionCount; });
    items = reading.concat(writing);
  } else {
    items = roundSource.slice().sort(() => Math.random() - 0.5);
  }

  if (items.length < (state.kanjiHardOnly ? 1 : 2)) {
    alert('Not enough compound words in this selection to quiz!');
    return;
  }

  items.forEach(it => {
    it.options = buildKanjiQuizOptions(it, distractorUniverse);
    it.answered = false;
  });

  state.kanjiRunBatchSize = kanjiRunSize();
  state.kanjiRunQueue = items;
  state.kanjiRunMode = 'kanji_quiz';
  startKanjiBatch();
  scrollKanjiQuizToTop();
}

export function renderKanjiQuizCard(item) {
  if (state._kanjiQuizTimer) {
    clearTimeout(state._kanjiQuizTimer);
    state._kanjiQuizTimer = null;
  }

  const lessonTag = document.getElementById('card-lesson-tag');
  const termEl = document.getElementById('card-term');
  const meaningEl = document.getElementById('card-meaning');
  const exBox = document.getElementById('card-example-box');
  const hint = document.getElementById('card-controls-hint');
  const gradeControls = document.getElementById('grade-controls');

  if (termEl) termEl.classList.toggle('kanji-quiz-term', true);
  if (meaningEl) meaningEl.classList.toggle('kanji-quiz-options', true);
  if (exBox) exBox.style.display = 'none';
  if (gradeControls) gradeControls.style.display = 'none';

  const dir = item.direction || 'ja-kana';
  const sectionNote = item.quizSectionCount > 1 ? ` · Part ${item.quizSection}/${item.quizSectionCount}` : '';
  const dirBadge = dir === 'kana-ja'
    ? `<span class="badge badge-cyan" style="font-size: 0.78rem;">表記 (Kana → Kanji)${sectionNote}</span>`
    : (dir === 'ja-meaning'
      ? '<span class="badge" style="background: rgba(236,72,153,0.18); border: 1px solid #ec4899; color: #f472b6; font-size: 0.78rem; font-weight: 700;">意味 (Kanji → English)</span>'
      : `<span class="badge badge-purple" style="font-size: 0.78rem;">漢字読み (Kanji → Kana)${sectionNote}</span>`);

  // Lesson and parent-kanji are teaching metadata, not pre-answer hints.
  if (lessonTag) lessonTag.textContent = item.answered
    ? `Quick Quiz · 漢字第${item.lesson_number}課 · 親漢字「${item.baseKanji || '漢字'}」`
    : 'Quick Quiz';

  if (dir === 'ja-kana') {
    termEl.innerHTML = `
      <div>
        <div class="kanji-quiz-prompt" style="font-size:clamp(3.8rem,14vw,5.4rem);font-family:var(--font-jp);font-weight:800;color:#fff;letter-spacing:.04em;line-height:1.18;">${item.word}</div>
        <div style="margin-top: 0.75rem;">${dirBadge}</div>
      </div>`;
  } else if (dir === 'kana-ja') {
    termEl.innerHTML = `
      <div>
        <div style="font-size: 3rem; font-family: var(--font-jp); font-weight: 800; color: #38bdf8; letter-spacing: 0.05em;">${item.reading}</div>
        <div style="margin-top: 0.75rem;">${dirBadge}</div>
      </div>`;
  } else {
    termEl.innerHTML = `
      <div>
        <div style="font-size: 3.2rem; font-family: var(--font-jp); font-weight: 800; color: #fff;">${item.word}</div>
        <div style="color: #f472b6; font-size: 1.15rem; font-family: var(--font-jp); margin-top: 0.4rem;">（${item.reading}）</div>
        <div style="margin-top: 0.75rem;">${dirBadge}</div>
      </div>`;
  }

  // Re-rendered answered cards (Previous review) show the recorded outcome:
  // correct option in green, the chosen option in red when it was a miss. No
  // SRS writes happen here - answering is still the only writer.
  const optsHtml = item.options.values.map((v, i) => {
    let extra = '';
    let dis = '';
    if (item.answered) {
      dis = ' disabled';
      if (v === item.options.correctValue) {
        extra = ' border-color: var(--green); background: rgba(34, 197, 94, 0.18); cursor: default;';
      } else if (v === item.chosenValue) {
        extra = ' border-color: var(--red); background: rgba(239, 68, 68, 0.18); cursor: default;';
      } else {
        extra = ' cursor: default;';
      }
    }
    return `
    <button class="kanji-quiz-opt" data-idx="${i}" onclick="event.stopPropagation(); answerKanjiQuizOption(${i})"${dis}
      style="padding: 0.7rem 1rem; border-radius: 10px; border: 1px solid var(--border); background: rgba(255,255,255,0.05); color: #fff; font-size: 1.05rem; cursor: pointer; text-align: left; width: 100%; ${dir === 'ja-meaning' ? '' : 'font-family: var(--font-jp);'}${extra}">
      <strong style="color: var(--text-dim); margin-right: 0.5rem;">${i + 1}.</strong>${v}
    </button>`;
  }).join('');

  meaningEl.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 0.5rem; margin-top: 1rem; width: 100%; max-width: 420px; margin-left: auto; margin-right: auto;">
      ${optsHtml}
    </div>`;
  meaningEl.style.color = 'var(--text)';

  if (hint) {
    hint.style.display = 'block';
    hint.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; width: 100%; padding: 0 0.25rem;" onclick="event.stopPropagation()">
        <label style="display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.78rem; color: var(--text-dim); cursor: pointer; user-select: none;">
          <input type="checkbox" id="kq-toggle-auto-next" ${isKanjiAutoNextOn() ? 'checked' : ''} onchange="toggleKanjiAutoNext(this.checked)" style="cursor: pointer;">
          <span><i class="fa-solid fa-bolt"></i> Auto-next on correct</span>
        </label>
        <span style="display: inline-flex; gap: 0.4rem;">
          <button class="btn btn-ghost btn-sm" id="kq-btn-prev" onclick="event.stopPropagation(); prevKanjiQuizCard()" style="visibility: ${state.sessionIdx > 0 ? 'visible' : 'hidden'};" title="Review the previous answer (does not change score)">
            <i class="fa-solid fa-chevron-left"></i> Previous
          </button>
          <button class="btn btn-primary btn-sm" id="kq-btn-next" onclick="event.stopPropagation(); nextKanjiQuizCard()" style="visibility: ${item.answered ? 'visible' : 'hidden'};">
            Next <i class="fa-solid fa-chevron-right"></i>
          </button>
        </span>
      </div>`;
  }

  if (item.answered && item.chosenValue != null) mountKanjiQuizReview(item);
}


function esc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// Mounts the post-answer review panel for an answered quiz card. Used both right
// after answering and when an answered card is re-rendered via Previous.
function mountKanjiQuizReview(item) {
  const isCorrect = item.chosenValue === item.options.correctValue;
  const review = document.createElement('div');
  review.className = 'kanji-quiz-wrong-review';
  review.style.cssText = 'margin-top:0.7rem;padding:0.6rem 0.7rem;border:1px solid ' + (isCorrect ? 'rgba(34,197,94,.35)' : 'rgba(239,68,68,.35)') + ';border-radius:12px;background:' + (isCorrect ? 'rgba(34,197,94,.08)' : 'rgba(239,68,68,.08)') + ';text-align:left;font-size:.8rem;line-height:1.35;';
  review.innerHTML = buildKanjiQuizReviewHtml(item, item.chosenValue);
  review.addEventListener('click', e => e.stopPropagation());
  const meaningEl = document.getElementById('card-meaning');
  if (meaningEl) meaningEl.appendChild(review);
}

// Compact, self-contained explanation shown after a wrong answer
function buildKanjiQuizReviewHtml(item, chosen, universeOverride) {
  const dir = item.direction || 'ja-kana';
  const dim = 'color:#a5b4c8;';
  const universe = universeOverride || state._kanjiQuizUniverse || [];
  const isCorrect = chosen === item.options.correctValue;
  const fmtWord = w => '<b class="font-ja">' + esc(w.word) + '</b> <span class="font-ja" style="color:#f472b6;">' + esc(w.reading) + '</span>' + (w.meaning_en ? ' <span style="' + dim + '">' + esc(w.meaning_en) + '</span>' : '');
  const kanjiOf = word => [...new Set([...(word || '')].filter(c => /[\u4e00-\u9fff]/.test(c)))];
  const kanjiRows = word => {
    const meanings = {};
    vocabularyKanjiMeanings(word).forEach(x => { meanings[x.kanji] = x.meanings; });
    return kanjiOf(word).map(ch => {
      const e = (state.kanjiDB || {})[ch] || {};
      const mean = (meanings[ch] && meanings[ch].slice(0, 3).join(', ')) || (e.meanings && e.meanings[0]) || e.meaning_en || '';
      const on = (e.onyomi || []).join('・'), kun = (e.kunyomi || []).join('・');
      return '<div style="display:flex;gap:.4rem;align-items:baseline;"><b class="font-ja" style="font-size:1rem;min-width:1.1rem;">' + esc(ch) + '</b><span>' + esc(mean) +
        (on ? ' <span style="' + dim + '">音 </span><span class="font-ja" style="color:#38bdf8;">' + esc(on) + '</span>' : '') +
        (kun ? ' <span style="' + dim + '">訓 </span><span class="font-ja" style="color:#a78bfa;">' + esc(kun) + '</span>' : '') + '</span></div>';
    }).join('');
  };
  if (isCorrect) {
    const lbl = dir === 'ja-kana' ? 'Reading' : (dir === 'kana-ja' ? 'Kanji' : 'Meaning');
    return '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:.5rem;"><strong style="color:#86efac;">&#10003; Correct</strong><span style="' + dim + 'font-size:.72rem;">L' + esc(item.lesson_number) + ' · 親 <span class="font-ja">' + esc(item.baseKanji || '') + '</span></span></div>' +
      '<div style="margin-top:.2rem;"><b class="font-ja" style="font-size:1.25rem;color:#fff;">' + esc(item.word) + '</b> <span class="font-ja" style="color:#f472b6;font-weight:700;">' + esc(item.reading) + '</span></div>' +
      '<div style="color:var(--text);">' + esc(item.meaning_en) + (item.meaning_zh ? ' <span style="' + dim + '">· ' + esc(item.meaning_zh) + '</span>' : '') + '</div>' +
      '<div style="margin-top:.3rem;"><span style="color:#86efac;">&#10003; ' + lbl + ':</span> <b class="font-ja">' + esc(item.options.correctValue) + '</b></div>' +
      '<div style="margin-top:.35rem;padding-top:.3rem;border-top:1px solid rgba(255,255,255,.1);">' + kanjiRows(item.word) + '</div>';
  }
  // What the tapped option actually is
  let why = '';
  const hit = dir === 'ja-kana'
    ? universe.filter(w => w.reading === chosen && w.word !== item.word)
    : (dir === 'kana-ja' ? universe.filter(w => w.word === chosen && w.word !== item.word)
      : universe.filter(w => w.meaning_en === chosen && w.word !== item.word));
  if (hit.length) {
    why = hit.slice(0, 2).map(fmtWord).join('<br>');
    why = (dir === 'ja-kana' ? 'That reading belongs to ' : (dir === 'kana-ja' ? 'That is the word ' : 'That meaning belongs to ')) + '<br>' + why;
  } else if (dir === 'kana-ja') {
    const rows = kanjiRows(chosen);
    why = 'No such word in this book.' + (rows ? '<div style="margin-top:.2rem;">' + rows + '</div>' : '');
  } else {
    why = dir === 'ja-kana' ? 'Not the reading of any word in this book; it only looks similar.' : 'A different word\'s meaning.';
  }
  const correctLabel = dir === 'ja-kana' ? 'Reading' : (dir === 'kana-ja' ? 'Kanji' : 'Meaning');
  return '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:.5rem;"><strong style="color:#fca5a5;">Review this answer</strong><span style="' + dim + 'font-size:.72rem;">L' + esc(item.lesson_number) + ' · 親 <span class="font-ja">' + esc(item.baseKanji || '') + '</span></span></div>' +
    '<div style="margin-top:.2rem;"><b class="font-ja" style="font-size:1.25rem;color:#fff;">' + esc(item.word) + '</b> <span class="font-ja" style="color:#f472b6;font-weight:700;">' + esc(item.reading) + '</span></div>' +
    '<div style="color:var(--text);">' + esc(item.meaning_en) + (item.meaning_zh ? ' <span style="' + dim + '">· ' + esc(item.meaning_zh) + '</span>' : '') + '</div>' +
    '<div style="margin-top:.3rem;"><span style="color:#86efac;">&#10003; ' + correctLabel + ':</span> <b class="font-ja">' + esc(item.options.correctValue) + '</b></div>' +
    '<div style="margin-top:.15rem;"><span style="color:#fca5a5;">&#10007; You chose:</span> <b class="font-ja">' + esc(chosen) + '</b><div style="' + dim + '">' + why + '</div></div>' +
    '<div style="margin-top:.35rem;padding-top:.3rem;border-top:1px solid rgba(255,255,255,.1);">' + kanjiRows(item.word) + '</div>';
}

export function answerKanjiQuizOption(idx) {
  if (state.studyMode !== 'kanji_quiz') return;
  const item = state.sessionItems[state.sessionIdx];
  if (!item || item.answered || !item.options) return;
  item.answered = true;

  const chosen = item.options.values[idx];
  const isCorrect = chosen === item.options.correctValue;
  item.chosenValue = chosen;

  // Facet-split SRS: write to the same key the flashcard drill uses
  updateItemStats(item.key, isCorrect ? 3 : 1);

  state.sessionTotalAnswered = (state.sessionTotalAnswered || 0) + 1;
  if (isCorrect) {
    state.sessionRight = (state.sessionRight || 0) + 1;
  }

  document.querySelectorAll('.kanji-quiz-opt').forEach(btn => {
    const btnIdx = Number(btn.getAttribute('data-idx'));
    const v = item.options.values[btnIdx];
    if (v === item.options.correctValue) {
      btn.style.borderColor = 'var(--green)';
      btn.style.background = 'rgba(34, 197, 94, 0.18)';
    } else if (btnIdx === idx) {
      btn.style.borderColor = 'var(--red)';
      btn.style.background = 'rgba(239, 68, 68, 0.18)';
    }
    btn.disabled = true;
    btn.style.cursor = 'default';
  });

  mountKanjiQuizReview(item);

  const correctEl = document.getElementById('session-correct');
  const totalEl = document.getElementById('session-total');
  if (correctEl) correctEl.textContent = state.sessionRight;
  if (totalEl) totalEl.textContent = state.sessionTotalAnswered;

  if (!isCorrect) {
    // Missed cards re-queue +3 down the deck, mirroring gradeCard's Again handling.
    // The retry is a fresh attempt with reshuffled options; the original answered
    // card keeps its recorded order and outcome for Previous review.
    const retry = { ...item, answered: false, chosenValue: null };
    retry.options = reshuffleKanjiQuizOptions(item.options);
    const insertAt = Math.min(state.sessionIdx + 3, state.sessionItems.length);
    state.sessionItems.splice(insertAt, 0, retry);
  }

  if (isCorrect && isKanjiAutoNextOn()) {
    if (state._kanjiQuizTimer) clearTimeout(state._kanjiQuizTimer);
    state._kanjiQuizTimer = setTimeout(() => nextKanjiQuizCard(), KANJI_QUIZ_AUTO_NEXT_MS);
  } else {
    const nextBtn = document.getElementById('kq-btn-next');
    if (nextBtn) nextBtn.style.visibility = 'visible';
  }
}

// The quiz page scrolls on small screens; every card change starts at the top.
function scrollKanjiQuizToTop() {
  try {
    const main = document.getElementById('main');
    if (main) main.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    window.scrollTo(0, 0);
  } catch (e) {}
}

// Previous = pure review navigation: no grading, no SRS writes, no score change.
// The re-rendered answered card shows the chosen option and the correct one.
export function prevKanjiQuizCard() {
  if (state.studyMode !== 'kanji_quiz') return;
  if (state.sessionIdx <= 0) return;
  if (state._kanjiQuizTimer) {
    clearTimeout(state._kanjiQuizTimer);
    state._kanjiQuizTimer = null;
  }
  state.sessionIdx--;
  state.cardFlipped = false;
  scrollKanjiQuizToTop();
  renderCard();
}

export function nextKanjiQuizCard() {
  if (state.studyMode !== 'kanji_quiz') return;
  if (state._kanjiQuizTimer) {
    clearTimeout(state._kanjiQuizTimer);
    state._kanjiQuizTimer = null;
  }
  state.sessionIdx++;
  state.cardFlipped = false;
  scrollKanjiQuizToTop();
  renderCard();
}

function escapeAttr(str) {
  if (!str) return '';
  return str.replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

if (typeof window !== 'undefined') {
  window.startKanjiExamPractice = startKanjiExamPractice;
  window.startKanjiActivity = startKanjiActivity;
  window.startKanjiLearn = startKanjiLearn;
  window.setKanjiSessionSize = setKanjiSessionSize;
  window.setKanjiReviewPhase = setKanjiReviewPhase;
  window.startNextKanjiBatch = startNextKanjiBatch;
  window.renderKanjiActivity = renderKanjiActivity;
  window.renderKanjiStatus = renderKanjiStatus;
  window.toggleKanjiHardOnly = toggleKanjiHardOnly;
  window.drillKanjiHard = drillKanjiHard;
     }
