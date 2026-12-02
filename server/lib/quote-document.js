/**
 * Client-facing quotation documents for Eneru.
 *
 * Two renderers share one normalised data model:
 *   renderQuoteHtml(data)  -> complete standalone HTML page (public /q/<token> view)
 *   buildQuotePdf(data)    -> Promise<Buffer> A4 PDF (email attachment / download)
 *
 * Security notes:
 *   - Every dynamic value in the HTML is escaped with `escapeHtml`.
 *   - URLs are only emitted for http(s), root-relative paths, tel:, mailto: and
 *     wa.me. Caller-supplied raw HTML is never injected.
 *   - The accent colour is validated against a hex pattern before it reaches CSS.
 *   - Money/percent values are coerced through Number() before formatting.
 *
 * PDF notes:
 *   - Standard Helvetica fonts only. The rupee glyph is unavailable, so the PDF
 *     uses `INR 1,20,000` via `moneyPDF()`. The HTML page uses formatMoney().
 *   - Pagination is manual: every block is measured, page breaks are inserted
 *     before overflow, and the table header is redrawn on continuation pages.
 */

import PDFDocument from 'pdfkit';
import { escapeHtml, formatDate, formatMoney } from './util.js';

const DEFAULT_ACCENT = '#7c3aed';
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const PDF_MONEY = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

// ---------------------------------------------------------------------------
// Primitive value helpers
// ---------------------------------------------------------------------------

/** Coerce an arbitrary value to a trimmed string (never "undefined"). */
function asText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** Coerce an arbitrary value to a finite number. */
function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function firstText(...values) {
  for (const value of values) {
    const text = asText(value);
    if (text) return text;
  }
  return '';
}

function round2(value) {
  return Math.round((asNumber(value) + Number.EPSILON) * 100) / 100;
}

function dateText(value, fallback = '\u2014') {
  if (!value) return fallback;
  const formatted = formatDate(value);
  return formatted === '\u2014' ? fallback : formatted;
}

function percentText(value) {
  const number = asNumber(value);
  if (Number.isInteger(number)) return String(number);
  return number.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/** "one-time" -> "One Time"; used only for raw enum fallbacks. */
function labelText(value) {
  const text = asText(value).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!text) return '';
  return text.replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

function splitParagraphs(value) {
  return asText(value)
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function initialsOf(name) {
  const parts = asText(name)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase());
  return parts.join('') || 'VD';
}

function moneyHTML(value) {
  return formatMoney(asNumber(value));
}

function moneyPDF(value) {
  return `INR ${PDF_MONEY.format(asNumber(value))}`;
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

function expandHex(hex) {
  const clean = hex.replace('#', '').toLowerCase();
  if (clean.length === 3) return clean.split('').map((char) => `${char}${char}`).join('');
  return clean.slice(0, 6);
}

function safeAccent(value) {
  const text = asText(value);
  return HEX_COLOR.test(text) ? `#${expandHex(text)}` : DEFAULT_ACCENT;
}

function hexToRgb(hex) {
  const clean = expandHex(safeAccent(hex));
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16)
  };
}

function rgbToHex({ r, g, b }) {
  const channel = (value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** Mix two colours; weight is how much of `target` should be present (0..1). */
function mixHex(source, target, weight) {
  const a = hexToRgb(source);
  const b = hexToRgb(target);
  const ratio = Math.max(0, Math.min(1, asNumber(weight)));
  return rgbToHex({
    r: a.r + (b.r - a.r) * ratio,
    g: a.g + (b.g - a.g) * ratio,
    b: a.b + (b.b - a.b) * ratio
  });
}

function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const channel = (value) => {
    const normalized = value / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(hexA, hexB) {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

const INK = '#191521';

/** Text colour that reads well on a solid accent background. */
function onAccentColor(accent) {
  const white = contrastRatio(accent, '#ffffff');
  const ink = contrastRatio(accent, INK);
  return white >= ink ? '#ffffff' : INK;
}

/** Accent variant that reads well as text on white paper. */
function accentInkColor(accent) {
  let color = accent;
  let guard = 0;
  while (contrastRatio(color, '#ffffff') < 4.5 && guard < 14) {
    color = mixHex(color, '#000000', 0.12);
    guard += 1;
  }
  return color;
}

// ---------------------------------------------------------------------------
// URL helpers (the caller's values are never trusted as arbitrary URLs)
// ---------------------------------------------------------------------------

function safePdfHref(raw, token) {
  const candidate = asText(raw);
  if (candidate.startsWith('/') && !candidate.startsWith('//') && !/[\s"'<>\\]/.test(candidate)) return candidate;
  if (/^https?:\/\/[^\s"'<>\\]+$/i.test(candidate)) return candidate;
  const safeToken = asText(token);
  if (safeToken) return `/q/${encodeURIComponent(safeToken)}/pdf`;
  return '';
}

function mailtoHref(email) {
  const value = asText(email);
  if (!value || /[\s"'<>,;]/.test(value) || !value.includes('@')) return '';
  return `mailto:${encodeURIComponent(value).replace(/%40/g, '@')}`;
}

function telHref(phone) {
  const value = asText(phone);
  if (!value) return '';
  const digits = value.replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 3 ? `tel:${digits}` : '';
}

function websiteHref(website) {
  const value = asText(website);
  if (!value) return '';
  if (/^https?:\/\/[^\s"'<>\\]+$/i.test(value)) return value;
  if (/^[\w.-]+\.[a-z]{2,}(?:[\/?#][^\s"'<>\\]*)?$/i.test(value)) return `https://${value}`;
  return '';
}

function websiteLabel(website) {
  return asText(website).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function whatsappHref(phone) {
  const digits = asText(phone).replace(/\D/g, '');
  return digits.length >= 8 ? `https://wa.me/${digits}` : '';
}

// ---------------------------------------------------------------------------
// Data normalisation
// ---------------------------------------------------------------------------

function normaliseSoftware(rawSoftware) {
  if (!Array.isArray(rawSoftware)) return [];
  return rawSoftware
    .filter((row) => row && typeof row === 'object')
    .map((row) => {
      const amount = asNumber(row.subscription_amount);
      return {
        software_name: firstText(row.software_name, row.name),
        subscription_amount: amount,
        billing_cycle: firstText(row.billing_cycle, row.cycle)
      };
    })
    .filter((row) => row.software_name || row.subscription_amount > 0 || row.billing_cycle);
}

function normaliseItem(rawItem, index) {
  const item = rawItem && typeof rawItem === 'object' ? rawItem : {};
  const outsourced = asNumber(item.outsourced_amount);
  const mine = asNumber(item.my_amount);
  const explicitTotal = item.total_amount;
  const total =
    explicitTotal === null || explicitTotal === undefined || explicitTotal === ''
      ? round2(outsourced + mine)
      : asNumber(explicitTotal);
  return {
    position: index + 1,
    service_name: firstText(item.service_name, item.name, `Service ${index + 1}`),
    service_type_label: firstText(item.service_type_label, labelText(item.service_type)),
    status: asText(item.status),
    due_date: firstText(item.due_date, item.due),
    notes: asText(item.notes),
    vendor_name: asText(item.vendor_name),
    outsourced_amount: outsourced,
    my_amount: mine,
    total_amount: total,
    software: normaliseSoftware(item.software)
  };
}

function normaliseTotals(rawTotals, items) {
  const totals = rawTotals && typeof rawTotals === 'object' ? rawTotals : {};
  const derivedOutsourced = round2(items.reduce((sum, item) => sum + item.outsourced_amount, 0));
  const derivedMine = round2(items.reduce((sum, item) => sum + item.my_amount, 0));
  const derivedSubtotal = round2(items.reduce((sum, item) => sum + item.total_amount, 0));
  const has = (key) => totals[key] !== null && totals[key] !== undefined && totals[key] !== '' && Number.isFinite(Number(totals[key]));

  const outsourced = has('outsourced') ? round2(totals.outsourced) : derivedOutsourced;
  const mine = has('mine') ? round2(totals.mine) : derivedMine;
  const subtotal = has('subtotal') ? round2(totals.subtotal) : derivedSubtotal || round2(outsourced + mine);
  const taxPercent = Math.max(0, asNumber(totals.tax_percent));
  const taxAmount = has('tax_amount') ? round2(totals.tax_amount) : round2((subtotal * taxPercent) / 100);
  const grandTotal = has('grand_total') ? round2(totals.grand_total) : round2(subtotal + taxAmount);

  return {
    outsourced,
    mine,
    subtotal,
    tax_percent: taxPercent,
    tax_label: firstText(totals.tax_label, 'GST'),
    tax_amount: taxAmount,
    grand_total: grandTotal
  };
}

function normaliseBusiness(rawBusiness) {
  const business = rawBusiness && typeof rawBusiness === 'object' ? rawBusiness : {};
  return {
    name: firstText(business.name, 'Eneru'),
    owner_name: asText(business.owner_name),
    tagline: asText(business.tagline),
    email: asText(business.email),
    phone: asText(business.phone),
    website: asText(business.website),
    address: asText(business.address),
    gstin: asText(business.gstin),
    accent: safeAccent(business.accent),
    currency: firstText(business.currency, 'INR')
  };
}

function normaliseClient(rawClient) {
  const client = rawClient && typeof rawClient === 'object' ? rawClient : {};
  return {
    name: firstText(client.name, 'Valued client'),
    business_name: asText(client.business_name),
    mobile: asText(client.mobile),
    email: asText(client.email)
  };
}

/**
 * Turn the caller's quote payload into a fully safe, fully populated model.
 * Missing or malformed fields degrade to sensible client-facing defaults.
 */
function normaliseData(data) {
  const source = data && typeof data === 'object' ? data : {};
  const quote = source.quote && typeof source.quote === 'object' ? source.quote : {};
  const business = normaliseBusiness(source.business);
  const client = normaliseClient(source.client);
  const items = Array.isArray(source.items) ? source.items.map(normaliseItem) : [];
  const totals = normaliseTotals(source.totals, items);

  const defaultClosing = client.name
    ? `Thank you for the opportunity to work together, ${client.name}. If anything here needs adjusting \u2014 the scope, the timeline or the investment \u2014 simply reply to this email or message us on WhatsApp and we will reshape it with you. We would love to bring this work to life.`
    : 'Thank you for the opportunity to work together. If anything here needs adjusting \u2014 the scope, the timeline or the investment \u2014 simply reply to this email or message us on WhatsApp and we will reshape it with you. We would love to bring this work to life.';

  return {
    quoteNumber: asText(source.quoteNumber),
    quoteToken: asText(source.quoteToken),
    issuedOn: firstText(source.issuedOn),
    validUntil: firstText(source.validUntil),
    pdfUrl: safePdfHref(source.pdfUrl, source.quoteToken),
    business,
    client,
    items,
    totals,
    currency: firstText(source.currency, business.currency, 'INR'),
    text: {
      intro: asText(quote.intro),
      terms: asText(quote.terms),
      paymentTerms: asText(quote.payment_terms),
      closing: asText(quote.closing) || defaultClosing
    }
  };
}

// ---------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------

const ICON_DOWNLOAD =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>';
const ICON_PRINT =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7 8V4h10v4"/><rect x="4" y="8" width="16" height="8" rx="2"/><path d="M7 16h10v4H7z"/></svg>';
const ICON_WHATSAPP =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L4 20.5l1.6-4.6A8.4 8.4 0 1 1 21 11.5Z"/><path d="M9 9.8c.3 2.4 2.1 4.2 4.5 4.7"/></svg>';

const STYLES = `
*,
*::before,
*::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  min-height: 100vh;
  background-color: #f4f1ec;
  background-image:
    radial-gradient(1100px 520px at 8% -10%, var(--accent-wash), transparent 62%),
    radial-gradient(900px 460px at 102% -4%, rgba(255, 255, 255, 0.9), transparent 58%);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 16px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  overflow-wrap: break-word;
}
a { color: inherit; }
button { font: inherit; }
::selection { background: var(--accent-soft); color: var(--ink); }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.skip-link {
  position: absolute;
  left: -9999px;
  top: 0;
  z-index: 100;
  padding: 10px 16px;
  background: var(--accent);
  color: var(--on-accent);
  border-radius: 0 0 10px 0;
  font-size: 0.85rem;
  font-weight: 600;
  text-decoration: none;
}
.skip-link:focus { left: 0; }

/* ---------- action toolbar ---------- */
.toolbar {
  position: sticky;
  top: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  flex-wrap: wrap;
  padding: 12px clamp(16px, 3.5vw, 32px);
  background: rgba(255, 255, 255, 0.84);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--line);
}
.toolbar-note {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.7rem;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}
.toolbar-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 4px var(--accent-soft);
}
.toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 15px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-family: inherit;
  font-size: 0.8rem;
  font-weight: 650;
  line-height: 1.2;
  text-decoration: none;
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease, background-color 0.16s ease, border-color 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}
.btn .icon { width: 15px; height: 15px; flex: none; }
.btn:hover { transform: translateY(-1px); }
.btn:active { transform: translateY(0); }
.btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.btn--primary { background: var(--accent); color: var(--on-accent); box-shadow: 0 10px 22px -14px var(--accent); }
.btn--primary:hover { background: var(--accent-strong); }
.btn--ghost { background: #fff; border-color: var(--line-strong); color: var(--ink); }
.btn--ghost:hover { border-color: var(--accent); color: var(--accent-ink); }
.btn--wa { background: #128c7e; color: #fff; }
.btn--wa:hover { background: #0e6f64; }

/* ---------- paper sheet ---------- */
.sheet {
  --gutter: clamp(20px, 4.5vw, 52px);
  width: min(1080px, calc(100% - 56px));
  margin: clamp(20px, 3vw, 36px) auto clamp(40px, 6vw, 80px);
  background: var(--paper);
  border-radius: 28px;
  box-shadow: 0 40px 90px -52px rgba(25, 21, 33, 0.5);
  overflow: hidden;
}

/* ---------- masthead ---------- */
.masthead {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: clamp(24px, 4vw, 40px) var(--gutter) clamp(22px, 3.4vw, 34px);
  background: linear-gradient(140deg, var(--accent) 0%, var(--accent-strong) 82%);
  color: var(--on-accent);
}
.masthead::before {
  content: "";
  position: absolute;
  z-index: -1;
  top: -170px;
  right: -110px;
  width: 430px;
  height: 430px;
  border-radius: 50%;
  background: radial-gradient(circle at 32% 32%, rgba(255, 255, 255, 0.3), rgba(255, 255, 255, 0) 68%);
}
.masthead::after {
  content: "";
  position: absolute;
  z-index: -1;
  bottom: -150px;
  left: -70px;
  width: 320px;
  height: 320px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.18);
}
.masthead-inner { display: flex; align-items: flex-start; justify-content: space-between; gap: clamp(18px, 3vw, 40px); flex-wrap: wrap; }
.brand { display: flex; align-items: center; gap: 14px; min-width: 0; }
.brand-mark {
  width: 52px;
  height: 52px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 16px;
  background: var(--on-accent);
  color: var(--accent);
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  box-shadow: 0 12px 26px -16px rgba(0, 0, 0, 0.6);
}
.brand-name {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 3vw, 1.85rem);
  font-weight: 700;
  line-height: 1.05;
  letter-spacing: -0.01em;
}
.brand-sub {
  margin: 6px 0 0;
  font-size: 0.68rem;
  font-weight: 650;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  opacity: 0.8;
}
.contact-stack { display: grid; gap: 7px; justify-items: end; text-align: right; min-width: 0; max-width: 100%; font-size: 0.8rem; }
.contact-item { display: flex; align-items: baseline; justify-content: flex-end; gap: 9px; min-width: 0; max-width: 100%; }
.contact-key {
  flex: none;
  font-size: 0.56rem;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  opacity: 0.72;
}
.contact-value { color: inherit; text-decoration: none; border-bottom: 1px solid transparent; overflow-wrap: anywhere; }
a.contact-value:hover { border-bottom-color: currentColor; }
.contact-value--address { white-space: pre-line; }

/* ---------- hero ---------- */
.hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 22px;
  padding: clamp(26px, 4.5vw, 54px) var(--gutter) 0;
}
.eyebrow {
  margin: 0 0 12px;
  font-size: 0.66rem;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: var(--accent-ink);
}
.doc-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(2.9rem, 7.4vw, 4.9rem);
  font-weight: 700;
  line-height: 0.94;
  letter-spacing: -0.035em;
  color: var(--ink);
}
.title-mark { color: var(--accent); }
.doc-ref { margin: 16px 0 0; font-size: 0.95rem; color: var(--muted); }
.doc-ref strong { color: var(--ink); font-weight: 700; letter-spacing: 0.01em; }
.dot { padding: 0 0.3em; color: var(--line-strong); }
.meta-card {
  margin: 0;
  padding: clamp(16px, 2.4vw, 22px);
  border: 1px solid var(--accent-line);
  border-radius: 20px;
  background: linear-gradient(160deg, var(--accent-soft), #fff 92%);
  box-shadow: 0 18px 40px -36px rgba(25, 21, 33, 0.55);
}
.meta-card-title { margin: 0 0 9px; font-size: 0.6rem; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: var(--accent-ink); }
.meta-row { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 0; }
.meta-row + .meta-row { border-top: 1px dashed var(--accent-line); }
.meta-label { font-size: 0.72rem; color: var(--muted); }
.meta-value { font-size: 0.86rem; font-weight: 700; color: var(--ink); text-align: right; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }

/* ---------- prepared-for card ---------- */
.client-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px 28px;
  margin: clamp(22px, 3.2vw, 34px) var(--gutter) 0;
  padding: clamp(18px, 2.6vw, 24px) clamp(18px, 2.8vw, 28px);
  border: 1px solid var(--line);
  border-left: 4px solid var(--accent);
  border-radius: 18px;
  background: #fff;
}
.client-label { margin: 0; font-size: 0.6rem; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: var(--accent-ink); }
.client-name { margin: 7px 0 0; font-family: var(--font-display); font-size: clamp(1.3rem, 2.4vw, 1.7rem); line-height: 1.15; letter-spacing: -0.01em; overflow-wrap: anywhere; }
.client-business { margin: 4px 0 0; font-size: 0.9rem; color: var(--muted); overflow-wrap: anywhere; }
.client-contact { display: grid; gap: 6px; justify-items: start; font-size: 0.86rem; }
.client-contact-line { margin: 0; display: flex; align-items: baseline; gap: 9px; min-width: 0; }
.client-contact-key { flex: none; font-size: 0.56rem; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); }
.client-contact a { color: var(--ink-soft); text-decoration: none; border-bottom: 1px solid var(--line-strong); padding-bottom: 1px; overflow-wrap: anywhere; }
.client-contact a:hover { color: var(--accent-ink); border-color: var(--accent); }

/* ---------- intro ---------- */
.intro {
  padding: clamp(20px, 3.2vw, 32px) var(--gutter) 0;
  max-width: 78ch;
  color: var(--ink-soft);
  font-size: clamp(0.95rem, 1.1vw, 1.02rem);
  line-height: 1.75;
}
.intro p { margin: 0; }
.intro p + p { margin-top: 0.75em; }

/* ---------- sections ---------- */
.section { padding: clamp(28px, 4vw, 44px) var(--gutter) 0; }
.section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: clamp(14px, 2vw, 20px);
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}
.section-head h2 { display: flex; align-items: center; gap: 11px; margin: 0; font-family: var(--font-display); font-size: clamp(1.25rem, 2.2vw, 1.6rem); font-weight: 700; letter-spacing: -0.01em; }
.section-head h2::before { content: ""; width: 22px; height: 3px; flex: none; border-radius: 2px; background: var(--accent); }
.section-meta { margin: 0; font-size: 0.68rem; font-weight: 650; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); }

/* ---------- itemised table ---------- */
.table-shell { border: 1px solid var(--line); border-radius: 18px; overflow: hidden; background: #fff; }
.quote-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 0.88rem; }
.col-index { width: 5%; }
.col-service { width: 45%; }
.col-type { width: 16%; }
.col-due { width: 14%; }
.col-total { width: 20%; }
.quote-table th {
  padding: 12px;
  background: var(--accent-soft);
  border-bottom: 1px solid var(--accent-line);
  color: var(--accent-ink);
  font-size: 0.6rem;
  font-weight: 800;
  letter-spacing: 0.13em;
  text-transform: uppercase;
  text-align: left;
  vertical-align: bottom;
}
.quote-table th.num, .quote-table td.num { text-align: right; }
.quote-table td { padding: 14px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
.quote-table tbody tr:last-child td { border-bottom: 0; }
.quote-table tbody tr:nth-child(even) td { background: #fbfafd; }
.cell-index { padding-top: 17px; color: var(--muted); font-size: 0.72rem; font-variant-numeric: tabular-nums; letter-spacing: 0.04em; }
.service-name { display: block; color: var(--ink); font-weight: 650; line-height: 1.4; overflow-wrap: anywhere; }
.service-vendor { margin: 5px 0 0; font-size: 0.74rem; color: var(--accent-ink); }
.service-notes { margin: 6px 0 0; color: var(--muted); font-size: 0.8rem; line-height: 1.55; white-space: pre-line; overflow-wrap: anywhere; }
.software { display: grid; gap: 5px; margin: 9px 0 0; padding: 8px 0 0; border-top: 1px dashed var(--line); list-style: none; }
.software li { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding-left: 12px; color: var(--ink-soft); font-size: 0.75rem; }
.software li::before { content: ""; position: absolute; left: 0; top: 0.5em; width: 5px; height: 5px; border-radius: 50%; background: var(--accent); }
.sw-name { min-width: 0; overflow-wrap: anywhere; }
.sw-meta { flex: none; color: var(--muted); font-size: 0.72rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
.cell-type { color: var(--muted); font-size: 0.8rem; overflow-wrap: anywhere; }
.cell-due { color: var(--ink-soft); font-size: 0.8rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
.money { color: var(--ink-soft); font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; font-size: clamp(0.74rem, 1.02vw, 0.88rem); }
.money--total { color: var(--ink); font-weight: 700; }
.empty-state { padding: clamp(26px, 4vw, 40px); text-align: center; }
.empty-state strong { display: block; font-family: var(--font-display); font-size: 1.1rem; }
.empty-state p { margin: 6px 0 0; color: var(--muted); font-size: 0.88rem; }

/* ---------- totals ---------- */
.totals-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  padding: clamp(26px, 3.6vw, 38px) var(--gutter) 0;
}
.totals-heading h2 { margin: 0; font-family: var(--font-display); font-size: clamp(1.2rem, 2vw, 1.5rem); letter-spacing: -0.01em; }
.totals-heading p { margin: 8px 0 0; max-width: 48ch; color: var(--muted); font-size: 0.84rem; }
.totals-card {
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 18px 40px -38px rgba(25, 21, 33, 0.55);
}
.total-row { display: flex; align-items: baseline; justify-content: space-between; gap: 18px; padding: 11px clamp(16px, 2.4vw, 22px); border-bottom: 1px solid var(--line); font-size: 0.87rem; }
.total-row dt { margin: 0; color: var(--muted); }
.total-row dd { margin: 0; color: var(--ink); font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.total-row--grand { padding-top: 14px; padding-bottom: 14px; border-bottom: 0; background: var(--accent); color: var(--on-accent); }
.total-row--grand dt { color: inherit; font-size: 0.95rem; font-weight: 700; }
.total-row--grand dd { color: inherit; font-family: var(--font-display); font-size: 1.3rem; font-weight: 700; letter-spacing: -0.01em; }

/* ---------- terms ---------- */
.terms-section { padding: clamp(26px, 3.6vw, 40px) var(--gutter) 0; }
.terms-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.term-card { padding: clamp(18px, 2.6vw, 24px); border: 1px solid var(--line); border-radius: 18px; background: #fff; }
.term-card h2 { margin: 0 0 10px; font-family: var(--font-display); font-size: 1.1rem; font-weight: 700; letter-spacing: -0.01em; }
.term-body { color: var(--ink-soft); font-size: 0.86rem; line-height: 1.7; }
.term-body p { margin: 0; }
.term-body p + p { margin-top: 0.7em; }

/* ---------- closing ---------- */
.closing { padding: clamp(26px, 3.6vw, 40px) var(--gutter) 0; }
.closing-card {
  display: grid;
  gap: 14px;
  padding: clamp(20px, 3vw, 30px);
  border: 1px solid var(--accent-line);
  border-radius: 22px;
  background: linear-gradient(140deg, var(--accent-soft), #fff 72%);
}
.closing-kicker { margin: 0; font-size: 0.6rem; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: var(--accent-ink); }
.closing-body { max-width: 72ch; color: var(--ink-soft); font-size: 0.94rem; line-height: 1.7; }
.closing-body p { margin: 0; }
.closing-body p + p { margin-top: 0.7em; }
.signature { display: grid; gap: 2px; margin: 0; color: var(--muted); font-size: 0.86rem; }
.signature strong { font-family: var(--font-display); font-size: 1.2rem; font-weight: 700; color: var(--ink); }
.signature span { overflow-wrap: anywhere; }

/* ---------- call to action ---------- */
.cta-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px 28px;
  flex-wrap: wrap;
  margin: clamp(26px, 3.6vw, 38px) var(--gutter) 0;
  padding: clamp(20px, 3vw, 28px);
  border: 1px solid var(--accent-line);
  border-radius: 20px;
  background: var(--accent-soft);
}
.cta-copy h2 { margin: 0; font-family: var(--font-display); font-size: clamp(1.15rem, 2vw, 1.4rem); letter-spacing: -0.01em; }
.cta-copy p { margin: 6px 0 0; max-width: 52ch; color: var(--muted); font-size: 0.86rem; }
.cta-actions { display: flex; gap: 8px; flex-wrap: wrap; }

/* ---------- footer ---------- */
.sheet-footer {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px 32px;
  flex-wrap: wrap;
  margin-top: clamp(26px, 4vw, 44px);
  padding: clamp(20px, 2.8vw, 26px) var(--gutter);
  border-top: 1px solid var(--line);
  background: #fdfcfe;
  color: var(--muted);
  font-size: 0.74rem;
}
.footer-brand { display: grid; gap: 3px; margin: 0; }
.footer-brand strong { color: var(--ink); font-size: 0.82rem; }
.footer-links { display: grid; gap: 3px; text-align: right; }
.footer-links a { color: inherit; text-decoration: none; overflow-wrap: anywhere; }
.footer-links a:hover { color: var(--accent-ink); }
.footer-meta { flex-basis: 100%; margin: 0; font-size: 0.68rem; letter-spacing: 0.04em; }

/* ---------- responsive: tablet and up ---------- */
@media (min-width: 700px) {
  .hero { grid-template-columns: minmax(0, 1.6fr) minmax(248px, 0.9fr); align-items: start; gap: clamp(24px, 4vw, 56px); }
  .client-card { grid-template-columns: minmax(0, 1.3fr) minmax(0, 0.7fr); align-items: center; }
  .client-contact { justify-items: end; text-align: right; }
  .terms-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
}
@media (min-width: 820px) {
  .totals-section { grid-template-columns: minmax(0, 1fr) minmax(300px, 380px); align-items: start; gap: clamp(24px, 4vw, 48px); }
}
@media (min-width: 900px) {
  .hero { grid-template-columns: minmax(0, 1.65fr) minmax(260px, 0.9fr); }
}

/* ---------- responsive: narrow tablet (keep the table readable) ---------- */
@media screen and (max-width: 900px) {
  .col-index { width: 5%; }
  .col-service { width: 45%; }
  .col-type { width: 16%; }
  .col-due { width: 14%; }
  .col-total { width: 20%; }
  .quote-table th { padding: 11px 6px; font-size: 0.56rem; letter-spacing: 0.08em; }
  .quote-table td { padding-left: 6px; padding-right: 6px; }
  .money { font-size: 0.74rem; }
  .service-name { font-size: 0.86rem; }
  .cell-type, .cell-due { font-size: 0.76rem; }
}

/* ---------- responsive: phones (table becomes stacked cards) ---------- */
@media screen and (max-width: 760px) {
  .sheet { --gutter: 18px; width: 100%; margin: 0; border-radius: 0; box-shadow: none; }
  .toolbar { padding: 10px 14px; }
  .toolbar-note { display: none; }
  .toolbar-actions { width: 100%; justify-content: stretch; }
  .toolbar-actions .btn { flex: 1 1 auto; }
  .btn { padding: 9px 12px; font-size: 0.74rem; }
  .masthead { padding-top: 22px; padding-bottom: 20px; }
  .masthead-inner { flex-direction: column; align-items: flex-start; gap: 18px; }
  .contact-stack { justify-items: start; width: 100%; text-align: left; }
  .contact-item { justify-content: flex-start; flex-wrap: wrap; }
  .hero { gap: 18px; padding-top: 26px; }
  .doc-title { font-size: clamp(2.7rem, 16vw, 3.6rem); }
  .meta-card { border-radius: 16px; }
  .client-card { margin-top: 22px; }
  .section { padding-top: 28px; }
  .section-head { align-items: flex-start; }
  .table-shell { border: 0; border-radius: 0; overflow: visible; background: transparent; }
  .quote-table { display: block; border-collapse: separate; font-size: 0.9rem; }
  .quote-table thead { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
  .quote-table tbody { display: block; }
  .quote-table tbody tr {
    display: block;
    margin: 0 0 14px;
    padding: 4px 16px 10px;
    border: 1px solid var(--line);
    border-radius: 16px;
    background: #fff;
    box-shadow: 0 14px 28px -26px rgba(25, 21, 33, 0.6);
  }
  .quote-table tbody tr:last-child { margin-bottom: 0; }
  .quote-table tbody tr:nth-child(even) td { background: transparent; }
  .quote-table td {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 14px;
    width: 100%;
    padding: 7px 0;
    border-bottom: 0;
    text-align: right;
  }
  .quote-table td::before {
    content: attr(data-label);
    flex: 0 0 auto;
    color: var(--muted);
    font-size: 0.58rem;
    font-weight: 700;
    letter-spacing: 0.13em;
    text-align: left;
    text-transform: uppercase;
  }
  .quote-table td.cell-service { display: block; margin-bottom: 6px; padding: 10px 0 12px; border-bottom: 1px dashed var(--line); text-align: left; }
  .quote-table td.cell-service::before { display: none; }
  .quote-table td.cell-index { display: none; }
  .cell-type, .cell-due { white-space: normal; }
  .money { font-size: 0.9rem; }
  .software li { flex-wrap: wrap; }
  .sw-meta { white-space: normal; }
  .totals-section { padding-top: 26px; }
  .terms-section, .closing { padding-top: 26px; }
  .cta-card { flex-direction: column; align-items: stretch; gap: 16px; }
  .cta-actions .btn { flex: 1 1 auto; }
  .sheet-footer { flex-direction: column; gap: 12px; }
  .footer-links { text-align: left; }
}
@media (max-width: 360px) {
  .btn { padding: 8px 10px; }
  .btn span { font-size: 0.7rem; }
}

@media (prefers-reduced-motion: reduce) {
  .btn { transition: none; }
  .btn:hover { transform: none; }
}

/* ---------- A4 print stylesheet ---------- */
@media print {
  @page { size: A4; margin: 12mm 11mm; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { background: #fff !important; background-image: none !important; font-size: 10pt; }
  .toolbar, .cta-card, .no-print { display: none !important; }
  .sheet { width: 100%; max-width: none; margin: 0; border-radius: 0; box-shadow: none; overflow: visible; }
  .masthead { padding: 18pt 16pt 14pt; border-radius: 0; }
  .masthead-inner { gap: 14pt; }
  .brand-mark { width: 38pt; height: 38pt; border-radius: 10pt; font-size: 13pt; }
  .brand-name { font-size: 17pt; }
  .brand-sub { font-size: 7pt; margin-top: 3pt; }
  .contact-stack { font-size: 8pt; gap: 4pt; }
  .hero { grid-template-columns: minmax(0, 1.55fr) minmax(180pt, 0.85fr); gap: 16pt; padding: 20pt 16pt 0; break-inside: avoid; page-break-inside: avoid; }
  .doc-title { font-size: 38pt; }
  .doc-ref { margin-top: 8pt; font-size: 9.5pt; }
  .meta-card { padding: 11pt 13pt; border-radius: 11pt; box-shadow: none; break-inside: avoid; }
  .meta-row { padding: 6pt 0; }
  .client-card { margin: 14pt 16pt 0; padding: 11pt 14pt; border-radius: 9pt; break-inside: avoid; page-break-inside: avoid; }
  .client-name { font-size: 15pt; }
  .client-business { font-size: 9pt; }
  .client-contact { font-size: 8.5pt; }
  .intro { padding: 14pt 16pt 0; max-width: none; font-size: 9.6pt; line-height: 1.6; }
  .section { padding: 16pt 16pt 0; }
  .section-head { margin-bottom: 8pt; padding-bottom: 7pt; break-after: avoid; page-break-after: avoid; }
  .section-head h2 { font-size: 14pt; }
  .section-meta { font-size: 7pt; }
  .table-shell { border-radius: 8pt; overflow: hidden; }
  .quote-table { font-size: 8.5pt; }
  .quote-table thead { display: table-header-group; position: static; width: auto; height: auto; margin: 0; overflow: visible; clip: auto; white-space: normal; }
  .quote-table tbody { display: table-row-group; }
  .quote-table tr { display: table-row; break-inside: avoid; page-break-inside: avoid; }
  .quote-table th, .quote-table td { display: table-cell; width: auto; }
  .quote-table td { padding: 7pt 7pt; }
  .quote-table th { padding: 6pt 6pt; font-size: 6pt; letter-spacing: 0.04em; }
  .quote-table td::before { display: none !important; }
  .cell-index { padding-top: 8pt; }
  .money { font-size: 8.5pt; }
  .service-notes { font-size: 8pt; }
  .software { margin-top: 5pt; padding-top: 5pt; }
  .software li { font-size: 7.5pt; }
  .sw-meta { font-size: 7pt; }
  .totals-section { grid-template-columns: minmax(0, 1fr) 236pt; gap: 18pt; padding: 14pt 16pt 0; break-inside: avoid; page-break-inside: avoid; }
  .totals-card { box-shadow: none; break-inside: avoid; }
  .totals-heading h2 { font-size: 13pt; }
  .total-row { padding: 7pt 12pt; font-size: 8.5pt; }
  .total-row--grand dd { font-size: 13pt; }
  .terms-section { padding: 16pt 16pt 0; }
  .terms-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11pt; }
  .term-card { padding: 11pt 13pt; border-radius: 9pt; break-inside: avoid; page-break-inside: avoid; }
  .term-card h2 { font-size: 11pt; }
  .term-body { font-size: 8.5pt; line-height: 1.55; }
  .closing { padding: 16pt 16pt 0; }
  .closing-card { padding: 12pt 14pt; border-radius: 11pt; break-inside: avoid; page-break-inside: avoid; }
  .closing-body { font-size: 9.5pt; }
  .signature strong { font-size: 12pt; }
  .sheet-footer { margin-top: 16pt; padding: 9pt 16pt 0; background: transparent; font-size: 7.5pt; }
  a { color: inherit !important; text-decoration: none !important; }
  a[href]::after { content: "" !important; }
}
`;

function buildThemeStyles(business) {
  const accent = business.accent;
  return `
:root {
  color-scheme: light;
  --accent: ${accent};
  --accent-strong: ${mixHex(accent, '#000000', 0.22)};
  --accent-ink: ${accentInkColor(accent)};
  --accent-soft: ${mixHex(accent, '#ffffff', 0.9)};
  --accent-line: ${mixHex(accent, '#ffffff', 0.72)};
  --accent-wash: ${mixHex(accent, '#ffffff', 0.94)};
  --on-accent: ${onAccentColor(accent)};
  --paper: #ffffff;
  --ink: ${INK};
  --ink-soft: #413b4d;
  --muted: #736d7f;
  --line: #e8e3ee;
  --line-strong: #d8d1e2;
  --font-sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif;
  --font-display: Georgia, Cambria, "Times New Roman", Times, serif;
}
`;
}

function htmlParagraphs(text) {
  return splitParagraphs(text)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function inlineValue(text) {
  // Single-line dynamic value: escape and keep line breaks readable.
  return escapeHtml(text).replace(/\n/g, '<br>');
}

function actionButtonsHTML({ pdfHref, whatsapp, printPrimary = false }) {
  const buttons = [];
  if (pdfHref) {
    buttons.push(
      `<a class="btn ${printPrimary ? 'btn--ghost' : 'btn--primary'}" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer">${ICON_DOWNLOAD}<span>Download PDF</span></a>`
    );
  }
  buttons.push(
    `<button class="btn ${printPrimary || !pdfHref ? 'btn--primary' : 'btn--ghost'}" type="button" data-print-quote>${ICON_PRINT}<span>Print / Save as PDF</span></button>`
  );
  if (whatsapp) {
    buttons.push(
      `<a class="btn btn--wa" href="${escapeHtml(whatsapp)}" target="_blank" rel="noopener noreferrer">${ICON_WHATSAPP}<span>WhatsApp us</span></a>`
    );
  }
  return buttons.join('');
}

function contactItemHTML({ key, text, href, external = false }) {
  const value = inlineValue(text);
  const content = href
    ? `<a class="contact-value" href="${escapeHtml(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${value}</a>`
    : `<span class="contact-value">${value}</span>`;
  return `<div class="contact-item"><span class="contact-key">${escapeHtml(key)}</span>${content}</div>`;
}

function softwareListHTML(software) {
  if (!software.length) return '';
  const rows = software.map((row) => {
    const name = escapeHtml(row.software_name || 'Software subscription');
    const parts = [];
    if (row.subscription_amount > 0) parts.push(escapeHtml(moneyHTML(row.subscription_amount)));
    if (row.billing_cycle) parts.push(escapeHtml(labelText(row.billing_cycle)));
    const meta = parts.length ? `<span class="sw-meta">${parts.join(' \u00b7 ')}</span>` : '';
    return `<li><span class="sw-name">${name}</span>${meta}</li>`;
  });
  return `<ul class="software" aria-label="Software &amp; subscriptions">${rows.join('')}</ul>`;
}

function itemRowHTML(item) {
  const notes = item.notes ? `<p class="service-notes">${inlineValue(item.notes)}</p>` : '';
  const type = item.service_type_label ? escapeHtml(item.service_type_label) : '\u2014';
  const due = item.due_date ? escapeHtml(dateText(item.due_date)) : '\u2014';
  return [
    '<tr class="item-row">',
    `<td class="cell-index" data-label="#">${String(item.position).padStart(2, '0')}</td>`,
    `<td class="cell-service"><span class="service-name">${escapeHtml(item.service_name)}</span>${notes}</td>`,
    `<td class="cell-type" data-label="Type">${type}</td>`,
    `<td class="cell-due" data-label="Due date">${due}</td>`,
    `<td class="cell-money money money--total num" data-label="Amount">${escapeHtml(moneyHTML(item.total_amount))}</td>`,
    '</tr>'
  ].join('');
}

function totalsHTML(totals) {
  const rows = [];
  if (totals.tax_percent > 0) {
    rows.push(['Subtotal', totals.subtotal]);
    rows.push([`${totals.tax_label} (${percentText(totals.tax_percent)}%)`, totals.tax_amount]);
  }
  const body = rows
    .map(
      ([label, value]) =>
        `<div class="total-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(moneyHTML(value))}</dd></div>`
    )
    .join('');
  return `<dl class="totals-card"><div class="total-row total-row--grand"><dt>Grand total</dt><dd>${escapeHtml(moneyHTML(totals.grand_total))}</dd></div>${body}</dl>`;
}

/**
 * Render the standalone public quotation page.
 * @param {object} data quotation payload (see server/lib/quote-data.js)
 * @returns {string} complete HTML5 document
 */
export function renderQuoteHtml(data) {
  const model = normaliseData(data);
  const { business, client, items, totals, text } = model;

  const pdfHref = model.pdfUrl;
  const whatsapp = whatsappHref(business.phone);
  const mailHref = mailtoHref(business.email);
  const phoneHref = telHref(business.phone);
  const websiteUrl = websiteHref(business.website);
  const websiteText = websiteLabel(business.website);
  const clientMailHref = mailtoHref(client.email);
  const clientPhoneHref = telHref(client.mobile);

  const titleBits = ['Quotation'];
  if (model.quoteNumber) titleBits.push(model.quoteNumber);
  if (business.name) titleBits.push(business.name);
  const documentTitle = titleBits.join(' \u00b7 ');

  const metaDescription = `Quotation ${model.quoteNumber || ''} from ${business.name} for ${client.business_name || client.name}.`.replace(/\s+/g, ' ').trim();

  const brandSub = [business.owner_name, business.tagline].filter(Boolean).join(' \u00b7 ');

  const contactItems = [];
  if (business.email) contactItems.push(contactItemHTML({ key: 'Email', text: business.email, href: mailHref }));
  if (business.phone) contactItems.push(contactItemHTML({ key: 'Phone', text: business.phone, href: phoneHref }));
  if (websiteText) contactItems.push(contactItemHTML({ key: 'Web', text: websiteText, href: websiteUrl, external: true }));
  if (business.address) contactItems.push(contactItemHTML({ key: 'Studio', text: business.address }));
  if (business.gstin) contactItems.push(contactItemHTML({ key: 'GSTIN', text: business.gstin }));

  const preparedFor = client.business_name || client.name;
  const clientContacts = [];
  if (client.mobile) {
    const content = clientPhoneHref
      ? `<a href="${escapeHtml(clientPhoneHref)}">${escapeHtml(client.mobile)}</a>`
      : escapeHtml(client.mobile);
    clientContacts.push(
      `<p class="client-contact-line"><span class="client-contact-key">Mobile</span>${content}</p>`
    );
  }
  if (client.email) {
    const content = clientMailHref
      ? `<a href="${escapeHtml(clientMailHref)}">${escapeHtml(client.email)}</a>`
      : escapeHtml(client.email);
    clientContacts.push(`<p class="client-contact-line"><span class="client-contact-key">Email</span>${content}</p>`);
  }

  const validity = model.validUntil ? dateText(model.validUntil) : 'On request';
  const issued = model.issuedOn ? dateText(model.issuedOn) : '\u2014';
  const itemCount = items.length;
  const itemCountLabel = `${itemCount} ${itemCount === 1 ? 'service' : 'services'}`;

  const tableMarkup = itemCount
    ? `<div class="table-shell">
        <table class="quote-table">
          <caption class="sr-only">Services, timelines and investment</caption>
          <colgroup>
            <col class="col-index" /><col class="col-service" /><col class="col-type" /><col class="col-due" />
            <col class="col-total" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col"><span class="sr-only">Line</span></th>
              <th scope="col">Service</th>
              <th scope="col">Type</th>
              <th scope="col">Due date</th>
              <th scope="col" class="num">Amount</th>
            </tr>
          </thead>
          <tbody>${items.map(itemRowHTML).join('')}</tbody>
        </table>
      </div>`
    : `<div class="empty-state"><strong>Scope being finalised</strong><p>No services have been added to this quotation yet. We will shape the scope together.</p></div>`;

  const termsMarkup = [
    text.paymentTerms
      ? `<article class="term-card"><h2>Payment terms</h2><div class="term-body">${htmlParagraphs(text.paymentTerms)}</div></article>`
      : '',
    text.terms
      ? `<article class="term-card"><h2>Terms &amp; conditions</h2><div class="term-body">${htmlParagraphs(text.terms)}</div></article>`
      : ''
  ]
    .filter(Boolean)
    .join('');

  const signatureName = business.owner_name || business.name;
  const signatureLine = [business.name, business.tagline].filter(Boolean).join(' \u00b7 ');
  const signatureContact = [business.phone, business.email].filter(Boolean).join('  \u00b7  ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="theme-color" content="${escapeHtml(business.accent)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta name="description" content="${escapeHtml(metaDescription)}">
<title>${escapeHtml(documentTitle)}</title>
<style>${buildThemeStyles(business)}${STYLES}</style>
</head>
<body>
<a class="skip-link" href="#quote-document">Skip to quotation</a>
<div class="toolbar no-print" role="region" aria-label="Quotation actions">
  <p class="toolbar-note"><span class="toolbar-dot" aria-hidden="true"></span>Private client link${model.quoteNumber ? ` \u00b7 ${escapeHtml(model.quoteNumber)}` : ''}</p>
  <div class="toolbar-actions">${actionButtonsHTML({ pdfHref, whatsapp })}</div>
</div>
<main class="sheet" id="quote-document">
  <header class="masthead">
    <div class="masthead-inner">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">${escapeHtml(initialsOf(business.name))}</div>
        <div>
          <p class="brand-name">${escapeHtml(business.name)}</p>
          ${brandSub ? `<p class="brand-sub">${escapeHtml(brandSub)}</p>` : ''}
        </div>
      </div>
      <div class="contact-stack">
        ${contactItems.join('')}
      </div>
    </div>
  </header>

  <section class="hero" aria-labelledby="quote-title">
    <div class="hero-copy">
      <p class="eyebrow">Prepared exclusively for ${escapeHtml(preparedFor)}</p>
      <h1 class="doc-title" id="quote-title">Quotation<span class="title-mark" aria-hidden="true">.</span></h1>
      <p class="doc-ref">${model.quoteNumber ? `Quote <strong>#${escapeHtml(model.quoteNumber)}</strong>` : 'Prepared for your review'}<span class="dot" aria-hidden="true">\u00b7</span>${escapeHtml(issued)}</p>
    </div>
    <aside class="meta-card" aria-label="Quotation details">
      <p class="meta-card-title">Quotation details</p>
      <div class="meta-row"><span class="meta-label">Quote no.</span><span class="meta-value">${escapeHtml(model.quoteNumber || 'On request')}</span></div>
      <div class="meta-row"><span class="meta-label">Issued</span><span class="meta-value">${escapeHtml(issued)}</span></div>
      <div class="meta-row"><span class="meta-label">Valid until</span><span class="meta-value">${escapeHtml(validity)}</span></div>
    </aside>
  </section>

  <section class="client-card" aria-labelledby="prepared-for">
    <div>
      <p class="client-label">Prepared for</p>
      <h2 class="client-name" id="prepared-for">${escapeHtml(client.name)}</h2>
      ${client.business_name ? `<p class="client-business">${escapeHtml(client.business_name)}</p>` : ''}
    </div>
    <div class="client-contact">
      ${clientContacts.join('')}
    </div>
  </section>

  ${text.intro ? `<section class="intro" aria-label="Introduction">${htmlParagraphs(text.intro)}</section>` : ''}

  <section class="section" aria-labelledby="scope-title">
    <div class="section-head">
      <h2 id="scope-title">Scope &amp; investment</h2>
      <p class="section-meta">${escapeHtml(itemCountLabel)} \u00b7 All amounts in Indian Rupees (INR)</p>
    </div>
    ${tableMarkup}
  </section>

  <section class="totals-section" aria-labelledby="totals-title">
    <div class="totals-heading">
      <h2 id="totals-title">Investment summary</h2>
      <p>Amounts are in Indian Rupees (INR). ${totals.tax_percent > 0 ? `${escapeHtml(totals.tax_label)} is shown at ${escapeHtml(percentText(totals.tax_percent))}%.` : 'No additional taxes are applied to this quotation.'} This quotation is valid until ${escapeHtml(validity)}.</p>
    </div>
    ${totalsHTML(totals)}
  </section>

  ${termsMarkup ? `<section class="terms-section" aria-label="Payment terms and conditions"><div class="terms-grid">${termsMarkup}</div></section>` : ''}

  <section class="closing" aria-label="Closing note">
    <div class="closing-card">
      <p class="closing-kicker">A note from ${escapeHtml(signatureName)}</p>
      <div class="closing-body">${htmlParagraphs(text.closing)}</div>
      <p class="signature">
        <span>Warm regards,</span>
        <strong>${escapeHtml(signatureName)}</strong>
        <span>${escapeHtml(signatureLine)}</span>
        ${signatureContact ? `<span>${escapeHtml(signatureContact)}</span>` : ''}
      </p>
    </div>
  </section>

  <section class="cta-card no-print" aria-label="Quotation actions">
    <div class="cta-copy">
      <h2>Ready when you are</h2>
      <p>Download a PDF copy, print this quotation, or message us on WhatsApp with any questions. We are happy to adjust the scope or timeline.</p>
    </div>
    <div class="cta-actions">${actionButtonsHTML({ pdfHref, whatsapp })}</div>
  </section>

  <footer class="sheet-footer">
    <p class="footer-brand">
      <strong>${escapeHtml(business.name)}</strong>
      ${brandSub ? `<span>${escapeHtml(brandSub)}</span>` : ''}
      ${business.address ? `<span>${inlineValue(business.address)}</span>` : ''}
    </p>
    <div class="footer-links">
      ${business.email ? `<a href="${escapeHtml(mailHref)}">${escapeHtml(business.email)}</a>` : ''}
      ${business.phone ? `<a href="${escapeHtml(phoneHref)}">${escapeHtml(business.phone)}</a>` : ''}
      ${websiteText ? `<a href="${escapeHtml(websiteUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(websiteText)}</a>` : ''}
      ${business.gstin ? `<span>GSTIN ${escapeHtml(business.gstin)}</span>` : ''}
    </div>
    <p class="footer-meta">Quotation${model.quoteNumber ? ` ${escapeHtml(model.quoteNumber)}` : ''} \u00b7 Prepared for ${escapeHtml(client.name)} \u00b7 Valid until ${escapeHtml(validity)} \u00b7 This is a private, client-only link.</p>
  </footer>
</main>
<script src="/js/quote-print.js" defer></script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// PDF rendering
// ---------------------------------------------------------------------------

/**
 * Build a branded, paginated A4 PDF of the quotation.
 * Resolves with the file Buffer; rejects on stream errors or render failures.
 * @param {object} data quotation payload (see server/lib/quote-data.js)
 * @returns {Promise<Buffer>}
 */
export async function buildQuotePdf(data) {
  const model = normaliseData(data);
  return new Promise((resolve, reject) => {
    let doc;
    try {
      doc = new PDFDocument({
        size: 'A4',
        margin: 0,
        bufferPages: true,
        info: {
          Title: `Quotation ${model.quoteNumber || ''} - ${model.business.name}`.replace(/\s+/g, ' ').trim(),
          Author: model.business.name,
          Subject: `Quotation ${model.quoteNumber || ''} for ${model.client.business_name || model.client.name}`.replace(/\s+/g, ' ').trim(),
          Creator: 'Anudeep CRM'
        }
      });
    } catch (error) {
      reject(error);
      return;
    }

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('error', (error) => reject(error));
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    try {
      renderQuotePdf(doc, model);
      doc.end();
    } catch (error) {
      reject(error);
      try {
        doc.end();
      } catch {
        // stream already finished/errored - the promise is already rejected
      }
    }
  });
}

function renderQuotePdf(doc, model) {
  const { business, client, items, totals, text } = model;

  const accent = business.accent;
  const accentInk = accentInkColor(accent);
  const onAccent = onAccentColor(accent);
  const accentSoft = mixHex(accent, '#ffffff', 0.92);
  const accentFaint = mixHex(accent, '#ffffff', 0.97);
  const accentLine = mixHex(accent, '#ffffff', 0.76);
  const accentMuted = mixHex(onAccent, accent, 0.22);
  const ink = '#1d1826';
  const inkSoft = '#413b4d';
  const muted = '#767081';
  const line = '#e7e2ee';
  const zebra = '#faf9fc';

  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const margin = 40;
  const contentW = pageW - margin * 2;
  const contentBottom = pageH - 74;

  // Item table columns (A4 width 595.28pt, 40pt side margins => 515.28pt of table)
  const col = {
    index: margin,
    service: margin + 18,
    serviceW: 246,
    type: margin + 270,
    typeW: 60,
    due: margin + 336,
    dueW: 58,
    total: margin + 400,
    totalW: 115.28
  };

  let y = 0;

  // ---- measurement / primitive drawing helpers ---------------------------

  function textWidth(value, font = 'Helvetica', size = 9) {
    doc.font(font).fontSize(size);
    return doc.widthOfString(String(value ?? ''));
  }

  function fitLine(value, width, font = 'Helvetica', size = 9) {
    const text = String(value ?? '');
    if (textWidth(text, font, size) <= width) return text;
    const ellipsis = '...';
    let low = 0;
    let high = text.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = `${text.slice(0, mid).trimEnd()}${ellipsis}`;
      if (textWidth(candidate, font, size) <= width) low = mid;
      else high = mid - 1;
    }
    return `${text.slice(0, Math.max(0, low)).trimEnd()}${ellipsis}`;
  }

  function wrapLines(value, width, font = 'Helvetica', size = 9) {
    const text = String(value ?? '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return [];
    doc.font(font).fontSize(size);
    const lines = [];
    for (const rawParagraph of text.split('\n')) {
      const paragraph = rawParagraph.trim();
      if (!paragraph) {
        lines.push('');
        continue;
      }
      const words = paragraph.split(/\s+/);
      let current = '';
      for (let index = 0; index < words.length; index += 1) {
        let word = words[index];
        while (word && doc.widthOfString(word) > width) {
          let cut = word.length;
          while (cut > 1 && doc.widthOfString(word.slice(0, cut)) > width) cut -= 1;
          const head = word.slice(0, Math.max(1, cut));
          if (current) {
            lines.push(current);
            current = '';
          }
          lines.push(head);
          word = word.slice(head.length);
        }
        if (!word) continue;
        const candidate = current ? `${current} ${word}` : word;
        if (!current || doc.widthOfString(candidate) <= width) current = candidate;
        else {
          lines.push(current);
          current = word;
        }
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  function wrapCapped(value, width, font, size, maxLines) {
    const lines = wrapLines(value, width, font, size);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, Math.max(1, maxLines));
    const rest = lines.slice(maxLines).join(' ');
    kept[kept.length - 1] = fitLine(`${kept[kept.length - 1]} ${rest}`.trim(), width, font, size);
    return kept;
  }

  function drawLine(value, x, top, options = {}) {
    const {
      font = 'Helvetica',
      size = 9,
      color = ink,
      align = 'left',
      right,
      maxWidth
    } = options;
    let text = String(value ?? '');
    if (!text) return 0;
    if (maxWidth) text = fitLine(text, maxWidth, font, size);
    doc.font(font).fontSize(size).fillColor(color);
    const width = doc.widthOfString(text);
    let drawX = x;
    if (align === 'right') drawX = (right ?? x) - width;
    else if (align === 'center') drawX = x - width / 2;
    doc.text(text, drawX, top, { lineBreak: false });
    return width;
  }

  function drawMoneyCell(value, rightEdge, maxWidth, top, options = {}) {
    const { bold = false, color = ink, size = 8 } = options;
    const font = bold ? 'Helvetica-Bold' : 'Helvetica';
    const label = moneyPDF(value);
    let fontSize = size;
    doc.font(font).fontSize(fontSize);
    while (fontSize > 6.2 && doc.widthOfString(label) > maxWidth) {
      fontSize -= 0.2;
      doc.fontSize(fontSize);
    }
    const shown = doc.widthOfString(label) > maxWidth ? fitLine(label, maxWidth, font, fontSize) : label;
    const width = doc.widthOfString(shown);
    doc.fillColor(color).text(shown, rightEdge - width, top, { lineBreak: false });
  }

  function fillRound(x, top, width, height, radius, color) {
    doc.roundedRect(x, top, width, height, radius).fill(color);
  }

  function strokeLine(x1, fromY, x2, toY, color = line, width = 0.6) {
    doc.moveTo(x1, fromY).lineTo(x2, toY).lineWidth(width).strokeColor(color).stroke();
  }

  function softwareLineText(row) {
    const bits = [];
    if (row.software_name) bits.push(row.software_name);
    if (row.subscription_amount > 0) bits.push(moneyPDF(row.subscription_amount));
    if (row.billing_cycle) bits.push(labelText(row.billing_cycle));
    return bits.join('  \u00b7  ') || 'Software subscription';
  }

  // ---- page frame --------------------------------------------------------

  function drawContinuationBand() {
    const bandHeight = 46;
    doc.rect(0, 0, pageW, bandHeight).fill(accent);
    fillRound(0, 0, 6, bandHeight, 0, mixHex(accent, '#000000', 0.2));
    drawLine(business.name, margin, 14, { font: 'Helvetica-Bold', size: 10, color: onAccent, maxWidth: contentW - 190 });
    drawLine(model.quoteNumber ? `Quotation ${model.quoteNumber}` : 'Quotation', margin, 29, {
      font: 'Helvetica',
      size: 7.5,
      color: accentMuted,
      maxWidth: contentW - 190
    });
    drawLine('continued', pageW - margin, 20, {
      font: 'Helvetica-Oblique',
      size: 7,
      color: accentMuted,
      align: 'right',
      right: pageW - margin
    });
    return bandHeight + 16;
  }

  function drawTableHeader() {
    const headerHeight = 22;
    doc.rect(margin, y, contentW, headerHeight).fill(accent);
    const headerY = y + 7.5;
    const headerOptions = { font: 'Helvetica-Bold', size: 6.3, color: onAccent };
    drawLine('#', col.index + 2, headerY, headerOptions);
    drawLine('SERVICE', col.service, headerY, headerOptions);
    drawLine('TYPE', col.type, headerY, headerOptions);
    drawLine('DUE DATE', col.due, headerY, headerOptions);
    drawLine('AMOUNT', col.total, headerY, {
      ...headerOptions,
      align: 'right',
      right: col.total + col.totalW
    });
    y += headerHeight;
  }

  function addPage({ table = false } = {}) {
    doc.addPage({ size: 'A4', margin: 0 });
    y = drawContinuationBand();
    if (table) drawTableHeader();
  }

  function ensureSpace(height, options = {}) {
    if (y + height <= contentBottom) return true;
    addPage(options);
    return y + height <= contentBottom;
  }

  // ---- first page --------------------------------------------------------

  function drawFirstPageHeader() {
    const bandHeight = 116;
    doc.rect(0, 0, pageW, bandHeight).fill(accent);
    // decorative depth
    doc.circle(pageW - 34, -22, 112).fill(mixHex(accent, '#ffffff', 0.1));
    doc.circle(pageW - 6, bandHeight + 4, 64).fill(mixHex(accent, '#000000', 0.1));
    doc.circle(pageW - 168, -46, 54).fill(mixHex(accent, '#ffffff', 0.06));

    // monogram tile
    const mark = { x: margin, y: 26, size: 42, radius: 12 };
    fillRound(mark.x, mark.y, mark.size, mark.size, mark.radius, onAccent);
    const badge = initialsOf(business.name);
    doc.font('Helvetica-Bold').fontSize(14);
    const badgeWidth = doc.widthOfString(badge);
    drawLine(badge, mark.x + (mark.size - badgeWidth) / 2, mark.y + 14, {
      font: 'Helvetica-Bold',
      size: 14,
      color: accent
    });

    // business identity
    const nameX = mark.x + mark.size + 15;
    let nameSize = 19;
    doc.font('Helvetica-Bold').fontSize(nameSize);
    while (nameSize > 12 && doc.widthOfString(business.name) > 250) {
      nameSize -= 0.5;
      doc.fontSize(nameSize);
    }
    drawLine(business.name, nameX, 33, { font: 'Helvetica-Bold', size: nameSize, color: onAccent, maxWidth: 250 });
    const subLine = [business.owner_name, business.tagline].filter(Boolean).join('  \u00b7  ');
    if (subLine) {
      drawLine(subLine, nameX, 64, { font: 'Helvetica', size: 8, color: accentMuted, maxWidth: 250 });
    }

    // document title / quote meta, right aligned
    drawLine('QUOTATION', pageW - margin, 26, {
      font: 'Helvetica-Bold',
      size: 22,
      color: onAccent,
      align: 'right',
      right: pageW - margin
    });
    if (model.quoteNumber) {
      drawLine(model.quoteNumber, pageW - margin, 54, {
        font: 'Helvetica',
        size: 9,
        color: accentMuted,
        align: 'right',
        right: pageW - margin
      });
    }
    const metaLine = `Issued ${dateText(model.issuedOn)}  \u00b7  Valid until ${dateText(model.validUntil)}`;
    drawLine(metaLine, pageW - margin, 69, {
      font: 'Helvetica',
      size: 7.2,
      color: accentMuted,
      align: 'right',
      right: pageW - margin
    });

    // contact strip
    const contactBits = [business.email, business.phone, websiteLabel(business.website)].filter(Boolean);
    const contactLine = contactBits.join('   \u00b7   ');
    const addressLines = business.address
      ? wrapCapped(business.address, contentW - 24, 'Helvetica', 7, 2)
      : [];
    const gstLine = business.gstin ? `GSTIN: ${business.gstin}` : '';
    const stripPadding = 10;
    const stripHeight =
      contactLine || addressLines.length || gstLine
        ? stripPadding + (contactLine ? 10 : 0) + addressLines.length * 8.8 + (gstLine ? 9.5 : 0) + 8
        : 0;

    if (stripHeight > 0) {
      doc.rect(0, bandHeight, pageW, stripHeight).fill(accentFaint);
      strokeLine(0, bandHeight, pageW, bandHeight, accentLine, 0.8);
      let stripY = bandHeight + stripPadding;
      if (contactLine) {
        drawLine(contactLine, margin, stripY, { font: 'Helvetica', size: 7.4, color: inkSoft, maxWidth: contentW - 20 });
        stripY += 10;
      }
      for (const addressLine of addressLines) {
        drawLine(addressLine, margin, stripY, { font: 'Helvetica', size: 7, color: muted });
        stripY += 8.8;
      }
      if (gstLine) {
        drawLine(gstLine, margin, stripY + 0.5, { font: 'Helvetica', size: 7, color: muted });
      }
    }

    y = bandHeight + stripHeight + 22;
  }

  function drawClientBlock() {
    const blockY = y;
    const metaWidth = 182;
    const metaX = pageW - margin - metaWidth;
    const leftWidth = metaX - margin - 24;

    drawLine('PREPARED FOR', margin, blockY + 2, { font: 'Helvetica-Bold', size: 6.8, color: accentInk });
    const nameLines = wrapCapped(client.name, leftWidth, 'Helvetica-Bold', 14, 2);
    let textY = blockY + 15;
    for (const nameLine of nameLines) {
      drawLine(nameLine, margin, textY, { font: 'Helvetica-Bold', size: 14, color: ink });
      textY += 16;
    }
    if (client.business_name) {
      drawLine(client.business_name, margin, textY + 1, { font: 'Helvetica', size: 9.4, color: inkSoft, maxWidth: leftWidth });
      textY += 13;
    }
    textY += 4;
    if (client.mobile) {
      drawLine(`Mobile   ${client.mobile}`, margin, textY, { font: 'Helvetica', size: 8, color: muted, maxWidth: leftWidth });
      textY += 11;
    }
    if (client.email) {
      drawLine(`Email   ${client.email}`, margin, textY, { font: 'Helvetica', size: 8, color: muted, maxWidth: leftWidth });
      textY += 11;
    }

    const metaHeight = 78;
    fillRound(metaX, blockY, metaWidth, metaHeight, 10, accentSoft);
    drawLine('QUOTATION DETAILS', metaX + 14, blockY + 12, { font: 'Helvetica-Bold', size: 6.5, color: accentInk });
    const metaRows = [
      ['Quote no.', model.quoteNumber || '\u2014'],
      ['Issued', dateText(model.issuedOn)],
      ['Valid until', dateText(model.validUntil)]
    ];
    let rowY = blockY + 27;
    for (const [label, value] of metaRows) {
      drawLine(label, metaX + 14, rowY, { font: 'Helvetica', size: 7, color: muted });
      drawLine(value, pageW - margin - 14, rowY, {
        font: 'Helvetica-Bold',
        size: 7.4,
        color: ink,
        align: 'right',
        right: pageW - margin - 14,
        maxWidth: metaWidth - 92
      });
      rowY += 14;
    }

    y = Math.max(textY, blockY + metaHeight) + 18;
  }

  // ---- flowing text ------------------------------------------------------

  function drawParagraphs(value, options = {}) {
    const {
      width = contentW,
      x = margin,
      font = 'Helvetica',
      size = 8.8,
      lineGap = 2.4,
      color = inkSoft,
      maxLines = 400
    } = options;
    let drawn = 0;
    for (const paragraph of splitParagraphs(value)) {
      const lines = wrapLines(paragraph, width, font, size);
      for (const paragraphLine of lines) {
        if (drawn >= maxLines) return;
        const lineHeight = size + lineGap;
        ensureSpace(lineHeight + 1);
        drawLine(paragraphLine, x, y, { font, size, color });
        y += lineHeight;
        drawn += 1;
      }
      y += 5;
    }
  }

  function drawSectionHeading(title) {
    ensureSpace(38);
    doc.rect(margin, y + 1, 20, 3).fill(accent);
    drawLine(title, margin + 28, y, { font: 'Helvetica-Bold', size: 11.5, color: accentInk });
    y += 17;
    strokeLine(margin, y, pageW - margin, y, line, 0.6);
    y += 11;
  }

  // ---- item table --------------------------------------------------------

  function drawItemRow(item, index) {
    const serviceWidth = col.serviceW - 10;
    const nameLines = wrapCapped(item.service_name, serviceWidth, 'Helvetica-Bold', 9, 2);
    const noteLines = item.notes ? wrapCapped(item.notes, serviceWidth, 'Helvetica-Oblique', 7.5, 3) : [];
    const typeLines = wrapCapped(item.service_type_label || '\u2014', col.typeW - 9, 'Helvetica', 7.5, 2);

    let contentHeight = nameLines.length * 10.8;
    if (noteLines.length) contentHeight += 2.5 + noteLines.length * 8.8;
    const rowHeight = Math.max(27, contentHeight + 12);

    if (y + rowHeight > contentBottom) addPage({ table: true });
    const top = y;
    if (index % 2 === 1) doc.rect(margin, top, contentW, rowHeight).fill(zebra);

    // service cell
    let serviceY = top + 8;
    for (const nameLine of nameLines) {
      drawLine(nameLine, col.service, serviceY, { font: 'Helvetica-Bold', size: 9, color: ink });
      serviceY += 10.8;
    }
    if (noteLines.length) {
      serviceY += 1.2;
      for (const noteLine of noteLines) {
        drawLine(noteLine, col.service, serviceY, { font: 'Helvetica-Oblique', size: 7.5, color: muted });
        serviceY += 8.8;
      }
    }

    // type / due
    typeLines.forEach((typeLine, lineIndex) => {
      drawLine(typeLine, col.type, top + 8 + lineIndex * 9.2, { font: 'Helvetica', size: 7.5, color: muted });
    });
    drawLine(dateText(item.due_date), col.due, top + 8, {
      font: 'Helvetica',
      size: 7.5,
      color: inkSoft,
      maxWidth: col.dueW - 6
    });

    // amount
    drawMoneyCell(item.total_amount, col.total + col.totalW, col.totalW - 3, top + 8, { bold: true, color: ink });

    strokeLine(margin, top + rowHeight, pageW - margin, top + rowHeight, line, 0.5);
    y = top + rowHeight;
  }

  function drawEmptyItems() {
    ensureSpace(64);
    const top = y;
    fillRound(margin, top, contentW, 56, 10, accentFaint);
    drawLine('No services are included in this quotation yet.', margin + 16, top + 16, {
      font: 'Helvetica-Bold',
      size: 9,
      color: ink
    });
    drawLine('We will shape the scope together - message us any time.', margin + 16, top + 33, {
      font: 'Helvetica',
      size: 8,
      color: muted
    });
    y = top + 56;
  }

  // ---- totals ------------------------------------------------------------

  function drawTotals() {
    const boxWidth = 258;
    const boxX = pageW - margin - boxWidth;
    const taxPercent = asNumber(totals.tax_percent);
    const rows = [];
    if (taxPercent > 0) {
      rows.push(['Subtotal', totals.subtotal]);
      rows.push([`${totals.tax_label} (${percentText(taxPercent)}%)`, totals.tax_amount]);
    }
    const rowHeight = 16;
    const boxHeight = 24 + rows.length * rowHeight + 8 + 34;
    ensureSpace(boxHeight + 10);
    const top = y;
    fillRound(boxX, top, boxWidth, boxHeight, 10, accentFaint);
    drawLine('SUMMARY', boxX + 16, top + 11, { font: 'Helvetica-Bold', size: 6.5, color: accentInk });
    let rowY = top + 25;
    for (const [label, value] of rows) {
      drawLine(label, boxX + 16, rowY, { font: 'Helvetica', size: 8, color: muted });
      drawMoneyCell(value, boxX + boxWidth - 16, 104, rowY, { color: ink });
      rowY += rowHeight;
    }
    strokeLine(boxX + 16, rowY, boxX + boxWidth - 16, rowY, accentLine, 0.6);
    rowY += 8;
    const barHeight = 30;
    fillRound(boxX + 12, rowY, boxWidth - 24, barHeight, 7, accent);
    drawLine('Grand total', boxX + 24, rowY + 10, { font: 'Helvetica-Bold', size: 9, color: onAccent });
    drawMoneyCell(totals.grand_total, boxX + boxWidth - 24, 132, rowY + 9, {
      bold: true,
      color: onAccent,
      size: 10
    });
    y = top + boxHeight + 14;
  }

  // ---- closing -----------------------------------------------------------

  function drawClosing() {
    const noteLines = wrapCapped(text.closing, contentW - 36, 'Helvetica', 8.6, 12);
    const signatureName = business.owner_name || business.name;
    const signatureMeta = [business.name, business.tagline, business.phone].filter(Boolean).join('  \u00b7  ');
    const boxHeight = 22 + noteLines.length * 10.8 + 44;
    ensureSpace(boxHeight + 8);
    const top = y;
    fillRound(margin, top, contentW, boxHeight, 10, accentFaint);
    fillRound(margin, top, 5, boxHeight, 2, accent);
    drawLine('A NOTE FROM US', margin + 18, top + 11, { font: 'Helvetica-Bold', size: 6.5, color: accentInk });
    let noteY = top + 25;
    for (const noteLine of noteLines) {
      drawLine(noteLine, margin + 18, noteY, { font: 'Helvetica', size: 8.6, color: inkSoft });
      noteY += 10.8;
    }
    noteY += 5;
    drawLine('Warm regards,', margin + 18, noteY, { font: 'Helvetica-Oblique', size: 8.2, color: muted });
    noteY += 12;
    drawLine(signatureName, margin + 18, noteY, { font: 'Helvetica-Bold', size: 10, color: ink });
    noteY += 12;
    if (signatureMeta) {
      drawLine(signatureMeta, margin + 18, noteY, { font: 'Helvetica', size: 7.5, color: muted, maxWidth: contentW - 36 });
    }
    y = top + boxHeight + 12;
  }

  // ---- footer ------------------------------------------------------------

  function drawFooters() {
    const range = doc.bufferedPageRange();
    const totalPages = range.count;
    for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
      doc.switchToPage(range.start + pageIndex);
      const footerY = pageH - 50;
      strokeLine(margin, footerY, pageW - margin, footerY, line, 0.6);
      drawLine(`Generated by ${business.name}`, margin, footerY + 8, {
        font: 'Helvetica',
        size: 7,
        color: muted,
        maxWidth: 200
      });
      drawLine(model.quoteNumber ? `Quotation ${model.quoteNumber}` : 'Quotation', pageW / 2, footerY + 8, {
        font: 'Helvetica',
        size: 7,
        color: muted,
        align: 'center'
      });
      drawLine(`Page ${pageIndex + 1} of ${totalPages}`, pageW - margin, footerY + 8, {
        font: 'Helvetica',
        size: 7,
        color: muted,
        align: 'right',
        right: pageW - margin
      });
    }
  }

  // ---- compose the document ---------------------------------------------

  y = 0;
  drawFirstPageHeader();
  drawClientBlock();
  if (text.intro) drawParagraphs(text.intro, { size: 8.9, color: inkSoft });

  ensureSpace(100);
  drawSectionHeading('Scope & investment');
  drawTableHeader();
  if (items.length === 0) {
    drawEmptyItems();
  } else {
    items.forEach((item, index) => drawItemRow(item, index));
  }
  y += 14;

  drawTotals();

  if (text.paymentTerms) {
    drawSectionHeading('Payment terms');
    drawParagraphs(text.paymentTerms);
  }
  if (text.terms) {
    drawSectionHeading('Terms & conditions');
    drawParagraphs(text.terms);
  }

  drawClosing();
  drawFooters();
}
