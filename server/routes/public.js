import express from 'express';
import { asyncRoute, rateLimit, clientIp } from '../lib/http.js';
import { query, queryOne, transaction } from '../db.js';
import { parse, websiteEnquirySchema } from '../lib/validation.js';
import {
  insertClientRecord,
  firstFollowUpFor,
  recordLeadCreated,
  websiteLeadNotes
} from '../lib/leads.js';
import { getQuoteDataByToken } from '../lib/quote-data.js';
import { getSettings } from '../lib/settings.js';
import { logActivity } from '../lib/activity.js';
import { sendEmail } from '../providers/email.js';
import { queueTeamAlert, telegramSettings } from '../lib/team-alerts.js';
import { renderQuoteHtml, buildQuotePdf } from '../lib/quote-document.js';
import config from '../config.js';

const quoteLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  keyFn: (req) => `quote:${req.ip}`,
  message: 'Too many quotation requests. Please try again in a minute.'
});

// Public enquiry is unauthenticated: keep the cap tight and friendly.
// In development/test the cap is relaxed so repeat browser QA runs do not
// trip the limiter; production keeps the real 5-per-10-minutes limit.
const enquiryLimiter = rateLimit({
  windowMs: 10 * 60_000,
  max: config.isProduction ? 5 : 100,
  keyFn: (req) => `enquiry:${clientIp(req)}`,
  message: 'Too many enquiries from this connection. Please try again in a few minutes, or email us directly.'
});

function notFoundPage() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Quotation not found</title><meta name="robots" content="noindex">
<style>
  :root{color-scheme:light}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f4fb;color:#241f36;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;padding:24px}
  .card{background:#fff;border:1px solid #e8e3f2;border-radius:18px;max-width:430px;padding:36px 32px;text-align:center;box-shadow:0 18px 50px rgba(44,24,90,.08)}
  h1{font-size:22px;margin:0 0 8px}
  p{color:#6f6885;line-height:1.6;font-size:14px;margin:0}
  .dot{width:46px;height:46px;border-radius:14px;background:#7c3aed;display:grid;place-items:center;margin:0 auto 18px;color:#fff;font-weight:700;font-size:20px}
</style></head>
<body><main class="card"><div class="dot">!</div><h1>Quotation not found</h1><p>This quotation link is invalid or has been replaced. Please contact us and we will share an updated quotation.</p></main></body></html>`;
}

/* Public sign-in branding (mounted at /api/public). */
const apiPublicRouter = express.Router();
apiPublicRouter.get(
  '/brand',
  asyncRoute(async (_req, res) => {
    const settings = await getSettings();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({
      brand: {
        name: settings.business.name,
        owner_name: settings.business.owner_name,
        tagline: settings.business.tagline,
        accent: settings.business.accent,
        email: settings.business.email,
        phone: settings.business.phone,
        website: settings.business.website
      }
    });
  })
);

/**
 * POST /api/public/enquiry — the website's enquiry form.
 *
 * The enquiry becomes a real `lead` in the CRM (status 'lead', source
 * 'Website'), so the existing pipeline + follow-up reminders take over.
 * No messages are sent to the enquirer here; the owner gets one alert email.
 * Abuse controls: per-IP rate limit, honeypot field and a submit-timing gate.
 */
apiPublicRouter.post(
  '/enquiry',
  enquiryLimiter,
  asyncRoute(async (req, res) => {
    const payload = parse(websiteEnquirySchema, req.body);

    // Bots only: pretend success so they do not learn the field was a trap.
    if (payload.website) return res.json({ ok: true });
    if (payload.elapsed_ms < 1200) return res.json({ ok: true });

    // Cheap same-origin check when the browser sends an Origin header at all.
    const origin = req.headers.origin;
    if (origin) {
      let originHost = null;
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = null;
      }
      if (!originHost || originHost !== req.headers.host) {
        return res.status(403).json({ error: { code: 'forbidden', message: 'Request origin does not match this site.' } });
      }
    }

    const settings = await getSettings({ fresh: true });
    const digits = payload.mobile.replace(/\D/g, '');
    const notes = websiteLeadNotes(payload);

    // One person, one open lead: a second enquiry within a day appends context
    // instead of creating a duplicate in the pipeline.
    const existing = await queryOne(
      `SELECT id, name
         FROM clients
        WHERE status IN ('lead', 'active')
          AND (regexp_replace(mobile, '\\D', '', 'g') = $1 OR lower(coalesce(email, '')) = lower($2))
          AND created_at > now() - interval '24 hours'
        ORDER BY created_at DESC
        LIMIT 1`,
      [digits, payload.email]
    );

    if (existing) {
      await query(
        `UPDATE clients
            SET notes = COALESCE(NULLIF(notes, '') || E'\\n\\n', '') || $2,
                updated_at = now()
          WHERE id = $1`,
        [existing.id, `[Website follow-up]\n${notes}`]
      );
      await logActivity({
        clientId: existing.id,
        entityType: 'client',
        entityId: existing.id,
        action: 'lead.updated',
        message: `Website enquiry from ${existing.name} matched an existing lead — note appended, no duplicate created.`,
        meta: { source: 'Website', duplicate: true }
      });
      return res.json({ ok: true, duplicate: true });
    }

    const client = await transaction(async (tx) => {
      const created = await insertClientRecord(tx, {
        name: payload.name,
        businessName: payload.business || '',
        mobile: payload.mobile,
        email: payload.email,
        address: null,
        notes,
        nextMeetingAt: null,
        createdBy: null,
        status: 'lead',
        leadSource: 'Website',
        followUpAt: await firstFollowUpFor(settings)
      });
      await recordLeadCreated(tx, created, {
        source: 'Website',
        message: `Website enquiry from ${created.name}${created.business_name ? ` (${created.business_name})` : ''} — follow-up reminders started.`
      });
      return created;
    });

    // Alert the owner (best effort — a mail failure must never lose the lead).
    const alertTo = settings.business.email;
    if (alertTo) {
      try {
        await sendEmail({
          to: alertTo,
          subject: `New website lead — ${client.name}`,
          text: [
            `New enquiry from the website (${config.appUrl}).`,
            '',
            `Name: ${client.name}`,
            client.business_name ? `Business: ${client.business_name}` : '',
            `Mobile: ${client.mobile}`,
            `Email: ${client.email || '—'}`,
            `Interest: ${payload.interest || '—'}`,
            `Data: ${payload.data_place || '—'}`,
            '',
            'Problem:',
            payload.message,
            '',
            `Open in the CRM: ${config.appUrl}/app#/clients/${client.id}`
          ]
            .filter(Boolean)
            .join('\n'),
          replyTo: client.email || undefined
        });
      } catch (error) {
        console.error('[enquiry] owner alert failed:', error.message);
      }
    }

    // Real-time Telegram alert for the team (best effort, same rule: an alert
    // failure must never lose the lead). Dedupe per client so a retried webhook
    // cannot double-message.
    try {
      const telegram = telegramSettings(settings);
      if (telegram.enabled && telegram.events.enquiry && telegram.chatIds.length > 0) {
        const alertBody = [
          'New website enquiry',
          '',
          `Name: ${client.name}`,
          client.business_name ? `Business: ${client.business_name}` : '',
          `Mobile: ${client.mobile}`,
          `Email: ${client.email || '—'}`,
          `Interest: ${payload.interest || '—'}`,
          `Data: ${payload.data_place || '—'}`,
          '',
          'Problem:',
          String(payload.message || '').slice(0, 400),
          '',
          `Open in the CRM: ${config.appUrl}/app#/clients/${client.id}`
        ]
          .filter(Boolean)
          .join('\n');
        await queueTeamAlert({
          kind: 'enquiry',
          body: alertBody,
          dedupeKey: `enquiry:${client.id}`,
          settings
        });
      }
    } catch (error) {
      console.error('[enquiry] Telegram alert failed:', error.message);
    }

    res.status(201).json({ ok: true, duplicate: false });
  })
);

/* Client-facing quotation pages (mounted at the site root). */
const quoteRouter = express.Router();

quoteRouter.get(
  '/q/:token',
  quoteLimiter,
  asyncRoute(async (req, res) => {
    const data = await getQuoteDataByToken(req.params.token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!data) return res.status(404).type('html').send(notFoundPage());
    data.pdfUrl = `/q/${encodeURIComponent(data.quoteToken)}/pdf`;
    res.type('html').send(renderQuoteHtml(data));
  })
);

quoteRouter.get(
  '/q/:token/pdf',
  quoteLimiter,
  asyncRoute(async (req, res) => {
    const data = await getQuoteDataByToken(req.params.token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!data) return res.status(404).json({ error: { code: 'not_found', message: 'Quotation not found.' } });
    data.pdfUrl = `/q/${encodeURIComponent(data.quoteToken)}/pdf`;
    const pdf = await buildQuotePdf(data);
    const filename = `Quotation-${String(data.quoteNumber || 'quote').replace(/[^a-z0-9-]+/gi, '-')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Content-Length', pdf.length);
    res.send(pdf);
  })
);

export { apiPublicRouter, quoteRouter };
