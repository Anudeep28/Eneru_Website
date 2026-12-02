import config from '../config.js';
import { parseCookies, findSession, sessionCookie, sessionTtlSeconds, csrfCookie } from './auth.js';
import { query } from '../db.js';
import { unauthorized, forbidden, notFound, appendCookie } from './http.js';
import { randomToken } from './util.js';

const SESSION_COOKIE = 'vc_session';

/** Attach req.auth / req.user when a valid session cookie is present. */
export async function attachSession(req, res, next) {
  try {
    const cookies = parseCookies(req.headers.cookie || '');
    const session = await findSession(cookies[SESSION_COOKIE]);
    if (session) {
      req.auth = session;
      req.user = session.user;

      // Sliding expiry: extend when less than half the lifetime remains.
      const remainingMs = new Date(session.expiresAt).getTime() - Date.now();
      if (remainingMs < (config.sessionTtlDays * 86_400_000) / 2) {
        const nextExpiry = new Date(Date.now() + config.sessionTtlDays * 86_400_000);
        await query('UPDATE sessions SET expires_at = $2 WHERE id = $1', [session.sessionId, nextExpiry]);
        const secure = config.cookieSecure || req.secure;
        appendCookie(res, sessionCookie(SESSION_COOKIE, cookies[SESSION_COOKIE], {
          maxAgeSeconds: sessionTtlSeconds(config.sessionTtlDays),
          secure
        }));
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAuth(req, res, next) {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== 'admin') return next(forbidden());
  next();
}

/** Establish a fresh session and rotate the CSRF cookie after login. */
export async function establishSession(req, res, userId) {
  const { token } = await (await import('./auth.js')).createSession(userId, {
    ttlDays: config.sessionTtlDays,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  });
  const secure = config.cookieSecure || req.secure;
  appendCookie(res, sessionCookie(SESSION_COOKIE, token, {
    maxAgeSeconds: sessionTtlSeconds(config.sessionTtlDays),
    secure
  }));
  appendCookie(res, csrfCookie(randomToken(24), { secure }));
  return token;
}

export function clearSessionCookies(res, req) {
  const secure = config.cookieSecure || req.secure;
  appendCookie(res, `vc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
  appendCookie(res, `vc_csrf=${randomToken(24)}; Path=/; SameSite=Lax; Max-Age=604800${secure ? '; Secure' : ''}`);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** 404 for malformed ids before they reach PostgreSQL. */
export function uuidParam(name = 'id') {
  return (req, res, next) => {
    if (!isUuid(req.params[name])) return next(notFound('That record could not be found.'));
    next();
  };
}
