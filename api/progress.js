/* Per-user progress for the N3 app, kept in Upstash Redis.

   GET    -> { data }  the stored payload for the signed-in user, or null
   POST   -> { data }  replaces it
   DELETE -> { deleted: true }  removes this account's stored progress

   The payload is the same compressed text the app already writes to a Gist
   (gzipped, base64), wrapped in a small JSON envelope with the activity log.
   Only a signed-in user can read or write, and only their own key: the key is
   derived from the Google account id inside the signed session cookie, never
   from anything the client sends. */

import { readSession, userKey } from './_session.js';

const SECRET = process.env.SESSION_SECRET || '';
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const MAX_BYTES = 2 * 1024 * 1024;

async function kvGet(key) {
  const res = await fetch(`${KV_URL}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${KV_TOKEN}` },
  });
  if (!res.ok) throw new Error(`store read failed (HTTP ${res.status})`);
  const body = await res.json();
  return typeof body.result === 'string' ? body.result : null;
}

async function kvDel(key) {
  const res = await fetch(`${KV_URL}/del/${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}` },
  });
  if (!res.ok) throw new Error(`store delete failed (HTTP ${res.status})`);
}

async function kvSet(key, value) {
  const res = await fetch(`${KV_URL}/set/${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}` },
    body: value,
  });
  if (!res.ok) throw new Error(`store write failed (HTTP ${res.status})`);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!SECRET || !KV_URL || !KV_TOKEN) return res.status(503).json({ error: 'storage is not configured' });
  const session = readSession(req, SECRET);
  if (!session) return res.status(401).json({ error: 'signed out' });
  const key = userKey(session.sub);

  try {
    if (req.method === 'GET') {
      return res.status(200).json({ data: await kvGet(key) });
    }
    if (req.method === 'DELETE') {
      await kvDel(key);
      return res.status(200).json({ deleted: true });
    }
    if (req.method === 'POST') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const data = body.data;
      if (typeof data !== 'string' || !data) return res.status(400).json({ error: 'data must be a non-empty string' });
      if (Buffer.byteLength(data, 'utf8') > MAX_BYTES) return res.status(413).json({ error: 'progress payload is too large' });
      try { JSON.parse(data); } catch (_) { return res.status(400).json({ error: 'data must be JSON' }); }
      await kvSet(key, data);
      return res.status(200).json({ ok: true, bytes: Buffer.byteLength(data, 'utf8') });
    }
  } catch (e) {
    return res.status(502).json({ error: e && e.message ? e.message : 'storage error' });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
