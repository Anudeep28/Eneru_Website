/** Tiny fetch wrapper for the CRM JSON API. */

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'error', details = [] } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getCookie(name) {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const value = part.trim();
    if (value.startsWith(prefix)) return decodeURIComponent(value.slice(prefix.length));
  }
  return '';
}

/**
 * Call the API with CSRF + JSON handling.
 * options.redirectOn401 defaults to true (sends the user to /login).
 */
export async function api(path, { method = 'GET', body, redirectOn401 = true, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const csrf = getCookie('vc_csrf');
  if (csrf) headers['X-CSRF-Token'] = csrf;

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('Could not reach the server. Check your connection and try again.', {
      code: 'network_error'
    });
  }

  if (response.status === 401 && redirectOn401 && !path.startsWith('/auth/')) {
    window.location.href = '/login';
    throw new ApiError('Your session expired. Please sign in again.', { status: 401, code: 'unauthorized' });
  }

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json().catch(() => ({})) : {};

  if (!response.ok) {
    const error = payload.error || {};
    throw new ApiError(error.message || `Request failed (${response.status}).`, {
      status: response.status,
      code: error.code || 'request_failed',
      details: Array.isArray(error.details) ? error.details : []
    });
  }
  return payload;
}

export function fetchSession() {
  return api('/auth/session', { redirectOn401: false });
}

export async function fetchBrand() {
  try {
    const response = await fetch('/api/public/brand', { credentials: 'same-origin' });
    if (!response.ok) return null;
    const data = await response.json();
    return data.brand ?? null;
  } catch {
    return null;
  }
}

export function login(payload) {
  return api('/auth/login', { method: 'POST', body: payload, redirectOn401: false });
}

export function setupAdmin(payload) {
  return api('/auth/setup', { method: 'POST', body: payload, redirectOn401: false });
}

export function logout() {
  return api('/auth/logout', { method: 'POST' });
}
