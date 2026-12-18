/* =======================================================
   NIHONGO INTERMEDIATE - cloud-sync.js
   Optional Google sign-in with per-user progress in the
   app's own store. Nothing here is required: without it the
   app saves on the device exactly as before, and the GitHub
   Gist stays available as the advanced option.

   The payload is the same compressed text the Gist path
   writes, wrapped with the activity log, so both routes
   merge with identical rules.
   ======================================================= */

import { STORAGE_KEY } from './config.js';
import { state } from './state.js';
import {
  serializeStats, parseRemoteStats, mergeStats, mergeDaylogMax, refreshViews
} from './gist-sync.js?v=20261207-rlog';
import { loadDaylog } from './daylog.js';
import { loadAttempts, mergeAttempts, parseAttemptsText } from './reading-times.js';
import { loadRounds, mergeRounds, parseRoundsText } from './round-log.js?v=20261207-round-log2';

const DISMISS_KEY = 'n3_cloud_prompt_dismissed_v1';
const PAT_KEY = 'n3_github_pat';
const GIST_ID_KEY = 'n3_gist_id';
const PUSH_DEBOUNCE_MS = 8000;

let info = { enabled: false, clientId: '', user: null };
let started = false;
let sheetOpen = false;
let gisPromise = null;
let pushTimer = null;
let pushing = false;
let dirty = false;
let lastPushedStats = '';
let statusKind = 'idle';
let statusText = '';

const $ = id => document.getElementById(id);

/* ---------- status line ---------- */
function setCloudStatus(kind, text) {
  statusKind = kind;
  statusText = text;
  const els = document.querySelectorAll('[data-n3-cloud-state]');
  els.forEach(el => {
    el.className = `n3c-state n3c-${kind}`;
    el.textContent = text;
    el.title = text;
  });
}

/* ---------- payload ---------- */
async function buildPayload() {
  return JSON.stringify({
    v: 1,
    app: 'nihongo-n3',
    savedAt: new Date().toISOString(),
    stats: await serializeStats(),
    daylog: loadDaylog(),
    readingTimes: loadAttempts(),
    roundLog: loadRounds(),
  });
}

async function push(force = false) {
  if (!info.user || pushing) return false;
  const payload = await buildPayload();
  let envelope = null;
  try { envelope = JSON.parse(payload); } catch (_) { return false; }
  // The envelope carries a fresh timestamp on every build, so the comparison
  // that matters is the progress itself: nothing to send if it is unchanged.
  if (!force && envelope.stats === lastPushedStats) { dirty = false; return true; }
  pushing = true;
  setCloudStatus('saving', 'Saving…');
  try {
    const res = await fetch('/api/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: payload }),
    });
    if (res.status === 401) { info.user = null; renderAccount(); return false; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    lastPushedStats = envelope.stats;
    dirty = false;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setCloudStatus('ok', `Saved ${time}`);
    return true;
  } catch (e) {
    setCloudStatus('error', navigator.onLine ? 'Save failed · will retry' : 'Offline · saved on this device');
    return false;
  } finally {
    pushing = false;
  }
}

function schedulePush(delay = PUSH_DEBOUNCE_MS) {
  if (!info.user) return;
  dirty = true;
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; push(); }, delay);
}

export async function pullAndMerge() {
  try {
    const res = await fetch('/api/progress', { cache: 'no-store' });
    if (res.status === 401) { info.user = null; return false; }
    if (!res.ok) return false;
    const { data } = await res.json();
    if (!data) return false;
    let envelope;
    try { envelope = JSON.parse(data); } catch (_) { return false; }
    if (!envelope || typeof envelope !== 'object') return false;
    let changed = false;
    if (envelope.stats) {
      try {
        const remote = await parseRemoteStats(envelope.stats);
        if (mergeStats(remote)) changed = true;
      } catch (_) { /* a damaged remote copy never replaces local progress */ }
    }
    if (envelope.daylog && mergeDaylogMax(JSON.stringify(envelope.daylog))) changed = true;
    if (envelope.readingTimes && mergeAttempts(parseAttemptsText(JSON.stringify(envelope.readingTimes)))) changed = true;
    if (envelope.roundLog && mergeRounds(parseRoundsText(JSON.stringify(envelope.roundLog)))) changed = true;
    if (changed) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.stats));
      refreshViews();
    }
    lastPushedStats = typeof envelope.stats === 'string' ? envelope.stats : '';
    return changed;
  } catch (_) { return false; }
}

/* ---------- Google Identity Services ---------- */
function loadGIS() {
  if (window.google && window.google.accounts) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => { gisPromise = null; reject(new Error('google sign-in did not load')); };
    document.head.appendChild(s);
  });
  return gisPromise;
}

async function renderGoogleButton(el) {
  if (!el) return;
  try {
    await loadGIS();
    window.google.accounts.id.initialize({ client_id: info.clientId, callback: onCredential, ux_mode: 'popup' });
    window.google.accounts.id.renderButton(el, {
      theme: 'filled_black', size: 'large', text: 'continue_with', shape: 'pill', width: 280
    });
  } catch (_) {
    el.textContent = 'Google sign-in could not load. Check your connection.';
  }
}

async function onCredential(response) {
  const msg = $('n3c-msg');
  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential }),
    });
    if (!res.ok) throw new Error('sign-in rejected');
    const body = await res.json();
    info.user = body.user;
    closeSheet();
    const changed = await pullAndMerge();
    if (changed) { sessionStorage.setItem('n3_cloud_just_merged', '1'); location.reload(); return; }
    renderAccount();
    await push(true);
  } catch (_) {
    if (msg) { msg.textContent = 'That did not work. Please try again.'; msg.className = 'n3c-err'; }
  }
}

async function signOut() {
  if (!window.confirm('Sign out? This device keeps the progress it has; the saved copy stays in your account.')) return;
  try { await push(true); } catch (_) {}
  try { await fetch('/api/auth', { method: 'DELETE' }); } catch (_) {}
  info.user = null;
  lastPushedStats = '';
  renderAccount();
  setCloudStatus('idle', 'Not signed in');
}

/* ---------- UI ---------- */
function injectStyle() {
  if ($('n3c-style')) return;
  const style = document.createElement('style');
  style.id = 'n3c-style';
  style.textContent = `
  .n3c-row{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.85rem 1rem;margin:.6rem 0;border:1px solid var(--border);border-radius:14px;background:rgba(255,255,255,.03)}
  .n3c-row-main{min-width:0}
  .n3c-row h4{margin:0;font-size:.9rem;font-weight:600;color:var(--text)}
  .n3c-row p{margin:.15rem 0 0;font-size:.78rem;color:var(--text-muted);line-height:1.4}
  .n3c-state{font-size:.72rem;font-weight:700;white-space:nowrap}
  .n3c-state.n3c-idle{color:var(--text-muted)}
  .n3c-state.n3c-saving{color:#fbbf24}
  .n3c-state.n3c-ok{color:#22d3a4}
  .n3c-state.n3c-error{color:#f87171}
  .n3c-btn{border:1px solid var(--border-strong);background:transparent;color:var(--text);border-radius:10px;padding:.5rem .9rem;font:inherit;font-size:.8rem;font-weight:600;cursor:pointer;white-space:nowrap}
  .n3c-btn.primary{background:var(--accent);border-color:var(--accent);color:#171204}
  .n3c-overlay{position:fixed;inset:0;z-index:9998;background:rgba(4,6,12,.72);display:flex;align-items:flex-end;justify-content:center;padding:0}
  @media(min-width:700px){.n3c-overlay{align-items:center;padding:1rem}}
  .n3c-sheet{width:100%;max-width:440px;background:var(--bg2);border:1px solid var(--border-strong);border-radius:20px 20px 0 0;padding:1.15rem 1.1rem 1.35rem;color:var(--text);box-shadow:0 -10px 40px rgba(0,0,0,.5)}
  @media(min-width:700px){.n3c-sheet{border-radius:18px}}
  .n3c-grab{width:38px;height:4px;border-radius:2px;background:rgba(255,255,255,.18);margin:0 auto .9rem}
  .n3c-sheet h3{margin:0 0 .35rem;font-size:1.05rem}
  .n3c-sheet p{margin:0 0 .85rem;font-size:.84rem;color:var(--text-muted);line-height:1.5}
  .n3c-gbtn{display:flex;justify-content:center;min-height:44px;margin:.2rem 0 .6rem}
  .n3c-link{background:none;border:0;color:var(--text-muted);font:inherit;font-size:.8rem;text-decoration:underline;cursor:pointer;padding:.4rem 0;display:block;margin:0 auto}
  .n3c-err{color:#f87171;font-size:.8rem;margin:.3rem 0 0}
  `;
  document.head.appendChild(style);
}

function closeSheet() {
  const el = $('n3c-overlay');
  if (el) el.remove();
  sheetOpen = false;
}

function openSheet() {
  if (sheetOpen || !info.enabled) return;
  sheetOpen = true;
  const overlay = document.createElement('div');
  overlay.className = 'n3c-overlay';
  overlay.id = 'n3c-overlay';
  overlay.innerHTML = `
    <div class="n3c-sheet" role="dialog" aria-modal="true" aria-label="Save your progress">
      <div class="n3c-grab"></div>
      <h3>Keep this progress</h3>
      <p>Sign in with Google to save it to your account and pick it up on any device. Optional: the app keeps working without it.</p>
      <div class="n3c-gbtn" id="n3c-gbtn"></div>
      <p id="n3c-msg"></p>
      <button class="n3c-link" id="n3c-later">Not now</button>
    </div>`;
  overlay.addEventListener('click', e => { if (e.target === overlay) closeSheet(); });
  document.body.appendChild(overlay);
  renderGoogleButton($('n3c-gbtn'));
  $('n3c-later').onclick = () => {
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch (_) {}
    closeSheet();
  };
}

function renderAccount() {
  const slots = document.querySelectorAll('[data-n3-cloud-slot]');
  slots.forEach(slot => {
    if (!info.enabled) { slot.innerHTML = ''; slot.style.display = 'none'; return; }
    slot.style.display = '';
    if (info.user) {
      const who = info.user.name || info.user.email || 'your account';
      slot.innerHTML = `
        <div class="n3c-row">
          <div class="n3c-row-main">
            <h4>Signed in</h4>
            <p>${escapeHtml(who)} · progress saves to your account</p>
          </div>
          <span class="n3c-state n3c-${statusKind}" data-n3-cloud-state>${escapeHtml(statusText || 'Ready')}</span>
          <button class="n3c-btn" data-n3-cloud-signout>Sign out</button>
        </div>`;
      const out = slot.querySelector('[data-n3-cloud-signout]');
      if (out) out.onclick = signOut;
    } else {
      slot.innerHTML = `
        <div class="n3c-row">
          <div class="n3c-row-main">
            <h4>Save your progress</h4>
            <p>Sign in with Google to keep it on every device. Optional.</p>
          </div>
          <button class="n3c-btn primary" data-n3-cloud-signin>Sign in</button>
        </div>`;
      const btn = slot.querySelector('[data-n3-cloud-signin]');
      if (btn) btn.onclick = openSheet;
    }
  });
  announceAccountChange();
}

/* Settings blocks below the sign-in row (feedback, stored data) redraw when
   the account changes. */
function announceAccountChange() {
  try { document.dispatchEvent(new CustomEvent('n3-cloud-changed')); } catch (_) { /* old browser */ }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/* ---------- triggers ---------- */
function gistAlreadyConfigured() {
  try {
    return Boolean(localStorage.getItem(PAT_KEY) && localStorage.getItem(GIST_ID_KEY));
  } catch (_) { return false; }
}

export function cloudSessionEnded() {
  if (!info.enabled) return;
  if (info.user) { schedulePush(1500); return; }
  if (gistAlreadyConfigured()) return;
  try { if (localStorage.getItem(DISMISS_KEY)) return; } catch (_) {}
  openSheet();
}

export function cloudScheduleSave() {
  if (info.enabled && info.user) schedulePush();
}

export async function initCloudSync() {
  if (started) return;
  started = true;
  injectStyle();
  try {
    const res = await fetch('/api/auth', { cache: 'no-store' });
    if (!res.ok) return;
    info = await res.json();
  } catch (_) { return; }
  if (!info.enabled) { renderAccount(); return; }
  renderAccount();
  window.__n3CloudSchedule = cloudScheduleSave;
  window.__n3CloudSessionEnded = cloudSessionEnded;
  if (info.user) {
    const merged = await pullAndMerge();
    if (merged && !sessionStorage.getItem('n3_cloud_merged_once')) {
      sessionStorage.setItem('n3_cloud_merged_once', '1');
      location.reload();
      return;
    }
    setCloudStatus('ok', 'Signed in');
    schedulePush(1200);
  } else {
    setCloudStatus('idle', 'Not signed in');
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && info.user && dirty) push(true);
  });
  window.addEventListener('pagehide', () => { if (info.user && dirty) push(true); });
  window.addEventListener('online', () => { if (info.user && dirty) schedulePush(1000); });
}
