import config from '../config.js';
import { query, queryOne, transaction } from '../db.js';
import { getSettings } from './settings.js';
import { getQuoteDataByToken, getQuoteDataByClientId, formatItemsSummary } from './quote-data.js';
import { sendEmail, renderEmailHtml, emailProviderInfo } from '../providers/email.js';
import { sendWhatsApp, whatsappLink, whatsappProviderInfo } from '../providers/whatsapp.js';
import { buildQuotePdf } from './quote-document.js';
import { fillTemplate, formatDate, formatMoneyPlain, normalisePhone } from './util.js';
import { logActivity } from './activity.js';

const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 20 * 60_000];

export function quoteUrl(token) {
  return `${config.appUrl}/q/${token}`;
}

function buildEmailLinks(recipient, subject, body) {
  if (!recipient) return null;
  return `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(body || '')}`;
}

async function insertNotification(runner, notification) {
  const { rows } = await runner(
    `INSERT INTO notifications
       (client_id, client_service_id, channel, kind, recipient, subject, body, payload, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'pending')
     RETURNING *`,
    [
      notification.clientId ?? null,
      notification.serviceId ?? null,
      notification.channel,
      notification.kind,
      notification.recipient,
      notification.subject ?? null,
      notification.body,
      JSON.stringify(notification.payload ?? {})
    ]
  );
  return rows[0];
}

function formatServicesList(items) {
  const names = [...new Set((items || []).map((item) => item.service_name).filter(Boolean))];
  if (names.length === 0) return 'your project';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function placeholderValues({ settings, client, quoteData, service }) {
  const business = settings.business;
  const quoteLink = quoteData ? quoteUrl(quoteData.quoteToken) : '';
  return {
    client_name: client.name,
    business_name: client.business_name || client.name,
    company_name: business.name,
    owner_name: business.owner_name,
    company_phone: business.phone,
    company_email: business.email,
    company_website: business.website,
    quote_number: quoteData?.quoteNumber ?? '',
    quote_link: quoteLink,
    grand_total: quoteData ? formatMoneyPlain(quoteData.totals.grand_total) : '',
    valid_until: quoteData ? formatDate(quoteData.validUntil) : '',
    items_summary: quoteData ? formatItemsSummary(quoteData.items) : '',
    services_list: quoteData ? formatServicesList(quoteData.items) : 'your project',
    service_count: quoteData?.items.length ?? 0,
    engagement_total: quoteData ? formatMoneyPlain(quoteData.totals.grand_total) : '',
    service_name: service?.service_name ?? '',
    service_type: service?.service_type ?? '',
    due_date: service?.due_date ? formatDate(service.due_date) : '',
    issue_date: quoteData ? formatDate(quoteData.issuedOn) : ''
  };
}

/**
 * Queue the welcome + quotation messages for a newly added (or re-sent) client.
 * Returns the created notification rows; delivery happens in the worker.
 */
export async function queueWelcomeNotifications(client, { actorId = null, force = false } = {}) {
  const settings = await getSettings({ fresh: true });
  if (!force && settings.notifications.notify_welcome_on_create === false) return [];

  const quoteData = await getQuoteDataByClientId(client.id);
  if (!quoteData) return [];
  const values = placeholderValues({ settings, client, quoteData });
  const created = [];

  await transaction(async (runner) => {
    if (client.email) {
      const subject = fillTemplate(settings.notifications.welcome_email_subject, values);
      const body = fillTemplate(settings.notifications.welcome_email_body, values);
      created.push(
        await insertNotification(runner, {
          clientId: client.id,
          channel: 'email',
          kind: 'welcome',
          recipient: client.email,
          subject,
          body,
          payload: {
            quote_number: quoteData.quoteNumber,
            quote_url: quoteUrl(quoteData.quoteToken),
            quote_token: quoteData.quoteToken,
            items_count: quoteData.items.length,
            grand_total: quoteData.totals.grand_total,
            mailto_link: buildEmailLinks(client.email, subject, body)
          }
        })
      );
    }

    if (client.mobile) {
      const body = fillTemplate(settings.notifications.welcome_whatsapp, values);
      created.push(
        await insertNotification(runner, {
          clientId: client.id,
          channel: 'whatsapp',
          kind: 'welcome',
          recipient: normalisePhone(client.mobile, config.defaultCountryCode),
          body,
          payload: {
            quote_number: quoteData.quoteNumber,
            quote_url: quoteUrl(quoteData.quoteToken),
            quote_token: quoteData.quoteToken,
            items_count: quoteData.items.length,
            grand_total: quoteData.totals.grand_total,
            whatsapp_link: whatsappLink(client.mobile, body)
          }
        })
      );
    }

    await runner('UPDATE clients SET welcome_sent_at = now() WHERE id = $1', [client.id]);
    await logActivity(
      {
        actorId,
        clientId: client.id,
        entityType: 'client',
        entityId: client.id,
        action: 'welcome.queued',
        message: `Welcome message and quotation ${quoteData.quoteNumber} queued for WhatsApp and email.`
      },
      runner
    );
  });

  scheduleDrain();
  return created;
}

/**
 * Queue a "your quotation has been updated" email + WhatsApp message.
 *
 * Used when scope is added to an existing client: adding a service is
 * deliberately silent, so without this the client's quotation changes but
 * nobody tells them. Unlike the welcome mail this is NOT idempotent by a
 * client column — it is an explicit, human-triggered action and the operator
 * may legitimately send it more than once as scope evolves.
 *
 * It reuses the existing quote_token, so links already in the client's inbox
 * keep working. (The "Resend quote" button re-mints the token, which breaks
 * previously-sent links — that is why this exists separately.)
 */
export async function queueQuoteUpdateNotifications(clientId, { actorId = null } = {}) {
  const settings = await getSettings({ fresh: true });
  const client = await queryOne('SELECT * FROM clients WHERE id = $1', [clientId]);
  if (!client) return [];

  const quoteData = await getQuoteDataByClientId(clientId);
  if (!quoteData) return [];
  // A client with no services would render "Updated total: INR 0" — the exact
  // bug class that told a real client their quotation was zero. Refuse.
  if (!quoteData.items || quoteData.items.length === 0) return [];

  const values = placeholderValues({ settings, client, quoteData });
  const created = [];

  await transaction(async (runner) => {
    if (client.email) {
      const subject = fillTemplate(
        settings.notifications.quote_update_email_subject,
        values
      );
      const body = fillTemplate(settings.notifications.quote_update_email_body, values);
      created.push(
        await insertNotification(runner, {
          clientId: client.id,
          channel: 'email',
          kind: 'quote',
          recipient: client.email,
          subject,
          body,
          payload: {
            quote_number: quoteData.quoteNumber,
            quote_url: quoteUrl(quoteData.quoteToken),
            quote_token: quoteData.quoteToken,
            items_count: quoteData.items.length,
            grand_total: quoteData.totals.grand_total,
            mailto_link: buildEmailLinks(client.email, subject, body)
          }
        })
      );
    }

    if (client.mobile) {
      const body = fillTemplate(settings.notifications.quote_update_whatsapp, values);
      created.push(
        await insertNotification(runner, {
          clientId: client.id,
          channel: 'whatsapp',
          kind: 'quote',
          recipient: normalisePhone(client.mobile, config.defaultCountryCode),
          body,
          payload: {
            quote_number: quoteData.quoteNumber,
            quote_url: quoteUrl(quoteData.quoteToken),
            quote_token: quoteData.quoteToken,
            items_count: quoteData.items.length,
            grand_total: quoteData.totals.grand_total,
            whatsapp_link: whatsappLink(client.mobile, body)
          }
        })
      );
    }

    await logActivity(
      {
        actorId,
        clientId: client.id,
        entityType: 'client',
        entityId: client.id,
        action: 'quote.update_sent',
        message: `Updated quotation ${quoteData.quoteNumber} (${quoteData.items.length} items) sent to ${client.name}.`
      },
      runner
    );
  });

  scheduleDrain();
  return created;
}

/**
 * Queue WhatsApp + email completion messages for one finished service.
 * Idempotent: the first caller "claims" the work item.
 */
export async function queueCompletionNotifications(serviceId, { actorId = null } = {}) {
  const settings = await getSettings({ fresh: true });
  if (settings.notifications.notify_on_completion === false) return [];

  const claimed = await queryOne(
    `UPDATE client_services
     SET completion_notified_at = now()
     WHERE id = $1 AND status = 'completed' AND completion_notified_at IS NULL
     RETURNING id, client_id, service_name, service_type, to_char(due_date, 'YYYY-MM-DD') AS due_date`,
    [serviceId]
  );
  if (!claimed) return [];

  const client = await queryOne('SELECT * FROM clients WHERE id = $1', [claimed.client_id]);
  if (!client) return [];

  const quoteData = await getQuoteDataByClientId(client.id);
  const values = placeholderValues({ settings, client, quoteData, service: claimed });
  const created = [];

  await transaction(async (runner) => {
    if (client.email) {
      const subject = fillTemplate(settings.notifications.completion_email_subject, values);
      const body = fillTemplate(settings.notifications.completion_email_body, values);
      created.push(
        await insertNotification(runner, {
          clientId: client.id,
          serviceId: claimed.id,
          channel: 'email',
          kind: 'completion',
          recipient: client.email,
          subject,
          body,
          payload: {
            service_name: claimed.service_name,
            quote_number: quoteData?.quoteNumber ?? null,
            quote_url: quoteData ? quoteUrl(quoteData.quoteToken) : null,
            mailto_link: buildEmailLinks(client.email, subject, body)
          }
        })
      );
    }
    if (client.mobile) {
      const body = fillTemplate(settings.notifications.completion_whatsapp, values);
      created.push(
        await insertNotification(runner, {
          clientId: client.id,
          serviceId: claimed.id,
          channel: 'whatsapp',
          kind: 'completion',
          recipient: normalisePhone(client.mobile, config.defaultCountryCode),
          body,
          payload: {
            service_name: claimed.service_name,
            whatsapp_link: whatsappLink(client.mobile, body)
          }
        })
      );
    }
    await logActivity(
      {
        actorId,
        clientId: client.id,
        entityType: 'client_service',
        entityId: claimed.id,
        action: 'completion.notified',
        message: `Completion notification for ${claimed.service_name} queued.`
      },
      runner
    );
  });

  scheduleDrain();
  return created;
}

/**
 * Queue the warm thank-you note for a client whose entire scope is finished.
 * Idempotent per engagement: `clients.thank_you_sent_at` is claimed atomically.
 * Returns the created notification rows (empty if not applicable or already sent).
 */
export async function queueThankYouNotifications(clientId, { actorId = null } = {}) {
  const settings = await getSettings({ fresh: true });
  if (settings.notifications.notify_thank_you_on_completion === false) return [];

  const client = await queryOne('SELECT * FROM clients WHERE id = $1', [clientId]);
  if (!client) return [];

  // Only send when the whole scope is done: nothing open, and real delivered work.
  const work = await queryOne(
    `SELECT
       count(*) FILTER (WHERE status IN ('open', 'in_progress'))::int AS pending,
       count(*) FILTER (WHERE status = 'completed')::int AS completed,
       count(*)::int AS total
     FROM client_services
     WHERE client_id = $1`,
    [clientId]
  );
  if (!work || work.pending > 0 || work.completed === 0 || work.total === 0) return [];

  if (!client.email && !client.mobile) {
    await logActivity({
      actorId,
      clientId,
      entityType: 'client',
      entityId: clientId,
      action: 'thank_you.skipped',
      message: `Thank-you note for ${client.name} was skipped — no email or mobile number on file.`
    });
    return [];
  }

  const quoteData = await getQuoteDataByClientId(clientId);
  const values = placeholderValues({ settings, client, quoteData });
  const quoteLink = quoteData ? quoteUrl(quoteData.quoteToken) : '';

  const created = await transaction(async (runner) => {
    // Claim this thank-you exactly once per engagement.
    const { rows: claimedRows } = await runner(
      `UPDATE clients SET thank_you_sent_at = now()
       WHERE id = $1 AND thank_you_sent_at IS NULL
       RETURNING id`,
      [clientId]
    );
    if (!claimedRows[0]) return [];

    const notifications = [];
    if (client.email) {
      const subject = fillTemplate(settings.notifications.thank_you_email_subject, values);
      const body = fillTemplate(settings.notifications.thank_you_email_body, values);
      notifications.push(
        await insertNotification(runner, {
          clientId,
          channel: 'email',
          kind: 'thank_you',
          recipient: client.email,
          subject,
          body,
          payload: {
            quote_number: quoteData?.quoteNumber ?? null,
            quote_url: quoteLink || null,
            quote_token: quoteData?.quoteToken ?? null,
            service_count: work.completed,
            engagement_total: quoteData?.totals.grand_total ?? null,
            mailto_link: buildEmailLinks(client.email, subject, body)
          }
        })
      );
    }
    if (client.mobile) {
      const body = fillTemplate(settings.notifications.thank_you_whatsapp, values);
      notifications.push(
        await insertNotification(runner, {
          clientId,
          channel: 'whatsapp',
          kind: 'thank_you',
          recipient: normalisePhone(client.mobile, config.defaultCountryCode),
          body,
          payload: {
            quote_number: quoteData?.quoteNumber ?? null,
            quote_url: quoteLink || null,
            quote_token: quoteData?.quoteToken ?? null,
            service_count: work.completed,
            engagement_total: quoteData?.totals.grand_total ?? null,
            whatsapp_link: whatsappLink(client.mobile, body)
          }
        })
      );
    }

    await logActivity(
      {
        actorId,
        clientId,
        entityType: 'client',
        entityId: clientId,
        action: 'thank_you.queued',
        message: `All work for ${client.name} is complete — thank-you note queued for WhatsApp and email.`
      },
      runner
    );
    return notifications;
  });

  if (created.length) scheduleDrain();
  return created;
}

/* ------------------------------------------------------------------ */
/* Delivery worker                                                     */
/* ------------------------------------------------------------------ */

let draining = false;
let drainTimer = null;

function scheduleDrain() {
  clearTimeout(drainTimer);
  drainTimer = setTimeout(() => {
    drainNotifications().catch((error) => console.error('[notify] drain failed:', error.message));
  }, 80);
  drainTimer.unref?.();
}

async function claimBatch(limit) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `WITH candidates AS (
         SELECT id FROM notifications
         WHERE status = 'pending' AND next_attempt_at <= now()
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE notifications n
       SET status = 'sending', attempts = n.attempts + 1
       FROM candidates c
       WHERE n.id = c.id
       RETURNING n.*`,
      [limit]
    );
    return rows;
  });
}

async function deliver(job, settings) {
  const payload = job.payload || {};
  const attempts = Number(job.attempts) || 0;

  try {
    if (job.channel === 'email') {
      const provider = emailProviderInfo();
      const attachments = [];
      if (!provider.simulated && payload.quote_token) {
        try {
          const quoteData = await getQuoteDataByToken(payload.quote_token);
          if (quoteData) {
            const pdf = await buildQuotePdf(quoteData);
            attachments.push({
              filename: `Quotation-${quoteData.quoteNumber || 'quote'}.pdf`,
              content: pdf
            });
          }
        } catch (error) {
          console.warn('[notify] quotation PDF could not be attached:', error.message);
        }
      }
      const result = await sendEmail({
        to: job.recipient,
        subject: job.subject || 'A message from your marketing partner',
        text: job.body,
        html: renderEmailHtml({
          text: job.body,
          business: settings.business,
          ctaUrl: payload.quote_url,
          ctaLabel: payload.quote_token ? 'View your quotation' : undefined
        }),
        attachments
      });
      const nextPayload = {
        ...payload,
        ...(result.status === 'simulated' ? { mailto_link: payload.mailto_link ?? buildEmailLinks(job.recipient, job.subject, job.body) } : {})
      };
      await query(
        `UPDATE notifications
         SET status = $2, provider = $3, provider_message_id = $4, error = NULL,
             sent_at = now(), payload = $5::jsonb
         WHERE id = $1`,
        [job.id, result.status, result.provider, result.messageId ?? null, JSON.stringify(nextPayload)]
      );
      return;
    }

    const result = await sendWhatsApp({ to: job.recipient, body: job.body });
    const link = result.link || whatsappLink(job.recipient, job.body);
    const nextPayload = { ...payload, whatsapp_link: link };
    await query(
      `UPDATE notifications
       SET status = $2, provider = $3, provider_message_id = $4, error = NULL,
           sent_at = now(), payload = $5::jsonb
       WHERE id = $1`,
      [job.id, result.status, result.provider, result.messageId ?? null, JSON.stringify(nextPayload)]
    );
  } catch (error) {
    const message = String(error.message || 'Delivery failed').slice(0, 500);
    console.error(`[notify] ${job.channel} to ${job.recipient} failed (attempt ${attempts}):`, message);
    if (attempts >= MAX_ATTEMPTS) {
      await query(
        `UPDATE notifications SET status = 'failed', error = $2, next_attempt_at = now() WHERE id = $1`,
        [job.id, message]
      );
    } else {
      const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)] ?? 60_000;
      await query(
        `UPDATE notifications SET status = 'pending', error = $2, next_attempt_at = now() + ($3 || ' milliseconds')::interval WHERE id = $1`,
        [job.id, message, String(delay)]
      );
    }
  }
}

/** Deliver every due pending notification. Safe to call concurrently. */
export async function drainNotifications({ limit = 10, maxBatches = 20 } = {}) {
  if (draining) return { delivered: 0, skipped: true };
  draining = true;
  let delivered = 0;
  try {
    const settings = await getSettings({ fresh: true });
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const jobs = await claimBatch(limit);
      if (!jobs.length) break;
      for (const job of jobs) {
        await deliver(job, settings);
        delivered += 1;
      }
    }
    return { delivered };
  } finally {
    draining = false;
  }
}

export function startNotificationWorker() {
  query(`UPDATE notifications SET status = 'pending', next_attempt_at = now() WHERE status = 'sending'`).catch(() => {});
  const timer = setInterval(() => {
    drainNotifications().catch((error) => console.error('[notify] worker error:', error.message));
  }, 15_000);
  timer.unref?.();
  scheduleDrain();
  return timer;
}

export async function notificationCounts() {
  const { rows } = await query(`SELECT status, count(*)::int AS count FROM notifications GROUP BY status`);
  const counts = { pending: 0, sending: 0, sent: 0, simulated: 0, failed: 0, total: 0 };
  for (const row of rows) {
    counts[row.status] = row.count;
    counts.total += row.count;
  }
  counts.needsAttention = counts.failed;
  return counts;
}

export async function retryNotification(id) {
  const { rows } = await query(
    `UPDATE notifications
     SET status = 'pending', attempts = 0, error = NULL, next_attempt_at = now()
     WHERE id = $1 RETURNING *`,
    [id]
  );
  if (!rows[0]) return null;
  scheduleDrain();
  return rows[0];
}

/** Send a one-off test message from Settings → Notifications. */
export async function queueTestNotification({ channel, recipient, actorId }) {
  const settings = await getSettings({ fresh: true });
  const body =
    channel === 'email'
      ? `This is a test message from the ${settings.business.name} CRM. If you can read this, email delivery is working.`
      : `This is a test message from the ${settings.business.name} CRM. If you can read this, WhatsApp delivery is working.`;
  const subject = channel === 'email' ? `${settings.business.name} CRM — test email` : null;
  const payload =
    channel === 'email'
      ? { mailto_link: buildEmailLinks(recipient, subject, body) }
      : { whatsapp_link: whatsappLink(recipient, body) };

  const row = await queryOne(
    `INSERT INTO notifications (channel, kind, recipient, subject, body, payload, status)
     VALUES ($1, 'test', $2, $3, $4, $5::jsonb, 'pending')
     RETURNING *`,
    [channel, recipient, subject, body, JSON.stringify(payload)]
  );
  await query(
    `INSERT INTO activity_log (actor_id, action, message) VALUES ($1, 'notification.test', $2)`,
    [actorId ?? null, `Test ${channel} notification queued for ${recipient}.`]
  );
  scheduleDrain();
  return row;
}

export { providerInfo } from './provider-info.js';
