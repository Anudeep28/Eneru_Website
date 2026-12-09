/* Shared UI helpers: safe templating, icons, formatting, toasts, modals. */

const SAFE = Symbol('safe-html');
const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPE_MAP[char]);
}

export class SafeHtml {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

export function raw(value) {
  return new SafeHtml(String(value ?? ''));
}

/**
 * Render a small, safe subset of Markdown to HTML.
 *
 * Escape FIRST, then apply formatting to the escaped text. That ordering is the
 * whole security story: any `<script>` in the note is already `&lt;script&gt;`
 * before a single regex runs, so no user-authored angle bracket can ever reach
 * the DOM as a tag. The only HTML that survives is what this function emits.
 *
 * Supported: headings (#..######), **bold**, *italic* / _italic_, `code`,
 * [text](url), unordered lists (-, *, +), ordered lists (1.), blockquotes (>),
 * horizontal rules (---), and paragraph/line-break structure.
 *
 * Line breaks are preserved by rendering paragraphs as separate <p> and single
 * newlines as <br> — this is what fixes bullet points "crumbling together",
 * which happened because the old markup was one <p> and HTML collapses
 * consecutive newlines into a space.
 */
export function markdown(value) {
  const source = String(value ?? '').replace(/\r\n?/g, '\n');
  if (!source.trim()) return raw('');

  // 1. Escape everything up front.
  let text = escapeHtml(source);

  // 2. Extract fenced/inline code first so later rules cannot chew its contents.
  const codeStore = [];
  const stash = (html) => {
    codeStore.push(html);
    return `\u0000C${codeStore.length - 1}\u0000`;
  };
  text = text.replace(/```([\s\S]*?)```/g, (_m, body) => `\n${stash(`<pre><code>${body.replace(/^\n/, '')}</code></pre>`)}\n`);
  text = text.replace(/`([^`\n]+)`/g, (_m, body) => stash(`<code>${body}</code>`));

  const inline = (chunk) =>
    chunk
      // [text](url) — only http(s)/mailto/relative; entities already escaped.
      .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
        const safe = /^(https?:\/\/|\/|mailto:)/i.test(url) ? url : null;
        if (!safe) return m;
        const external = /^https?:\/\//i.test(safe);
        const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
        return `<a href="${safe}"${attrs}>${label}</a>`;
      })
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

  const restore = (html) => html.replace(/\u0000C(\d+)\u0000/g, (_m, i) => codeStore[Number(i)] ?? '');

  // 3. Block pass: group lines into lists, quotes, headings, paragraphs.
  const lines = text.split('\n');
  const out = [];
  let list = null; // { type: 'ul' | 'ol', items: [] }
  let para = [];
  let quote = [];

  const flushPara = () => {
    if (!para.length) return;
    // A stashed <pre> block must never be wrapped in a <p> (invalid nesting).
    // Split the run on standalone placeholder lines and emit those bare.
    let buffer = [];
    const emit = () => {
      if (!buffer.length) return;
      out.push(`<p>${inline(buffer.join('<br>'))}</p>`);
      buffer = [];
    };
    for (const chunk of para) {
      if (/^\u0000C\d+\u0000$/.test(chunk.trim())) {
        emit();
        out.push(chunk.trim());
      } else {
        buffer.push(chunk);
      }
    }
    emit();
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    out.push(`<${list.type}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.type}>`);
    list = null;
  };
  const flushQuote = () => {
    if (!quote.length) return;
    out.push(`<blockquote>${inline(quote.join('<br>'))}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    if (!line.trim()) {
      flushAll();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const ulItem = /^\s*[-*+]\s+(.*)$/.exec(line);
    const olItem = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const quoteLine = /^\s*&gt;\s?(.*)$/.exec(line); // '>' is escaped to &gt;
    const hr = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);

    if (hr) {
      flushAll();
      out.push('<hr>');
      continue;
    }
    if (heading) {
      flushAll();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2].trim())}</h${level}>`);
      continue;
    }
    if (ulItem || olItem) {
      flushPara();
      flushQuote();
      const type = ulItem ? 'ul' : 'ol';
      if (list && list.type !== type) flushList();
      if (!list) list = { type, items: [] };
      list.items.push((ulItem || olItem)[1].trim());
      continue;
    }
    if (quoteLine) {
      flushPara();
      flushList();
      quote.push(quoteLine[1].trim());
      continue;
    }
    flushList();
    flushQuote();
    para.push(line);
  }
  flushAll();

  return raw(restore(out.join('')));
}

function serialise(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value === true) return '';
  if (Array.isArray(value)) return value.map(serialise).join('');
  if (value instanceof SafeHtml) return value.value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'object') return escapeHtml(JSON.stringify(value));
  return escapeHtml(String(value));
}

/** Auto-escaping template literal. Interpolated values are escaped unless SafeHtml. */
export function html(strings, ...values) {
  let output = '';
  strings.forEach((chunk, index) => {
    output += chunk;
    if (index < values.length) output += serialise(values[index]);
  });
  return new SafeHtml(output);
}

/* ------------------------------------------------------------------ */
/* Icons                                                               */
/* ------------------------------------------------------------------ */

const PATHS = {
  dashboard:
    '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  users:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  bell:
    '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  calendar:
    '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  'check-circle':
    '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  edit:
    '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  whatsapp:
    '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/><path d="M8.8 9.2c.4 2.2 2 3.8 4.2 4.2l1.1-1.2 1.8 1.3"/>',
  mail:
    '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  external:
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  copy:
    '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  logout:
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  menu: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>',
  alert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  sparkles:
    '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  'arrow-up-right': '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  phone:
    '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z"/>',
  link:
    '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  download:
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  briefcase:
    '<rect width="20" height="14" x="2" y="7" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  pie: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  database:
    '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
  shield:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z"/>',
  eye:
    '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
  'eye-off':
    '<path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>',
  receipt:
    '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>',
  wallet:
    '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  message:
    '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
  package:
    '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  'trend-up': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>'
};

export function icon(name, className = 'icon') {
  const path = PATHS[name] || PATHS.sparkles;
  return raw(
    `<svg class="${escapeHtml(className)}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${path}</svg>`
  );
}

/* ------------------------------------------------------------------ */
/* Formatters                                                          */
/* ------------------------------------------------------------------ */

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});
const inrPrecise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
const num = new Intl.NumberFormat('en-IN');
const dateShort = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' });
const dateFull = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const dateLong = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  year: 'numeric'
});
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true
});

export function money(value, { precise = false } = {}) {
  const amount = Number(value) || 0;
  return precise ? inrPrecise.format(amount) : inr.format(amount);
}
export function moneyPlain(value) {
  return `₹${num.format(Math.round(Number(value) || 0))}`;
}
export function moneyCompact(value) {
  const amount = Number(value) || 0;
  if (Math.abs(amount) >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(1)}Cr`;
  if (Math.abs(amount) >= 100_000) return `₹${(amount / 100_000).toFixed(1)}L`;
  if (Math.abs(amount) >= 1_000) return `₹${(amount / 1_000).toFixed(1)}K`;
  return `₹${num.format(amount)}`;
}
export function number(value) {
  return num.format(Number(value) || 0);
}
export function textNumber(value) {
  return Number(value) || 0;
}
export function date(value, { short = false, long = false } = {}) {
  if (!value) return '—';
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  if (long) return dateLong.format(parsed);
  return (short ? dateShort : dateFull).format(parsed);
}
export function dateTime(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return dateTimeFmt.format(parsed);
}
export function relativeTime(value) {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const diff = Date.now() - parsed.getTime();
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date(parsed);
}
export function timeUntil(value) {
  if (!value) return '';
  const target = new Date(value).getTime();
  const diff = target - Date.now();
  if (diff < 0) {
    const hours = Math.round(Math.abs(diff) / 3_600_000);
    return hours < 24 ? `${hours}h overdue` : `${Math.round(hours / 24)}d overdue`;
  }
  const hours = Math.round(diff / 3_600_000);
  if (hours < 1) return 'in under an hour';
  if (hours < 24) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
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
export function pluralize(count, singular, plural = `${singular}s`) {
  return Number(count) === 1 ? singular : plural;
}
export function truncate(value, length = 100) {
  const text = String(value ?? '');
  return text.length > length ? `${text.slice(0, Math.max(0, length - 1))}…` : text;
}
export function toDatetimeLocal(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
export function todayISO() {
  const now = new Date();
  const pad = (part) => String(part).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
export function addDaysISO(iso, days) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

const DUE_TONES = { danger: 'badge-danger', warning: 'badge-warning', info: 'badge-info', muted: 'badge-muted' };
export function dueMeta(dueDate) {
  if (!dueDate) return { label: 'No due date', tone: 'muted', badgeClass: 'badge-muted', days: null };
  const target = new Date(`${dueDate}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  let label = `Due in ${days} days`;
  let tone = 'muted';
  if (days < 0) {
    tone = 'danger';
    label = days === -1 ? 'Overdue by 1 day' : `Overdue by ${Math.abs(days)} days`;
  } else if (days === 0) {
    tone = 'warning';
    label = 'Due today';
  } else if (days === 1) {
    tone = 'warning';
    label = 'Due tomorrow';
  } else if (days <= 7) {
    tone = 'info';
  }
  return { label, tone, badgeClass: DUE_TONES[tone] || 'badge-muted', days };
}

/* ------------------------------------------------------------------ */
/* Badges & small components                                           */
/* ------------------------------------------------------------------ */

const STATUS_META = {
  lead: { label: 'Lead', tone: 'warning' },
  active: { label: 'Active', tone: 'success' },
  completed: { label: 'Completed', tone: 'muted' },
  archived: { label: 'Archived', tone: 'muted' },
  open: { label: 'Open', tone: 'info' },
  in_progress: { label: 'In progress', tone: 'warning' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  sent: { label: 'Sent', tone: 'success' },
  simulated: { label: 'Preview', tone: 'accent' },
  pending: { label: 'Queued', tone: 'warning' },
  sending: { label: 'Sending', tone: 'info' },
  failed: { label: 'Failed', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'muted' }
};

export function statusBadge(status, labelOverride) {
  const meta = STATUS_META[status] || { label: status || 'Unknown', tone: 'muted' };
  return html`<span class="badge badge-${meta.tone}"><span class="dot"></span>${labelOverride || meta.label}</span>`;
}

const PRIORITY_META = {
  urgent: { label: 'Urgent', tone: 'danger' },
  high: { label: 'High', tone: 'warning' },
  normal: { label: 'Normal', tone: 'muted' },
  low: { label: 'Low', tone: 'muted' }
};
export function priorityBadge(priority) {
  const meta = PRIORITY_META[priority] || PRIORITY_META.normal;
  if (priority === 'normal') return '';
  return html`<span class="badge badge-${meta.tone}">${meta.label}</span>`;
}

export function channelBadge(channel) {
  return channel === 'whatsapp'
    ? html`<span class="channel-tag channel-whatsapp">${icon('whatsapp')} WhatsApp</span>`
    : html`<span class="channel-tag channel-email">${icon('mail')} Email</span>`;
}

export function avatar(name, className = 'avatar') {
  return html`<span class="${className}" aria-hidden="true">${initials(name)}</span>`;
}

export function emptyState({ icon: iconName = 'sparkles', title, text, action }) {
  return html`
    <div class="empty-state">
      <span class="empty-state-icon">${icon(iconName, 'icon icon-lg')}</span>
      <h3>${title}</h3>
      ${text ? html`<p>${text}</p>` : ''}
      ${action || ''}
    </div>
  `;
}

export function statCard({ label, value, icon: iconName, tone = 'accent', foot, href, compact = false }) {
  const inner = html`
    <span class="stat-icon tone-${tone}">${icon(iconName, 'icon')}</span>
    <span class="stat-body">
      <span class="stat-label">${label}</span>
      <strong class="stat-value ${compact ? 'compact' : ''}">${value}</strong>
      ${foot ? html`<span class="stat-foot">${foot}</span>` : ''}
    </span>
  `;
  if (href) {
    return html`<a class="stat-card stat-card-link" href="${href}">${inner}</a>`;
  }
  return html`<div class="stat-card">${inner}</div>`;
}

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */

export function applyAccent(hex) {
  const value = /^#[0-9a-f]{6}$/i.test(String(hex)) ? hex : '#8b5cf6';
  document.documentElement.style.setProperty('--accent', value);
}

export function applyBrand(brand) {
  if (!brand) return;
  applyAccent(brand.accent);
  const mark = initials(brand.name || brand.owner_name || 'E').slice(0, 1);
  document.querySelectorAll('#brand-mark, .brand-mark').forEach((el) => {
    if (el.textContent.trim().length <= 2) el.textContent = mark;
  });
  const nameEl = document.getElementById('brand-name');
  if (nameEl) nameEl.textContent = brand.name || 'Eneru';
  const mobile = document.getElementById('auth-mobile-brand');
  if (mobile) mobile.textContent = `${brand.name || 'Eneru'} CRM`;
  const foot = document.getElementById('auth-foot');
  if (foot && brand.tagline) foot.textContent = `${brand.tagline} · India`;
  const brandName = document.querySelector('.auth-brand-name');
  if (brandName) brandName.textContent = brand.name || 'Eneru';
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

const TOAST_ICONS = { success: 'check-circle', error: 'alert', info: 'sparkles', warning: 'alert' };

/**
 * Show a toast.
 *
 * `options.undo` turns the toast into an undo affordance (Sonner pattern):
 * the dismiss timer pauses while the user hovers or focuses the toast, so a
 * destructive action stays recoverable as long as they are looking at it.
 *   toast('Client archived', 'success', { undo: () => restoreClient() })
 * The 3rd argument still accepts a plain number for backwards compatibility.
 */
export function toast(message, type = 'info', options = 4200) {
  const root = document.getElementById('toast-root');
  if (!root) return null;
  const opts = typeof options === 'number' ? { timeout: options } : options || {};
  const timeout = opts.timeout ?? (opts.undo ? 6500 : 4200);

  const element = document.createElement('div');
  element.className = `toast toast-${type}${opts.undo ? ' toast-has-action' : ''}`;
  element.innerHTML = html`
    ${icon(TOAST_ICONS[type] || 'sparkles')}
    <span class="toast-message">${message}</span>
    ${opts.undo ? html`<button class="toast-action" type="button">${opts.undoLabel || 'Undo'}</button>` : ''}
  `.toString();
  root.append(element);

  let dismissed = false;
  let remaining = timeout;
  let startedAt = Date.now();
  let timer = null;

  const remove = () => {
    if (dismissed) return;
    dismissed = true;
    clearTimeout(timer);
    element.classList.add('toast-leaving');
    setTimeout(() => element.remove(), 200);
  };
  const start = () => {
    startedAt = Date.now();
    timer = setTimeout(remove, remaining);
  };
  const pause = () => {
    if (dismissed) return;
    clearTimeout(timer);
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
  };
  start();

  /* Pause on hover/focus when the toast carries an action — the Sonner
     behaviour that keeps an undo clickable instead of vanishing under the
     cursor. Plain toasts still dismiss on click. */
  if (opts.undo) {
    element.addEventListener('mouseenter', pause);
    element.addEventListener('focusin', pause);
    element.addEventListener('mouseleave', start);
    element.addEventListener('focusout', start);
    const actionButton = element.querySelector('.toast-action');
    actionButton?.addEventListener('click', () => {
      pause();
      remove();
      try {
        opts.undo();
      } catch (error) {
        console.error('Toast undo failed', error);
      }
    });
  } else {
    element.addEventListener('click', remove);
  }

  return { remove, element };
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

let openModals = 0;

export function openModal({ title, subtitle, body, footer, size = '', onClose } = {}) {
  const root = document.getElementById('modal-root');
  const previousFocus = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const modal = document.createElement('div');
  modal.className = `modal ${size === 'lg' ? 'modal-lg' : size === 'sm' ? 'modal-sm' : ''}`;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  modal.innerHTML = html`
    <div class="modal-head">
      <div>
        <h2>${title || ''}</h2>
        ${subtitle ? html`<p>${subtitle}</p>` : ''}
      </div>
      <button class="icon-btn" type="button" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>
    <div class="modal-body">${body || ''}</div>
    ${footer ? html`<div class="modal-foot">${footer}</div>` : ''}
  `.toString();

  backdrop.append(modal);
  root.append(backdrop);
  openModals += 1;
  const scrollLock = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openModals = Math.max(0, openModals - 1);
    if (openModals === 0) document.body.style.overflow = scrollLock;
    document.removeEventListener('keydown', onKeydown);
    backdrop.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus?.();
    onClose?.();
  };

  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = [
      ...modal.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ].filter((el) => el.offsetParent !== null);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  document.addEventListener('keydown', onKeydown);
  modal.querySelector('[data-modal-close]')?.addEventListener('click', close);
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });

  setTimeout(() => {
    const target =
      modal.querySelector('[autofocus]') ||
      modal.querySelector('input:not([type="hidden"]), select, textarea') ||
      modal.querySelector('[data-modal-close]');
    target?.focus?.();
  }, 30);

  return { close, element: modal, backdrop, bodyEl: modal.querySelector('.modal-body') };
}

export function confirmDialog({
  title = 'Please confirm',
  message,
  detail,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  tone = 'danger',
  icon: iconName = 'alert'
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const modal = openModal({
      title,
      size: 'sm',
      body: html`
        <div class="confirm-body">
          <span class="confirm-icon ${tone}">${icon(iconName)}</span>
          <div>
            <p class="confirm-message">${message}</p>
            ${detail ? html`<div class="callout callout-warning mt-2">${icon('alert')}<div>${detail}</div></div>` : ''}
          </div>
        </div>
      `,
      footer: html`
        <button class="btn btn-outline" type="button" data-cancel>${cancelText}</button>
        <button class="btn ${tone === 'danger' ? 'btn-danger-solid' : 'btn-primary'}" type="button" data-confirm>
          ${confirmText}
        </button>
      `,
      onClose: () => finish(false)
    });
    modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => {
      finish(false);
      modal.close();
    });
    modal.element.querySelector('[data-confirm]')?.addEventListener('click', () => {
      finish(true);
      modal.close();
    });
  });
}

/* ------------------------------------------------------------------ */
/* Misc helpers                                                        */
/* ------------------------------------------------------------------ */

export function debounce(fn, wait = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text ?? ''));
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = String(text ?? '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

export function safeExternalUrl(value) {
  const url = String(value ?? '');
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : '#';
}

export function skeletonRows(count = 4) {
  return html`<div class="skeleton-list">${Array.from({ length: count }, () => html`<div class="skeleton skeleton-row"></div>`)}</div>`;
}

/* ------------------------------------------------------------------ */
/* Inline form validation                                              */
/* ------------------------------------------------------------------ */

/**
 * Mark one field invalid and show the message beneath it.
 *
 * Sets `aria-invalid` and points `aria-describedby` at the message, so a
 * screen reader announces the error when focus lands on the input — the
 * visual red border alone is not an accessible error state.
 *
 * Pairs with `clearFieldErrors(scope)` on submit / input.
 */
export function setFieldError(input, message, scope = document) {
  if (!input) return;
  const field = input.closest('.field, .form-field, [data-field]') || input.parentElement;
  if (!field) return;
  field.classList.add('has-error');

  let errorNode = field.querySelector('.field-error');
  if (!errorNode) {
    errorNode = document.createElement('p');
    errorNode.className = 'field-error';
    field.append(errorNode);
  }
  if (!errorNode.id) {
    const base = input.id || input.name || 'field';
    errorNode.id = `${base}-error`;
  }
  errorNode.textContent = message || '';
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', errorNode.id);
}

/** Clear every error inside `scope` (defaults to the whole page). */
export function clearFieldErrors(scope = document) {
  scope.querySelectorAll('.has-error').forEach((node) => node.classList.remove('has-error'));
  scope.querySelectorAll('.field-error').forEach((node) => {
    node.textContent = '';
  });
  scope.querySelectorAll('[aria-invalid="true"]').forEach((node) => {
    node.removeAttribute('aria-invalid');
    const describedBy = node.getAttribute('aria-describedby') || '';
    const remaining = describedBy
      .split(/\s+/)
      .filter((id) => id && !id.endsWith('-error'))
      .join(' ');
    if (remaining) node.setAttribute('aria-describedby', remaining);
    else node.removeAttribute('aria-describedby');
  });
}

/** Move focus to the first invalid field so the user sees what to fix. */
export function focusFirstInvalid(scope = document) {
  scope.querySelector('[aria-invalid="true"]')?.focus?.();
}

export function pageIntro({ eyebrow, title, subtitle, actions }) {
  return html`
    <div class="page-intro">
      <div>
        ${eyebrow ? html`<p class="eyebrow">${eyebrow}</p>` : ''}
        <h2>${title}</h2>
        ${subtitle ? html`<p>${subtitle}</p>` : ''}
      </div>
      ${actions ? html`<div class="page-intro-actions">${actions}</div>` : ''}
    </div>
  `;
}
