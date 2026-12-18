/* =======================================================
   NIHONGO INTERMEDIATE - support.js
   Three small things a stranger needs and Jai did not:
   a feedback box, a plain statement of what the server
   keeps, and a delete-my-data control. All three live in
   Settings, and all three need a signed-in account; with
   no sign-in they say so and point at the sign-in row
   above them.
   ======================================================= */

const $ = id => document.getElementById(id);

let user = null;
let owner = false;
let started = false;
let lastNotes = null;

function esc(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function when(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/* ---------- feedback ---------- */
function feedbackHTML() {
  if (!user) {
    // A visitor gets the same box. The note is tagged to this device only, so
    // no account or email address is asked for.
    return `<div class="n3s-card" data-n3f>
      <h3><i class="fa-solid fa-comment-dots"></i> Something broken, or missing?</h3>
      <p>No account needed. The note is tagged to this device, so it can still be traced back to you here.</p>
      <textarea id="n3f-text" class="n3f-text" rows="3" maxlength="2000" placeholder="What's broken or what's missing?"></textarea>
      <div class="n3f-row">
        <button class="btn btn-primary btn-sm" id="n3f-send">Send</button>
        <span class="n3f-msg" id="n3f-msg"></span>
      </div>
    </div>`;
  }
  return `<div class="n3s-card" data-n3f>
    <h3><i class="fa-solid fa-comment-dots"></i> Something broken, or missing?</h3>
    <p>One box, no form to fill in. It is stored with your account so the answer can come back to you.</p>
    <textarea id="n3f-text" class="n3f-text" rows="3" maxlength="2000" placeholder="What's broken or what's missing?"></textarea>
    <div class="n3f-row">
      <button class="btn btn-primary btn-sm" id="n3f-send">Send</button>
      <span class="n3f-msg" id="n3f-msg"></span>
    </div>
  </div>`;
}

/* What the learner was looking at, so a note arrives with some context. */
function currentScreen() {
  try {
    const view = document.querySelector('.view.active');
    const id = view && view.id ? view.id.replace(/^view-/, '') : '';
    const hash = (window.location.hash || '').replace(/^#/, '').slice(0, 40);
    return [id, hash].filter(Boolean).join(' / ').slice(0, 100);
  } catch (_) { return ''; }
}

/* An anonymous id for this device, made once and kept. It is what ties a
   signed-out note to the person who sent it; it carries no personal data. */
function deviceId() {
  try {
    let id = localStorage.getItem('n3_device_id');
    if (id && /^[A-Za-z0-9_-]{8,64}$/.test(id)) return id;
    const bytes = new Uint8Array(12);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('n3_device_id', id);
    return id;
  } catch (_) { return ''; }
}

function wireFeedback(root) {
  const box = root.querySelector('[data-n3f]');
  if (!box) return;
  const text = box.querySelector('#n3f-text');
  const send = box.querySelector('#n3f-send');
  const msg = box.querySelector('#n3f-msg');
  if (!send) return;
  send.onclick = async () => {
    const value = (text.value || '').trim();
    if (!value) { msg.textContent = 'Write a line first.'; msg.className = 'n3f-msg bad'; return; }
    send.disabled = true;
    msg.textContent = 'Sending…';
    msg.className = 'n3f-msg';
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value, screen: currentScreen(), deviceId: user ? undefined : deviceId() }),
      });
      if (res.status === 401) { msg.textContent = 'Sign in above to send a note from this browser.'; msg.className = 'n3f-msg bad'; return; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text.value = '';
      // The owner's list of what people sent lives in the same block; rebuild it
      // so a note that just landed is visible without closing Settings.
      if (typeof window.n3RefreshSupport === 'function') {
        try { await window.n3RefreshSupport(); } catch (_) { /* the note is already stored */ }
      }
      const live = root.querySelector('#n3f-msg') || msg;
      live.textContent = 'Sent. Thank you.';
      live.className = 'n3f-msg good';
    } catch (_) {
      msg.textContent = 'Could not send. Try again in a moment.';
      msg.className = 'n3f-msg bad';
    } finally {
      send.disabled = false;
    }
  };
}

/* ---------- what the server keeps, and how to remove it ---------- */
function privacyHTML() {
  if (!user) {
    return `<div class="n3s-card" data-n3p>
      <h3><i class="fa-solid fa-shield-halved"></i> What is stored</h3>
      <p>Your progress stays on this device. While you are signed out the server keeps nothing about you, except a note you choose to send: it is stored with an anonymous id for this device so it can still be answered, and nothing else is kept.</p>
    </div>`;
  }
  return `<div class="n3s-card" data-n3p>
    <h3><i class="fa-solid fa-shield-halved"></i> What is stored</h3>
    <p>For ${esc(user.email || 'your account')}, the server keeps two things: your study progress, and any feedback you send. Both are keyed to your Google account, and nothing else is kept: no device details, no location, no tracking.</p>
    <div class="n3f-row">
      <button class="btn btn-outline btn-sm" id="n3p-delete">Delete my data</button>
      <span class="n3f-msg" id="n3p-msg"></span>
    </div>
  </div>`;
}

function wirePrivacy(root) {
  const box = root.querySelector('[data-n3p]');
  if (!box || !user) return;
  const btn = box.querySelector('#n3p-delete');
  const msg = box.querySelector('#n3p-msg');
  if (!btn) return;
  btn.onclick = async () => {
    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = 'Tap again to delete';
      msg.textContent = 'This removes your progress and feedback from the server. This device keeps its own copy.';
      msg.className = 'n3f-msg bad';
      setTimeout(() => {
        if (btn.dataset.armed === '1') { btn.dataset.armed = ''; btn.textContent = 'Delete my data'; msg.textContent = ''; }
      }, 6000);
      return;
    }
    btn.dataset.armed = '';
    btn.disabled = true;
    btn.textContent = 'Deleting…';
    msg.textContent = '';
    try {
      const results = await Promise.all([
        fetch('/api/progress', { method: 'DELETE' }),
        fetch('/api/feedback', { method: 'DELETE' }),
      ]);
      if (results.some(r => r.status === 401)) {
        msg.textContent = 'Signed out. Sign in above and try again.';
        msg.className = 'n3f-msg bad';
        return;
      }
      if (results.some(r => !r.ok)) throw new Error('delete failed');
      // Rebuild the block so the owner's list drops the notes that just went.
      if (typeof window.n3RefreshSupport === 'function') {
        try { await window.n3RefreshSupport(); } catch (_) { /* they are already gone */ }
      }
      const live = root.querySelector('#n3p-msg') || msg;
      live.textContent = 'Deleted from the server. This device still has its copy.';
      live.className = 'n3f-msg good';
    } catch (_) {
      msg.textContent = 'Could not delete. Try again in a moment.';
      msg.className = 'n3f-msg bad';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Delete my data';
    }
  };
}

/* ---------- the owner's view of what people sent ---------- */
function ownerHTML(notes) {
  if (!owner) return '';
  const rows = (notes || []).map(n => `
    <div class="n3o-note">
      <div class="n3o-meta">${esc(n.email || 'unknown')} · ${esc(when(n.at))}</div>
      <div class="n3o-text">${esc(n.text || '')}</div>
    </div>`).join('') || '<p class="n3o-empty">Nothing sent yet.</p>';
  return `<div class="n3s-card" data-n3o>
    <h3><i class="fa-solid fa-inbox"></i> Feedback from users</h3>
    ${rows}
  </div>`;
}

/* Settings is rendered in two places: the Me tab's settings segment, which the
   app rebuilds from scratch, and the slide-over drawer. Both get the same
   block, appended after whatever is already there, and put back if the app
   rewrites its container. */
function containers() {
  const out = [];
  const panel = document.getElementById('me-panel-settings');
  if (panel) out.push(panel.querySelector('.settings-segment-wrap') || panel);
  const drawer = document.querySelector('#settings-drawer-overlay .sd-body');
  if (drawer) out.push(drawer);
  return out;
}

function render(notes) {
  containers().forEach(box => {
    let block = box.querySelector('[data-n3-support]');
    if (!block) {
      block = document.createElement('div');
      block.setAttribute('data-n3-support', '');
      box.appendChild(block);
    }
    block.innerHTML = feedbackHTML() + privacyHTML() + ownerHTML(notes);
    wireFeedback(block);
    wirePrivacy(block);
  });
}

function watchSettings() {
  const observer = new MutationObserver(() => {
    const missing = containers().some(box => !box.querySelector('[data-n3-support]'));
    if (missing) render(lastNotes);
  });
  const panel = document.getElementById('me-panel-settings');
  if (panel) observer.observe(panel, { childList: true, subtree: true });
  const drawer = document.querySelector('#settings-drawer-overlay .sd-body');
  if (drawer) observer.observe(drawer, { childList: true, subtree: true });
}

export async function refreshSupport() {
  try {
    const res = await fetch('/api/auth', { cache: 'no-store' });
    if (!res.ok) return;
    const info = await res.json();
    user = info && info.user ? info.user : null;
    if (!info || !info.enabled) { user = null; }
  } catch (_) { user = null; }

  let notes = null;
  if (user) {
    try {
      const res = await fetch('/api/feedback', { cache: 'no-store' });
      if (res.ok) {
        const body = await res.json();
        owner = Boolean(body.owner);
        notes = body.all || null;
      }
    } catch (_) { /* the feedback list is a convenience, never a requirement */ }
  } else {
    owner = false;
  }
  lastNotes = notes;
  render(notes);
}

export async function initSupport() {
  if (started) return;
  started = true;
  await refreshSupport();
  watchSettings();
  // Sign-in and sign-out both change what these three blocks say.
  document.addEventListener('n3-cloud-changed', refreshSupport);
  window.addEventListener('focus', () => { if (!user) refreshSupport(); });
  window.n3RefreshSupport = refreshSupport;
}
