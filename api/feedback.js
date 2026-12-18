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

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!SECRET || !KV_URL || !KV_TOKEN) return res.status(503).json({ error: 'storage is not configured' });
  const session = readSession(req, SECRET);
  if (!session) return res.status(401).json({ error: 'signed out' });

  const isOwner = Boolean(OWNER_EMAIL) && String(session.email || '').toLowerCase() === OWNER_EMAIL;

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
      const note = {
        at: new Date().toISOString(),
        email: session.email || '',
        name: session.name || '',
        text,
      };
      const key = encodeURIComponent(listKey(session.sub));
      const me = hash(session.sub);
      const idx = encodeURIComponent(INDEX_KEY);
      await kv(`/lpush/${key}/${encodeURIComponent(JSON.stringify(note))}`, { method: 'POST' });
      await kv(`/ltrim/${key}/0/${MAX_KEPT - 1}`, { method: 'POST' });
      await kv(`/lrem/${idx}/0/${me}`, { method: 'POST' });
      await kv(`/lpush/${idx}/${me}`, { method: 'POST' });
      await kv(`/ltrim/${idx}/0/${MAX_OWNERS - 1}`, { method: 'POST' });
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'DELETE') {
      await kv(`/del/${encodeURIComponent(listKey(session.sub))}`, { method: 'POST' });
      await kv(`/lrem/${encodeURIComponent(INDEX_KEY)}/0/${hash(session.sub)}`, { method: 'POST' });
      return res.status(200).json({ deleted: true });
    }
  } catch (e) {
    return res.status(502).json({ error: e && e.message ? e.message : 'storage error' });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
