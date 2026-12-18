/* =======================================================
   NIHONGO INTERMEDIATE - intro.js
   A first-visit introduction for a brand new learner, and
   nothing else. Everything here is keyed on the device
   having no history: no saved progress, no activity log,
   no gist configured, no earlier introduction. A device with
   any of those sees none of it, and the flag is set the first
   time it shows, so it never returns.
   ======================================================= */

const STATE_KEY = 'n3_intro_v1';

// Set once at boot: true only for a device with no history at all.
let enabled = false;

const STATS_KEY = 'nihongo_intermediate_stats_v1';
const DAYLOG_KEY = 'nihongo_intermediate_daylog_v1';
const ROUNDS_KEY = 'n3_round_log_v1';
const READING_KEY = 'n3_reading_attempts_v1';
const PAT_KEY = 'n3_github_pat';
const GIST_ID_KEY = 'n3_gist_id';

const HINTS = {
  today: 'Today is the dashboard: what is due, your streak, and the last 30 days.',
  vocab: 'Vocabulary: pick lessons below, then Flashcards. Learn shows the answer, Test hides it.',
  kanji: 'Kanji: the same lesson picker, plus a multiple-choice Kanji Test.',
  listen: 'Listening: play a lesson\'s words and follow the audio.',
  grammar: 'Grammar: Learn, then Drill, then Test. The Guided route does that order for you.',
  reading: 'Reading: short passages, questions and a translation toggle.',
  test: 'Tests and mocks: class tests, question banks and timed mock exams.',
  'hard-words': 'Weak points: every word you keep getting wrong, in one list.',
  'class-track': 'Class progress: what your course has covered, lesson by lesson.',
  me: 'Settings: save your progress to an account, back it up, and change preferences.'
};

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (_) { return {}; }
}

function saveState(next) {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(next)); } catch (_) { /* storage blocked */ }
}

function countOf(key, expectArray) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const value = JSON.parse(raw);
    if (expectArray) return Array.isArray(value) ? value.length : 0;
    return value && typeof value === 'object' ? Object.keys(value).length : 0;
  } catch (_) { return 0; }
}

/* A device counts as having history when anything a returning learner would
   have is present. Anything at all means the introduction stays away. */
export function hasHistory() {
  const state = loadState();
  if (state.done) return true;
  try {
    if (localStorage.getItem(PAT_KEY) && localStorage.getItem(GIST_ID_KEY)) return true;
  } catch (_) { /* ignore */ }
  if (countOf(STATS_KEY, false) > 0) return true;
  if (countOf(DAYLOG_KEY, false) > 0) return true;
  if (countOf(ROUNDS_KEY, true) > 0) return true;
  if (countOf(READING_KEY, true) > 0) return true;
  return false;
}

function injectStyle() {
  if (document.getElementById('n3i-style')) return;
  const style = document.createElement('style');
  style.id = 'n3i-style';
  style.textContent = `
  .n3i-card{margin:.9rem 0 1rem;padding:1rem 1rem .9rem;border:1px solid rgba(212,175,106,.45);border-radius:16px;background:linear-gradient(180deg,#161c2c,#111623);box-shadow:0 10px 26px rgba(0,0,0,.32)}
  .n3i-card h3{margin:0 0 .3rem;font-size:1rem;color:var(--text)}
  .n3i-card p{margin:0 0 .55rem;font-size:.82rem;line-height:1.5;color:#a6adc2}
  .n3i-steps{margin:.1rem 0 .8rem;padding:0;list-style:none}
  .n3i-steps li{display:flex;gap:.5rem;font-size:.8rem;line-height:1.45;color:#c7cddd;margin:.25rem 0}
  .n3i-note{margin:.1rem 0 .8rem;font-size:.74rem;line-height:1.4;color:#8f97ab}
  .n3i-num{flex:0 0 18px;height:18px;border-radius:50%;background:rgba(212,175,106,.16);color:var(--accent);font-size:.66rem;font-weight:800;display:flex;align-items:center;justify-content:center;margin-top:.1rem}
  .n3i-actions{display:flex;gap:.5rem;flex-wrap:wrap}
  .n3i-btn{border:1px solid var(--border-strong);background:transparent;color:var(--text);border-radius:10px;padding:.5rem .9rem;font:inherit;font-size:.8rem;font-weight:600;cursor:pointer}
  .n3i-btn.primary{background:var(--accent);border-color:var(--accent);color:#171204}
  .n3i-hint{display:flex;align-items:flex-start;gap:.55rem;margin:.5rem 0 .85rem;padding:.6rem .7rem;border:1px solid rgba(212,175,106,.3);border-radius:12px;background:rgba(212,175,106,.07)}
  .n3i-hint p{margin:0;font-size:.78rem;line-height:1.45;color:#c7cddd;flex:1}
  .n3i-x{border:0;background:none;color:var(--text-muted);font-size:1rem;line-height:1;cursor:pointer;padding:.1rem .2rem}
  @media(max-width:900px){.n3i-hint{padding-right:.6rem}.n3i-x{display:none}}
  .n3i-gtable{width:100%;border-collapse:collapse;margin:.2rem 0 .1rem}
  .n3i-gtable tr{border-bottom:1px solid var(--border)}
  .n3i-gtable tr:last-child{border-bottom:0}
  .n3i-gtable th{width:64px;text-align:left;vertical-align:top;padding:.42rem 0;font-size:.78rem;font-weight:700}
  .n3i-gtable td{vertical-align:top;padding:.42rem 0;font-size:.75rem;line-height:1.45;color:#c7cddd}
  .n3i-gtable .g-again{color:#f87171}
  .n3i-gtable .g-hard{color:#fbbf24}
  .n3i-gtable .g-good{color:#4ade80}
  .n3i-gtable .g-easy{color:#60a5fa}
  .n3i-gfoot{margin:.6rem 0 0;font-size:.72rem;line-height:1.45;color:var(--text-dim)}
  .n3i-grade-q{width:26px;height:26px;border-radius:50%;border:1px solid var(--border-strong);background:transparent;color:var(--text-muted);font:inherit;font-size:.78rem;font-weight:700;cursor:pointer;line-height:1}
  .n3i-grade-q[aria-expanded="true"]{color:var(--accent);border-color:var(--accent)}
  .n3i-ab{margin:.4rem 0 0;font-size:.76rem;line-height:1.45;color:#a6adc2;border-left:2px solid rgba(212,175,106,.5);padding-left:.55rem}
  .n3i-overlay{position:fixed;inset:0;z-index:9997;background:rgba(4,6,12,.74);display:flex;align-items:flex-end;justify-content:center}
  @media(min-width:700px){.n3i-overlay{align-items:center;padding:1rem}}
  .n3i-sheet{width:100%;max-width:460px;max-height:86vh;overflow:auto;background:var(--bg2);border:1px solid var(--border-strong);border-radius:20px 20px 0 0;padding:1.05rem 1.05rem 1.3rem;color:var(--text)}
  @media(min-width:700px){.n3i-sheet{border-radius:18px}}
  .n3i-grab{width:38px;height:4px;border-radius:2px;background:rgba(255,255,255,.18);margin:0 auto .8rem}
  .n3i-sheet h3{margin:0 0 .2rem;font-size:1.05rem}
  .n3i-sheet .n3i-sub{margin:0 0 .8rem;font-size:.8rem;color:var(--text-muted);line-height:1.5}
  .n3i-group{margin:.9rem 0 .2rem;font-size:.68rem;letter-spacing:.08em;text-transform:uppercase;color:var(--text-dim);font-weight:800}
  .n3i-item{display:flex;gap:.55rem;padding:.4rem 0;border-bottom:1px solid var(--border)}
  .n3i-item:last-child{border-bottom:0}
  .n3i-item b{display:block;font-size:.82rem;font-weight:600;color:var(--text)}
  .n3i-item span{display:block;font-size:.76rem;color:var(--text-muted);line-height:1.45}
  `;
  document.head.appendChild(style);
}

/* ---------- the start card on Home ---------- */
function renderStartCard() {
  const state = loadState();
  if (state.cardShown || document.getElementById('n3i-card')) return;
  const home = document.getElementById('view-home');
  const strip = document.getElementById('home-status-strip');
  if (!home) return;
  const card = document.createElement('div');
  card.className = 'n3i-card';
  card.id = 'n3i-card';
  card.innerHTML = `
    <h3>First time here?</h3>
    <p>One workbench for the N3 books. It decides what you review each day from how you graded the cards.</p>
    <ul class="n3i-steps">
      <li><span class="n3i-num">1</span><span>Pick your lessons on this screen.</span></li>
      <li><span class="n3i-num">2</span><span>Study the flashcards and grade each one honestly.</span></li>
      <li><span class="n3i-num">3</span><span>Come back to Today: it lists only what is due.</span></li>
    </ul>
    <p class="n3i-note">Something broken or missing? There is a feedback box in Settings &amp; data.</p>
    <div class="n3i-actions">
      <button class="n3i-btn primary" id="n3i-start">Start with Lesson 1</button>
      <button class="n3i-btn" id="n3i-dismiss">Got it</button>
    </div>`;
  if (strip && strip.parentNode === home) strip.insertAdjacentElement('afterend', card);
  else home.insertBefore(card, home.firstChild);
  document.getElementById('n3i-dismiss').onclick = () => {
    saveState({ ...loadState(), done: true, cardShown: true });
    card.remove();
  };
  document.getElementById('n3i-start').onclick = () => {
    saveState({ ...loadState(), done: true, cardShown: true });
    card.remove();
    // Select Lesson 1 part A, then start the session with the same call the
    // Flashcards button makes. (The tile's own label lives in its aria-label,
    // which is why matching on its text used to find nothing.)
    try {
      const segA = document.querySelector('.home-lesson-ab-seg[data-selkey="1"]');
      if (segA && segA.getAttribute('aria-pressed') !== 'true') window.toggleChapterSelection('1');
    } catch (_) {}
    try { window.startSelectedLessonRun(); } catch (_) {}
  };
}

/* ---------- one-line hints, once per tab ---------- */
const HINT_TARGETS = {
  today: () => document.getElementById('view-today'),
  vocab: () => document.getElementById('view-vocab'),
  kanji: () => document.getElementById('view-kanji'),
  listen: () => document.getElementById('view-listen'),
  grammar: () => document.getElementById('view-grammar'),
  reading: () => document.getElementById('view-reading'),
  test: () => document.getElementById('view-test'),
  'hard-words': () => document.getElementById('view-hard-words'),
  'class-track': () => document.getElementById('view-class-track'),
  me: () => document.getElementById('view-me')
};

function renderHint(viewId) {
  const state = loadState();
  if (!state.done) return;                       // the start card is still the introduction
  const seen = state.hints || {};
  if (seen[viewId]) return;
  const text = HINTS[viewId];
  const host = HINT_TARGETS[viewId] && HINT_TARGETS[viewId]();
  if (!text || !host) return;
  if (host.querySelector('.n3i-hint')) return;
  const bar = document.createElement('div');
  bar.className = 'n3i-hint';
  bar.innerHTML = `<p>${text}</p><button class="n3i-x" aria-label="Dismiss hint">×</button>`;
  bar.querySelector('.n3i-x').onclick = () => {
    const next = loadState();
    next.hints = { ...(next.hints || {}), [viewId]: 1 };
    saveState(next);
    bar.remove();
  };
  // The floating sync pill sits at the top right of most views on a phone and
  // would cover the bar, so the bar steps below it when that pill is visible.
  try {
    const pill = document.getElementById('n3sync-mobile');
    const pillVisible = pill && getComputedStyle(pill).display !== 'none';
    if (pillVisible && window.matchMedia('(max-width: 900px)').matches) {
      bar.style.marginTop = '2.5rem';
    }
  } catch (_) { /* layout hint only */ }
  host.insertBefore(bar, host.firstChild);
  // Recorded straight away: the hint is shown once, whether or not it is dismissed.
  saveState({ ...state, hints: { ...seen, [viewId]: 1 } });
}

/* ---------- the grade row: what the four buttons actually do ----------
   Measured from js/srs.js (updateItemStats) with js/config.js at their shipped
   values: a correct answer walks STEPS_DAYS 0,1,3,7,14,30 and then multiplies
   the current gap by the ease factor (2.5 by default); Easy skips one step and
   adds 0.15 to ease, Hard takes 0.15 off and repeats the same step, Again puts
   the card back in 10 minutes and drops its gap to a relearn base. Everything
   is then capped by examCapDays(). */
const GRADE_ROWS = [
  ['again', 'Again', 'You did not know it. Back in 10 minutes, and the card drops to a short gap so it comes round again soon.'],
  ['hard', 'Hard', 'You got it, but it took effort. About 20% longer than the gap it just had, staying on the same step.'],
  ['good', 'Good', 'You knew it. One step up the ladder: 1, then 3, 7, 14, 30 days.'],
  ['easy', 'Easy', 'Instant. Two steps up, so 3 jumps to 7, 7 to 14, and 14 to 30 days.']
];

function gradeTableHTML() {
  const rows = GRADE_ROWS.map(([cls, name, line]) =>
    `<tr><th class="g-${cls}">${name}</th><td>${line}</td></tr>`).join('');
  return `<table class="n3i-gtable"><tbody>${rows}</tbody></table>
    <p class="n3i-gfoot">A brand-new card first repeats inside the session until you get it right twice, then joins the ladder. Past 30 days the gap multiplies by about 2.5 each time, and nothing is scheduled past the exam date you set in Settings, if you set one.</p>`;
}

/* The same table, one tap away for the rest of the session. It lives in the
   card header beside the audio and hard-item buttons, so the four grade
   buttons keep the exact size and place they had before this existed. */
function ensureHeaderHelp() {
  const top = document.querySelector('#view-study .flashcard-top');
  if (!top) return;
  const row = top.querySelector('div[style*="flex"]') || top;
  if (row.querySelector('#n3i-grade-q')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'n3i-grade-q';
  btn.className = 'btn-sm btn-ghost n3i-q-btn';
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-label', 'What do the grade buttons mean?');
  btn.setAttribute('title', 'What the four buttons do');
  btn.textContent = '?';
  btn.onclick = e => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (document.getElementById('n3i-overlay')) return;
    btn.setAttribute('aria-expanded', 'true');
    openGradeSheet({ label: 'Got it', onClose: () => btn.setAttribute('aria-expanded', 'false') });
  };
  row.appendChild(btn);
}

/* The study view is rebuilt for every card, so watch it and put the button
   back each time rather than holding one node. */
function watchGradeRow() {
  const view = document.getElementById('view-study');
  if (!view) return;
  const sync = () => {
    const controls = document.getElementById('grade-controls');
    if (controls && controls.getBoundingClientRect().height > 0) ensureHeaderHelp();
  };
  new MutationObserver(sync).observe(view, { attributes: true, attributeFilter: ['style'], childList: true, subtree: true });
  sync();
}

/* ---------- the grade sheet: once before the first session, then on demand ---------- */
function openGradeSheet({ label = 'Got it', onClose = null } = {}) {
  injectStyle();
  const existing = document.getElementById('n3i-overlay');
  if (existing) { if (onClose) onClose(); return; }
  const overlay = document.createElement('div');
  overlay.className = 'n3i-overlay';
  overlay.id = 'n3i-overlay';
  overlay.innerHTML = `
    <div class="n3i-sheet" role="dialog" aria-modal="true" aria-label="What the four buttons do">
      <div class="n3i-grab"></div>
      <h3>What the four buttons do</h3>
      <p class="n3i-sub">Each card comes back when you are about to forget it. The button you tap decides how far away that is.</p>
      ${gradeTableHTML()}
      <div class="n3i-actions" style="margin-top:.9rem">
        <button class="n3i-btn primary" id="n3i-grade-start">${label}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => { overlay.remove(); if (onClose) onClose(); };
  document.getElementById('n3i-grade-start').onclick = close;
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
}

function showGradeIntro(next) {
  openGradeSheet({ label: 'Start studying', onClose: next });
}

/* Wraps the ways a session can start, so the screen shows once and only for a
   device that has never studied. */
function wrapSessionStarts() {
  ['startSelectedLessonRun', 'startSelectedLessonTestRun', 'startStudy'].forEach(name => {
    const original = window[name];
    if (typeof original !== 'function' || original.__n3IntroWrapped) return;
    const wrapped = function (...args) {
      const state = loadState();
      if (state.gradeIntro) return original.apply(this, args);
      saveState({ ...state, gradeIntro: 1 });
      showGradeIntro(() => original.apply(this, args));
      return undefined;
    };
    wrapped.__n3IntroWrapped = true;
    window[name] = wrapped;
  });
}

/* ---------- the A and B switch on Home ---------- */
const AB_TEXT = 'A shows the kanji first, B shows the kana first, Both mixes them. Either way the answer stays hidden until you tap.';

function watchPartToggle() {
  const group = document.getElementById('hrd-part');
  if (!group) return;
  group.addEventListener('click', () => {
    const state = loadState();
    if (state.abHinted) return;
    if (document.getElementById('n3i-ab-hint')) return;
    const row = group.closest('.hrd-row');
    if (!row) return;
    const line = document.createElement('p');
    line.className = 'n3i-ab';
    line.id = 'n3i-ab-hint';
    line.textContent = AB_TEXT;
    row.insertAdjacentElement('afterend', line);
    saveState({ ...state, abHinted: true });
    setTimeout(() => { const el = document.getElementById('n3i-ab-hint'); if (el) el.remove(); }, 12000);
  }, { capture: true });
}

/* ---------- How this works, always available under More ---------- */
const GUIDE = [
  ['Study', [
    ['Vocabulary', 'Lesson picker, then flashcards in Learn or Test mode. Session sizes 10, 20, 50 or all.'],
    ['Kanji', 'The same drilling over the 443 target kanji, plus a multiple-choice Kanji Test.'],
    ['Listening', 'Play a lesson\'s words with the audio clips that ship with the app.'],
    ['Grammar', '83 patterns: Learn, Drill, Test, or the Guided route that runs them in order.'],
    ['Reading', '54 lessons of passages with questions, furigana and translations.'],
    ['Tests & mocks', 'Class tests, question banks and timed mock exams, scored with a pass estimate.']
  ]],
  ['Keep track', [
    ['Today', 'Due count, streak, and a 30-day heatmap. The only screen you need on a busy day.'],
    ['Weak points', 'Everything you have marked Hard or keep missing, in one drill.'],
    ['Class progress', 'What your course has covered, lesson by lesson.'],
    ['Review all due', 'One mixed session across vocabulary, kanji and grammar.']
  ]],
  ['Keep it safe', [
    ['Save your progress', 'Optional Google sign-in keeps progress on every device, no token needed.'],
    ['GitHub gist', 'The advanced option: your own private gist, with your own token.'],
    ['Backup', 'Export the whole app state to a file, and restore it later.']
  ]]
];

export function openIntroGuide() {
  if (document.getElementById('n3i-overlay')) return;
  injectStyle();
  const overlay = document.createElement('div');
  overlay.className = 'n3i-overlay';
  overlay.id = 'n3i-overlay';
  const groups = GUIDE.map(([title, items]) => `
    <div class="n3i-group">${title}</div>
    ${items.map(([name, line]) => `<div class="n3i-item"><div><b>${name}</b><span>${line}</span></div></div>`).join('')}
  `).join('');
  overlay.innerHTML = `
    <div class="n3i-sheet" role="dialog" aria-modal="true" aria-label="How this works">
      <div class="n3i-grab"></div>
      <h3>How this works</h3>
      <p class="n3i-sub">Every part of the app in one place. Nothing here needs setting up before you can study.</p>
      ${groups}
      <div class="n3i-actions" style="margin-top:.9rem">
        <button class="n3i-btn primary" id="n3i-guide-close">Close</button>
      </div>
    </div>`;
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);
  document.getElementById('n3i-guide-close').onclick = () => overlay.remove();
}

/* ---------- wiring ---------- */
export function introOnView(viewId) {
  try {
    if (!enabled) return;                               // a device with history sees nothing
    if (viewId === 'today' || viewId === 'home') renderStartCard();
    renderHint(viewId);
  } catch (_) { /* the introduction must never break the app */ }
}

export function initIntro() {
  if (hasHistory()) return;          // a returning device sees nothing at all
  enabled = true;
  injectStyle();
  window.__n3IntroView = introOnView;
  window.openIntroGuide = openIntroGuide;
  if (document.getElementById('view-home')) renderStartCard();
  watchGradeRow();
  watchPartToggle();
  wrapSessionStarts();
}
