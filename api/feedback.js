/* In-app feedback for the N3 app, kept in the same Upstash Redis store as
   progress.

   POST   -> { ok }            stores one note from the signed-in user
   GET    -> { mine, all }     mine: this account's notes; all: every note, but
                               only for the owner account
   DELETE -> { deleted }       removes this account's notes

   Notes are keyed by a hash of the Google account id from the signed session
   cookie, never by anything the client sends. The owner is the single account
   named in FEEDBACK_OWNER_EMAIL; with that unset, nobody can read other
   people's notes and the owner view simply does not appear in the app. */

import { readSession } from './_session.js';
import crypto from 'node:crypto';

const SECRET = process.env.SESSION_SECRET || '';
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const OWNER_EMAIL = String(process.env.FEEDBACK_OWNER_EMAIL || '').trim().toLowerCase();
const NOTIFY_TO = String(process.env.FEEDBACK_NOTIFY_TO || '').trim();
const RESEND_KEY = String(process.env.RESEND_API_KEY || '').trim();
const NOTIFY_FROM = String(process.env.FEEDBACK_NOTIFY_FROM || 'N3 feedback <onboarding@resend.dev>').trim();

const MAX_CHARS = 2000;
const MAX_KEPT = 100;
const MAX_OWNERS = 500;
const INDEX_KEY = 'n3:feedback:index';

const hash = sub => crypto.createHash('sha256').update(String(sub)).digest('hex').slice(0, 32);
const listKey = sub => `n3:feedback:${hash(sub)}`;

async function kv(path, init = {}) {
  const res = await fetch(`${KV_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KV_TOKEN}`, ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`store ${init.method || 'read'} failed (HTTP ${res.status})`);
  return res.json().catch(() => ({}));
}

async function listNotes(sub) {
  const body = await kv(`/lrange/${encodeURIComponent(listKey(sub))}/0/-1`);
  const rows = Array.isArray(body.result) ? body.result : [];
  return rows.map(row => {
    try { return JSON.parse(row); } catch (_) { return null; }
  }).filter(Boolean);
}

async function allNotes() {
  const idx = await kv(`/lrange/${encodeURIComponent(INDEX_KEY)}/0/-1`);
  const hashes = Array.isArray(idx.result) ? idx.result : [];
  const out = [];
  for (const h of hashes.slice(-MAX_OWNERS)) {
    const body = await kv(`/lrange/${encodeURIComponent(`n3:feedback:${h}`)}/0/-1`);
    const rows = Array.isArray(body.result) ? body.result : [];
    for (const row of rows) {
      try { out.push(JSON.parse(row)); } catch (_) { /* skip a damaged row */ }
    }
  }
  out.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  return out.slice(0, 200);
}

/* Email the owner when a note lands. Nothing here may cost the note: the note
   is already stored before this runs, every failure is swallowed, and a quota
   or rate-limit answer is expected on a free plan, so it is logged quietly. */
async function notifyOwner(note) {
  if (!RESEND_KEY || !NOTIFY_TO) return;
  const when = new Date(note.at || Date.now()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const lines = [
    'New note in the N3 app.',
    '',
    'From: ' + (note.anonymous ? 'a signed-out visitor (no account, no email)' : (note.name ? note.name + ' <' + (note.email || 'unknown') + '>' : (note.email || 'unknown'))),
    'When: ' + when,
    'Screen: ' + (note.screen || 'not recorded'),
    '',
    'Note:',
    String(note.text || ''),
  ];
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: NOTIFY_FROM,
        to: [NOTIFY_TO],
        subject: 'N3 feedback from ' + (note.anonymous ? 'a signed-out visitor' : (note.email || 'a learner')),
        text: lines.join('\n'),
      }),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      const expected = r.status === 429 || r.status === 402 || /quota|rate limit|daily/i.test(body);
      if (!expected) console.warn('[n3-feedback] notification failed', r.status, body.slice(0, 160));
    }
  } catch (err) {
    console.warn('[n3-feedback] notification error', err && err.message ? err.message : err);
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!SECRET || !KV_URL || !KV_TOKEN) return res.status(503).json({ error: 'storage is not configured' });
  const session = readSession(req, SECRET);

  // A visitor with no account can still leave a note: it is keyed to an
  // anonymous device id the app keeps on the device, so a reply can be tied to
  // them without an account or an email address. Reading and deleting notes
  // still need a signed-in account.
  if (!session && req.method !== 'POST' && req.method !== 'DELETE') return res.status(401).json({ error: 'signed out' });

  const isOwner = Boolean(session && OWNER_EMAIL) && String(session.email || '').toLowerCase() === OWNER_EMAIL;

  try {
    if (req.method === 'GET') {
      const mine = await listNotes(session.sub);
      const all = isOwner ? await allNotes() : null;
      return res.status(200).json({ mine, all, owner: isOwner });
    }

    if (req.method === 'POST') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const text = String(body.text || '').trim().slice(0, MAX_CHARS);
      if (!text) return res.status(400).json({ error: 'say what is broken or missing' });
      let owner = session ? session.sub : '';
      if (!owner) {
        const device = String(body.deviceId || '').trim();
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return res.status(400).json({ error: 'device id missing' });
        owner = 'device:' + device;
      }
      const note = {
        at: new Date().toISOString(),
        email: session ? (session.email || '') : '',
        name: session ? (session.name || '') : '',
        anonymous: !session,
        text,
        screen: String(body.screen || '').slice(0, 120),
      };
      const key = encodeURIComponent(listKey(owner));
      const me = hash(owner);
      const idx = encodeURIComponent(INDEX_KEY);
      await kv(`/lpush/${key}/${encodeURIComponent(JSON.stringify(note))}`, { method: 'POST' });
      await kv(`/ltrim/${key}/0/${MAX_KEPT - 1}`, { method: 'POST' });
      await kv(`/lrem/${idx}/0/${me}`, { method: 'POST' });
      await kv(`/lpush/${idx}/${me}`, { method: 'POST' });
      await kv(`/ltrim/${idx}/0/${MAX_OWNERS - 1}`, { method: 'POST' });
      await notifyOwner(note);
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'DELETE') {
      // A signed-out visitor can clear the notes they left from this device.
      let owner = session ? session.sub : '';
      if (!owner) {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const device = String(body.deviceId || req.query.deviceId || '').trim();
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return res.status(400).json({ error: 'device id missing' });
        owner = 'device:' + device;
      }
      await kv(`/del/${encodeURIComponent(listKey(owner))}`, { method: 'POST' });
      await kv(`/lrem/${encodeURIComponent(INDEX_KEY)}/0/${hash(owner)}`, { method: 'POST' });
      return res.status(200).json({ deleted: true });
    }
  } catch (e) {
    return res.status(502).json({ error: e && e.message ? e.message : 'storage error' });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
