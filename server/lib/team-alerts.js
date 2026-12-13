import config from '../config.js';
import { query, queryOne, transaction } from '../db.js';
import { getSettings } from './settings.js';
import { telegramProviderInfo, sendTelegram } from '../providers/telegram.js';

/**
 * Team alerts over Telegram.
 *
 * Deliberately a separate outbox from `notifications`: that table carries
 * client-facing email/WhatsApp messages, while these rows are internal nudges
 * to the team (new enquiry, lead digest, daily due digest).
 */

const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 20 * 60_000];
const MAX_CHAT_IDS = 20;
const MAX_LIST = 10;

export function telegramSettings(settings) {
  const raw = settings?.notifications || {};
  let ids = raw.telegram_chat_ids;
  if (typeof ids === 'string') ids = ids.split(',');
  if (!Array.isArray(ids)) ids = [];
  const chatIds = [...new Set(ids.map((value) => String(value).trim()).filter(Boolean))].slice(0, MAX_CHAT_IDS);
  return {
    enabled: raw.telegram_enabled === true,
    chatIds,
    events: {
      enquiry: raw.telegram_alert_enquiries !== false,
      leadDigest: raw.telegram_alert_lead_digest !== false,
      dueDigest: raw.telegram_alert_due_digest !== false
    }
  };
}

function withinSendWindow({ hour, utcOffset, from = new Date() }) {
  const local = new Date(from.getTime() + utcOffset * 3_600_000);
  return local.getUTCHours() === hour;
}

function localDateString(utcOffset, from = new Date()) {
  return new Date(from.getTime() + utcOffset * 3_600_000).toISOString().slice(0, 10);
}

function oneLine(value, max = 80) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function dueLabel(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return 'today';
  return n === 1 ? '1 day overdue' : `${n} days overdue`;
}

function clientLabel(row) {
  return oneLine(row.business_name || row.name, 48);
}

/**
 * Queue one alert for every configured chat. Dedupe is per chat, so a retry of
 * the same event cannot send twice to the same person.
 */
export async function queueTeamAlert({ kind, body, dedupeKey = null, settings } = {}) {
  const resolved = settings || (await getSettings({ fresh: true }));
  const telegram = telegramSettings(resolved);
  if (!telegram.enabled || telegram.chatIds.length === 0) return [];
  if (!telegramProviderInfo().ready) {
    console.warn('[team-alerts] TELEGRAM_CRM_BOT_TOKEN is missing — alert not queued.');
    return [];
  }
  const text = String(body || '').trim();
  if (!text) return [];

  const created = [];
  for (const chatId of telegram.chatIds) {
    const key = dedupeKey ? `${dedupeKey}:${chatId}` : null;
    const row = await queryOne(
      `INSERT INTO team_alerts (kind, chat_id, body, dedupe_key, status)
       VALUES ($1, $2, $3, $4, 'pending')
       ON CONFLICT (dedupe_key) DO NOTHING
       RETURNING *`,
      [kind, chatId, text, key]
    );
    if (row) created.push(row);
  }
  if (created.length > 0) scheduleDrain();
  return created;
}

async function claimBatch(limit) {
  return transaction(async (client) => {
    const { rows } = await client.query(
      `WITH candidates AS (
         SELECT id FROM team_alerts
         WHERE status = 'pending' AND next_attempt_at <= now()
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE team_alerts a
       SET status = 'sending', attempts = a.attempts + 1
       FROM candidates c
       WHERE a.id = c.id
       RETURNING a.*`,
      [limit]
    );
    return rows;
  });
}

async function deliver(job) {
  const attempts = Number(job.attempts) || 0;
  try {
    const result = await sendTelegram({ chatId: job.chat_id, text: job.body });
    await query(
      `UPDATE team_alerts
       SET status = 'sent', provider_message_id = $2, error = NULL, sent_at = now()
       WHERE id = $1`,
      [job.id, result.messageId ?? null]
    );
  } catch (error) {
    const message = String(error.message || 'Telegram delivery failed').slice(0, 500);
    console.error(`[team-alerts] chat ${job.chat_id} failed (attempt ${attempts}):`, message);
    if (attempts >= MAX_ATTEMPTS) {
      await query(
        `UPDATE team_alerts SET status = 'failed', error = $2, next_attempt_at = now() WHERE id = $1`,
        [job.id, message]
      );
    } else {
      const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)] ?? 60_000;
      await query(
        `UPDATE team_alerts
         SET status = 'pending', error = $2,
             next_attempt_at = now() + ($3 || ' milliseconds')::interval
         WHERE id = $1`,
        [job.id, message, String(delay)]
      );
    }
  }
}

let draining = false;
let drainTimer = null;

function scheduleDrain() {
  if (drainTimer) return;
  drainTimer = setTimeout(() => {
    drainTimer = null;
    drainTeamAlerts().catch((error) => console.error('[team-alerts] drain error:', error.message));
  }, 250);
  drainTimer.unref?.();
}

/** Deliver every due pending team alert. Safe to call concurrently. */
export async function drainTeamAlerts({ limit = 10, maxBatches = 20 } = {}) {
  if (draining) return { delivered: 0, skipped: true };
  draining = true;
  let delivered = 0;
  try {
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const jobs = await claimBatch(limit);
      if (!jobs.length) break;
      for (const job of jobs) {
        await deliver(job);
        delivered += 1;
      }
    }
    return { delivered };
  } finally {
    draining = false;
  }
}

export function startTeamAlertWorker() {
  query(`UPDATE team_alerts SET status = 'pending', next_attempt_at = now() WHERE status = 'sending'`).catch(() => {});
  const timer = setInterval(() => {
    drainTeamAlerts().catch((error) => console.error('[team-alerts] worker error:', error.message));
  }, 15_000);
  timer.unref?.();
  scheduleDrain();
  return timer;
}

async function buildDueDigestBody() {
  const [services, tasks, serviceCount, taskCount, upcoming] = await Promise.all([
    query(
      `SELECT c.name, c.business_name, cs.service_name,
              (CURRENT_DATE - cs.due_date)::int AS days_overdue
       FROM client_services cs
       JOIN clients c ON c.id = cs.client_id
       WHERE cs.status IN ('open', 'in_progress')
         AND cs.due_date IS NOT NULL
         AND cs.due_date <= CURRENT_DATE
       ORDER BY cs.due_date ASC, c.name ASC
       LIMIT ${MAX_LIST}`
    ),
    query(
      `SELECT c.name, c.business_name, cs.service_name, t.title,
              (CURRENT_DATE - t.due_date)::int AS days_overdue
       FROM service_tasks t
       JOIN client_services cs ON cs.id = t.client_service_id
       JOIN clients c ON c.id = cs.client_id
       WHERE t.done = false
         AND t.due_date IS NOT NULL
         AND t.due_date <= CURRENT_DATE
       ORDER BY t.due_date ASC, c.name ASC
       LIMIT ${MAX_LIST}`
    ),
    queryOne(
      `SELECT count(*)::int AS n
       FROM client_services cs
       WHERE cs.status IN ('open', 'in_progress')
         AND cs.due_date IS NOT NULL
         AND cs.due_date <= CURRENT_DATE`
    ),
    queryOne(
      `SELECT count(*)::int AS n
       FROM service_tasks t
       WHERE t.done = false
         AND t.due_date IS NOT NULL
         AND t.due_date <= CURRENT_DATE`
    ),
    queryOne(
      `SELECT
         (SELECT count(*)::int FROM client_services cs
           WHERE cs.status IN ('open', 'in_progress')
             AND cs.due_date > CURRENT_DATE
             AND cs.due_date <= CURRENT_DATE + 7) AS services,
         (SELECT count(*)::int FROM service_tasks t
           WHERE t.done = false
             AND t.due_date > CURRENT_DATE
             AND t.due_date <= CURRENT_DATE + 7) AS tasks`
    )
  ]);

  const serviceTotal = serviceCount?.n ?? 0;
  const taskTotal = taskCount?.n ?? 0;
  if (serviceTotal === 0 && taskTotal === 0) return null;

  const lines = [`Eneru CRM — due today (${new Date().toISOString().slice(0, 10)})`, ''];

  if (serviceTotal > 0) {
    lines.push(`Services — ${serviceTotal} overdue or due today`);
    for (const row of services.rows) {
      lines.push(`• ${clientLabel(row)} · ${oneLine(row.service_name, 40)} · ${dueLabel(row.days_overdue)}`);
    }
    if (serviceTotal > services.rows.length) lines.push(`…and ${serviceTotal - services.rows.length} more`);
    lines.push('');
  }

  if (taskTotal > 0) {
    lines.push(`Tasks — ${taskTotal} overdue or due today`);
    for (const row of tasks.rows) {
      lines.push(
        `• ${clientLabel(row)} · ${oneLine(row.service_name, 32)} · ${oneLine(row.title, 60)} · ${dueLabel(row.days_overdue)}`
      );
    }
    if (taskTotal > tasks.rows.length) lines.push(`…and ${taskTotal - tasks.rows.length} more`);
    lines.push('');
  }

  const upcomingCount = Number(upcoming?.services) + Number(upcoming?.tasks);
  if (upcomingCount > 0) {
    lines.push(`Next 7 days: ${upcoming.services} ${upcoming.services === 1 ? 'service' : 'services'} · ${upcoming.tasks} ${upcoming.tasks === 1 ? 'task' : 'tasks'}`);
  }
  lines.push(`Open the CRM: ${config.appUrl}/app#/dashboard`);
  return lines.join('\n');
}

/**
 * Once a day, inside the existing reminder send window, post what is overdue
 * or due today across services and per-service tasks.
 */
export async function maybeSendDueDigest({ settings } = {}) {
  const resolved = settings || (await getSettings({ fresh: true }));
  const telegram = telegramSettings(resolved);
  if (!telegram.enabled || !telegram.events.dueDigest || telegram.chatIds.length === 0) {
    return { queued: 0, skipped: 'disabled' };
  }
  const raw = resolved.notifications || {};
  const hour = Number(raw.reminder_hour);
  const offset = Number(raw.reminder_utc_offset);
  const sendHour = Number.isFinite(hour) && hour >= 0 && hour <= 23 ? Math.floor(hour) : 10;
  const utcOffset = Number.isFinite(offset) && Math.abs(offset) <= 14 ? offset : 5.5;
  if (!withinSendWindow({ hour: sendHour, utcOffset })) return { queued: 0, skipped: 'outside-window' };

  const today = localDateString(utcOffset);
  const existing = await queryOne(
    `SELECT 1 FROM team_alerts WHERE kind = 'due_digest' AND dedupe_key LIKE $1 LIMIT 1`,
    [`due:${today}:%`]
  );
  if (existing) return { queued: 0, skipped: 'already-sent' };

  const body = await buildDueDigestBody();
  if (!body) return { queued: 0, skipped: 'nothing-due' };

  const rows = await queueTeamAlert({ kind: 'due_digest', body, dedupeKey: `due:${today}`, settings: resolved });
  return { queued: rows.length };
}
