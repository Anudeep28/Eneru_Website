import { query, queryOne } from '../db.js';
import { getSettings } from './settings.js';
import { serviceTypeLabels } from '../defaults.js';
import { addDaysISO, formatDate, formatMoneyPlain, randomToken } from './util.js';

/** Ensure the client has a stable quote number + share token; returns the client row. */
export async function ensureQuoteIdentity(clientId) {
  const existing = await queryOne(
    `SELECT c.*,
            to_char(c.quote_issued_on, 'YYYY-MM-DD') AS issued_on
     FROM clients c WHERE c.id = $1`,
    [clientId]
  );
  if (!existing) return null;
  if (existing.quote_token && existing.quote_number) return existing;

  const settings = await getSettings();
  const prefix = String(settings.quote.prefix || 'VD').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 8) || 'VD';
  const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(new Date());
  const token = existing.quote_token || randomToken(18);

  // Allocate a quote number that is not already used. The sequence can lag
  // behind imported/seed data, so skip taken numbers defensively.
  let quoteNumber = existing.quote_number;
  if (!quoteNumber) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await query("SELECT nextval('quote_number_seq') AS seq");
      const candidate = `${prefix}-${year}-${rows[0].seq}`;
      const taken = await queryOne('SELECT 1 FROM clients WHERE quote_number = $1', [candidate]);
      if (!taken) {
        quoteNumber = candidate;
        break;
      }
    }
    if (!quoteNumber) throw new Error('Could not allocate a quotation number. Please try again.');
  }

  await query(
    `UPDATE clients
     SET quote_token = COALESCE(quote_token, $2),
         quote_number = COALESCE(quote_number, $3)
     WHERE id = $1`,
    [clientId, token, quoteNumber]
  );

  return queryOne(
    `SELECT c.*, to_char(c.quote_issued_on, 'YYYY-MM-DD') AS issued_on
     FROM clients c WHERE c.id = $1`,
    [clientId]
  );
}

/** Load the raw item rows for a client (cancelled work is excluded from quotes). */
export async function quoteItems(clientId) {
  const { rows } = await query(
    `SELECT cs.id,
            cs.service_name,
            cs.service_type,
            cs.status,
            cs.notes,
            cs.vendor_name,
            to_char(cs.due_date, 'YYYY-MM-DD') AS due_date,
            cs.outsourced_amount::float8 AS outsourced_amount,
            cs.my_amount::float8 AS my_amount,
            cs.total_amount::float8 AS total_amount,
            COALESCE((
              SELECT json_agg(json_build_object(
                       'id', w.id,
                       'software_name', w.software_name,
                       'vendor_name', w.vendor_name,
                       'subscription_amount', w.subscription_amount::float8,
                       'billing_cycle', w.billing_cycle
                     ) ORDER BY w.created_at)
              FROM work_software w WHERE w.client_service_id = cs.id
            ), '[]'::json) AS software
     FROM client_services cs
     WHERE cs.client_id = $1 AND cs.status <> 'cancelled'
     ORDER BY cs.sort_order, cs.created_at`,
    [clientId]
  );
  return rows.map((row) => ({
    ...row,
    service_type_label: serviceTypeLabels[row.service_type] || row.service_type,
    notes: row.notes || null,
    vendor_name: row.vendor_name || null
  }));
}

/** Compose the full data contract consumed by quote-document.js, emails and the UI. */
export async function buildQuoteData(clientRow, settings) {
  const items = await quoteItems(clientRow.id);
  const outsourced = round2(items.reduce((sum, item) => sum + Number(item.outsourced_amount || 0), 0));
  const mine = round2(items.reduce((sum, item) => sum + Number(item.my_amount || 0), 0));
  const subtotal = round2(outsourced + mine);
  const taxPercent = Number(settings.quote.tax_percent) || 0;
  const taxAmount = round2((subtotal * taxPercent) / 100);
  const grandTotal = round2(subtotal + taxAmount);
  const validityDays = Math.max(1, Number(settings.quote.validity_days) || 15);
  const issuedOn = clientRow.issued_on || new Date().toISOString().slice(0, 10);

  return {
    clientId: clientRow.id,
    quoteToken: clientRow.quote_token,
    quoteNumber: clientRow.quote_number,
    issuedOn,
    validUntil: addDaysISO(issuedOn, validityDays),
    business: settings.business,
    client: {
      name: clientRow.name,
      business_name: clientRow.business_name || '',
      mobile: clientRow.mobile || '',
      email: clientRow.email || ''
    },
    items,
    totals: {
      outsourced,
      mine,
      subtotal,
      tax_percent: taxPercent,
      tax_label: settings.quote.tax_label || 'GST',
      tax_amount: taxAmount,
      grand_total: grandTotal
    },
    quote: settings.quote,
    currency: settings.business?.currency || 'INR'
  };
}

export async function getQuoteDataByClientId(clientId) {
  const client = await ensureQuoteIdentity(clientId);
  if (!client) return null;
  const settings = await getSettings();
  return buildQuoteData(client, settings);
}

export async function getQuoteDataByToken(token) {
  if (!token) return null;
  const client = await queryOne(
    `SELECT c.*, to_char(c.quote_issued_on, 'YYYY-MM-DD') AS issued_on
     FROM clients c WHERE c.quote_token = $1`,
    [token]
  );
  if (!client) return null;
  const settings = await getSettings();
  return buildQuoteData(client, settings);
}

/** Multi-line item summary used by welcome messages and emails. */
export function formatItemsSummary(items) {
  if (!items.length) return 'No services added yet.';
  return items
    .map((item) => {
      const bits = [item.service_name, item.service_type_label];
      if (item.due_date) bits.push(`due ${formatDate(item.due_date)}`);
      bits.push(formatMoneyPlain(item.total_amount));
      return `• ${bits.join(' · ')}`;
    })
    .join('\n');
}

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
