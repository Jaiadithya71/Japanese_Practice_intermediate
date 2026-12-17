/* Shared helpers for the optional Google sign-in API.
   Not routed: files under /api that start with an underscore are not
   deployed as functions, they are only imported by them. */

import crypto from 'node:crypto';

export const COOKIE_NAME = 'n3_session';
const MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

const b64 = buf => Buffer.from(buf).toString('base64url');

export function signSession(payload, secret) {
  const body = b64(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function readSession(req, secret) {
  if (!secret) return null;
  const header = req.headers && req.headers.cookie;
  if (!header) return null;
  const raw = String(header).split(';').map(part => part.trim())
    .find(part => part.startsWith(`${COOKIE_NAME}=`));
  if (!raw) return null;
  const token = decodeURIComponent(raw.slice(COOKIE_NAME.length + 1));
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const given = Buffer.from(mac);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch (_) { return null; }
  if (!payload || typeof payload.sub !== 'string' || !payload.sub) return null;
  if (!payload.exp || Number(payload.exp) < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

export function sessionCookie(token) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE_SECONDS}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function newSession(sub, email, name, secret) {
  return signSession({
    sub,
    email: email || '',
    name: name || '',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS,
  }, secret);
}

export function publicUser(payload) {
  if (!payload) return null;
  return { email: payload.email || '', name: payload.name || (payload.email || '').split('@')[0] };
}

/* Google ID token check. The token is issued and signed by Google, and this
   endpoint is Google's own verification of it; we then enforce the three
   things that matter to us: it was issued for this client, it has not
   expired, and the address is verified. */
export async function verifyGoogleCredential(credential, clientId) {
  if (!credential || !clientId) return null;
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  if (!res.ok) return null;
  let info;
  try { info = await res.json(); } catch (_) { return null; }
  if (!info || info.aud !== clientId) return null;
  if (info.iss !== 'https://accounts.google.com' && info.iss !== 'accounts.google.com') return null;
  if (!info.sub) return null;
  if (!(Number(info.exp) * 1000 > Date.now())) return null;
  if (String(info.email_verified) !== 'true') return null;
  return { sub: String(info.sub), email: info.email || '', name: info.name || '' };
}

export function userKey(sub) {
  return `n3:progress:${crypto.createHash('sha256').update(String(sub)).digest('hex').slice(0, 32)}`;
}

export function whoKey(sub) {
  return `n3:who:${crypto.createHash('sha256').update(String(sub)).digest('hex').slice(0, 32)}`;
}
