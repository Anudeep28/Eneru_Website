import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { query, queryOne } from '../db.js';
import { sha256 } from './util.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT_COST = 16_384;
const KEY_LENGTH = 64;

/** Hash a password with scrypt (no native bcrypt dependency). */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, KEY_LENGTH, { N: SCRYPT_COST });
  return `scrypt$${SCRYPT_COST}$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, cost, blockSize, parallel, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const actual = await scrypt(String(password), salt, expected.length, {
      N: Number(cost),
      r: Number(blockSize),
      p: Number(parallel)
    });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    const value = part.slice(index + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function sessionCookie(name, value, { maxAgeSeconds, secure }) {
  const flags = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`];
  if (secure) flags.push('Secure');
  return flags.join('; ');
}

export function csrfCookie(value, { secure }) {
  const flags = [`vc_csrf=${value}`, 'Path=/', 'SameSite=Lax', 'Max-Age=604800'];
  if (secure) flags.push('Secure');
  return flags.join('; ');
}

function sessionExpiry(days) {
  return new Date(Date.now() + days * 86_400_000);
}

/** Create a DB-backed session and return the raw token. */
export async function createSession(userId, { ttlDays, ip, userAgent }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = sessionExpiry(ttlDays);
  await query(
    `INSERT INTO sessions (token_hash, user_id, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [sha256(token), userId, ip ?? null, (userAgent ?? '').slice(0, 300), expiresAt]
  );
  return { token, expiresAt };
}

/** Look up a session by raw cookie token. */
export async function findSession(token) {
  if (!token) return null;
  const row = await queryOne(
    `SELECT s.id AS session_id, s.expires_at, s.user_id,
            u.name, u.email, u.role, u.is_active
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1`,
    [sha256(token)]
  );
  if (!row) return null;
  if (!row.is_active) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await query('DELETE FROM sessions WHERE id = $1', [row.session_id]);
    return null;
  }
  await query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]);
  return {
    sessionId: row.session_id,
    expiresAt: row.expires_at,
    user: { id: row.user_id, name: row.name, email: row.email, role: row.role }
  };
}

export async function deleteSession(sessionId) {
  await query('DELETE FROM sessions WHERE id = $1', [sessionId]);
}

export async function deleteExpiredSessions() {
  await query('DELETE FROM sessions WHERE expires_at < now()');
}

export async function countUsers() {
  const row = await queryOne('SELECT count(*)::int AS count FROM users');
  return row?.count ?? 0;
}

export function sessionTtlSeconds(days) {
  return Math.round(days * 86_400);
}
