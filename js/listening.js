import { state } from './state.js';
import { kanaToRomaji } from './romaji.js';

const STORE_NAME = 'n3-listening-audio-v1';
const STORE_VERSION = 1;
const MANIFEST_URL = 'https://n3-listening-audio.pages.dev/index.json';
const STORAGE_PREFIX = 'n3-listening-';
const SEPARATOR = '\u241f';

let selectedLessons = new Set();
let queue = [];
let queueSelection = new Set(); // lessons the current queue was built from
let currentIndex = -1;
let manifestByKey = new Map();
let packVersion = null;
let packUpdateAvailable = false;
let dbPromise;
let downloadBusy = false;
let generatedLessons = [];
let repeatMode = 'off'; // 'off' | 'all' | 'lesson'
let segments = [];
let currentSegmentIndex = -1;
let segmentEntry = null; // {url, boundaries:[{start}], duration}
const segmentAudioCache = new Map(); // seg.key -> entry
let audioContext = null;
let mergedPlaybackFailed = false;

function pairKey(word) {
  return `${String(word.reading || '').trim()}${SEPARATOR}${String(word.meaning_en || '').trim()}`;
}

function orderedLessonKeys() {
  const keys = Object.keys(state.vocabDB || {}).filter(k => /^\d+$/.test(k) || k.startsWith('part2_'));
  const rank = key => {
    if (key.startsWith('part2_')) return 21 + Number(key.slice(6));
    const n = Number(key);
    return n <= 21 ? n : (n <= 30 ? 30 + (n - 21) : n + 9);
  };
  return keys.sort((a, b) => rank(a) - rank(b));
}

function lessonLabel(chapter) {
  if (chapter.startsWith('part2_')) return `C${Number(chapter.slice(6))}`;
  const n = Number(chapter);
  if (n > 30) return `K${n - 30}`;
  if (n > 21) return `R${n - 21}`;
  return String(n || chapter);
}

function wordsForLesson(chapter) {
  return [
    ...(state.vocabDB?.[chapter] || []),
    ...(state.vocabLessonOverlaps?.[chapter] || [])
  ];
}

function allLessons() {
  return orderedLessonKeys().map(chapter => ({
    chapter,
    label: lessonLabel(chapter),
    topic: state.chapterMetadata?.[chapter]?.topic_en || '',
    words: wordsForLesson(chapter)
  }));
}

function selectedOccurrences(lessonSelection = selectedLessons) {
  const occurrences = [];
  for (const lesson of allLessons()) {
    if (!lessonSelection.has(lesson.chapter)) continue;
    for (const word of lesson.words) {
      if (!word.reading || !word.meaning_en) continue;
      occurrences.push({
        key: pairKey(word),
        chapter: lesson.chapter,
        lessonLabel: lesson.label,
        reading: word.reading,
        term: word.term_ja || word.reading,
        ruby: word.ruby_html || '',
        meaning: word.meaning_en
      });
    }
  }
  return occurrences;
}

export function buildListeningQueue(lessonSelection = selectedLessons) {
  return selectedOccurrences(lessonSelection);
}

function selectionDiffersFromQueue() {
  if (!queue.length) return false;
  if (queueSelection.size !== selectedLessons.size) return true;
  for (const key of selectedLessons) if (!queueSelection.has(key)) return true;
  return false;
}

function selectedLabelsCompact() {
  const labels = allLessons().filter(lesson => selectedLessons.has(lesson.chapter)).map(lesson => lesson.label);
  if (!labels.length) return '';
  const nums = labels.map(label => Number(label));
  if (labels.length > 1 && nums.every(n => Number.isFinite(n))) {
    const sorted = [...nums].sort((a, b) => a - b);
    if (sorted[sorted.length - 1] - sorted[0] === sorted.length - 1) return `${sorted[0]}\u2013${sorted[sorted.length - 1]}`;
  }
  if (labels.length <= 3) return labels.join(', ');
  return `${labels.slice(0, 3).join(', ')} +${labels.length - 3}`;
}

function selectedUniquePairs() {
  const pairs = new Map();
  for (const item of selectedOccurrences()) {
    if (!pairs.has(item.key)) pairs.set(item.key, item);
  }
  return pairs;
}

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('Offline storage is unavailable in this browser.'));
    const request = indexedDB.open(STORE_NAME, STORE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open offline audio storage.'));
  });
  return dbPromise;
}

async function readClip(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('clips', 'readonly');
    const request = tx.objectStore('clips').get(key);
    request.onsuccess = () => resolve(request.result?.blob || null);
    request.onerror = () => reject(request.error);
  });
}

async function writeClip(key, blob) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('clips', 'readwrite');
    tx.objectStore('clips').put({ key, blob, savedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Could not save an audio clip.'));
    tx.onabort = () => reject(tx.error || new Error('Audio save was interrupted.'));
  });
}

async function savedKeys(keys) {
  const present = new Set();
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('clips', 'readonly');
      const store = tx.objectStore('clips');
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return resolve();
        if (keys.has(cursor.key)) present.add(cursor.key);
        cursor.continue();
      };
      request.onerror = () => reject(request.error);
    });
  } catch (_) { /* status will explain unsupported storage on download */ }
  return present;
}

async function fetchManifest() {
  try {
    const response = await fetch(MANIFEST_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Audio pack manifest returned ${response.status}.`);
    const data = await response.json();
    manifestByKey = new Map((data.pairs || []).map(item => [item.key, { ...item, url: new URL(item.url, data.baseUrl || response.url).href }]));
    packVersion = data.version != null ? String(data.version) : null;
    let storedVersion = null;
    try { storedVersion = localStorage.getItem(`${STORAGE_PREFIX}audio_pack_version`); } catch (_) {}
    packUpdateAvailable = !!(packVersion && storedVersion !== packVersion);
    return data;
  } catch (error) {
    manifestByKey = new Map();
    return { available: false, error };
  }
}

function setStatus(message, kind = 'info') {
  const el = document.getElementById('listen-status');
  if (!el) return;
  el.textContent = message;
  el.className = `listen-status is-${kind}`;
}

function renderLessonTiles() {
  const root = document.getElementById('listen-lesson-grid');
  if (!root) return;
  const lessons = allLessons();
  root.innerHTML = lessons.map(lesson => {
    const selected = selectedLessons.has(lesson.chapter);
    const uniqueWords = new Map();
    for (const word of lesson.words) if (word.reading && word.meaning_en) uniqueWords.set(pairKey(word), word);
    const uniqueKeys = [...uniqueWords.keys()];
    const complete = uniqueKeys.length > 0 && uniqueKeys.every(key => Number(manifestByKey.get(key)?.durationSeconds) > 0);
    const totalSeconds = complete ? Math.round(uniqueKeys.reduce((sum, key) => sum + Number(manifestByKey.get(key).durationSeconds), 0)) : 0;
    const duration = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
    const wordText = `${uniqueKeys.length} words`;
    const timeText = complete ? `<br>${duration}` : '';
    const aria = complete ? `Lesson ${lesson.label}, ${wordText}, ${duration}` : `Lesson ${lesson.label}, ${wordText}, audio time not ready`;
    return `<button type="button" class="listen-lesson-tile${selected ? ' selected' : ''}" data-lesson="${escapeAttr(lesson.chapter)}" aria-label="${escapeAttr(aria)}" aria-pressed="${selected}" onclick="window.N3Listening.toggleLesson('${escapeAttr(lesson.chapter)}')">
      <span class="listen-tile-badge">${escapeHtml(lesson.label)}</span>
      <span class="listen-tile-details">${escapeHtml(wordText)}${timeText}</span>
      <i class="fa-solid ${selected ? 'fa-circle-check' : 'fa-circle'}" aria-hidden="true"></i>
    </button>`;
  }).join('');
  const countEl = document.getElementById('listen-selected-count');
  const occurrences = selectedOccurrences();
  const unique = selectedUniquePairs().size;
  if (countEl) countEl.textContent = `${selectedLessons.size} lessons · ${occurrences.length} plays · ${unique} clips`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function escapeAttr(value) { return escapeHtml(value).replace(/`/g, '&#96;'); }

const KANJI_RE = /[\u4e00-\u9fff]/;

// Furigana for the word on screen: the book's per-kanji ruby when there is one, else the whole reading.
function termHtml(item) {
  if (item.ruby && /<ruby>/.test(item.ruby)) return item.ruby;
  const term = item.term || '';
  if (KANJI_RE.test(term) && item.reading && !/[／/]/.test(term)) return `<ruby>${escapeHtml(term)}<rt>${escapeHtml(item.reading)}</rt></ruby>`;
  return escapeHtml(term);
}

function renderPlayer() {
  const item = queue[currentIndex];
  const term = document.getElementById('listen-current-term');
  const meaning = document.getElementById('listen-current-meaning');
  const lesson = document.getElementById('listen-current-lesson');
  const previous = document.getElementById('listen-previous');
  const next = document.getElementById('listen-next');
  const toggle = document.getElementById('listen-toggle');
  const player = document.getElementById('listen-audio-player');
  if (term) {
    if (item) term.innerHTML = termHtml(item);
    else term.textContent = 'Ready to listen';
  }
  const romaji = document.getElementById('listen-current-romaji');
  if (romaji) romaji.textContent = item ? kanaToRomaji(item.reading) : '';
  if (meaning) meaning.textContent = item ? item.meaning : '';
  if (lesson) lesson.textContent = item ? `Lesson ${item.lessonLabel} · ${currentIndex + 1} of ${queue.length}` : 'No lesson selected';
  if (previous) previous.disabled = currentIndex <= 0;
  if (next) next.disabled = !queue.length || currentIndex >= queue.length - 1;
  const differs = selectionDiffersFromQueue();
  if (toggle) {
    toggle.disabled = !queue.length;
    if (player && !player.paused) toggle.innerHTML = '<i class="fa-solid fa-pause"></i><span>Pause</span>';
    else if (differs) toggle.innerHTML = `<i class="fa-solid fa-play"></i><span>Play ${escapeHtml(selectedLabelsCompact())}</span>`;
    else toggle.innerHTML = '<i class="fa-solid fa-play"></i><span>Play</span>';
  }
  const note = document.getElementById('listen-selection-note');
  if (note) {
    if (differs) {
      const labels = selectedLabelsCompact();
      const word = selectedLessons.size > 1 ? 'Lessons' : 'Lesson';
      const from = queue[currentIndex]?.lessonLabel;
      note.innerHTML = `<i class="fa-solid fa-circle-info"></i> Selection changed: <b>Play</b> starts ${escapeHtml(word)} ${escapeHtml(labels)} from word 1.${from ? ` Lesson ${escapeHtml(from)} stops.` : ''}`;
      note.hidden = false;
    } else note.hidden = true;
  }
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.playbackState = player && !player.paused ? 'playing' : 'paused'; } catch (_) {}
  }
}

async function loadQueueItem(index, autoPlay = false) {
  if (index < 0 || index >= queue.length) return;
  const player = document.getElementById('listen-audio-player');
  if (!player) return;
  const item = queue[index];
  const blob = await readClip(item.key).catch(() => null);
  if (!blob) {
    currentIndex = index;
    renderPlayer();
    setStatus('This clip is not saved on this device yet. Download the selected lessons audio pack first.', 'warning');
    return;
  }
  if (player.dataset.objectUrl) URL.revokeObjectURL(player.dataset.objectUrl);
  const url = URL.createObjectURL(blob);
  player.dataset.objectUrl = url;
  player.src = url;
  player.playbackRate = Number(document.getElementById('listen-speed')?.value || 1);
  currentIndex = index;
  renderPlayer();
  updateMediaSession(item);
  if (autoPlay) {
    try { await player.play(); setStatus('Playing Japanese, then English.', 'success'); }
    catch (_) { setStatus('Tap Play to start audio. Your browser may require a direct tap.', 'warning'); }
  }
}

function updateMediaSession(item) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `${item.term} · ${item.meaning}`,
      artist: `N3 Listening · Lesson ${item.lessonLabel}`,
      album: 'Nihongo Intermediate',
      artwork: [
        { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }
      ]
    });
    navigator.mediaSession.setActionHandler('play', () => document.getElementById('listen-audio-player')?.play());
    navigator.mediaSession.setActionHandler('pause', () => document.getElementById('listen-audio-player')?.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => previous());
    navigator.mediaSession.setActionHandler('nexttrack', () => next());
    navigator.mediaSession.setActionHandler('seekto', details => {
      const player = document.getElementById('listen-audio-player');
      if (player && details.seekTime != null && Number.isFinite(player.duration)) player.currentTime = Math.min(details.seekTime, player.duration);
    });
  } catch (_) { /* Media Session support varies by browser */ }
}

function updatePositionState() {
  if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
  const player = document.getElementById('listen-audio-player');
  if (!player || !Number.isFinite(player.duration) || player.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: player.duration,
      playbackRate: player.playbackRate || 1,
      position: Math.min(player.currentTime, player.duration)
    });
  } catch (_) { /* position state support varies by browser */ }
}

function getAudioContext() {
  if (!audioContext) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('Web Audio is not available in this browser.');
    audioContext = new Ctx();
  }
  if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  return audioContext;
}

function wavBlobFromChunks(chunks, totalSamples, sampleRate) {
  // chunks are Int16Array pieces; the Blob joins them without making another full copy in memory.
  const dataSize = totalSamples * 2;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeString = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);
  return new Blob([header, ...chunks], { type: 'audio/wav' });
}

// Playback is built from "tracks". Normally several whole lessons are joined into ONE track, so
// moving from one lesson to the next happens inside the audio and never needs a new play() call
// (a new play() after the track ends is what stopped playback between lessons). Very long
// selections are split into tracks of at most MAX_TRACK_ITEMS words, always on a lesson boundary.
// In "repeat this lesson" mode each lesson is its own track so the native loop repeats just that lesson.
const MAX_TRACK_ITEMS = 300;

function buildSegments() {
  segments = [];
  const perLesson = repeatMode === 'lesson';
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    const last = segments[segments.length - 1];
    const sameLesson = last && last.items[last.items.length - 1].chapter === item.chapter;
    const fits = last && last.items.length < MAX_TRACK_ITEMS;
    if (last && (sameLesson || (!perLesson && fits))) last.items.push(item);
    else segments.push({ chapter: item.chapter, lessonLabel: item.lessonLabel, items: [item], queueStart: i, key: `${item.chapter}:${i}:${perLesson ? 'l' : 't'}` });
  }
}

async function ensureSegmentAudio(seg) {
  const cached = segmentAudioCache.get(seg.key);
  if (cached) return cached;
  const ctx = getAudioContext();
  // Decode one clip at a time and keep only 16-bit samples, so a long track never holds
  // every decoded clip (32-bit floats) in memory at once.
  const chunks = [];
  const boundaries = [];
  let total = 0;
  const sampleRate = ctx.sampleRate;
  for (const item of seg.items) {
    const blob = await readClip(item.key);
    if (!blob) throw new Error(`Missing saved clip for ${item.reading}.`);
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const ch0 = buf.getChannelData(0);
    const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
    const pcm = new Int16Array(buf.length);
    for (let i = 0; i < buf.length; i++) {
      const v = Math.max(-1, Math.min(1, ch1 ? (ch0[i] + ch1[i]) / 2 : ch0[i]));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    boundaries.push({ start: total / sampleRate });
    total += pcm.length;
    chunks.push(pcm);
  }
  const entry = { url: URL.createObjectURL(wavBlobFromChunks(chunks, total, sampleRate)), boundaries, duration: total / sampleRate };
  segmentAudioCache.set(seg.key, entry);
  return entry;
}

function evictSegmentCache(keepKeys) {
  for (const [key, entry] of segmentAudioCache) {
    if (keepKeys.has(key)) continue;
    try { URL.revokeObjectURL(entry.url); } catch (_) {}
    segmentAudioCache.delete(key);
  }
}

function currentMergedPos() {
  const player = document.getElementById('listen-audio-player');
  if (!player || !segmentEntry) return 0;
  const t = player.currentTime;
  const b = segmentEntry.boundaries;
  let pos = 0;
  for (let i = 0; i < b.length; i++) { if (b[i].start <= t) pos = i; else break; }
  return pos;
}

function updateMergedWord() {
  if (mergedPlaybackFailed || !segmentEntry || currentSegmentIndex < 0) return;
  const seg = segments[currentSegmentIndex];
  if (!seg) return;
  const qIdx = seg.queueStart + currentMergedPos();
  if (qIdx !== currentIndex && queue[qIdx]) {
    currentIndex = qIdx;
    renderPlayer();
    updateMediaSession(queue[currentIndex]);
  }
  updatePositionState();
}

function seekToBoundary(pos, autoPlay = true) {
  const player = document.getElementById('listen-audio-player');
  if (!player || !segmentEntry) return;
  player.currentTime = (segmentEntry.boundaries[pos]?.start || 0) + 0.01;
  if (autoPlay && player.paused) player.play().catch(() => {});
}

async function loadSegment(segIdx, itemPos = 0, autoPlay = false, handoff = false) {
  const player = document.getElementById('listen-audio-player');
  if (!player || segIdx < 0 || segIdx >= segments.length) return;
  const seg = segments[segIdx];
  currentSegmentIndex = segIdx;
  let entry;
  try {
    setStatus(`Preparing a track of ${seg.items.length} words.`, 'info');
    entry = await ensureSegmentAudio(seg);
  } catch (error) {
    mergedPlaybackFailed = true;
    segmentEntry = null;
    await loadQueueItem(seg.queueStart + itemPos, autoPlay);
    return;
  }
  segmentEntry = entry;
  player.src = entry.url;
  player.playbackRate = Number(document.getElementById('listen-speed')?.value || 1);
  currentIndex = seg.queueStart + itemPos;
  renderPlayer();
  updateMediaSession(queue[currentIndex]);
  player.currentTime = entry.boundaries[itemPos]?.start || 0;
  if (autoPlay) {
    try { await player.play(); setStatus(segments.length > 1 ? `Playing Japanese, then English. Track ${segIdx + 1} of ${segments.length}; the next track starts when this one ends.` : 'Playing Japanese, then English. All selected lessons are one continuous track.', 'success'); }
    catch (_) { setStatus('Tap Play to start audio. Your browser may require a direct tap.', 'warning'); }
  }
  syncLoop();
  if (autoPlay && handoff) {
    // Safety net: if the browser accepted play() but left the new track paused, start it again.
    setTimeout(() => {
      if (currentSegmentIndex === segIdx && player.paused && !player.ended && player.currentTime < 1) player.play().catch(() => {});
    }, 1200);
  }
  const nextSeg = segments[segIdx + 1];
  // Pre-build the wrap-around lesson too, so repeat-all can restart instantly at track end.
  const wrapSeg = !nextSeg && repeatMode === 'all' && segments.length > 1 ? segments[0] : null;
  const prefetchSeg = nextSeg || wrapSeg;
  if (prefetchSeg) ensureSegmentAudio(prefetchSeg).catch(() => {});
  evictSegmentCache(new Set([seg.key, prefetchSeg?.key].filter(Boolean)));
}

function legacyAdvance() {
  if (currentIndex + 1 < queue.length) { loadQueueItem(currentIndex + 1, true); return; }
  if (repeatMode === 'lesson' && segments.length && currentSegmentIndex >= 0) { loadQueueItem(segments[currentSegmentIndex].queueStart, true); return; }
  if (repeatMode !== 'off' && queue.length) { loadQueueItem(0, true); return; }
  renderPlayer();
  setStatus('Listening queue finished.', 'success');
}

function syncLoop() {
  const player = document.getElementById('listen-audio-player');
  if (!player) return;
  // Native loop needs no JS when the track ends, so repeat keeps working with the screen locked.
  player.loop = repeatMode === 'lesson' || (repeatMode === 'all' && segments.length === 1);
}

function onPlayerEnded() {
  if (mergedPlaybackFailed || !segmentEntry || currentSegmentIndex < 0) return legacyAdvance();
  const player = document.getElementById('listen-audio-player');
  if (repeatMode === 'lesson') {
    if (player) { player.currentTime = 0; player.play().catch(() => {}); }
    return;
  }
  if (currentSegmentIndex + 1 < segments.length) { loadSegment(currentSegmentIndex + 1, 0, true, true); return; }
  if (repeatMode === 'all') { loadSegment(0, 0, true, true); return; }
  renderPlayer();
  setStatus('Listening queue finished.', 'success');
}

function previous() {
  if (mergedPlaybackFailed || !segmentEntry || currentSegmentIndex < 0) {
    if (currentIndex > 0) loadQueueItem(currentIndex - 1, true);
    return;
  }
  const player = document.getElementById('listen-audio-player');
  const t = player?.currentTime || 0;
  const pos = currentMergedPos();
  const seg = segments[currentSegmentIndex];
  if (t - (segmentEntry.boundaries[pos]?.start || 0) > 1.5) seekToBoundary(pos);
  else if (pos > 0) seekToBoundary(pos - 1);
  else if (currentSegmentIndex > 0) loadSegment(currentSegmentIndex - 1, seg ? segments[currentSegmentIndex - 1].items.length - 1 : 0, true);
  else seekToBoundary(0);
}

function next() {
  if (mergedPlaybackFailed || !segmentEntry || currentSegmentIndex < 0) {
    if (currentIndex + 1 < queue.length) loadQueueItem(currentIndex + 1, true);
    return;
  }
  const pos = currentMergedPos();
  const seg = segments[currentSegmentIndex];
  if (pos < seg.items.length - 1) seekToBoundary(pos + 1);
  else if (currentSegmentIndex + 1 < segments.length) loadSegment(currentSegmentIndex + 1, 0, true);
  else if (repeatMode === 'all') loadSegment(0, 0, true);
}

export function cycleRepeat() {
  repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'lesson' : 'off';
  try { localStorage.setItem(`${STORAGE_PREFIX}repeat_mode`, repeatMode); } catch (_) {}
  applyRepeatButton();
  const label = repeatMode === 'off' ? 'Repeat off.' : repeatMode === 'all' ? 'Repeat all selected lessons: on.' : 'Repeat the current lesson: on.';
  setStatus(label, 'info');
  rebuildTracksForRepeat();
}

// Repeat mode changes how lessons are grouped into tracks; regroup without stopping playback.
function rebuildTracksForRepeat() {
  if (!queue.length || !segments.length || !segmentEntry || currentSegmentIndex < 0 || mergedPlaybackFailed) return;
  const player = document.getElementById('listen-audio-player');
  const wasPlaying = !!player && !player.paused;
  const before = segments.map(seg => `${seg.queueStart}-${seg.items.length}`).join(',');
  const idx = currentIndex;
  buildSegments();
  const after = segments.map(seg => `${seg.queueStart}-${seg.items.length}`).join(',');
  if (before === after) { currentSegmentIndex = segments.findIndex(seg => idx >= seg.queueStart && idx < seg.queueStart + seg.items.length); return; }
  const segIdx = segments.findIndex(seg => idx >= seg.queueStart && idx < seg.queueStart + seg.items.length);
  if (segIdx >= 0) loadSegment(segIdx, idx - segments[segIdx].queueStart, wasPlaying);
}

function applyRepeatButton() {
  syncLoop();
  const btn = document.getElementById('listen-repeat');
  if (!btn) return;
  btn.classList.toggle('is-on', repeatMode !== 'off');
  btn.innerHTML = repeatMode === 'lesson' ? '<i class="fa-solid fa-repeat"></i><span class="listen-repeat-badge">1</span>' : '<i class="fa-solid fa-repeat"></i>';
  const label = repeatMode === 'off' ? 'Repeat: off' : repeatMode === 'all' ? 'Repeat: all selected lessons' : 'Repeat: current lesson';
  btn.setAttribute('aria-label', label);
  btn.title = label;
}

export function toggleLesson(chapter) {
  chapter = String(chapter);
  if (selectedLessons.has(chapter)) selectedLessons.delete(chapter);
  else selectedLessons.add(chapter);
  persistSelection();
  renderLessonTiles();
  renderPlayer();
}

function persistSelection() {
  try { localStorage.setItem(`${STORAGE_PREFIX}selected_lessons`, JSON.stringify([...selectedLessons])); } catch (_) {}
}

export function selectAll() {
  selectedLessons = new Set(orderedLessonKeys());
  persistSelection();
  renderLessonTiles();
  renderPlayer();
}

export function clearSelection() {
  selectedLessons.clear();
  persistSelection();
  queue = [];
  queueSelection = new Set();
  currentIndex = -1;
  segments = [];
  currentSegmentIndex = -1;
  segmentEntry = null;
  evictSegmentCache(new Set());
  document.getElementById('listen-audio-player')?.pause();
  renderLessonTiles();
  renderPlayer();
}

const BG_ID = 'n3-listening-audio';
const BG_JOB_KEY = '__bgjob__:' + BG_ID;
let bgWatching = false;

async function readRaw(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('clips', 'readonly').objectStore('clips').get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function writeRaw(value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('clips', 'readwrite');
    tx.objectStore('clips').put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function deleteRaw(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('clips', 'readwrite');
    tx.objectStore('clips').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function setDownloadButton(disabled) {
  const button = document.getElementById('listen-download');
  if (button) button.disabled = disabled;
}

async function audioWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(resolve => setTimeout(() => resolve(null), 4000))
    ]);
    return reg && reg.active ? reg.active : null;
  } catch (_) { return null; }
}

// Shows the result of a background save, or follows one that is still running.
// Called when the tab opens and whenever it comes back to the front.
export async function reconcileBackgroundJob() {
  if (bgWatching) return;
  let job = null;
  try { job = await readRaw(BG_JOB_KEY); } catch (_) { return; }
  if (!job) return;
  const stale = !job.done && Date.now() - (job.heartbeat || 0) > 45000;
  if (job.done || stale) {
    await deleteRaw(BG_JOB_KEY).catch(() => {});
    if (job.done && job.outcome === 'success') {
      if (job.version) { try { localStorage.setItem(`${STORAGE_PREFIX}audio_pack_version`, String(job.version)); } catch (_) {} packUpdateAvailable = false; }
      setStatus(`Saved ${job.total} clips. Ready to play.`, 'success');
    } else {
      const have = job.done ? job.saved : await countSavedFor(job);
      setStatus(`Saved ${have} of ${job.total} clips. Tap Save again to finish the rest.`, 'warning');
    }
    downloadBusy = false;
    setDownloadButton(false);
    renderStorageStatus();
    return;
  }
  watchBackground();
}

async function countSavedFor(job) { return job.saved || 0; }

function watchBackground() {
  if (bgWatching) return;
  bgWatching = true;
  downloadBusy = true;
  setDownloadButton(true);
  (async () => {
    for (;;) {
      const job = await readRaw(BG_JOB_KEY).catch(() => null);
      if (!job || job.done || Date.now() - (job.heartbeat || 0) > 45000) break;
      const pct = job.total ? Math.min(99, Math.floor(job.saved / job.total * 100)) : 0;
      setStatus(`Saving audio: ${pct}%. You can leave this tab.`, 'info');
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    bgWatching = false;
    await reconcileBackgroundJob();
  })();
}

async function startBackgroundDownload(entries) {
  const worker = await audioWorker();
  if (!worker) return false;
  try {
    const list = entries.map(([key, item]) => {
      const url = manifestByKey.get(key)?.url;
      if (!url) throw new Error(`Missing audio URL for ${item.reading}.`);
      return { key, url };
    });
    await writeRaw({ key: BG_JOB_KEY, total: list.length, saved: 0, version: packVersion, done: false, heartbeat: Date.now() });
    worker.postMessage({ type: 'n3-save-audio', entries: list, version: packVersion, noStore: packUpdateAvailable });
    watchBackground();
    return true;
  } catch (_) {
    await deleteRaw(BG_JOB_KEY).catch(() => {});
    return false; // fall back to saving inside this tab
  }
}

export async function downloadSelectedAudio() {
  if (downloadBusy) return;
  const uniquePairs = selectedUniquePairs();
  if (!uniquePairs.size) {
    setStatus('Select at least one lesson first.', 'warning');
    return;
  }
  const cache = await savedKeys(new Set(uniquePairs.keys()));
  const missing = [...uniquePairs.keys()].filter(key => !cache.has(key) && !manifestByKey.has(key));
  if (missing.length) {
    setStatus(`The audio pack is not installed for ${missing.length} unique clips. The audio files must be supplied separately from the public app code.`, 'warning');
    return;
  }
  const entries = packUpdateAvailable ? [...uniquePairs] : [...uniquePairs].filter(([key]) => !cache.has(key));
  if (!entries.length) {
    setStatus(`All ${uniquePairs.size} clips are already saved on this device.`, 'success');
    return;
  }
  if (await startBackgroundDownload(entries)) return;

  // Fallback (browser without Background Fetch): save inside this tab, several clips at a time.
  downloadBusy = true;
  setDownloadButton(true);
  let saved = 0;
  try {
    let next = 0;
    const worker = async () => {
      while (next < entries.length) {
        const [key, item] = entries[next++];
        const source = manifestByKey.get(key)?.url;
        if (!source) throw new Error(`Missing audio URL for ${item.reading}.`);
        const response = await fetch(source, { cache: packUpdateAvailable ? 'no-store' : 'default' });
        if (!response.ok) throw new Error(`Audio fetch returned ${response.status} for ${item.reading}.`);
        const blob = await response.blob();
        if (!blob.size) throw new Error(`Empty audio file for ${item.reading}.`);
        await writeClip(key, blob);
        saved += 1;
        setStatus(`Saving audio: ${saved} of ${entries.length} clips. Keep this tab open until it finishes.`, 'info');
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, entries.length) }, worker));
    if (packVersion) { try { localStorage.setItem(`${STORAGE_PREFIX}audio_pack_version`, packVersion); } catch (_) {} packUpdateAvailable = false; }
    setStatus(`Saved ${uniquePairs.size} unique clips for ${selectedOccurrences().length} lesson plays on this device.`, 'success');
  } catch (error) {
    setStatus(`Audio save stopped: ${error.message}`, 'error');
  } finally {
    downloadBusy = false;
    setDownloadButton(false);
    renderStorageStatus();
  }
}

export async function startPlayback() {
  const occurrences = selectedOccurrences();
  if (!occurrences.length) {
    setStatus('Select one or more lessons to build the listening queue.', 'warning');
    return;
  }
  queue = occurrences;
  queueSelection = new Set(selectedLessons);
  const keys = new Set(queue.map(item => item.key));
  const present = await savedKeys(keys);
  if (packUpdateAvailable && present.size) {
    renderPlayer();
    setStatus('New listening audio is available. Tap "Save selected audio" to update, then play.', 'warning');
    return;
  }
  const absent = [...keys].filter(key => !present.has(key)).length;
  if (absent) {
    renderPlayer();
    setStatus(`${absent} unique clips are not saved yet. Download audio before starting playback.`, 'warning');
    return;
  }
  currentIndex = 0;
  mergedPlaybackFailed = false;
  segmentEntry = null;
  buildSegments();
  await loadSegment(0, 0, true);
  renderPlayer();
}

export function setSpeed(value) {
  const player = document.getElementById('listen-audio-player');
  const speed = Number(value) || 1;
  if (player) player.playbackRate = speed;
  const label = document.getElementById('listen-speed-label');
  if (label) label.textContent = `${speed.toFixed(2).replace(/0$/, '')}×`;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function seek(percent) {
  const player = document.getElementById('listen-audio-player');
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  if (player && Number.isFinite(player.duration) && player.duration > 0) {
    player.currentTime = player.duration * p / 100;
  }
}

function updateProgress() {
  const player = document.getElementById('listen-audio-player');
  if (!player) return;
  const progress = document.getElementById('listen-progress');
  const current = document.getElementById('listen-time-current');
  const total = document.getElementById('listen-time-total');
  if (progress) progress.value = Number.isFinite(player.duration) && player.duration > 0 ? String(player.currentTime / player.duration * 100) : '0';
  if (current) current.textContent = formatTime(player.currentTime);
  if (total) total.textContent = formatTime(player.duration);
  updateMergedWord();
}

export async function togglePlayback() {
  const player = document.getElementById('listen-audio-player');
  if (!player) return;
  if (!queue.length || currentIndex < 0) return startPlayback();
  if (player.paused && selectionDiffersFromQueue()) return startPlayback();
  if (player.paused) {
    try { await player.play(); setStatus('Playing Japanese, then English.', 'success'); }
    catch (_) { setStatus('Tap Play again to start audio.', 'warning'); }
  } else player.pause();
  renderPlayer();
}

async function renderStorageStatus() {
  const countEl = document.getElementById('listen-storage-count');
  if (!countEl) return;
  try {
    const db = await openDb();
    const count = await new Promise((resolve, reject) => {
      const tx = db.transaction('clips', 'readonly');
      const request = tx.objectStore('clips').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).then(async total => ((await readRaw(BG_JOB_KEY).catch(() => null)) ? total - 1 : total));
    countEl.textContent = packUpdateAvailable && count > 0
      ? `${count.toLocaleString()} clips saved on this device · update available`
      : `${count.toLocaleString()} clips saved on this device`;
  } catch (_) {
    countEl.textContent = 'Offline audio storage is not available in this browser';
  }
}

export async function initListening() {
  try {
    const saved = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}selected_lessons`) || '[]');
    selectedLessons = new Set(saved.map(String));
  } catch (_) { selectedLessons = new Set(); }
  try {
    const mode = localStorage.getItem(`${STORAGE_PREFIX}repeat_mode`);
    repeatMode = ['off', 'all', 'lesson'].includes(mode) ? mode : 'off';
  } catch (_) { repeatMode = 'off'; }
  applyRepeatButton();
  const data = await fetchManifest();
  setStatus(data.available ? `${data.pairs?.length || 0} audio clips available.` : 'Audio pack unavailable.', data.available ? 'info' : 'warning');
  renderLessonTiles();
  renderPlayer();
  renderStorageStatus();
  reconcileBackgroundJob();
  if (!window.__n3ListenVisBound) {
    window.__n3ListenVisBound = true;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reconcileBackgroundJob(); });
  }
  const player = document.getElementById('listen-audio-player');
  if (player && !player.dataset.bound) {
    player.dataset.bound = '1';
    player.addEventListener('play', renderPlayer);
    player.addEventListener('pause', renderPlayer);
    player.addEventListener('timeupdate', updateProgress);
    player.addEventListener('loadedmetadata', updateProgress);
    player.addEventListener('ended', onPlayerEnded);
    player.addEventListener('error', () => setStatus('This saved audio file could not be played.', 'error'));
  }
}

export function renderListening() {
  if (!generatedLessons.length) generatedLessons = allLessons();
  renderLessonTiles();
  renderPlayer();
}

if (typeof window !== 'undefined') {
  window.N3Listening = { toggleLesson, selectAll, clearSelection, downloadSelectedAudio, startPlayback, togglePlayback, seek, setSpeed, previous, next, initListening, cycleRepeat };
}
