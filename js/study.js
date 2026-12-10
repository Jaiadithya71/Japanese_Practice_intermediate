import { summarizeStudyReviewCounts } from './study-summary-metrics.js?v=20261120-summary-counts';
import { createStudyHistory } from './study-history.js';
import { addRound, buildRound } from './round-log.js?v=20261207-round-log2';
/* =======================================================
   NIHONGO INTERMEDIATE — study.js
   Active Recall & Omni-Review Flashcard Engine (Multi-Pillar)
   ======================================================= */

import { state } from './state.js';
import { kanjiReviewPlan } from './kanji-review-options.js';
import { renderVocabularyKanjiBreakdown } from './vocab-kanji-breakdown.js?v=20261207-g119';
import { initialReviewPhase, canGradeReview, getReviewPhase } from './review-phase.js';
import { snapshotDueReviewItems, repeatDueReviewItems } from './due-review-session.js?v=20261119-review-again';
import { DEFAULT_REVIEW_AGAIN_THRESHOLD, normalizeReviewAgainThreshold, selectReviewAgainItems } from './review-again-policy.js?v=20261207-againfix2';
import { loadSavedReviewAgainByLesson, saveReviewAgainForLesson, clearReviewAgainForLesson } from './review-again-by-lesson.js?v=20261120-retry-by-lesson';
import { persistAbandonedVocabRetries, resetStudySessionState } from './abandoned-review-retries.js?v=20261207-g119';

const studyHistory = createStudyHistory();
let reviewPhase = 'test';
let phaseItem = null;
let phaseIndex = -1;

function renderReviewPhase() {
  const item = state.sessionItems[state.sessionIdx];
  if (!item) return;
  if (phaseItem !== item || phaseIndex !== state.sessionIdx) {
    phaseItem = item;
    phaseIndex = state.sessionIdx;
    reviewPhase = initialReviewPhase(item, item.reviewPhase || (item.book === 'grammar' ? 'test' : getReviewPhase()));
    if (reviewPhase === 'learn') state.cardFlipped = true;
  }
  const enabled = state.studyMode !== 'kanji_quiz';
  const card = document.getElementById('flashcard');
  if (card) {
    card.classList.toggle('review-learning', enabled && reviewPhase === 'learn');
    card.classList.toggle('review-testing', enabled && reviewPhase === 'test');
    let label = document.getElementById('review-phase-label');
    if (!label) {
      label = document.createElement('div');
      label.id = 'review-phase-label';
      label.className = 'review-phase-label';
      card.querySelector('.flashcard-top')?.after(label);
    }
    label.hidden = !enabled;
    label.textContent = reviewPhase === 'learn' ? 'LEARNING · Not graded' : (state.cardFlipped ? 'TEST · Answer revealed' : 'TEST · Recall first');
  }
}

import { vocabularyLessonLabel } from './study-labels.js';
import { updateItemStats, toggleItemHard, getItemStatus, peekItemStatus, getAllDueItems, getDueItemsCount, formatItemKey, reviewPartOfKey } from './srs.js?v=20261210-overlaps';
import { showView } from './navigation.js';
import { beginGistReviewSession, endGistReviewSession } from './gist-sync.js?v=20261207-rlog';

export function startStudy(mode = 'flashcard', isDrillHard = false, origin = 'home') {
  state.homeRunQueue = [];
  state.homeRunBatchRun = false;
  state.dueReviewOriginalItems = [];
  state.dueReviewActiveItems = [];
  state.dueReviewRetryItems = [];
  state.dueReviewThresholdResult = null;
  state.dueReviewPillar = null;
  state.savedRetryLessonId = null;
  state.savedRetryPart = null;
  state.savedRetryAll = null;
  state.studyMode = mode;
  state.studyIsDrillHard = isDrillHard;
  state.drillOrigin = origin;
  state.isDueReviewMode = false;
  state.learnUnit = null;

  const pool = [];
  const chaptersToUse = state.selectedChapters.size > 0
    ? [...new Set(Array.from(state.selectedChapters, k => String(k).split('|')[0]))]
    : Object.keys(state.vocabDB);

  for (const chId of chaptersToUse) {
    for (const w of (state.vocabDB[chId] || [])) {
      const itemKey = `V:${w.id}${state.studyDirection === 'en-ja' ? ':rev' : ''}`;
      if (isDrillHard) {
        if (peekItemStatus(itemKey) === 'hard') {
          pool.push({ ...w, type: 'vocab', key: itemKey, book: 'vocab' });
        }
      } else {
        pool.push({ ...w, type: 'vocab', key: itemKey, book: 'vocab' });
      }
    }
  }

  if (pool.length === 0) {
    alert(isDrillHard ? 'No hard items found in selected chapters!' : 'No items found in selected chapters!');
    return;
  }

  beginGistReviewSession();
  // Shuffle pool
  pool.sort(() => Math.random() - 0.5);

  const batchSize = pool.length; // run every word in the selection
  state.sessionItems = pool.slice(0, batchSize);
  state.sessionIdx = 0;
  state.sessionRight = 0;
  state.sessionTotalAnswered = 0;
  state.sessionTotalInitial = state.sessionItems.length;
  state.sessionTotal = state.sessionItems.length;
  state.cardFlipped = false;

  showView('study');
  renderCard();
}

export function startDueReview(pillarFilter = 'all', chapterFilter = null, options = {}) {
  state.omniDueFilter = pillarFilter;

  // Use explicit chapterFilter or active selection from state
  if (!chapterFilter) {
    if (pillarFilter === 'vocab') {
      if (state.selectedDueVocabChapters && state.selectedDueVocabChapters.size > 0) {
        chapterFilter = state.selectedDueVocabChapters;
      } else if (state.selectedVocabChapters && state.selectedVocabChapters.size > 0 && state.vocabChapter !== 'all') {
        chapterFilter = state.selectedVocabChapters;
      }
    } else if (pillarFilter === 'grammar') {
      chapterFilter = state.selectedDueGrammarSections || null;
    } else if (pillarFilter === 'kanji') {
      if (state.selectedDueKanjiLessons && state.selectedDueKanjiLessons.size > 0) {
        chapterFilter = state.selectedDueKanjiLessons;
      }
    }
  }

  const pool = pillarFilter === 'kanji' ? kanjiReviewPlan(chapterFilter || state.selectedDueKanjiLessons).items : getAllDueItems(pillarFilter, state.dueBatchSize, chapterFilter, options);

  if (pool.length === 0) {
    alert('No due items right now for this filter! Great job staying caught up.');
    return;
  }

  state.dueReviewOriginalItems = snapshotDueReviewItems(pool);
  state.dueReviewRetryItems = [];
  state.dueReviewThresholdResult = null;
  state.dueReviewPillar = pillarFilter;
  state.savedRetryLessonId = null;
  state.savedRetryPart = null;
  state.savedRetryAll = null;
  startDueReviewPool(repeatDueReviewItems(state.dueReviewOriginalItems), pillarFilter);
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Shuffle session order so the next card is not predictable from lesson order.
// Batch membership still comes from due priority; kanji keeps its KWW -> KWR
// section order with shuffled order inside each section.
function shuffleReviewSessionOrder(pool, pillarFilter) {
  if (pillarFilter === 'kanji') {
    const groups = { KWW: [], KWR: [], other: [] };
    for (const item of pool) groups[item.facet === 'KWW' ? 'KWW' : item.facet === 'KWR' ? 'KWR' : 'other'].push(item);
    return [...shuffleInPlace(groups.KWW), ...shuffleInPlace(groups.KWR), ...shuffleInPlace(groups.other)];
  }
  return shuffleInPlace([...pool]);
}

function startDueReviewPool(pool, pillarFilter) {
  beginGistReviewSession();
  pool = shuffleReviewSessionOrder(pool, pillarFilter);
  state.studyMode = 'flashcard';
  state.studyIsDrillHard = false;
  state.learnUnit = null;
  state.isDueReviewMode = true;
  state.drillOrigin = pillarFilter === 'grammar' ? 'grammar' : 'home';
  state.omniDueFilter = pillarFilter;
  state.dueReviewActiveItems = snapshotDueReviewItems(pool);
  // Words with the "hard" vocab status before this session's presses change their stats.
  state.dueReviewHardKeys = pool.map(item => formatItemKey(item)).filter(key => peekItemStatus(key) === 'hard');
  state.sessionItems = pool;
  state.sessionIdx = 0;
  state.sessionRight = 0;
  state.sessionTotalAnswered = 0;
  state.sessionTotalInitial = pool.length;
  state.sessionTotal = pool.length;
  state.cardFlipped = false;

  showView('study');
  renderCard();
}

export function startSavedReviewAgain(chapterId, options = {}) {
  const chapter = String(chapterId || '');
  const saved = loadSavedReviewAgainByLesson()[chapter];
  let items = Array.isArray(saved?.items) ? saved.items : [];
  if (!chapter || !items.length) return;
  // Review again tiles offer one lesson's A or B part alone (2026-11-25, his
  // ask). A = kanji-front word (V:<id>), B = kana-front (V:<id>:kana); other
  // key shapes belong to neither and are only served without a part filter.
  const part = options && options.part;
  if (part === 'A' || part === 'B') {
    items = items.filter(item => {
      const key = item?.key || '';
      return reviewPartOfKey(key) === part;
    });
    if (!items.length) return;
  }
  state.dueReviewOriginalItems = snapshotDueReviewItems(items);
  state.dueReviewRetryItems = [];
  state.dueReviewThresholdResult = null;
  state.dueReviewPillar = 'vocab';
  state.savedRetryLessonId = chapter;
  state.savedRetryPart = (part === 'A' || part === 'B') ? part : null;
  state.savedRetryAll = null;
  startDueReviewPool(repeatDueReviewItems(state.dueReviewOriginalItems), 'vocab');
}
if (typeof window !== 'undefined') window.startSavedReviewAgain = startSavedReviewAgain;

// Several picked lesson-part boxes as one shuffled queue (2026-11-26, his ask:
// tick several boxes, one Start button). picks = [{ chapter, part }]. Settles
// like the combined queue: only the served keys leave or re-save, so unticked
// boxes keep their words.
export function startSavedReviewAgainSelected(picks) {
  const saved = loadSavedReviewAgainByLesson();
  const items = [];
  const seen = new Set();
  for (const pick of Array.isArray(picks) ? picks : []) {
    const chapter = String(pick?.chapter || '');
    const part = pick?.part;
    const list = Array.isArray(saved[chapter]?.items) ? saved[chapter].items : [];
    for (const item of list) {
      const key = item?.key || '';
      if (part === 'A' || part === 'B') {
        if (reviewPartOfKey(key) !== part) continue;
      }
      if (!key || seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }
  if (!items.length) return;
  state.dueReviewOriginalItems = snapshotDueReviewItems(items);
  state.dueReviewRetryItems = [];
  state.dueReviewThresholdResult = null;
  state.dueReviewPillar = 'vocab';
  state.savedRetryLessonId = null;
  state.savedRetryPart = null;
  state.savedRetryAll = true;
  startDueReviewPool(repeatDueReviewItems(state.dueReviewOriginalItems), 'vocab');
}
if (typeof window !== 'undefined') window.startSavedReviewAgainSelected = startSavedReviewAgainSelected;

// One queue of everything saved, every lesson, A and B cards together
// (2026-11-25, his ask: nothing neglected; lesson boxes stay for picking one).
export function startSavedReviewAgainAll() {
  const saved = loadSavedReviewAgainByLesson();
  const items = [];
  for (const entry of Object.values(saved)) {
    if (Array.isArray(entry?.items)) items.push(...entry.items);
  }
  if (!items.length) return;
  state.dueReviewOriginalItems = snapshotDueReviewItems(items);
  state.dueReviewRetryItems = [];
  state.dueReviewThresholdResult = null;
  state.dueReviewPillar = 'vocab';
  state.savedRetryLessonId = null;
  state.savedRetryAll = true;
  startDueReviewPool(repeatDueReviewItems(state.dueReviewOriginalItems), 'vocab');
}
if (typeof window !== 'undefined') window.startSavedReviewAgainAll = startSavedReviewAgainAll;

// Repeat the captured due-review queue, excluding Again copies added during the prior run.
export function repeatDueReview() {
  const original = Array.isArray(state.dueReviewOriginalItems) ? state.dueReviewOriginalItems : [];
  const retry = state.dueReviewThresholdResult?.belowThreshold
    ? (Array.isArray(state.dueReviewRetryItems) ? state.dueReviewRetryItems : [])
    : original;
  if (!retry.length) {
    alert(state.dueReviewThresholdResult?.belowThreshold
      ? 'There are no Hard or Again words left to retry.'
      : 'This due-review session can no longer be repeated.');
    return;
  }
  startDueReviewPool(repeatDueReviewItems(retry), state.dueReviewPillar || 'all');
}

function currentReviewAgainThreshold() {
  let value = state.settings?.reviewAgainAccuracyThreshold;
  try {
    const settings = JSON.parse(localStorage.getItem('nihongo_intermediate_settings_v1') || '{}');
    if (settings && settings.reviewAgainAccuracyThreshold !== undefined) value = settings.reviewAgainAccuracyThreshold;
  } catch (_) {}
  return normalizeReviewAgainThreshold(value === undefined ? DEFAULT_REVIEW_AGAIN_THRESHOLD : value);
}

function applyReviewAgainThreshold(accuracyPercent) {
  if (!state.isDueReviewMode || state.dueReviewPillar !== 'vocab' || !state.dueReviewOriginalItems?.length) return null;
  if (!Number.isFinite(accuracyPercent)) return null;
  const threshold = currentReviewAgainThreshold();
  const gradedEntries = (state.sessionItems || []).map(item => ({
    key: formatItemKey(item),
    grade: studyHistory.get(state.sessionItems, item)?.grade
  }));
  const selection = selectReviewAgainItems(
    state.dueReviewActiveItems,
    gradedEntries,
    accuracyPercent,
    threshold,
    formatItemKey,
    state.dueReviewHardKeys
  );
  state.dueReviewRetryItems = selection.items;
  state.dueReviewThresholdResult = {
    accuracyPercent,
    threshold,
    belowThreshold: selection.belowThreshold,
    retryCount: selection.items.length
  };
  return state.dueReviewThresholdResult;
}

const seenIt = st => !!st && (st.reps > 0 || st.correct > 0 || st.incorrect > 0);

// Learn new words: teach (meaning first), then quiz. Skipped words stay unseen.
export function startLearnNew(unitId, count = 10) {
  const words = (state.vocabDB[unitId] || []).filter(w => !seenIt(state.stats[`V:${w.id}`]));
  if (words.length === 0) {
    alert('No new words left in this unit.');
    return;
  }
  beginGistReviewSession();
  const pool = words.slice(0, count).map(w => ({
    ...w, type: 'vocab', book: 'vocab', key: `V:${w.id}`, learnNew: true, learned: false
  }));
  state.studyMode = 'flashcard';
  state.studyIsDrillHard = false;
  state.isDueReviewMode = false;
  state.drillOrigin = 'home';
  state.learnUnit = unitId;
  state.sessionItems = pool;
  state.sessionIdx = 0;
  state.sessionRight = 0;
  state.sessionTotal = pool.length;
  state.cardFlipped = false;
  showView('study');
  renderCard();
}

export function learnGotIt() {
  const item = state.sessionItems[state.sessionIdx];
  if (!item) return;
  if (item.learnNew && !item.learned && (item.type !== 'grammar' || item.g119)) {
    item.learned = true;
    reviewPhase = 'test';
    state.cardFlipped = false;
  } else {
    // A learning session advances without grading or marking the word skipped.
    // Grammar learn cards always take this path: the group is browsed first
    // and tested from the end-of-session Test button (startGrammarPatternTest).
    state.sessionIdx++;
    state.cardFlipped = false;
  }
  renderCard();
}

export function previousStudyCard() {
  if (state.studyMode === 'kanji_quiz' || state.sessionIdx <= 0 || state.sessionIdx >= state.sessionItems.length) return;
  state.sessionIdx--;
  state.cardFlipped = false;
  renderCard();
}

export function nextStudyCard() {
  // Browsing never grades, skips, completes a session or changes SRS.
  if (state.studyMode === 'kanji_quiz' || state.sessionIdx >= state.sessionItems.length - 1) return;
  state.sessionIdx++;
  state.cardFlipped = false;
  renderCard();
}

function isLearnStage(item) {
  return !!item && reviewPhase === 'learn';
}

export function startOmniReview() {
  startDueReview('all');
}

// Kana-based pronunciation aid. Keep ou/uu spellings explicit for learners.
export function kanaToRomaji(reading = '') {
  const kana = String(reading).normalize('NFKC').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const base = {
    あ:'a',い:'i',う:'u',え:'e',お:'o',か:'ka',き:'ki',く:'ku',け:'ke',こ:'ko',
    さ:'sa',し:'shi',す:'su',せ:'se',そ:'so',た:'ta',ち:'chi',つ:'tsu',て:'te',と:'to',
    な:'na',に:'ni',ぬ:'nu',ね:'ne',の:'no',は:'ha',ひ:'hi',ふ:'fu',へ:'he',ほ:'ho',
    ま:'ma',み:'mi',む:'mu',め:'me',も:'mo',や:'ya',ゆ:'yu',よ:'yo',ら:'ra',り:'ri',る:'ru',れ:'re',ろ:'ro',
    わ:'wa',を:'o',ゐ:'i',ゑ:'e',が:'ga',ぎ:'gi',ぐ:'gu',げ:'ge',ご:'go',ざ:'za',じ:'ji',ず:'zu',ぜ:'ze',ぞ:'zo',
    だ:'da',ぢ:'ji',づ:'zu',で:'de',ど:'do',ば:'ba',び:'bi',ぶ:'bu',べ:'be',ぼ:'bo',ぱ:'pa',ぴ:'pi',ぷ:'pu',ぺ:'pe',ぽ:'po',
    ぁ:'a',ぃ:'i',ぅ:'u',ぇ:'e',ぉ:'o',ゃ:'ya',ゅ:'yu',ょ:'yo',ゎ:'wa',ゔ:'vu'
  };
  const pairs = {};
  for (const [k, stem] of Object.entries({き:'ky',ぎ:'gy',し:'sh',じ:'j',ち:'ch',ぢ:'j',に:'ny',ひ:'hy',び:'by',ぴ:'py',み:'my',り:'ry'})) {
    for (const [small, vowel] of Object.entries({ゃ:'a',ゅ:'u',ょ:'o'})) pairs[k + small] = stem + vowel;
  }
  Object.assign(pairs, {しぇ:'she',じぇ:'je',ちぇ:'che',てぃ:'ti',でぃ:'di',とぅ:'tu',どぅ:'du',てゅ:'tyu',でゅ:'dyu',
    ふぁ:'fa',ふぃ:'fi',ふぇ:'fe',ふぉ:'fo',ふゅ:'fyu',うぃ:'wi',うぇ:'we',うぉ:'wo',ゔぁ:'va',ゔぃ:'vi',ゔぇ:'ve',ゔぉ:'vo',ゔゅ:'vyu',
    つぁ:'tsa',つぃ:'tsi',つぇ:'tse',つぉ:'tso',くぁ:'kwa',くぃ:'kwi',くぇ:'kwe',くぉ:'kwo',ぐぁ:'gwa'});
  let out = '', geminate = false;
  for (let i = 0; i < kana.length; i++) {
    const c = kana[i];
    if (c === 'っ') { geminate = true; continue; }
    if (c === 'ー') { out += out.match(/[aeiou](?=[^aeiou]*$)/)?.[0] || ''; continue; }
    if (c === 'ん') { out += /^[あいうえおやゆよぁぃぅぇぉゃゅょ]/.test(kana.slice(i + 1)) ? "n'" : 'n'; continue; }
    let syllable = pairs[kana.slice(i, i + 2)];
    if (syllable) i++; else syllable = base[c];
    if (!syllable) {
      if (/[一-龯]/.test(c)) return ''; // Do not guess readings for kanji.
      out += c; geminate = false; continue;
    }
    if (geminate && /^[bcdfghjklmpqrstvwxyz]/.test(syllable)) out += syllable.startsWith('ch') ? 't' : syllable[0];
    geminate = false; out += syllable;
  }
  return out.trim();
}

export function renderCard() {
  if (state.sessionIdx < state.sessionItems.length && !document.getElementById('card-term')) resetStudyViewHTML();
  renderReviewPhase();
  const priorOutcome = studyHistory.get(state.sessionItems, state.sessionItems[state.sessionIdx]);
  if (priorOutcome?.grade) state.cardFlipped = true;
  if (reviewPhase === 'learn' && state.studyMode !== 'kanji_quiz') state.cardFlipped = true;
  renderCardContent();
  renderVocabularyKanjiBreakdown(state.sessionItems[state.sessionIdx], state.cardFlipped && state.studyMode !== 'kanji_quiz');
  const learning = reviewPhase === 'learn' && state.studyMode !== 'kanji_quiz' && state.sessionIdx < state.sessionItems.length;
  let topAction = document.getElementById('study-learn-action');
  const actionRow = document.getElementById('study-card-container');
  if (!topAction && actionRow) {
    topAction = document.createElement('button');
    topAction.id = 'study-learn-action';
    topAction.className = 'btn btn-primary study-learn-action';
    topAction.type = 'button';
    topAction.addEventListener('click', learnGotIt);
    document.getElementById('study-skip-row')?.append(topAction);
  }
  if (topAction) {
    const item = state.sessionItems[state.sessionIdx];
    topAction.hidden = !learning || !item;
    // Grammar learn runs browse card by card and test at the end of the
    // group, so the action advances instead of quizzing in place.
    topAction.textContent = item?.type === 'grammar' && !item.g119 ? 'Next' : (item?.learnNew && !item.learned ? 'Got it, quiz me' : 'Next word');
  }
  actionRow?.classList.toggle('has-learn-action', learning);
  document.getElementById('study-skip-row')?.classList.toggle('has-learn-action', learning);
  if (learning) {
    const controls = document.getElementById('grade-controls');
    if (controls) controls.style.display = 'none';
    const hint = document.getElementById('card-controls-hint');
    if (hint) { hint.innerHTML = ''; hint.style.display = 'none'; }
  }
  const testLayout = !learning && state.studyMode !== 'kanji_quiz' && state.sessionIdx < state.sessionItems.length;
  document.getElementById('view-study')?.classList.toggle('g119-layout', !!state.sessionItems[state.sessionIdx]?.g119);
  document.getElementById('view-study')?.classList.toggle('test-action-layout', testLayout);
  document.getElementById('view-study')?.classList.toggle('test-front-layout', testLayout && !state.cardFlipped);
  const gradeControls = document.getElementById('grade-controls');
  if (testLayout && gradeControls) {
    gradeControls.style.display = 'grid';
    gradeControls.classList.toggle('awaiting-reveal', !state.cardFlipped);
    gradeControls.setAttribute('aria-hidden', String(!state.cardFlipped));
    gradeControls.querySelectorAll('button').forEach(button => {
      const btnGrade = Number(button.getAttribute('data-grade'));
      const isChosen = !!priorOutcome?.grade && btnGrade === priorOutcome.grade;
      // Graded cards keep live buttons: the chosen grade stays highlighted and
      // tapping a different one changes the grade (see regradeCard).
      const item = state.sessionItems[state.sessionIdx];
      const fixedQuizGrade = item?.type === 'grammar_quiz' && item.userChoice != null ? (item.userChoice === item.correctIndex ? 'correct' : 'wrong') : null;
      button.disabled = !state.cardFlipped || (fixedQuizGrade === 'wrong' && btnGrade !== 1) || (fixedQuizGrade === 'correct' && btnGrade === 1);
      button.classList.toggle('is-chosen-grade', isChosen);
      button.classList.toggle('is-dimmed-grade', !!priorOutcome?.grade && !isChosen);
      button.title = priorOutcome?.grade
        ? (isChosen ? `You graded ${GRADE_NAMES[priorOutcome.grade]} - tap another grade to change it` : `Change grade to ${GRADE_NAMES[btnGrade]}`)
        : !state.cardFlipped ? 'Reveal the card first' : '';
    });
  } else if (gradeControls) {
    gradeControls.classList.remove('awaiting-reveal');
    gradeControls.removeAttribute('aria-hidden');
    gradeControls.querySelectorAll('button').forEach(button => {
      button.disabled = false;
      button.classList.remove('is-chosen-grade', 'is-dimmed-grade');
    });
  }
  const previous = document.getElementById('study-previous');
  const next = document.getElementById('study-next');
  const navigationEnabled = state.studyMode !== 'kanji_quiz';
  if (previous) { previous.hidden = !navigationEnabled; previous.disabled = state.sessionIdx <= 0; }
  if (next) { next.hidden = !navigationEnabled || learning; next.disabled = state.sessionIdx >= state.sessionItems.length - 1; }
  if (priorOutcome?.grade) {
    const controls = document.getElementById('grade-controls');
    if (controls && !testLayout) controls.style.display = 'none';
    const label = document.getElementById('review-phase-label');
    if (label) label.textContent = `TEST · Graded: ${GRADE_NAMES[priorOutcome.grade]} · tap another grade to change`;
  }
  const item = state.sessionItems[state.sessionIdx];
  if (!item || !state.cardFlipped || state.studyMode === 'kanji_quiz') return;
  const reading = item.g119 ? item.example_kana : (item.reading || (item.type === 'kanji' ? '' : item.kana));
  const romaji = kanaToRomaji(reading || '');
  const meaning = document.getElementById('card-meaning');
  if (!romaji || !meaning) return;
  const line = document.createElement('div');
  line.className = 'card-romaji';
  line.style.cssText = 'margin-top:0.65rem;font-size:1rem;font-weight:500;color:var(--text-muted);letter-spacing:0.03em;';
  line.textContent = romaji;
  meaning.appendChild(line);
}

// Romaji for the Grammar 119 pattern line (kanji use their ruby reading).
function g119PatternRomajiHtml(item) {
  const kana = String(item.pattern_kana || item.pattern_ruby || '').replace(/<ruby>[^<]*<rt>([^<]*)<\/rt><\/ruby>/g, '$1').replace(/<[^>]+>/g, '');
  const r = kana.split(/([①②③④⑤])/).map(p => /^[①②③④⑤]$/.test(p) ? p : kanaToRomaji(p)).join('').replace(/\s*\(/g, ' (');
  return r ? `<div class="card-romaji g119-pattern-romaji" style="font-size:.95rem;font-weight:500;color:var(--text-muted);letter-spacing:.03em;text-align:center">${r.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</div>` : '';
}

function renderCardContent() {
  if (state.sessionIdx >= state.sessionItems.length) {
    renderStudySummary();
    return;
  }

  // After a summary screen the flashcard DOM is gone - rebuild it before rendering
  if (!document.getElementById('card-term')) {
    resetStudyViewHTML();
  }

  const item = state.sessionItems[state.sessionIdx];
  const itemKey = formatItemKey(item);
  const isHard = (item.book === 'grammar' ? peekItemStatus(itemKey) : getItemStatus(itemKey)) === 'hard';
  const skipRow = document.getElementById('study-skip-row');
  if (skipRow) skipRow.style.display = 'flex';

  // Progress Bar & Live Counters
  const fill = document.getElementById('study-progress-fill');
  const count = document.getElementById('study-progress-count');
  const correctEl = document.getElementById('session-correct');
  const totalEl = document.getElementById('session-total');

  const curIdx = state.sessionIdx + 1;
  const totalCards = state.sessionItems.length;
  const pct = Math.min(100, Math.round(((state.sessionIdx) / totalCards) * 100));

  if (fill) fill.style.width = `${pct}%`;
  if (count) count.textContent = `${Math.min(curIdx, totalCards)} / ${totalCards}`;
  if (correctEl) correctEl.textContent = state.sessionRight || 0;
  if (totalEl) totalEl.textContent = state.sessionTotalAnswered || 0;

  const audioBtn = document.getElementById('card-audio-btn');
  if (audioBtn) audioBtn.style.display = ['kanji_word', 'kanji', 'kanji_exercise'].includes(item.type) ? 'none' : '';

  const flameBtn = document.getElementById('card-hard-flame');
  if (flameBtn) {
    flameBtn.className = `btn-hard-flame${isHard ? ' is-hard' : ''}`;
  }

  const lessonTag = document.getElementById('card-lesson-tag');
  const termEl = document.getElementById('card-term');
  const meaningEl = document.getElementById('card-meaning');
  const exBox = document.getElementById('card-example-box');
  const exJa = document.getElementById('card-ex-ja');
  const exEn = document.getElementById('card-ex-en');

  // ==========================================
  // CASE 0: KANJI QUICK QUIZ (MCQ fast drill)
  // Renderer lives in kanji.js; dispatched via window to avoid an import cycle
  // ==========================================
  if (state.studyMode === 'kanji_quiz') {
    if (typeof window !== 'undefined' && typeof window.renderKanjiQuizCard === 'function') {
      window.renderKanjiQuizCard(item);
    }
    return;
  }

  // Grammar patterns use their own fields, never the vocabulary fallback.
  if (item.type === 'grammar' || item.type === 'grammar_quiz') {
    if (lessonTag) lessonTag.textContent = item.sectionLabel || item.section_title || 'Grammar';
    if (audioBtn) audioBtn.style.display = item.g119 ? '' : 'none';
    if (exBox) exBox.style.display = 'none';
    const quiz = item.type === 'grammar_quiz';
    const enFront = !quiz && item.g119 && item.enFirst && !state.cardFlipped;
    termEl.innerHTML = enFront
      ? `<div style="font-size:1.45rem;line-height:1.5;text-align:center;font-family:var(--font-main,inherit)">${item.meaning_en || ''}</div><div style="margin-top:.5rem;text-align:center"><span class="badge badge-cyan" style="font-size:.78rem">English → pattern</span></div>`
      : `<div style="font-size:1.2rem;line-height:1.7;text-align:left">${quiz ? item.prompt : (item.g119 && !state.cardFlipped ? (item.pattern || item.pattern_ruby || '') : (item.pattern_ruby || item.pattern || ''))}</div>${(!quiz && item.g119 && state.cardFlipped) ? g119PatternRomajiHtml(item) : ''}`;
    meaningEl.style.color = 'var(--text)';
    if (!state.cardFlipped) {
      meaningEl.innerHTML = enFront
        ? '<span style="font-size:.9rem;color:var(--text-muted)">Recall the pattern, then tap to reveal</span>'
        : quiz && item.options
        ? `<div style="display:grid;gap:.5rem;font-size:1rem;text-align:left">${item.options.map((o,i) => `<button class="btn btn-secondary" style="text-align:left;white-space:normal" onclick="event.stopPropagation(); chooseGrammarOption(${i+1})">${i+1}. ${o}</button>`).join('')}</div>`
        : '<span style="font-size:.9rem;color:var(--text-muted)">Recall, then tap to reveal</span>';
    } else {
      const feedback = quiz && item.userChoice != null ? `<p style="color:${item.userChoice === item.correctIndex ? 'var(--green)' : 'var(--red)'}">${item.userChoice === item.correctIndex ? 'Correct' : 'Incorrect'} · You chose ${item.userChoice}</p>` : '';
      // Learn cards carry one textbook example (ruby HTML) + its English
      // translation under the meaning; test reveals keep meaning only.
      const exampleHtml = !quiz && (isLearnStage(item) || item.g119) && item.example_ja
        ? `<div style="margin-top:.65rem;padding-top:.55rem;border-top:1px solid var(--border);text-align:left"><div class="font-ja" style="font-size:.95rem;line-height:1.7">${item.example_ja}</div><div style="color:var(--text-muted);font-size:.82rem;margin-top:.25rem">${item.example_en || ''}</div></div>`
        : '';
      // Revealed quiz backs carry the completed sentence + its book English
      // translation when the question data has one; nothing is invented.
      const sentenceHtml = quiz && item.full_sentence_en
        ? `<div style="margin-top:.65rem;padding-top:.55rem;border-top:1px solid var(--border);text-align:left">${item.full_sentence ? `<div class="font-ja" style="font-size:.95rem;line-height:1.7">${item.full_sentence}</div>` : ''}<div style="color:var(--text-muted);font-size:.82rem;margin-top:.25rem">${item.full_sentence_en}</div></div>`
        : '';
      meaningEl.innerHTML = `<div style="font-size:1rem;line-height:1.6;text-align:left">${feedback}${quiz ? `<strong>Answer:</strong> ${item.answerText}<p>${item.explanation_en || item.explanation_ja || ''}</p>${sentenceHtml}` : `<strong>${item.meaning_en || ''}</strong><p>${item.meaning_ja_ruby || item.meaning_ja || ''}</p>${exampleHtml}`}</div>`;
    }
    document.getElementById('card-controls-hint').style.display = 'none';
    document.getElementById('grade-controls').style.display = state.cardFlipped ? 'grid' : 'none';
    return;
  }

  // ==========================================
  // CASE A: READING COMPREHENSION QUESTION
  // ==========================================
  if (item.type === 'reading_question') {
    if (lessonTag) lessonTag.textContent = `読解 · ${item.lessonTitle || 'Passage Question'}`;

    if (!state.cardFlipped) {
      termEl.innerHTML = `<div style="font-size: 1.15rem; text-align: left; line-height: 1.6;">${item.question_ja || ''}</div>`;
      meaningEl.innerHTML = `
        <div style="font-size: 0.95rem; text-align: left; margin-top: 1rem; display: flex; flex-direction: column; gap: 0.4rem;">
          ${(item.options || []).map((opt, i) => `<div style="color: var(--text-muted);"><strong style="color: var(--accent);">${i + 1}.</strong> ${opt}</div>`).join('')}
        </div>
      `;
      if (exBox) exBox.style.display = 'none';
      document.getElementById('grade-controls').style.display = 'none';
      document.getElementById('card-controls-hint').style.display = 'none';
    } else {
      termEl.innerHTML = `
        <div style="font-size: 1.15rem; text-align: left; line-height: 1.6;">
          ${item.question_ja || ''}
          <div style="color: var(--green); font-size: 1.05rem; margin-top: 0.5rem; font-weight: 700;">
            <i class="fa-solid fa-circle-check"></i> Correct: Option ${item.correctAnswer} (${(item.options || [])[item.correctAnswer - 1] || ''})
          </div>
        </div>
      `;
      meaningEl.innerHTML = '';
      if (exBox && exJa && exEn) {
        exBox.style.display = 'block';
        exJa.textContent = item.explanation_ja || '';
        exEn.textContent = item.explanation_en || '';
      }
      document.getElementById('card-controls-hint').style.display = 'none';
      document.getElementById('grade-controls').style.display = 'grid';
    }
    return;
  }

  // ==========================================
  // CASE C: KANJI TARGET CHARACTER
  // ==========================================
  if (item.type === 'kanji') {
    if (lessonTag) lessonTag.textContent = `L${item.lesson_number} · ${item.lesson_title_ja || 'Kanji'}`;

    if (!state.cardFlipped) {
      if (item.kanaFirst) {
        // Part B: the kanji's kana readings on top; the reveal is the same card.
        const onStr = (item.onyomi || []).join('、 ');
        const kunStr = (item.kunyomi || []).join('、 ');
        termEl.innerHTML = `
          <div style="font-family: var(--font-jp);">
            <div style="font-size: 2.4rem; font-weight: 700; color: #38bdf8;">${kunStr || onStr || '—'}</div>
            ${kunStr && onStr ? `<div style="font-size: 1.6rem; color: #f472b6; margin-top: 0.4rem;">${onStr}</div>` : ''}
          </div>
        `;
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 1rem;">Tap card to reveal kanji &amp; vocabulary</span>`;
      } else if (state.studyDirection === 'ja-en') {
        termEl.innerHTML = `<span style="font-size: 4rem; font-family: var(--font-jp); font-weight: 800; color: #fff;">${item.kanji}</span>`;
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 1rem;">Tap card to reveal readings &amp; vocabulary</span>`;
      } else {
        const onStr = (item.onyomi || []).join('、 ');
        const kunStr = (item.kunyomi || []).join('、 ');
        termEl.innerHTML = `
          <div style="font-size: 1.1rem; line-height: 1.6;">
            ${(item.words || []).map(w => w.meaning_en).filter(Boolean).slice(0, 3).join(', ') || 'Recall Kanji'}
            <div style="font-size: 0.9rem; color: #f472b6; margin-top: 0.35rem;">音: ${onStr || '—'} · 訓: ${kunStr || '—'}</div>
          </div>
        `;
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 1rem;">Tap card to reveal Kanji</span>`;
      }
      if (exBox) exBox.style.display = 'none';
      document.getElementById('card-controls-hint').style.display = 'none';
      document.getElementById('grade-controls').style.display = 'none';
    } else {
      const onStr = (item.onyomi || []).join('、 ');
      const kunStr = (item.kunyomi || []).join('、 ');
      const wordsHtml = (item.words || []).map(w => `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.35rem 0; border-bottom: 1px solid rgba(255,255,255,0.06);">
          <span style="font-family: var(--font-jp); font-weight: 600;">${w.ruby_html || w.term_ja}</span>
          <span style="color: var(--text-muted); font-size: 0.85rem;">${w.meaning_en || ''}</span>
        </div>
      `).join('');

      termEl.innerHTML = `
        <div>
          <span style="font-size: 3.8rem; font-family: var(--font-jp); font-weight: 800; color: #fff;">${item.kanji}</span>
          <div style="font-size: 0.95rem; margin-top: 0.5rem; display: flex; justify-content: center; gap: 1rem;">
            <span style="color: #f472b6; font-weight: 600;">音: ${onStr || '—'}</span>
            <span style="color: var(--text-muted); font-weight: 600;">訓: ${kunStr || '—'}</span>
          </div>
        </div>
      `;
      meaningEl.innerHTML = wordsHtml ? `<div style="text-align: left; margin-top: 0.75rem; max-width: 380px; margin-left: auto; margin-right: auto;">${wordsHtml}</div>` : '';
      if (exBox) exBox.style.display = 'none';
      document.getElementById('card-controls-hint').style.display = 'none';
      document.getElementById('grade-controls').style.display = 'grid';
    }
    return;
  }

  // ==========================================
  // CASE D: KANJI PRACTICE EXERCISE
  // ==========================================
  if (item.type === 'kanji_exercise') {
    if (lessonTag) lessonTag.textContent = `Exercise · ${item.exercise_title || 'Drill'}`;

    const qText = item.question_ja || item.sentence || item.target_word || '';
    if (!state.cardFlipped) {
      termEl.innerHTML = `<div style="font-size: 1.2rem; font-family: var(--font-jp); text-align: left; line-height: 1.6;">${qText}</div>`;
      if (item.options && item.options.length > 0) {
        meaningEl.innerHTML = `
          <div style="font-size: 0.95rem; text-align: left; margin-top: 1rem; display: flex; flex-direction: column; gap: 0.4rem;">
            ${item.options.map((opt, i) => `<div style="color: var(--text-muted);"><strong style="color: #ec4899;">${i + 1}.</strong> ${opt}</div>`).join('')}
          </div>
        `;
      } else {
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 1rem;">Tap card to reveal correct reading &amp; answer</span>`;
      }
      if (exBox) exBox.style.display = 'none';
      document.getElementById('card-controls-hint').style.display = 'none';
      document.getElementById('grade-controls').style.display = 'none';
    } else {
      const ans = item.answer || item.reading || (item.answers ? item.answers.join(', ') : '');
      termEl.innerHTML = `
        <div style="font-size: 1.2rem; font-family: var(--font-jp); text-align: left; line-height: 1.6;">
          ${qText}
          <div style="color: var(--green); font-size: 1.1rem; margin-top: 0.75rem; font-weight: 700;">
            <i class="fa-solid fa-circle-check"></i> 正解: ${ans}
          </div>
        </div>
      `;
      meaningEl.innerHTML = '';
      if (item.explanation && exBox && exJa && exEn) {
        exBox.style.display = 'block';
        exJa.textContent = item.explanation;
        exEn.textContent = '';
      } else if (exBox) {
        exBox.style.display = 'none';
      }
      document.getElementById('card-controls-hint').style.display = 'none';
      document.getElementById('grade-controls').style.display = 'grid';
    }
    return;
  }

  // ==========================================
  // CASE E: KANJI TARGET COMPOUND WORD (JLPT MONDAI 1 & 2 DRILL)
  // ==========================================
  if (item.type === 'kanji_word') {
    const dir = item.direction || state.kanjiStudyDirection || 'ja-kana';
    if (lessonTag) lessonTag.textContent = state.cardFlipped
      ? `L${item.lesson_number} · ${item.baseKanji || 'Kanji'}` : 'Kanji practice';

    if (!state.cardFlipped) {
      if (dir === 'ja-kana') {
        // JLPT Mondai 1: Given Kanji, recall Kana reading
        termEl.innerHTML = `
          <div>
            <div class="n3-kanji-front-word" style="font-size: clamp(4.2rem, 11vw, 6.2rem); font-family: var(--font-jp); font-weight: 800; color: #fff; letter-spacing: 0.05em; line-height: 1.08;">
              ${item.word}
            </div>
            <div style="margin-top: 0.75rem; display: flex; justify-content: center; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
              <span class="badge" style="background: rgba(236,72,153,0.18); border: 1px solid #ec4899; color: #f472b6; font-size: 0.78rem; font-weight: 700;">
                <i class="fa-solid fa-shapes"></i> 親漢字: ${item.baseKanji || '—'}
              </span>
              <span class="badge badge-purple" style="font-size: 0.78rem;">漢字読み (Kanji → Kana)</span>
            </div>
          </div>
        `;
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 0.95rem;">Tap to reveal</span>`;
      } else if (dir === 'kana-meaning') {
        // Part B: kana on top (what you would hear); recall the English meaning.
        // The reveal below carries the same word details as part A.
        termEl.innerHTML = `
          <div>
            <div style="font-size: 3rem; font-family: var(--font-jp); font-weight: 800; color: #38bdf8; letter-spacing: 0.05em;">
              ${item.reading}
            </div>
            <div style="margin-top: 0.75rem;">
              <span class="badge badge-cyan" style="font-size: 0.78rem;">かな → English</span>
            </div>
          </div>
        `;
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 0.95rem;">Tap to reveal</span>`;
      } else if (dir === 'kana-ja') {
        // JLPT Mondai 2: Given Kana, recall Kanji spelling
        termEl.innerHTML = `
          <div>
            <div style="font-size: 3rem; font-family: var(--font-jp); font-weight: 800; color: #38bdf8; letter-spacing: 0.05em;">
              ${item.reading}
            </div>
            <div style="color: var(--text-muted); font-size: 1.05rem; margin-top: 0.5rem;">
              ${item.hideMeaningFront ? '' : (item.meaning_en || '')}
            </div>
            <div style="margin-top: 0.75rem;">
              <span class="badge badge-cyan" style="font-size: 0.78rem;">表記 (Kana → Kanji)</span>
            </div>
          </div>
        `;
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 0.95rem;">Tap to reveal</span>`;
      } else {
        // Meaning mode: Given Kanji, recall English
        termEl.innerHTML = `
          <div>
            <div style="font-size: 3.4rem; font-family: var(--font-jp); font-weight: 800; color: #fff;">
              ${item.word}
            </div>
            <div style="color: #f472b6; font-size: 1.15rem; font-family: var(--font-jp); margin-top: 0.4rem;">
              （${item.reading}）
            </div>
          </div>
        `;
        meaningEl.innerHTML = `<span style="color: var(--text-dim); font-size: 0.95rem;">Tap to reveal</span>`;
      }

      if (exBox) exBox.style.display = 'none';
      document.getElementById('card-controls-hint').style.display = 'none';
      document.getElementById('grade-controls').style.display = 'none';
    } else {
      // Detailed Back / Revealed view (Full breakdown)
      const onStr = (item.onyomi || []).join('、 ');
      const kunStr = (item.kunyomi || []).join('、 ');
      termEl.innerHTML = `
        <div>
          <div style="font-size: 3.6rem; font-family: var(--font-jp); font-weight: 800; color: #fff; line-height: 1.1;">
            ${item.ruby_html || item.word}
          </div>
          ${/<rt[\s>]/.test(item.ruby_html || '') ? '' : `<div style="font-size: 1.6rem; color: #ec4899; font-weight: 700; margin-top: 0.35rem; font-family: var(--font-jp);">
            ${item.reading}
          </div>`}
        </div>
      `;
      meaningEl.innerHTML = `
        <div style="margin-top: 0.75rem; text-align: center;">
          <div style="font-size: 1.15rem; color: #fff; font-weight: 600;">
            ${item.meaning_en || ''} ${item.meaning_zh ? `<span style="color: var(--text-dim); font-size: 0.88rem;">(${item.meaning_zh})</span>` : ''}
          </div>
          <div style="margin-top: 0.85rem; padding: 0.65rem 0.85rem; background: rgba(255,255,255,0.04); border: 1px solid var(--border); border-radius: var(--radius-sm); display: inline-flex; gap: 1rem; align-items: center; font-size: 0.82rem; text-align: left; flex-wrap: wrap; justify-content: center;">
            <div><strong style="color: #fff;">親漢字:</strong> <span style="font-size: 1.15rem; color: #f472b6; font-weight: 800; font-family: var(--font-jp);">${item.baseKanji || '—'}</span></div>
            <div><strong style="color: #ec4899;">音:</strong> ${onStr || '—'}</div>
            <div><strong style="color: var(--text-muted);">訓:</strong> ${kunStr || '—'}</div>
          </div>
        </div>
      `;

      if (exBox) exBox.style.display = 'none';
      document.getElementById('card-controls-hint').style.display = 'none';
      document.getElementById('grade-controls').style.display = 'grid';
    }
    return;
  }

  // ==========================================
  // CASE B: VOCABULARY TERM
  // ==========================================
  const meta = state.chapterMetadata[item.chapter] || {};
  if (lessonTag) lessonTag.textContent = vocabularyLessonLabel(meta.topic_ja, item.section_title_ja, item.chapter);

  // New word, teach stage: meaning first, then "Got it, quiz me"
  if (isLearnStage(item)) {
    // Part B (kana-first) teaches from the kana reading, matching its track.
    termEl.innerHTML = item.kanaFirst
      ? `<span style="font-family: var(--font-jp);">${item.reading || item.term_ja}</span>`
      : (item.ruby_html || item.term_ja);
    meaningEl.innerHTML = `<span class="learn-badge">${item.learnNew && !item.learned ? 'NEW WORD' : 'LEARN'}</span><div>${item.meaning_en || ''}</div>`;
    meaningEl.style.color = 'var(--text)';
    if (item.example_ja && exBox && exJa && exEn) {
      exBox.style.display = 'block';
      exJa.textContent = item.example_ja;
      exEn.textContent = item.example_en || '';
    } else if (exBox) {
      exBox.style.display = 'none';
    }
    const hint = document.getElementById('card-controls-hint');
    hint.innerHTML = `<button class="btn btn-primary learn-gotit" onclick="event.stopPropagation(); learnGotIt()"><i class="fa-solid fa-check"></i> ${item.learnNew && !item.learned ? 'Got it, quiz me' : 'Next word'}</button>`;
    hint.style.display = 'block';
    document.getElementById('grade-controls').style.display = 'none';
    return;
  }

  if (!state.cardFlipped) {
    if (item.kanaFirst) {
      // Part B: kana on top (what you would hear); the reveal below is the same.
      termEl.innerHTML = `<span style="font-family: var(--font-jp); font-size: 2.6rem; font-weight: 700;">${item.reading || item.term_ja || ''}</span>`;
      meaningEl.textContent = 'Tap card to reveal meaning';
      meaningEl.style.color = 'var(--text-dim)';
      if (exBox) exBox.style.display = 'none';
    } else if (state.studyDirection === 'ja-en') {
      // Recall uses the same ruby markup as Reveal, with the reading hidden in
      // test-front-layout so the base characters stay at the same y-position.
      termEl.innerHTML = item.ruby_html || item.term_ja || item.reading || '';
      meaningEl.textContent = 'Tap card to reveal meaning';
      meaningEl.style.color = 'var(--text-dim)';
      if (exBox) exBox.style.display = 'none';
    } else {
      termEl.innerHTML = `<span style="font-size: 1.8rem;">${item.meaning_en}</span>`;
      meaningEl.textContent = 'Tap card to reveal Japanese';
      meaningEl.style.color = 'var(--text-dim)';
      if (exBox) exBox.style.display = 'none';
    }
    document.getElementById('card-controls-hint').style.display = 'none';
    document.getElementById('grade-controls').style.display = 'none';
  } else {
    if (state.studyDirection === 'ja-en') {
      termEl.innerHTML = item.ruby_html || item.term_ja;
      meaningEl.textContent = item.meaning_en;
      meaningEl.style.color = 'var(--text)';
    } else {
      termEl.innerHTML = item.ruby_html || item.term_ja;
      meaningEl.textContent = `${item.meaning_en} ${item.meaning_zh ? `(${item.meaning_zh})` : ''}`;
      meaningEl.style.color = 'var(--text)';
    }

    if (item.example_ja && exBox && exJa && exEn) {
      exBox.style.display = 'block';
      exJa.textContent = item.example_ja;
      exEn.textContent = item.example_en || '';
    } else if (exBox) {
      exBox.style.display = 'none';
    }

    document.getElementById('card-controls-hint').style.display = 'none';
    document.getElementById('grade-controls').style.display = 'grid';
  }
}

export function chooseGrammarOption(choice) {
  const item = state.sessionItems[state.sessionIdx];
  if (item?.type !== 'grammar_quiz' || state.cardFlipped) return;
  item.userChoice = choice;
  state.cardFlipped = true;
  renderCard();
  revealGrammarAnswer();
}
function revealGrammarAnswer() {
  const item = state.sessionItems[state.sessionIdx];
  if (item?.type === 'grammar_quiz' && state.cardFlipped) {
    const body = document.querySelector('#flashcard .flashcard-body');
    const answer = document.getElementById('card-meaning');
    if (body && answer) body.scrollTop += answer.getBoundingClientRect().top - body.getBoundingClientRect().top;
  }
}
if (typeof window !== 'undefined') window.chooseGrammarOption = chooseGrammarOption;

export function flipCard() {
  if (state.studyMode === 'kanji_quiz' || reviewPhase === 'learn') return;
  state.cardFlipped = !state.cardFlipped;
  renderCard();
  revealGrammarAnswer();
}

export function gradeCard(grade) {
  if (!canGradeReview(reviewPhase, state.cardFlipped)) return;
  if (state.sessionIdx >= state.sessionItems.length) return;

  const item = state.sessionItems[state.sessionIdx];
  if (item.type === 'grammar_quiz' && item.userChoice != null) grade = item.userChoice === item.correctIndex ? Math.max(2, grade) : 1;
  const prior = studyHistory.get(state.sessionItems, item);
  if (prior?.grade) {
    // Card was already graded: treat the tap as changing that grade, not a new review.
    regradeCard(item, prior, grade);
    return;
  }
  const itemKey = formatItemKey(item);
  // Snapshot the SRS record before grading so a later grade change can restore it
  // exactly (the new grade then replaces the old one instead of double-counting).
  const prevStats = state.stats && state.stats[itemKey]
    ? JSON.parse(JSON.stringify(state.stats[itemKey]))
    : null;
  updateItemStats(itemKey, grade);
  const entry = { grade, prevStats, requeueNode: null };

  state.sessionTotalAnswered = (state.sessionTotalAnswered || 0) + 1;

  if (grade >= 2) {
    state.sessionRight = (state.sessionRight || 0) + 1;
  }

  // Anki / Elementary app model: Re-queue failed cards (grade 1 Again) +3 positions down the deck
  const isAgain = grade === 1;
  if (isAgain) {
    const insertAt = Math.min(state.sessionIdx + 3, state.sessionItems.length);
    const copy = { ...item, userChoice: undefined, _requeued: true };
    state.sessionItems.splice(insertAt, 0, copy);
    entry.requeueNode = copy;
  }
  studyHistory.set(state.sessionItems, item, entry);

  state.sessionIdx++;
  state.cardFlipped = false;
  renderCard();
}

const GRADE_NAMES = ['', 'Again', 'Hard', 'Good', 'Easy'];

// Change the grade given to a card earlier in this session (go back, tap a
// different grade). The first grade's effect is rolled back from its snapshot,
// then the new grade is applied once - stats, counters and re-queues end up
// exactly as if the new grade had been the only one.
function regradeCard(item, entry, newGrade) {
  if (entry.grade === newGrade) { renderCard(); return; }
  const itemKey = formatItemKey(item);

  // 1. Restore the SRS record to its pre-grade state.
  if (entry.prevStats) {
    state.stats[itemKey] = JSON.parse(JSON.stringify(entry.prevStats));
  } else if (state.stats) {
    delete state.stats[itemKey];
  }

  // 2. Roll back the session counters the old grade added.
  state.sessionTotalAnswered = Math.max(0, (state.sessionTotalAnswered || 0) - 1);
  if (entry.grade >= 2) state.sessionRight = Math.max(0, (state.sessionRight || 0) - 1);
  try {
    if (localStorage.getItem('n3_gist_review_active') === '1') {
      const n = Math.max(0, (Number(localStorage.getItem('n3_day_session_review_count')) || 0) - 1);
      localStorage.setItem('n3_day_session_review_count', String(n));
    }
  } catch { /* optional session summary cache */ }

  // 3. Drop the Again re-queue copy the old grade created while it is still pending.
  if (entry.requeueNode) {
    const qi = state.sessionItems.indexOf(entry.requeueNode);
    if (qi > state.sessionIdx && !studyHistory.get(state.sessionItems, entry.requeueNode)?.grade) {
      state.sessionItems.splice(qi, 1);
    }
    entry.requeueNode = null;
  }

  // 4. Apply the new grade once, on the restored record.
  updateItemStats(itemKey, newGrade);
  state.sessionTotalAnswered = (state.sessionTotalAnswered || 0) + 1;
  if (newGrade >= 2) state.sessionRight = (state.sessionRight || 0) + 1;
  entry.grade = newGrade;
  if (newGrade === 1) {
    const insertAt = Math.min(state.sessionIdx + 3, state.sessionItems.length);
    const copy = { ...item, userChoice: undefined, _requeued: true };
    state.sessionItems.splice(insertAt, 0, copy);
    entry.requeueNode = copy;
  }

  // Stay on the card so the changed grade is visible; renderCard re-marks it.
  renderCard();
}

export function toggleCurrentCardHard() {
  if (state.sessionIdx >= state.sessionItems.length) return;
  const item = state.sessionItems[state.sessionIdx];
  const itemKey = formatItemKey(item);
  const newHard = toggleItemHard(itemKey);
  const flameBtn = document.getElementById('card-hard-flame');
  if (flameBtn) {
    flameBtn.className = `btn-hard-flame${newHard ? ' is-hard' : ''}`;
  }
}

export function playCurrentCardAudio() {
  if (state.sessionIdx >= state.sessionItems.length) return;
  const item = state.sessionItems[state.sessionIdx];
  const text = item.g119 ? `${item.pattern_speech || String(item.pattern_plain || item.pattern || '').replace(/[～~()（）]/g, '')}。${item.example_plain || ''}` : (item.reading || item.term_ja || item.word || item.question_ja);
  if ('speechSynthesis' in window && text) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP';
    u.rate = 0.9;
    window.speechSynthesis.speak(u);
  }
}

function celebrateStudyCompletion(onDone) {
  // Follow-up work (the end-of-session Gist sync) merges and re-serializes
  // thousands of progress records on the main thread - enough to freeze this
  // animation mid-burst. Callers pass it as onDone so it runs after the fall.
  const done = typeof onDone === 'function' ? onDone : () => {};
  if (state._completionConfettiActive) {
    // A burst is already falling - run the follow-up work when it finishes.
    state._completionConfettiQueue.push(done);
    return;
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { done(); return; }
  state._completionConfettiActive = true;
  state._completionConfettiQueue = [done];
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9999;';
  document.body.appendChild(canvas);
  const finish = () => {
    canvas.remove();
    state._completionConfettiActive = false;
    const queue = state._completionConfettiQueue || [];
    state._completionConfettiQueue = null;
    for (const cb of queue) { try { cb(); } catch (_) {} }
  };
  const ctx = canvas.getContext('2d');
  if (!ctx) { finish(); return; }
  const width = window.innerWidth;
  const height = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const colors = ['#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#60a5fa'];
  const pieces = Array.from({ length: 110 }, () => ({
    x: Math.random() * width,
    y: -Math.random() * height * 0.45,
    vx: (Math.random() - 0.5) * 144,
    vy: 120 + Math.random() * 210,
    size: 4 + Math.random() * 6,
    spin: Math.random() * 6,
    color: colors[Math.floor(Math.random() * colors.length)]
  }));
  let previous = performance.now();
  function frame(now) {
    // Clamp the step: after a busy main-thread moment the pieces keep their
    // pace instead of jumping, so a stall reads as a brief pause, not a lurch.
    const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let remaining = 0;
    for (const p of pieces) {
      p.x += p.vx * dt;
      p.y += p.vy * dt + 63 * dt * dt;
      p.vy += 126 * dt;
      p.spin += 4.8 * dt;
      if (p.y - p.size > height) continue;
      remaining++;
      // setTransform per piece avoids the save/translate/rotate/restore stack.
      const c = Math.cos(p.spin);
      const s = Math.sin(p.spin);
      ctx.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, p.x * dpr, p.y * dpr);
      ctx.globalAlpha = Math.max(0, Math.min(1, (height + p.size - p.y) / 100));
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    // Clean up only after the last particle has fallen below the viewport.
    if (remaining) requestAnimationFrame(frame);
    else finish();
  }
  requestAnimationFrame(frame);
}

// Phone-local log of this round's per-word grades (Settings > Last review rounds).
const loggedRoundQueues = new WeakSet();
function logReviewRound(thresholdResult, answered, pct) {
  try {
    if (!thresholdResult || !answered || loggedRoundQueues.has(state.sessionItems)) return;
    loggedRoundQueues.add(state.sessionItems);
    const label = item => {
      if (item.g119) return `${item.pattern_plain || item.pattern}${item.enFirst ? ' [B]' : ' [A]'}`;
      const w = item.term_ja || item.word || item.kanji || item.reading || '';
      const r = item.reading && item.reading !== w ? ` (${item.reading})` : '';
      const kana = item.kanaFirst ? ' [B]' : ' [A]';
      return `${w}${r}${kana}`.trim();
    };
    const originals = (state.dueReviewOriginalItems || state.dueReviewActiveItems || []).map(item => ({ key: formatItemKey(item), label: label(item), chapter: item.chapter }));
    const occurrences = (state.sessionItems || []).map(item => ({ key: formatItemKey(item), grade: studyHistory.get(state.sessionItems, item)?.grade }));
    const chapters = [...new Set(originals.map(o => o.chapter).filter(Boolean))];
    const now = Date.now();
    addRound(buildRound({
      id: 'r' + now.toString(36) + Math.random().toString(36).slice(2, 5),
      ts: now,
      originals,
      occurrences,
      hardKeys: state.dueReviewHardKeys,
      savedKeys: new Set((state.dueReviewRetryItems || []).map(item => formatItemKey(item))),
      belowThreshold: thresholdResult.belowThreshold,
      threshold: thresholdResult.threshold,
      accuracyPercent: pct,
      answered,
      againClicks: occurrences.filter(o => o.grade === 1).length,
      lesson: state.savedRetryLessonId || (chapters.length <= 3 ? chapters.join(',') : chapters.length + ' lessons'),
      part: state.savedRetryPart || ''
    }));
  } catch (e) { console.warn('[round-log] failed:', e); }
}

function renderStudySummary() {
  const container = document.getElementById('study-card-container');
  if (!container) { endGistReviewSession(); return; }

  const answered = state.sessionTotalAnswered || 0;
  const reviewMetrics = summarizeStudyReviewCounts(answered, state.sessionRight || 0);
  const correct = reviewMetrics.correctReviews;
  const pct = reviewMetrics.accuracyPercent;
  const thresholdResult = applyReviewAgainThreshold(answered ? pct : null);
  logReviewRound(thresholdResult, answered, pct);
  const initialTotal = state.sessionTotalInitial || state.sessionTotal || state.sessionItems.length;
  const savedLesson = state.savedRetryLessonId;
  const retryItemsForStorage = (state.dueReviewRetryItems || []).map(item => ({ ...item, key: formatItemKey(item) }));
  if (thresholdResult && savedLesson) {
    const savedPart = state.savedRetryPart;
    if (savedPart === 'A' || savedPart === 'B') {
      // Part-filtered retry settles only the served keys; the other part's
      // saved words stay in the lesson. An empty remainder deletes it.
      const servedKeys = new Set((state.dueReviewOriginalItems || []).map(item => formatItemKey(item)));
      const kept = (loadSavedReviewAgainByLesson()[savedLesson]?.items || [])
        .filter(item => !servedKeys.has(item?.key || ''));
      if (thresholdResult.belowThreshold) saveReviewAgainForLesson(savedLesson, [...kept, ...retryItemsForStorage]);
      else saveReviewAgainForLesson(savedLesson, kept);
    } else if (thresholdResult.belowThreshold) saveReviewAgainForLesson(savedLesson, retryItemsForStorage);
    else clearReviewAgainForLesson(savedLesson);
  } else if (thresholdResult && state.savedRetryAll && state.dueReviewPillar === 'vocab') {
    // Combined saved queue: every served lesson settles. Passed words leave
    // the store; on a below-threshold round the still-failing words stay
    // saved under their own lesson. An empty remainder deletes the lesson.
    const servedKeys = new Set((state.dueReviewOriginalItems || []).map(item => formatItemKey(item)));
    const retryByLesson = new Map();
    for (const item of retryItemsForStorage) {
      const ch = String(item.chapter || '');
      if (!ch) continue;
      if (!retryByLesson.has(ch)) retryByLesson.set(ch, []);
      retryByLesson.get(ch).push(item);
    }
    const savedAll = loadSavedReviewAgainByLesson();
    for (const chapter of Object.keys(savedAll)) {
      const remaining = (savedAll[chapter]?.items || []).filter(item => !servedKeys.has(item?.key || ''));
      saveReviewAgainForLesson(chapter, [...remaining, ...(retryByLesson.get(chapter) || [])]);
    }
  } else if (thresholdResult?.belowThreshold && state.dueReviewPillar === 'vocab') {
    const byLesson = new Map();
    for (const item of retryItemsForStorage) {
      const chapter = String(item.chapter || '');
      if (!chapter) continue;
      if (!byLesson.has(chapter)) byLesson.set(chapter, []);
      byLesson.get(chapter).push(item);
    }
    for (const [chapter, items] of byLesson) saveReviewAgainForLesson(chapter, items);
  }
  const hasKanjiOrVocab = state.drillOrigin === 'kanji' || state.sessionItems.some(item =>
    item.type === 'kanji' || item.type === 'kanji_word' || item.type === 'vocab' || item.book === 'vocab' || item.g119
  );
  // The header score chip lags the final grade - refresh it on the end screen.
  const chipCorrect = document.getElementById('session-correct');
  const chipTotal = document.getElementById('session-total');
  if (chipCorrect) chipCorrect.textContent = correct;
  if (chipTotal) chipTotal.textContent = answered;

  const skipRow = document.getElementById('study-skip-row');
  if (skipRow) skipRow.style.display = 'none';
  const again = state.isDueReviewMode ? 'repeatDueReview()' : state.drillOrigin === 'grammar' ? `startGrammarAgain()` : state.studyMode === 'kanji_quiz'
    ? 'startKanjiQuickQuiz()'
    : state.learnUnit
      ? `startLearnNew('${state.learnUnit}')`
      : (state.drillOrigin === 'reading'
        ? 'restartReadingWordDrill()'
        : (state.drillOrigin === 'kanji'
          ? 'drillKanjiSelected()'
          : `startStudy('${state.studyMode}', ${state.studyIsDrillHard}, '${state.drillOrigin}')`));
  const hasNextHomeBatch = state.homeRunBatchRun === true && state.drillOrigin === 'home' && !state.isDueReviewMode && Array.isArray(state.homeRunQueue) && state.homeRunQueue.length > 0;
  const hasNextKanjiBatch = state.kanjiRunBatchRun === true && state.drillOrigin === 'kanji' && !state.isDueReviewMode && Array.isArray(state.kanjiRunQueue) && state.kanjiRunQueue.length > 0;
  const hasNextGrammarBatch = state.drillOrigin === 'grammar' && !state.isDueReviewMode && state.grammarRunQueue?.length > 0;
  const dueGrammarRemaining = state.drillOrigin === 'grammar' && state.isDueReviewMode ? getDueItemsCount('grammar',state.selectedDueGrammarSections) : 0;
  // After a grammar Learn group is fully browsed, offer the graded test over
  // the same patterns (front-first cards + the four grade buttons).
  const grammarLearnTestCount = !state.grammarRouteRun && state.drillOrigin === 'grammar' && state.grammarLastRun === 'learn'
    ? state.sessionItems.filter(item => item.type === 'grammar').length : 0;
  const grammarTestButton = grammarLearnTestCount
    ? `<button class="btn btn-primary" onclick="startGrammarPatternTest()"><i class="fa-solid fa-clipboard-check"></i> Test these ${grammarLearnTestCount} patterns</button>`
    : '';
  const nextBatchButton = dueGrammarRemaining ? `<button class="btn btn-primary" onclick="startDueReview('grammar')">Next due batch (${dueGrammarRemaining} left)</button>` : hasNextGrammarBatch ? `<button class="btn btn-primary" onclick="startNextGrammarBatch()">Next batch (${state.grammarRunQueue.length} left)</button>` : hasNextHomeBatch
    ? `<button class="btn btn-primary" onclick="startNextHomeBatch()"><i class="fa-solid fa-forward-step"></i> Next batch (${state.homeRunQueue.length} left)</button>`
    : (hasNextKanjiBatch ? `<button class="btn btn-primary" onclick="startNextKanjiBatch()"><i class="fa-solid fa-forward-step"></i> Next batch (${state.kanjiRunQueue.length} left)</button>` : '');
  const againLabel = thresholdResult
    ? `Review Again (${thresholdResult.belowThreshold ? thresholdResult.retryCount : initialTotal})`
    : state.studyMode === 'kanji_quiz'
      ? 'Quiz Again'
      : state.learnUnit
        ? 'Learn more words'
        : (state.drillOrigin === 'kanji' || state.drillOrigin === 'reading' ? 'Drill Again' : 'Review Again');

  // A session with no graded cards (Learn-mode browsing) is not a test:
  // skip the accuracy framing and report what was actually viewed.
  const browsedOnly = answered === 0;
  const summaryIcon = browsedOnly ? 'fa-circle-check'
    : pct >= 90 ? 'fa-trophy' : pct >= 70 ? 'fa-award' : pct >= 50 ? 'fa-circle-check' : 'fa-book-open';
  const routeTesting = state.drillOrigin === 'grammar' && !state.isDueReviewMode && state.grammarRouteRun?.step === 'test';
  const summaryTitle = routeTesting ? (hasNextGrammarBatch ? 'Test batch complete' : 'Lesson test complete') : browsedOnly ? 'All cards viewed!'
    : pct >= 90 ? 'Excellent!' : pct >= 70 ? 'Well done!' : pct >= 50 ? 'Keep going!' : 'Keep practising!';
  const scoreRing = browsedOnly || routeTesting ? '' : `
      <div class="summary-score-ring">
        <span class="summary-ring-pct">${pct}%</span>
        <span class="summary-ring-label">accuracy</span>
      </div>`;
  const summaryLine = thresholdResult
    ? (thresholdResult.belowThreshold
      ? `Below ${thresholdResult.threshold}% · ${thresholdResult.retryCount} Hard/Again card${thresholdResult.retryCount === 1 ? '' : 's'} to retry.`
      : `Met your ${thresholdResult.threshold}% target.`)
    : browsedOnly
      ? `You viewed all ${initialTotal} items. Nothing was graded, so your scores are unchanged.`
      : `Started with ${initialTotal} cards; completed ${answered} reviews, including retries.`;
  const thresholdNote = '';
  // Score stats count review attempts; the threshold message above counts distinct cards eligible to retry.
  const againReviewCount = reviewMetrics.againCount;
  const statsRow = browsedOnly ? `
      <div class="summary-stats-row">
        <div class="summary-stat-box">
          <span class="summary-stat-val" style="color: var(--green);">${initialTotal}</span>
          <span style="font-size: 0.8rem; color: var(--text-dim);">Cards viewed</span>
        </div>
      </div>
` : `
      <div class="summary-stats-row">
        <div class="summary-stat-box">
          <span class="summary-stat-val" style="color: var(--green);">${correct}</span>
          <span style="font-size: 0.8rem; color: var(--text-dim);">Correct</span>
        </div>
        <div class="summary-stat-box">
          <span class="summary-stat-val" style="color: var(--red);">${againReviewCount}</span>
          <span style="font-size: 0.8rem; color: var(--text-dim);">Again</span>
        </div>
        <div class="summary-stat-box">
          <span class="summary-stat-val" style="color: var(--text-muted);">${answered}</span>
          <span style="font-size: 0.8rem; color: var(--text-dim);">Reviews</span>
        </div>
      </div>
`;
  container.innerHTML = `
    <div class="study-summary-card${thresholdResult ? ' review-again-summary' : ''}">
      <i class="fa-solid ${summaryIcon} summary-trophy"></i>
      <h2>${summaryTitle}</h2>${scoreRing}
      <p class="${thresholdResult ? 'review-again-summary-line' : ''}" style="color: var(--text-muted); margin: 0;">${summaryLine}</p>
      ${thresholdNote}
${statsRow}

      <div style="display: flex; gap: 1rem; margin-top: 1rem; flex-wrap:wrap; justify-content:center;">
        ${window.grammarRouteSummary?.(item => studyHistory.get(state.sessionItems, item)?.grade) || ''}
        ${grammarTestButton}
        ${nextBatchButton}
        ${thresholdResult && !thresholdResult.belowThreshold ? '' : `<button class="btn btn-primary" onclick="${again}">
          <i class="fa-solid fa-rotate-right"></i> ${againLabel}
        </button>`}
        <button class="btn btn-ghost" onclick="exitStudy()">
          <i class="fa-solid fa-arrow-left"></i> Return
        </button>
      </div>
    </div>
  `;
  // card-controls-hint lives inside the container we just replaced - guard both
  const gradeControlsEl = document.getElementById('grade-controls');
  if (gradeControlsEl) gradeControlsEl.style.display = 'none';
  const controlsHintEl = document.getElementById('card-controls-hint');
  if (controlsHintEl) controlsHintEl.style.display = 'none';

  // Sync the review session only once the confetti has finished falling (see
  // celebrateStudyCompletion). Sessions without a celebration sync at once.
  if (!(answered > 0 && hasKanjiOrVocab)) { endGistReviewSession(); return; }
  const summarySeq = (state.summarySeq = (state.summarySeq || 0) + 1);
  celebrateStudyCompletion(() => {
    // If a new session already started from the summary's buttons, its own
    // completion (or exitStudy) ends the review session - don't cut it short.
    if (state.summarySeq === summarySeq && state.sessionIdx >= state.sessionItems.length) {
      endGistReviewSession();
    }
  });
}

function saveAbandonedReviewRetries() {
  persistAbandonedVocabRetries(
    state,
    studyHistory,
    formatItemKey,
    loadSavedReviewAgainByLesson,
    saveReviewAgainForLesson,
    clearReviewAgainForLesson
  );
}

function resetStudySessionAfterExit() {
  resetStudySessionState(state);
  phaseItem = null;
  phaseIndex = -1;
  reviewPhase = 'test';
}

export function exitStudy() {
  const returnView = state.drillOrigin || 'home';
  saveAbandonedReviewRetries();
  endGistReviewSession();
  resetStudySessionAfterExit();
  showView(returnView);
  resetStudyViewHTML();
}

export function resetStudyViewHTML() {
  const container = document.getElementById('study-card-container');
  if (!container) return;
  container.innerHTML = `
    <div class="flashcard-stage" onclick="flipCard()">
      <div class="flashcard" id="flashcard">
        <div class="flashcard-top">
          <span class="card-lesson-tag" id="card-lesson-tag">Unit</span>
          <div style="display: flex; gap: 0.5rem; align-items: center;" onclick="event.stopPropagation()">
            <button class="btn-sm btn-ghost" id="card-audio-btn" onclick="playCurrentCardAudio()" title="Listen to pronunciation">
              <i class="fa-solid fa-volume-high"></i>
            </button>
            <button class="btn-hard-flame" id="card-hard-flame" onclick="toggleCurrentCardHard()" title="Toggle Hard Word">
              <i class="fa-solid fa-fire"></i>
            </button>
          </div>
        </div>

        <div class="flashcard-body">
          <div class="card-term-large font-ja" id="card-term">Loading...</div>
          <div class="card-meaning-large" id="card-meaning">Tap to reveal</div>
          <div class="card-example-box" id="card-example-box" style="display: none;">
            <div class="card-example-ja font-ja" id="card-ex-ja"></div>
            <div class="card-example-en" id="card-ex-en"></div>
          </div>
        </div>

        <div class="flashcard-bottom" id="card-controls-hint" style="display: none;"></div>
      </div>
    </div>
  `;
     }
