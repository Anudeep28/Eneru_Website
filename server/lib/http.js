import crypto from 'node:crypto';
import { parseCookies } from './auth.js';

export class ApiError extends Error {
  constructor(status, message, { code, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'error';
    this.details = details;
  }
}

export const badRequest = (message, details) => new ApiError(400, message, { code: 'bad_request', details });
export const unauthorized = (message = 'Please sign in to continue.') =>
  new ApiError(401, message, { code: 'unauthorized' });
export const forbidden = (message = 'You do not have permission to do that.') =>
  new ApiError(403, message, { code: 'forbidden' });
export const notFound = (message = 'Not found.') => new ApiError(404, message, { code: 'not_found' });
export const conflict = (message, details) => new ApiError(409, message, { code: 'conflict', details });
export const unprocessable = (message, details) =>
  new ApiError(422, message, { code: 'validation_error', details });

/** Wrap an async route so rejected promises reach Express error handling. */
export const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

export function clientIp(req) {
  // req.ip honours Express "trust proxy" only when explicitly enabled, so a
  // spoofed X-Forwarded-For header cannot reset rate-limit buckets.
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function appendCookie(res, cookie) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookie]);
    return;
  }
  const list = Array.isArray(existing) ? existing : [String(existing)];
  list.push(cookie);
  res.setHeader('Set-Cookie', list);
}

export function securityHeaders(req, res, next) {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'"
    ].join('; ')
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

/** Ensure every visitor has a CSRF cookie (double-submit pattern). */
export function csrfCookieMiddleware(req, res, next) {
  const cookies = parseCookies(req.headers.cookie || '');
  if (!cookies.vc_csrf) {
    const token = crypto.randomBytes(24).toString('base64url');
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    appendCookie(res, `vc_csrf=${token}; Path=/; SameSite=Lax; Max-Age=604800${secure ? '; Secure' : ''}`);
  }
  next();
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Double-submit CSRF check + same-origin check for mutating API requests. */
export function csrfProtection(req, res, next) {
  if (!MUTATING.has(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== req.headers.host) {
        return next(forbidden('Request origin does not match this site.'));
      }
    } catch {
      return next(forbidden('Invalid request origin.'));
    }
  }
  const cookies = parseCookies(req.headers.cookie || '');
  const header = req.headers['x-csrf-token'];
  if (!cookies.vc_csrf || !header || cookies.vc_csrf !== header) {
    return next(
      new ApiError(403, 'Security token expired. Refresh the page and try again.', { code: 'csrf_failed' })
    );
  }
  next();
}

/** Simple in-memory rate limiter (per-process; good enough for a single-laptop deployment). */
export function rateLimit({ windowMs = 60_000, max = 60, keyFn, message = 'Too many requests. Please slow down.' }) {
  const buckets = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(30_000, windowMs));
  cleanup.unref?.();

  return (req, res, next) => {
    const key = keyFn ? keyFn(req) : clientIp(req);
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000));
      return next(new ApiError(429, message, { code: 'rate_limited' }));
    }
    next();
  };
}

export function notFoundHandler(req, res, next) {
  if (req.path.startsWith('/api/')) {
    return next(notFound('API endpoint not found.'));
  }
  next();
}

export function errorHandler(error, req, res, _next) {
  if (res.headersSent) return;
  const status = Number.isInteger(error.status) ? error.status : 500;
  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, error);
  }
  if (req.path.startsWith('/api/') || req.xhr || req.headers.accept?.includes('application/json')) {
    return res.status(status).json({
      error: {
        code: error.code || 'internal_error',
        message: status >= 500 ? 'Something went wrong on our side. Please try again.' : error.message,
        ...(error.details ? { details: error.details } : {})
      }
    });
  }
  res.status(status);
  res.type('html');
  res.send(
    `<!doctype html><html><head><meta charset="utf-8"><title>Error</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/base.css"></head><body class="error-page"><main class="error-card"><h1>${status}</h1><p>${status >= 500 ? 'Something went wrong on our side.' : error.message}</p><a class="btn btn-primary" href="/">Back to the CRM</a></main></body></html>`
  );
}

/** Read a pagination window from a query string. */
export function pagination(query, { defaultLimit = 50, maxLimit = 200 } = {}) {
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit ?? String(defaultLimit), 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}
