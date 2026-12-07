import { createHash, randomBytes } from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';
import * as store from './store.js';

export function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, 60_000);
  timer.unref?.();

  return function isAllowed(key) {
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    return bucket.count <= max;
  };
}

export function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

export function parseCookies(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}

export function getSessionToken(req) {
  return parseCookies(req.headers.cookie)[config.sessionCookie] || null;
}

export function setSessionCookie(req, res, token, expiresAt) {
  const secure =
    config.publicUrl.startsWith('https://') ||
    String(req.headers['x-forwarded-proto'] || '').includes('https');
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const parts = [
    `${config.sessionCookie}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req, res) {
  const secure =
    config.publicUrl.startsWith('https://') ||
    String(req.headers['x-forwarded-proto'] || '').includes('https');
  const parts = [
    `${config.sessionCookie}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function authenticateRequest(req) {
  const token = getSessionToken(req);
  return store.getSession(token);
}

export function isSecureRequest(req) {
  return (
    config.publicUrl.startsWith('https://') ||
    String(req.headers['x-forwarded-proto'] || '').includes('https')
  );
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken(bytes = 32) {
  return randomBytes(bytes).toString('hex');
}
