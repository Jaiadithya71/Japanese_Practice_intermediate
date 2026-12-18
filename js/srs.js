/* =======================================================
   NIHONGO INTERMEDIATE — srs.js
   Unified Cross-Pillar SRS Engine & IST Routine Scheduler
   Reference: n3_dev_handoff/02_MEMORY_ENGINE_SPEC.md §4, §6, §8
   ======================================================= */

import {
  STORAGE_KEY,
  HARD_THRESHOLD,
  MASTERED_THRESHOLD,
  WEIGHT_RIGHT,
  WEIGHT_WRONG,
  WEIGHT_MIN,
  WEIGHT_MAX,
  DEFAULT_EASE_FACTOR,
  IST_SLOT_A_HOUR,
  IST_SLOT_A_MINUTE,
  IST_SLOT_B_HOUR,
  IST_SLOT_B_MINUTE,
  STEPS_DAYS,
  MIN_FIRST_GAP_MS,
  EASE_FLOOR,
  LAPSE_FACTOR,
  LEECH_LAPSES,
  CRITERION_CORRECT,
  EXAM_DATE_ISO,
  HIST_LEN,
  BACKLOG_THRESHOLD
} from './config.js';
import { grammarDrillContent } from './grammar-card-data.js';
import { state } from './state.js';
import { examCapDays } from './planner.js';
import { logActivity } from './daylog.js';

export { examCapDays };

/**
 * True for a placeholder record an old picker/display render materialized
 * through getItemStats but no answer ever touched: every counter at its
 * default, no history, no scheduling. Status derived from it is 'unseen',
 * identical to the record not existing, so dropping it loses nothing. Such
 * records only bloat saves, sync payloads and full-stats iterations.
 */
export function isPristinePlaceholder(s) {
  return !!s && typeof s === 'object' && !Array.isArray(s) &&
    !s.correct && !s.incorrect && !s.reps && !s.lapses && !s.streak &&
    !s.nextDue && !s.isHard && !s.leech && !s.firstSeen && !s.lastSeen &&
    !s.reads && !s.bestAcc && !s.lastAcc && !s.bestCpm && !s.lastCpm && !s.step &&
    !s.note && !s.cause && !s.reading && !s.meaning && !s.term && !s.mastered &&
    (s.weight === undefined || s.weight === 1) &&
    (s.relearnBase === undefined || s.relearnBase === null) &&
    (!Array.isArray(s.hist) || s.hist.length === 0);
}

/** Drop placeholder records from a stats object in place. Returns count removed. */
export function prunePlaceholderStats(stats) {
  let pruned = 0;
  if (!stats || typeof stats !== 'object') return 0;
  for (const key in stats) {
    if (isPristinePlaceholder(stats[key])) { delete stats[key]; pruned++; }
  }
  return pruned;
}

export function loadStats() {
  try {
    state.stats = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    state.stats = {};
  }
  // Progress written by an older build, or a record left as null by a failed
  // write, can be anything at all. Keep every record that is a real object and
  // drop the rest, so the app opens with the progress it can read instead of
  // refusing to start.
  if (!state.stats || typeof state.stats !== 'object' || Array.isArray(state.stats)) {
    state.stats = {};
  } else {
    let dropped = 0;
    for (const key of Object.keys(state.stats)) {
      const rec = state.stats[key];
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) { delete state.stats[key]; dropped++; }
    }
    if (dropped) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.stats)); } catch (_) {}
      try { console.info('[n3] dropped ' + dropped + ' unreadable progress records'); } catch (_) {}
    }
  }
  // Placeholder records accumulate from past picker renders; prune on every
  // load so saves, due scans and sync stay small. Write back directly (not
  // saveStats) to avoid scheduling a sync during boot.
  let pruned = 0;
  try { pruned = prunePlaceholderStats(state.stats); } catch (_) { pruned = 0; }
  if (pruned) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.stats)); } catch (_) {}
    try { console.info(`[n3] pruned ${pruned} empty placeholder progress records`); } catch (_) {}
  }
  return state.stats;
}

export function saveStats() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.stats));
    }
  } catch (err) {
    console.error('Failed to save stats to localStorage:', err);
  }
  if (typeof window !== 'undefined' && window.__n3ScheduleSync) {
    try { window.__n3ScheduleSync(); } catch {}
  }
}

/**
 * Align next due time to India Standard Time (IST UTC + 5.5 hours) study slots:
 * Slot A: 7:30 AM IST
 * Slot B: 5:45 PM IST
 */
export function snapToNextDueSlot(ms) {
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istMs = ms + istOffset;
  const d = new Date(istMs);

  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const date = d.getUTCDate();

  const slotAMs = Date.UTC(year, month, date, IST_SLOT_A_HOUR, IST_SLOT_A_MINUTE, 0, 0) - istOffset;
  const slotBMs = Date.UTC(year, month, date, IST_SLOT_B_HOUR, IST_SLOT_B_MINUTE, 0, 0) - istOffset;

  if (ms <= slotAMs) {
    return slotAMs;
  } else if (ms <= slotBMs) {
    return slotBMs;
  } else {
    // Next day Slot A
    return Date.UTC(year, month, date + 1, IST_SLOT_A_HOUR, IST_SLOT_A_MINUTE, 0, 0) - istOffset;
  }
}

/**
 * Returns the pillar identifier for any item key:
 * 'vocab', 'kanji', 'grammar', 'reading', or 'other'.
 */
export function getPillarFromKey(key) {
  if (!key || typeof key !== 'string') return 'other';
  if (key.startsWith('V:') || key.startsWith('VC:') || key.startsWith('G119:')) return 'vocab';
  if (key.startsWith('K:') || key.startsWith('K_EX:') || key.startsWith('KWR:') || key.startsWith('KWW:') || key.startsWith('KWM:') || key.startsWith('KWK:')) return 'kanji';
  if (key.startsWith('G:') || key.startsWith('GD:') || key.startsWith('GS:') || key.startsWith('GT:') || key.startsWith('GC:') || key.startsWith('GM:')) return 'grammar';
  if (key.startsWith('R_Q:') || key.startsWith('R_P:') || key.startsWith('RP:') || key.startsWith('RW:')) return 'reading';
  return 'other';
}

/**
 * Review part of a word-pillar key: 'A' (kanji/pattern front), 'B' (kana /
 * English front) or null for shapes that belong to neither (VC:, :rev).
 * Grammar 119 points: G119:<n> is A, G119:<n>:en is B.
 */
export function reviewPartOfKey(key) {
  key = String(key || '');
  if (key.startsWith('G119:')) return key.endsWith(':en') ? 'B' : 'A';
  if (key.startsWith('V:') && !key.endsWith(':rev')) return key.endsWith(':kana') ? 'B' : 'A';
  return null;
}

/**
 * Returns the facet prefix for any item key (e.g. 'KWR', 'KWW', 'V', 'GD', 'GS', 'GT', 'RP', 'K').
 */
export function getFacetFromKey(key) {
  if (!key || typeof key !== 'string') return '';
  const idx = key.indexOf(':');
  return idx > 0 ? key.slice(0, idx) : key;
}

/**
 * Standardized key generator for any item across the 5 pillars (doc 02 §1.1, §9.4):
 * Vocab: V:v2-01-001 (or V:v2-01-001:rev), VC:v2-01-001:1
 * Kanji Word Reading: KWR:<term>
 * Kanji Word Writing: KWW:<term>
 * Kanji Word Meaning: KWM:<term>
 * Grammar Decision: GD:<part>:<sec>:<qid>
 * Grammar Star: GS:<part>:<sec>:<qid>
 * Grammar Text: GT:<passage_id>:<qid>
 * Grammar Contrast: GC:<patternId>:<n>
 * Reading Passage: RP:<passage_id>
 * Reading Question: R_Q:<qid>
 * Reading Point: R_P:<pid>
 * Kanji: K:<char>
 * Kanji Exercise: K_EX:<id>
 */
export function formatItemKey(item) {
  if (!item) return '';
  if (item.key) return item.key;

  if (item.type === 'vocab' || item.book === 'vocab') {
    if (item.kanaFirst) return `V:${item.id}:kana`;
    const rev = state.studyDirection === 'en-ja' ? ':rev' : '';
    return `V:${item.id}${rev}`;
  }
  if (item.type === 'vocab_collocation' || item.type === 'vc') {
    return `VC:${item.id || item.vocabId}:${item.index || 1}`;
  }
  if (item.type === 'kanji_word_reading' || item.type === 'kwr') {
    return `KWR:${item.term || item.term_ja || item.id}`;
  }
  if (item.type === 'kanji_word_writing' || item.type === 'kww') {
    return `KWW:${item.term || item.term_ja || item.id}`;
  }
  if (item.type === 'kanji_word_meaning' || item.type === 'kwm') {
    return `KWM:${item.term || item.term_ja || item.id}`;
  }
  if (item.type === 'grammar_decision' || item.type === 'gd') {
    return `GD:${item.part || item.partId || 'p1'}:${item.sec || item.sectionId || '1'}:${item.qid || item.id}`;
  }
  if (item.type === 'grammar_star' || item.type === 'gs') {
    return `GS:${item.part || item.partId || 'p1'}:${item.sec || item.sectionId || '1'}:${item.qid || item.id}`;
  }
  if (item.type === 'grammar_text' || item.type === 'gt') {
    return `GT:${item.passage_id || item.passageId || 'p3'}:${item.qid || item.id}`;
  }
  if (item.type === 'grammar_contrast' || item.type === 'gc') {
    return `GC:${item.patternId || item.id}:${item.variantIndex || 1}`;
  }
  if (item.type === 'grammar' || item.book === 'grammar') {
    return `G:${item.id}`;
  }
  if (item.type === 'reading_passage' || item.type === 'reader_passage') {
    return `RP:${item.id || item.passage_id}`;
  }
  if (item.type === 'reading_question' || item.question_ja) {
    return `R_Q:${item.id || item.item_id || item.questionNumber}`;
  }
  if (item.type === 'reading_point') {
    return `R_P:${item.id}`;
  }
  if (item.type === 'kanji' || item.book === 'kanji') {
    return `K:${item.kanji || item.id}`;
  }
  if (item.type === 'kanji_exercise' || item.book === 'kanji_exercise') {
    return `K_EX:${item.id || item.item_id}`;
  }
  return `ITEM:${item.id}`;
}

export function getItemStats(itemKey) {
  if (!state.stats) state.stats = {};
  if (!state.stats[itemKey]) {
    state.stats[itemKey] = {
      correct: 0,
      incorrect: 0,
      weight: 1.0,
      reps: 0,
      interval: 0,
      easeFactor: DEFAULT_EASE_FACTOR,
      nextDue: 0,
      isHard: false,
      lapses: 0,
      streak: 0,
      learnState: 'learning',
      relearnBase: null,
      leech: false,
      firstSeen: 0,
      hist: [],
      note: '',
      cause: ''
    };
  }
  return state.stats[itemKey];
}

export function getItemStatus(itemKey) {
  const s = getItemStats(itemKey);
  if (s.isHard || (s.weight || 1.0) >= HARD_THRESHOLD) {
    return 'hard';
  }
  if (((s.reps >= 4 && (s.interval || 0) >= 21) || (s.correct || 0) >= MASTERED_THRESHOLD) && (s.weight || 1.0) <= 0.8) {
    return 'mastered';
  }
  if ((s.correct || 0) > 0 || (s.incorrect || 0) > 0) {
    return 'learning';
  }
  return 'unseen';
}

/**
 * Non-mutating getItemStatus: identical answer for existing records, 'unseen'
 * for keys not yet in state.stats. Use in pickers/badges/filters so merely
 * displaying an item never materializes an empty SRS record.
 */
export function peekItemStatus(itemKey) {
  if (!state.stats || !state.stats[itemKey]) return 'unseen';
  return getItemStatus(itemKey);
}

// Backwards compatibility for wordId
export function getWordStats(wordId, direction = 'ja-en') {
  const rev = direction === 'en-ja' ? ':rev' : '';
  return getItemStats(`V:${wordId}${rev}`);
}

export function getWordStatus(wordId, direction = 'ja-en') {
  // 'kana-en' is the kana-first (part B) track, kept separate from A mastery.
  const rev = direction === 'en-ja' ? ':rev' : (direction === 'kana-en' ? ':kana' : '');
  return getItemStatus(`V:${wordId}${rev}`);
}

/** Non-mutating getWordStatus for pickers/badges/filters (see peekItemStatus). */
export function peekWordStatus(wordId, direction = 'ja-en') {
  const rev = direction === 'en-ja' ? ':rev' : (direction === 'kana-en' ? ':kana' : '');
  return peekItemStatus(`V:${wordId}${rev}`);
}

/**
 * Extended SM-2 scheduling engine with 6 early steps, exam capping and leech detection (doc 02 §4.2).
 *
 * @param {string} itemKey
 * @param {number} grade - 1: Again, 2: Hard, 3: Good, 4: Easy
 * @param {Object} [opts={}] - { inSession, now, cause, elapsedMs }
 */
/* The exam date the learner set in Settings, or '' when they have not set one.
   Deliberately no fallback to a date in config: an empty date means no cap at
   all, so intervals follow the ladder until the learner sets one. The key is
   the one me-tab.js writes (SETTINGS_STORAGE_KEY); it is repeated here because
   importing me-tab.js would close a cycle back through study.js. */
const SETTINGS_KEY = 'nihongo_intermediate_settings_v1';

export function examDateFromSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    const value = parsed && typeof parsed.examDate === 'string' ? parsed.examDate.trim() : '';
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
  } catch (_) { return ''; }
}

export function updateItemStats(itemKey, grade, opts = {}) {
  const s = getItemStats(itemKey);
  const now = opts.now || Date.now();
  const DAY = 24 * 60 * 60 * 1000;

  // Initialize tracking fields for legacy records without mutating unrelated disk records
  s.lastSeen = now;
  if (!s.firstSeen) s.firstSeen = now;

  s.hist = Array.isArray(s.hist) ? s.hist : [];
  s.hist.push([now, grade]);
  if (s.hist.length > HIST_LEN) {
    s.hist = s.hist.slice(-HIST_LEN);
  }
  try {
    if (localStorage.getItem('n3_gist_review_active') === '1') {
      const active = JSON.parse(localStorage.getItem('n3_day_session_item_keys') || '[]');
      if (!active.includes(itemKey)) active.push(itemKey);
      localStorage.setItem('n3_day_session_item_keys', JSON.stringify(active));
      localStorage.setItem('n3_day_session_review_count', String((Number(localStorage.getItem('n3_day_session_review_count')) || 0) + 1));
    }
  } catch { /* optional session summary cache */ }

  // Clamp ease factor on read: heals old 1.3 values (doc 02 §4.2, ME-8)
  s.easeFactor = Math.max(EASE_FLOOR, Number(s.easeFactor) || DEFAULT_EASE_FACTOR);

  if (grade === 1) { // Again / Lapse
    const wasPassed = (s.reps || 0) > 0;
    s.incorrect = (s.incorrect || 0) + 1;
    s.lapses = (s.lapses || 0) + (wasPassed ? 1 : 0);
    s.weight = Math.min(WEIGHT_MAX, (s.weight || 1.0) * WEIGHT_WRONG);
    s.streak = 0;
    s.learnState = wasPassed ? 'relearning' : 'learning';
    s.relearnBase = wasPassed ? Math.max(2, Math.round((s.interval || 1) * LAPSE_FACTOR)) : null;
    s.reps = 0;
    s.interval = 1;
    s.easeFactor = Math.max(EASE_FLOOR, s.easeFactor - 0.2);
    s.nextDue = snapToNextDueSlot(now + 10 * 60 * 1000); // 10 min

    if ((s.lapses || 0) >= LEECH_LAPSES) {
      s.leech = true;
    }
    if (opts.cause) {
      s.cause = opts.cause;
    }
  } else { // Correct (grade >= 2)
    s.correct = (s.correct || 0) + 1;
    s.streak = (s.streak || 0) + 1;

    const currentLearnState = s.learnState || ((s.reps || 0) > 0 ? 'review' : 'learning');
    if ((currentLearnState === 'learning' || currentLearnState === 'relearning') &&
        s.streak < CRITERION_CORRECT &&
        opts.inSession) {
      // Still inside the learn-to-criterion loop: do NOT advance interval, just stay in loop
      saveStats();
      updateSidebarStats();
      return;
    }

    // Graduate to review
    s.learnState = 'review';
    s.reps = (s.reps || 0) + 1;

    const prevInterval = s.interval || 0;
    let interval;

    if (s.relearnBase && (s.reps - 1) === 0) {
      interval = s.relearnBase;
      s.relearnBase = null;
    } else {
      let idx = s.reps - 1;
      if (grade === 4) { // Easy skips a step
        idx += 1;
        s.reps += 1;
      }
      if (idx < STEPS_DAYS.length) {
        interval = STEPS_DAYS[idx];
      } else {
        interval = Math.round(Math.max(1, prevInterval) * (s.easeFactor || DEFAULT_EASE_FACTOR));
      }
    }

    // Grade adjustments
    if (grade === 2) { // Hard
      interval = Math.max(1, Math.max(prevInterval, Math.round((prevInterval || 1) * 1.2)));
      s.easeFactor = Math.max(EASE_FLOOR, (s.easeFactor || DEFAULT_EASE_FACTOR) - 0.15);
      s.weight = Math.max(WEIGHT_MIN, (s.weight || 1.0) * 0.9);
      s.reps = Math.max(1, s.reps - 1); // reps not advanced past current step
    } else if (grade === 3) { // Good
      s.weight = Math.max(WEIGHT_MIN, (s.weight || 1.0) * WEIGHT_RIGHT);
    } else if (grade === 4) { // Easy
      s.easeFactor = (s.easeFactor || DEFAULT_EASE_FACTOR) + 0.15;
      s.weight = Math.max(WEIGHT_MIN, (s.weight || 1.0) * 0.6);
    }

    // Apply the cap for the exam date the learner set, and only if they set
    // one: no date means the ladder runs uncapped (doc 02 §4.3, ME-7).
    const examDate = examDateFromSettings();
    if (interval > 0 && examDate) {
      interval = Math.min(interval, examCapDays(now, examDate));
    }
    s.interval = interval;

    // Snap nextDue
    if (interval === 0) {
      s.nextDue = snapToNextDueSlot(now + MIN_FIRST_GAP_MS);
    } else {
      s.nextDue = snapToNextDueSlot(now + (interval * DAY));
    }
  }

  saveStats();
  updateSidebarStats();

  try {
    const pillar = getPillarFromKey(itemKey);
    logActivity({
      pillar,
      type: 'review',
      count: 1,
      isNew: false,
      ms: opts.elapsedMs,
      wrong: grade === 1 ? 1 : 0
    });
  } catch {
    // Graceful fallback if daylog is unavailable
  }
}

// Backwards compatibility for wordId
export function updateWordStats(wordId, grade, direction = 'ja-en', opts = {}) {
  const rev = direction === 'en-ja' ? ':rev' : '';
  updateItemStats(`V:${wordId}${rev}`, grade, opts);
}

export function toggleWordHard(wordId, direction = 'ja-en') {
  const rev = direction === 'en-ja' ? ':rev' : '';
  return toggleItemHard(`V:${wordId}${rev}`);
}

export function toggleItemHard(itemKey) {
  const s = getItemStats(itemKey);
  s.isHard = !s.isHard;
  s.lastSeen = Date.now();
  saveStats();
  updateSidebarStats();
  return s.isHard;
}

export function getKanjiStatus(char) {
  return getItemStatus(`K:${char}`);
}

/** Non-mutating getKanjiStatus for pickers/badges/filters (see peekItemStatus). */
export function peekKanjiStatus(char) {
  return peekItemStatus(`K:${char}`);
}

export function toggleKanjiHard(char) {
  return toggleItemHard(`K:${char}`);
}

/**
 * Checks whether catch-up mode is triggered (> 80 items due) (doc 02 §6.2, ME-10).
 */
export function isCatchUpMode() {
  return getDueItemsCount('all') > BACKLOG_THRESHOLD;
}

/**
 * Unlocking rules for item facets per doc 02 §1.1 & §2.1 (ME-4, ME-5)
 * - KWR: unlocked at learn time
 * - KWW: unlocked when KWR has reps >= 2
 * - KWM: unlocked at learn time ONLY if word is not in vocab DB (shared meaning with V:)
 */
export function isFacetUnlocked(key, stats = state.stats, vocabOverlapTerms = null) {
  if (!key || typeof key !== 'string') return false;
  if (key.startsWith('KWW:')) {
    const term = key.slice(4);
    const kwrKey = `KWR:${term}`;
    const kwrStats = stats?.[kwrKey];
    return Boolean(kwrStats && (kwrStats.reps || 0) >= 2);
  }
  if (key.startsWith('KWM:')) {
    const term = key.slice(4);
    if (vocabOverlapTerms && (vocabOverlapTerms.has?.(term) || vocabOverlapTerms[term])) {
      return false;
    }
    if (state.idx?.words?.[term]?.vocabId) {
      return false;
    }
    return true;
  }
  return true;
}

/**
 * Determines whether a term's meaning card is credited to V: or KWM: (doc 02 §1.1, ME-5).
 */
export function getMeaningFacetKey(term) {
  if (state.idx?.words?.[term]?.vocabId) {
    return `V:${state.idx.words[term].vocabId}`;
  }
  return `KWM:${term}`;
}


function kataToHira(s) {
  return String(s || '').replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}
function cleanKana(s) {
  return kataToHira(s).replace(/[()\uff08\uff09\u301c~\u3001\s]/g, '');
}
function readingCore(rd) {
  return cleanKana(String(rd || '').split('\u30fb')[0].split('.')[0]);
}
function readingFull(rd) {
  return cleanKana(String(rd || '').replace(/\u30fb/g, ''));
}
const RENDAKU = { '\u304b': '\u304c', '\u304d': '\u304e', '\u304f': '\u3050', '\u3051': '\u3052', '\u3053': '\u3054', '\u3055': '\u3056', '\u3057': '\u3058', '\u3059': '\u305a', '\u305b': '\u305c', '\u305d': '\u305e', '\u305f': '\u3060', '\u3061': '\u3062', '\u3064': '\u3065', '\u3066': '\u3067', '\u3068': '\u3069', '\u306f': '\u3070', '\u3072': '\u3073', '\u3075': '\u3076', '\u3078': '\u3079', '\u307b': '\u307c' };
function rendakuForm(s) {
  return s ? (RENDAKU[s[0]] || s[0]) + s.slice(1) : s;
}
const isKanjiChar = c => c >= '\u4e00' && c <= '\u9fff';

/**
 * Does one recorded word demonstrably exercise one listed reading of its kanji?
 * Validated against the book's explicit per-kanji ruby annotations; never a
 * bare substring claim - rendaku, okurigana and inflection variants make that
 * assign a reading to the wrong kanji or form:
 * - Listing with okurigana (\u304a\u30fb\u3059): the word must BE that inflected form -
 *   exact reading match for a single-kanji word (honorific \u304a/\u3054 prefix
 *   allowed), or the full form (or its rendaku variant, \u4e57\u308a\u8d8a\u3059 \u2283 \u3053\u3059)
 *   contained in a compound. \u62bc\u3059 must not cover \u304a\u30fb\u3055\u3048\u308b.
 * - Plain listing (\u30b7, \u304b\u305f): the reading is a morpheme; containment in the
 *   word's reading is the match (\u5e02\u5834 \u2283 \u3044\u3061).
 */
function wordCoversReading(wordReading, term, char, listing) {
  const wr = cleanKana(wordReading || '');
  const core = readingCore(listing);
  const full = readingFull(listing);
  if (!core || !wr) return false;
  const kanjiChars = [...term].filter(isKanjiChar);
  const single = kanjiChars.length === 1 && kanjiChars[0] === char;
  if (full !== core) {
    if (single) {
      const variants = (wr.startsWith('\u304a') || wr.startsWith('\u3054')) ? [wr, wr.slice(1)] : [wr];
      return variants.some(v => v === full);
    }
    return wr.includes(full) || wr.includes(rendakuForm(full));
  }
  return wr.includes(core);
}

/**
 * Coverage-aware single-kanji serving dedup (user ask 2026-11-01: a practiced
 * lesson must not come back as a separate single-kanji pass).
 *
 * A standalone single-kanji card (K:<char>) asks recall of the kanji's whole
 * on/kun reading inventory - the same readings the word cards already train
 * in context. The K: card is held back from review serving only when every
 * listed on/kun reading is demonstrably exercised by at least one recorded
 * KWR (kanji -> kana) word card containing the kanji:
 * - Reading-direction answers only. A kana -> kanji (KWW) answer shows the
 *   kanji can be produced from a given reading; it does not demonstrate
 *   recalling the reading itself, so it is not coverage evidence.
 * - Any recorded KWR outcome counts: a missed word stays in the SRS loop and
 *   keeps training that reading. This is serving dedup, NOT a mastery claim -
 *   no K: record is created, marked, or modified (same treatment as the
 *   retired KWM facet below).
 * - One answered word never retires a whole inventory: each listed reading
 *   needs its own covering word (\u5e02 needs both \u3044\u3061 via \u5e02\u5834 AND \u30b7 via \u5e02\u6c11).
 *   A kanji with any listed reading no recorded word exercises keeps its
 *   standalone card, so readings only the standalone card teaches are
 *   preserved.
 */
export function isKanjiReadingCovered(char, stats = state.stats) {
  const k = (state.kanjiDB || {})[char];
  if (!k || !Array.isArray(k.words)) return false;
  const recorded = k.words.filter(w => {
    const term = (w.term_ja || w.word || '').trim();
    if (!term || !term.includes(char)) return false;
    const s = stats && stats[`KWR:${term}`];
    return s && ((s.reps || 0) > 0 || (s.correct || 0) > 0 || (s.incorrect || 0) > 0);
  });
  if (!recorded.length) return false;
  const inventory = [...(k.onyomi || []), ...(k.kunyomi || [])].filter(r => readingCore(r));
  return inventory.every(rd =>
    recorded.some(w => wordCoversReading(w.reading, (w.term_ja || w.word || '').trim(), char, rd)));
}

// =======================================================
// OMNI-REVIEW & MULTI-BOOK DUE ITEMS
// =======================================================

// Index immutable vocabulary data once, not once per due card / lesson.
// Replaced datasets rebuild the index; stats are always read live (no stale sync cache).
let vocabIndexSource;
let vocabById = new Map();
function vocabWordForId(id) {
  if (vocabIndexSource !== state.vocabDB) {
    vocabIndexSource = state.vocabDB;
    vocabById = new Map();
    for (const words of Object.values(state.vocabDB || {})) {
      for (const word of words) if (!vocabById.has(word.id)) vocabById.set(word.id, word);
    }
  }
  return vocabById.get(id);
}

function matchesReviewPart(key, part) {
  if (part !== 'A' && part !== 'B') return true;
  return reviewPartOfKey(key) === part;
}

// One live pass for Home's total and all lesson chips, even with the grid closed.
export function getVocabDueSummary(options = {}) {
  const now = Date.now();
  const byChapter = new Map();
  let total = 0, unassigned = 0;
  for (const [key, stats] of Object.entries(state.stats || {})) {
    if (!stats?.nextDue || stats.nextDue > now || getPillarFromKey(key) !== 'vocab' || !matchesReviewPart(key, options.part)) continue;
    total++;
    const chapter = resolveItemForKey(key, stats).chapter;
    if (chapter == null) unassigned++;
    else byChapter.set(String(chapter), (byChapter.get(String(chapter)) || 0) + 1);
  }
  return { total, byChapter, unassigned };
}

// Same single pass as getVocabDueSummary, keyed by the word id each due card
// resolves to. Home's Review due box uses it when lesson words are counted with
// their overlap lists (2026-12-10, his ask): a picked lesson then also adds up
// the due cards of words on its list that live in an earlier lesson.
// "All" stays getVocabDueSummary's total, so the option never changes it.
export function getVocabDueIdCounts(options = {}) {
  const now = Date.now();
  const byId = new Map();
  let total = 0, unassigned = 0;
  for (const [key, stats] of Object.entries(state.stats || {})) {
    if (!stats?.nextDue || stats.nextDue > now || getPillarFromKey(key) !== 'vocab' || !matchesReviewPart(key, options.part)) continue;
    total++;
    const resolved = resolveItemForKey(key, stats);
    if (resolved.chapter == null) { unassigned++; continue; }
    const id = String(resolved.id);
    byId.set(id, (byId.get(id) || 0) + 1);
  }
  return { total, byId, unassigned };
}

export function getDueItemsCount(pillar = 'all', chapterFilter = null, options = {}) {
  const now = Date.now();
  let count = 0;
  if (!state.stats) return 0;

  const filterSet = chapterFilter instanceof Set 
    ? chapterFilter 
    : (Array.isArray(chapterFilter) && chapterFilter.length > 0 ? new Set(chapterFilter) : null);

  for (const key in state.stats) {
    const s = state.stats[key];
    if (!s || !s.nextDue || s.nextDue > now) continue;

    if (pillar !== 'all' && pillar !== getPillarFromKey(key)) continue;

    // KWM (Kanji -> English) is no longer served in review; keep the count in
    // step with getAllDueItems so "N due" matches the cards actually shown.
    if (key.startsWith('KWM:')) continue;

    // Coverage-aware single-kanji guard: see isKanjiReadingCovered. Records
    // untouched; kanji with readings no recorded word exercises stay served.
    if (key.startsWith('K:') && isKanjiReadingCovered(key.slice(2))) continue;

    const itemPillar = getPillarFromKey(key);
    if (pillar !== 'all' && pillar !== itemPillar) continue;

    // Home Review due A/B switch (2026-11-15, his ask): one global switch,
    // not per lesson. A = kanji-front word card (V:<id>), B = kana-front
    // (V:<id>:kana). Other key shapes (VC: collocations, V:<id>:rev) are in
    // neither A nor B; Both passes no options.part and keeps everything.
    if (options.part === 'A' || options.part === 'B') {
      if (reviewPartOfKey(key) !== options.part) continue;
    }

    if (filterSet && filterSet.size > 0) {
      const resolved = resolveItemForKey(key, s);
      if (itemPillar === 'vocab') {
        const ch = resolved.chapter;
        if (ch && !filterSet.has(ch) && !filterSet.has(String(ch))) continue;
      } else if (itemPillar === 'grammar') {
        if (!filterSet.has(resolved.section_id)) continue;
      } else if (itemPillar === 'kanji') {
        const lNum = resolved.lesson_number;
        if (lNum && !filterSet.has(lNum) && !filterSet.has(Number(lNum))) continue;
      }
    }

    count++;
  }

  return count;
}

/**
 * Sorts due candidates according to doc 02 §6.1:
 * 1. learnState in (learning, relearning)
 * 2. overdueRatio = (now - nextDue) / max(1, interval * DAY)
 * 3. weight (higher = weaker)
 */
function compareDueCandidates(a, b, now, catchUp = false) {
  const sa = a.stats;
  const sb = b.stats;
  const DAY = 24 * 60 * 60 * 1000;

  const intA = Math.max(1, (sa.interval || 0) * DAY);
  const intB = Math.max(1, (sb.interval || 0) * DAY);
  const overdueRatioA = (now - (sa.nextDue || now)) / intA;
  const overdueRatioB = (now - (sb.nextDue || now)) / intB;

  if (catchUp) {
    // Catch-up mode: strict overdueRatio ordering
    if (Math.abs(overdueRatioA - overdueRatioB) > 1e-6) {
      return overdueRatioB - overdueRatioA;
    }
  }

  // 1. Fresh/short-interval first
  const isLearningA = (sa.learnState === 'learning' || sa.learnState === 'relearning' || (!sa.learnState && (sa.reps || 0) === 0)) ? 1 : 0;
  const isLearningB = (sb.learnState === 'learning' || sb.learnState === 'relearning' || (!sb.learnState && (sb.reps || 0) === 0)) ? 1 : 0;
  if (isLearningA !== isLearningB) {
    return isLearningB - isLearningA;
  }

  // 2. overdueRatio descending
  if (Math.abs(overdueRatioA - overdueRatioB) > 1e-6) {
    return overdueRatioB - overdueRatioA;
  }

  // 3. weight descending
  const weightA = sa.weight !== undefined ? sa.weight : 1.0;
  const weightB = sb.weight !== undefined ? sb.weight : 1.0;
  if (Math.abs(weightA - weightB) > 1e-6) {
    return weightB - weightA;
  }

  return 0;
}

/**
 * Interleaves candidates so no more than maxConsecutive items share the same facet while alternatives exist (doc 02 §6.1, ME-9).
 */
export function interleaveQueue(candidates, maxConsecutive = 3) {
  const result = [];
  const remaining = [...candidates];

  while (remaining.length > 0) {
    const len = result.length;
    let forbiddenFacet = null;

    if (len >= maxConsecutive) {
      const lastFacet = result[len - 1].facet;
      let allSame = true;
      for (let i = 1; i < maxConsecutive; i++) {
        if (result[len - 1 - i].facet !== lastFacet) {
          allSame = false;
          break;
        }
      }
      if (allSame) {
        forbiddenFacet = lastFacet;
      }
    }

    let pickIndex = -1;
    if (forbiddenFacet !== null) {
      for (let i = 0; i < remaining.length; i++) {
        if (remaining[i].facet !== forbiddenFacet) {
          pickIndex = i;
          break;
        }
      }
    }

    if (pickIndex === -1) {
      pickIndex = 0;
    }

    result.push(remaining.splice(pickIndex, 1)[0]);
  }

  return result;
}

/**
 * Resolves or constructs a rich item object for a due item key.
 */
export function resolveItemForKey(key, stats) {
  const facet = getFacetFromKey(key);
  const pillar = getPillarFromKey(key);

  if (facet === 'V') {
    const kanaFirst = key.endsWith(':kana');
    const id = key.replace(/^V:/, '').replace(/:rev$/, '').replace(/:kana$/, '');
    const w = vocabWordForId(id);
    if (w) return { ...w, type: 'vocab', key, book: 'vocab', stats, facet, pillar, kanaFirst };
    return { id, key, type: 'vocab', book: 'vocab', stats, facet, pillar, kanaFirst };
  }

  if (facet === 'G119') {
    const base = (typeof window !== 'undefined' && typeof window.g119ItemForKey === 'function') ? window.g119ItemForKey(key) : null;
    const m = /^G119:(\d+)/.exec(key);
    const fallback = { id: key, key, type: 'grammar', book: 'grammar', g119: true, chapter: m ? `G${Math.min(4, Math.ceil(Number(m[1]) / 30))}` : undefined, kanaFirst: key.endsWith(':en'), enFirst: key.endsWith(':en') };
    return { ...(base || fallback), stats, facet, pillar };
  }

  if (facet === 'VC') {
    return { id: key, key, type: 'vocab_collocation', book: 'vocab', stats, facet, pillar };
  }

  if (facet === 'K') {
    const kanaFirst = key.endsWith(':kana');
    const char = key.replace(/^K:/, '').replace(/:kana$/, '');
    const k = state.kanjiDB?.[char];
    if (k) return { ...k, id: char, kanji: char, type: 'kanji', key, book: 'kanji', stats, facet, pillar, kanaFirst, direction: kanaFirst ? 'kana-meaning' : undefined };
    return { id: char, kanji: char, type: 'kanji', key, book: 'kanji', stats, facet, pillar, kanaFirst, direction: kanaFirst ? 'kana-meaning' : undefined };
  }

  if (facet === 'K_EX') {
    const exId = key.replace(/^K_EX:/, '');
    for (const lNum in (state.kanjiExercisesDB || {})) {
      for (const ex of (state.kanjiExercisesDB[lNum] || [])) {
        const it = (ex.items || []).find(item => item.id === exId);
        if (it) return { ...it, exercise_title: ex.title_ja, type: 'kanji_exercise', key, book: 'kanji_exercise', stats, facet, pillar, lesson_number: parseInt(lNum, 10) };
      }
    }
    return { id: exId, type: 'kanji_exercise', key, book: 'kanji_exercise', stats, facet, pillar };
  }

  if (facet === 'KWR' || facet === 'KWW' || facet === 'KWM' || facet === 'KWK') {
    const term = key.slice(facet.length + 1);
    let wordData = state.idx?.words?.[term] || {};
    if (!wordData.baseKanji && state.kanjiDB) {
      for (const char in state.kanjiDB) {
        const k = state.kanjiDB[char];
        const found = (k.words || []).find(w => w.term_ja === term || w.term === term);
        if (found) {
          wordData = { ...found, baseKanji: char, lesson_number: k.lesson_number, onyomi: k.onyomi, kunyomi: k.kunyomi };
          break;
        }
      }
    }
    const dirMap = {
      KWR: 'ja-kana',
      KWW: 'kana-ja',
      KWM: 'ja-meaning',
      KWK: 'kana-meaning'
    };
    return {
      term,
      term_ja: term,
      word: term,
      reading: wordData.reading || '',
      ruby_html: wordData.ruby_html || term,
      meaning_en: wordData.meaning_en || '',
      meaning_zh: wordData.meaning_zh || '',
      baseKanji: wordData.baseKanji || '',
      lesson_number: wordData.lesson_number || 1,
      onyomi: wordData.onyomi || [],
      kunyomi: wordData.kunyomi || [],
      direction: dirMap[facet] || 'ja-kana',
      id: term,
      ...wordData,
      type: 'kanji_word',
      key,
      book: 'kanji',
      stats,
      facet,
      pillar
    };
  }

  if (facet === 'R_Q') {
    const qId = key.replace(/^R_Q:/, '');
    for (const lid in (state.readingDB || {})) {
      const lesson = state.readingDB[lid] || {};
      const questions = lesson.comprehensionQuestions || lesson.questions || [];
      const q = questions.find(item => (item.id || `${lid}_q${item.questionNumber || 1}`) === qId);
      if (q) {
        return {
          ...q,
          id: qId,
          lessonId: lid,
          lessonTitle: lesson.title_ja || lesson.title,
          type: 'reading_question',
          key,
          book: 'reading',
          stats,
          facet,
          pillar
        };
      }
    }
    return { id: qId, type: 'reading_question', key, book: 'reading', stats, facet, pillar };
  }

  if (facet === 'RP') {
    const pId = key.replace(/^RP:/, '');
    const lesson = state.readingDB?.[pId] || {};
    return {
      id: pId,
      passage_id: pId,
      lessonTitle: lesson.title_ja || lesson.title,
      type: 'reading_passage',
      key,
      book: 'reading',
      stats,
      facet,
      pillar
    };
  }

  if (facet === 'R_P') {
    return { id: key.replace(/^R_P:/, ''), type: 'reading_point', key, book: 'reading', stats, facet, pillar };
  }

  if (facet === 'RW') {
    // Reading-passage word. Term/reading/meaning live on the stats record
    // (reader.js addWordToMyWords / reading word drill); resolve fresh from
    // the reading lessons when a match exists so edits propagate.
    const term = key.replace(/^RW:/, '');
    let found = null;
    for (const lid in (state.readingDB || {})) {
      const v = ((state.readingDB[lid] || {}).vocabulary || []).find(item => item.term === term);
      if (v) { found = v; break; }
    }
    const reading = found?.reading || stats?.reading || '';
    const meaning = found?.meaning || stats?.meaning || '';
    return {
      id: key,
      key,
      term_ja: term,
      ruby_html: reading && reading !== term ? `<ruby>${term}<rt>${reading}</rt></ruby>` : term,
      reading,
      meaning_en: meaning,
      type: 'vocab',
      book: 'reading',
      stats,
      facet,
      pillar
    };
  }

  if (facet === 'GD') {
    const [, source, sec, ...qidParts] = key.split(':');
    const qid = qidParts.join(':');
    const dbKey = {p1a:'part1_1_6',p1b:'part1_7_12',p2:'part2',p3:'part3'}[source];
    const section = state.grammarDB?.[dbKey]?.sections?.find(s => String(s.section_number) === sec);
    const q = section?.drills?.find(q => String(q.question_id) === qid);
    if (!q) return { id:key,type:'grammar_decision',key,book:'grammar',stats,facet,pillar };
    return { id:key, type:'grammar_quiz', key, book:'grammar', stats, facet, pillar,
      section_id: source === 'p1a' || source === 'p1b' ? `p1-sec-${sec}` : source === 'p3' ? `p3-sec-${sec}` : `sec-${sec}`,
      ...grammarDrillContent(q), sectionLabel:section?.title || section?.title_en || 'Grammar' };

  }

  if (facet === 'GS') {
    return { id: key, type: 'grammar_star', key, book: 'grammar', stats, facet, pillar };
  }

  if (facet === 'GT') {
    return { id: key, type: 'grammar_text', key, book: 'grammar', stats, facet, pillar };
  }

  if (facet === 'GC') {
    return { id: key, type: 'grammar_contrast', key, book: 'grammar', stats, facet, pillar };
  }

  if (facet === 'G') {
    const id = key.slice(2);
    const pattern = (state.grammarDB?.index || []).find(p => p.id === id);
    return { ...pattern, id, type: 'grammar', key, book: 'grammar', stats, facet, pillar };
  }

  return { id: key, key, type: 'item', stats, facet, pillar };
}

/**
 * Returns prioritized and interleaved due review items (doc 02 §6.1, ME-9, ME-10).
 * Supports optional chapterFilter (Set or Array of chapter IDs or lesson numbers).
 */
export function getAllDueItems(pillar = 'all', limit = 20, chapterFilter = null, options = {}) {
  const now = Date.now();
  const pool = [];
  if (!state.stats) return [];

  const filterSet = chapterFilter instanceof Set 
    ? chapterFilter 
    : (Array.isArray(chapterFilter) && chapterFilter.length > 0 ? new Set(chapterFilter) : null);

  for (const key in state.stats) {
    const s = state.stats[key];
    if (!s || !s.nextDue || s.nextDue > now) continue;

    if (pillar !== 'all' && pillar !== getPillarFromKey(key)) continue;

    // Kanji -> English (KWM) is no longer a study direction (user ask
    // 2026-10-26: keep only kana <-> kanji, matching the Quick Quiz picker).
    // The stats records are kept untouched; the facet is just not served.
    if (key.startsWith('KWM:')) continue;

    // Coverage-aware single-kanji guard: see isKanjiReadingCovered. Records
    // untouched; kanji with readings no recorded word exercises stay served.
    if (key.startsWith('K:') && isKanjiReadingCovered(key.slice(2))) continue;

    if (options.facets && !options.facets.has(getFacetFromKey(key))) continue;
    const itemPillar = getPillarFromKey(key);
    if (pillar !== 'all' && pillar !== itemPillar) continue;

    // Home Review due A/B switch: see getDueItemsCount. Must stay in step so
    // the count on the bar equals the cards Start serves.
    if (options.part === 'A' || options.part === 'B') {
      if (reviewPartOfKey(key) !== options.part) continue;
    }

    const resolved = resolveItemForKey(key, s);

    // Apply chapter/lesson filter if requested
    if (filterSet && filterSet.size > 0) {
      if (itemPillar === 'vocab') {
        const ch = resolved.chapter;
        // A picked lesson's overlap words live in an earlier lesson, so they
        // fail the chapter filter. options.wordIds (the picked lessons' full
        // word lists, 2026-12-10) lets those cards through; everything else
        // still has to belong to a picked chapter. Keep this in step with the
        // count Home shows on the Review due bar.
        const inWordList = Boolean(options.wordIds && options.wordIds.has(String(resolved.id)));
        if (!inWordList && ch && !filterSet.has(ch) && !filterSet.has(String(ch))) continue;
      } else if (itemPillar === 'grammar') {
        if (!filterSet.has(resolved.section_id)) continue;
      } else if (itemPillar === 'kanji') {
        const lNum = resolved.lesson_number;
        if (lNum && !filterSet.has(lNum) && !filterSet.has(Number(lNum))) continue;
      }
    }

    pool.push(resolved);
  }

  const catchUp = isCatchUpMode();

  // 1. Priority sort
  pool.sort((a, b) => compareDueCandidates(a, b, now, catchUp));

  // 2. Kanji-only review runs as two separate sub-sections, matching the Quick
  //    Quiz "Mixed" order (user ask 2026-10-26): kana -> kanji (writing) cards
  //    first, then kanji -> kana (reading). Each section keeps the due-priority
  //    order within itself; cards are not shuffled so the SRS backlog order is
  //    preserved. Mixed-pillar review keeps the facet interleave.
  const interleaved = pillar === 'kanji'
    ? [
        ...pool.filter(i => i.facet === 'KWW'),
        ...pool.filter(i => i.facet === 'KWR'),
        ...pool.filter(i => i.facet !== 'KWW' && i.facet !== 'KWR')
      ]
    : interleaveQueue(pool, 3);

  if (options.uncapped) return interleaved;

  // 3. Batch sizing & Catch-up mode per-session cap (40 cards)
  if (limit === 'all') {
    return catchUp && pillar !== 'grammar' ? interleaved.slice(0, 40) : interleaved;
  }

  const requestedLimit = parseInt(limit, 10) || 20;
  const effectiveLimit = catchUp ? Math.min(requestedLimit, 40) : requestedLimit;
  return interleaved.slice(0, effectiveLimit);
}

export function updateSidebarStats() {
  if (typeof document === 'undefined') return;

  let mastered = 0, learning = 0, hard = 0, unseen = 0;

  // Track Vocabulary
  for (const chId in (state.vocabDB || {})) {
    for (const w of (state.vocabDB[chId] || [])) {
      const st = peekWordStatus(w.id, state.studyDirection);
      if (st === 'mastered') mastered++;
      else if (st === 'hard') hard++;
      else if (st === 'learning') learning++;
      else unseen++;
    }
  }

  // Track Reading Questions
  for (const lid in (state.readingDB || {})) {
    const lesson = state.readingDB[lid] || {};
    const questions = lesson.comprehensionQuestions || lesson.questions || [];
    for (const q of questions) {
      const qId = q.id || `${lid}_q${q.questionNumber || 1}`;
      const st = peekItemStatus(`R_Q:${qId}`);
      if (st === 'mastered') mastered++;
      else if (st === 'hard') hard++;
      else if (st === 'learning') learning++;
      else unseen++;
    }
  }

  // Track Kanji Target Characters
  // Counts every facet a kanji is drilled through (K: plus its word reading/writing/meaning keys),
  // so flashcard, Quick Quiz and hard-only drills all move the counters.
  for (const char in (state.kanjiDB || {})) {
    const keys = [`K:${char}`];
    ((state.kanjiDB[char] && state.kanjiDB[char].words) || []).forEach(w => {
      const word = (w.term_ja || w.word || char).trim();
      keys.push(`KWR:${word}`, `KWW:${word}`, `KWM:${word}`);
    });
    const touched = keys.filter(k => {
      const s = state.stats && state.stats[k];
      return s && ((s.reps || 0) > 0 || (s.correct || 0) > 0 || (s.incorrect || 0) > 0 || s.isHard);
    });
    if (touched.length === 0) { unseen++; continue; }
    const sts = touched.map(k => peekItemStatus(k));
    if (sts.includes('hard')) hard++;
    else if (sts.every(x => x === 'mastered')) mastered++;
    else learning++;
  }

  const elM = document.getElementById('sb-mastered');
  const elL = document.getElementById('sb-learning');
  const elH = document.getElementById('sb-struggling');
  const elU = document.getElementById('sb-unseen');
  const elBadgeH = document.getElementById('hard-count-badge');

  if (elM) elM.textContent = mastered;
  if (elL) elL.textContent = learning;
  if (elH) elH.textContent = hard;
  if (elU) elU.textContent = unseen;

  if (elBadgeH) {
    elBadgeH.textContent = hard;
    elBadgeH.classList.toggle('hide', hard === 0);
  }

  const dueEl = document.getElementById('due-count-num');
  if (dueEl) {
    dueEl.textContent = getDueItemsCount('all');
  }

  const dueVocab = getDueItemsCount('vocab');
  const dueReading = getDueItemsCount('reading');
  const dueKanji = getDueItemsCount('kanji');
  const dueGrammar = getDueItemsCount('grammar');

  const subText = document.getElementById('due-breakdown-sub');
  if (subText) {
    subText.textContent = `${dueVocab} Vocab · ${dueReading} Reading · ${dueKanji} Kanji · ${dueGrammar} Grammar`;
  }
}
