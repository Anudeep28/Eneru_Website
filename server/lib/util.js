import crypto from 'node:crypto';

/** HTML-escape untrusted text for server-rendered pages. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function clampNumber(value, { min = 0, max = Number.MAX_SAFE_INTEGER, fallback = 0 } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/** Parse "1,20,000.50" / "₹120000" / 120000 into a number. */
export function toAmount(value) {
  if (value === null || value === undefined || value === '') return 0;
  const cleaned = String(value).replace(/[₹,\s]/g, '').replace(/INR/gi, '');
  const number = Number.parseFloat(cleaned);
  if (!Number.isFinite(number)) return 0;
  return Math.round(Math.max(0, number) * 100) / 100;
}

export function isoDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

const dateFormatter = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata'
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata'
});

const shortDateFormatter = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  timeZone: 'Asia/Kolkata'
});

export function formatDate(value, { short = false } = {}) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return (short ? shortDateFormatter : dateFormatter).format(date);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return dateTimeFormatter.format(date);
}

export function formatDateLong(value) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
  }).format(date);
}

const numberFormatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const moneyFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});
const moneyFormatterPrecise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function formatNumber(value) {
  return numberFormatter.format(Number(value) || 0);
}

/** Web UI money, e.g. ₹1,20,000 */
export function formatMoney(value) {
  return moneyFormatter.format(Number(value) || 0);
}

/** Exact money with paise. */
export function formatMoneyPrecise(value) {
  return moneyFormatterPrecise.format(Number(value) || 0);
}

/** Money for email/WhatsApp/PDF, no rupee glyph issues: INR 1,20,000 */
export function formatMoneyPlain(value) {
  return `INR ${numberFormatter.format(Number(value) || 0)}`;
}

export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

export function addDays(value, days) {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  date.setDate(date.getDate() + days);
  return date;
}

/** Add days to a YYYY-MM-DD string without timezone drift. */
export function addDaysISO(isoDateString, days) {
  const [year, month, day] = String(isoDateString).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/**
 * Days between today (Asia/Kolkata) and an ISO date; negative = overdue.
 *
 * Accepts either a 'YYYY-MM-DD' string or a JS Date (pg returns `date`
 * columns as Date objects). Stringifying a Date gives 'Wed Dec 09 2026...',
 * so slicing it yields 'Wed Dec 09' -> Invalid Date -> NaN. Always normalise
 * through isoDate() first, and return null on unparseable input rather than
 * letting NaN leak into bucket/overdue arithmetic.
 */
export function daysUntil(value) {
  if (!value) return null;
  const iso = isoDate(value);
  if (!iso) return null;
  const target = new Date(`${iso}T00:00:00+05:30`);
  const today = new Date(`${todayISO()}T00:00:00+05:30`);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function initials(name = '') {
  return (
    String(name)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

/** Normalise an Indian mobile number to digits with country code. */
export function normalisePhone(raw, countryCode = '91') {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `${countryCode}${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `${countryCode}${digits.slice(1)}`;
  if (digits.startsWith(countryCode) && digits.length >= 11) return digits;
  return digits;
}

export function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value ?? '').trim());
}

/** Replace {{placeholders}} in a template. */
export function fillTemplate(template, values) {
  return String(template ?? '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (match, key) => {
    const value = values[key.toLowerCase()];
    return value === undefined || value === null ? match : String(value);
  });
}

export function truncate(value, length = 120) {
  const text = String(value ?? '');
  return text.length > length ? `${text.slice(0, Math.max(0, length - 1))}…` : text;
}

export function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Relative due label: Overdue by 2 days / Today / in 3 days */
export function dueLabel(dueDate) {
  if (!dueDate) return { label: 'No due date', tone: 'muted', days: null };
  const due = new Date(`${isoDate(dueDate)}T00:00:00+05:30`);
  const today = new Date(`${todayISO()}T00:00:00+05:30`);
  const days = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return { label: days === -1 ? 'Overdue by 1 day' : `Overdue by ${Math.abs(days)} days`, tone: 'danger', days };
  if (days === 0) return { label: 'Due today', tone: 'warning', days };
  if (days === 1) return { label: 'Due tomorrow', tone: 'warning', days };
  if (days <= 7) return { label: `Due in ${days} days`, tone: 'info', days };
  return { label: `Due in ${days} days`, tone: 'muted', days };
}

export function humanize(value) {
  return String(value ?? '')
    .replaceAll('_', ' ')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}
