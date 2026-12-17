/* Optional Google sign-in for the N3 app.

   GET    -> { enabled, clientId, user }   who is signed in, if anyone
   POST   -> { credential } from Google Identity Services; sets the session
   DELETE -> signs out

   Nothing here is required to use the app: without GOOGLE_CLIENT_ID the
   endpoint reports enabled:false and the client hides the sign-in entirely.
   The session is a signed, HttpOnly cookie; no token ever reaches the page. */

import {
  newSession, readSession, sessionCookie, clearSessionCookie,
  publicUser, verifyGoogleCredential, whoKey
} from './_session.js';

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SECRET = process.env.SESSION_SECRET || '';
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';

async function rememberWho(sub, email, name) {
  if (!KV_URL || !KV_TOKEN) return;
  try {
    const body = JSON.stringify({ email, name, seenAt: new Date().toISOString() });
    await fetch(`${KV_URL}/set/${whoKey(sub)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KV_TOKEN}` },
      body,
    });
  } catch (_) { /* the account record is a convenience, never a requirement */ }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const enabled = Boolean(CLIENT_ID && SECRET);

  if (req.method === 'GET') {
    const user = enabled ? publicUser(readSession(req, SECRET)) : null;
    return res.status(200).json({ enabled, clientId: CLIENT_ID, user });
  }

  if (req.method === 'POST') {
    if (!enabled) return res.status(503).json({ error: 'sign-in is not configured' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const account = await verifyGoogleCredential(body.credential, CLIENT_ID);
    if (!account) return res.status(401).json({ error: 'that Google sign-in could not be verified' });
    const token = newSession(account.sub, account.email, account.name, SECRET);
    res.setHeader('Set-Cookie', sessionCookie(token));
    await rememberWho(account.sub, account.email, account.name);
    return res.status(200).json({ user: { email: account.email, name: account.name } });
  }

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', clearSessionCookie());
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
