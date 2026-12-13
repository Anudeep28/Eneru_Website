import config from '../config.js';
import { query, queryOne } from '../db.js';
import { getSettings } from './settings.js';
import { sendEmail, renderEmailHtml } from '../providers/email.js';
import { queueTeamAlert, telegramSettings, maybeSendDueDigest } from './team-alerts.js';
import { logActivity } from './activity.js';
import { formatDate } from './util.js';

/**
 * Follow-up reminders for leads.
 *
 * Leads are clients with status='lead' — enquiries still in discussion. We do
 * NOT message the prospect. Instead we nudge the team on a fixed cadence until
 * the lead is confirmed (converted to 'active') or goes stale.
 *
 * Cadence: every `reminder_interval_days` days, up to `reminder_max_nudges`
 * times. On the final nudge the digest is marked STALE and the sweep stops.
 *
 * Runs inside the Node process — no external cron, no second service.
 */

const SWEEP_INTERVAL_MS = 10 * 60_000; // check every 10 minutes
const MAX_PER_DIGEST = 25; // a digest email should never be enormous

const defaults = {
  reminder_interval_days: 3,
  reminder_max_nudges: 5,
  reminder_recipients: [],
  reminders_enabled: true,
  reminder_hour: 10, // local hour the digest should land at (0-23)
  reminder_utc_offset: 5.5 // IST = UTC+5:30; the server clock is UTC
};

function reminderSettings(settings) {
  const raw = settings?.notifications || {};
  const interval = Number(raw.reminder_interval_days);
  const maxNudges = Number(raw.reminder_max_nudges);
  const hour = Number(raw.reminder_hour);
  const offset = Number(raw.reminder_utc_offset);
  const recipients = Array.isArray(raw.reminder_recipients)
    ? raw.reminder_recipients.map((value) => String(value).trim()).filter(Boolean)
    : [];
  return {
    intervalDays: Number.isFinite(interval) && interval > 0 ? Math.floor(interval) : defaults.reminder_interval_days,
    maxNudges: Number.isFinite(maxNudges) && maxNudges > 0 ? Math.floor(maxNudges) : defaults.reminder_max_nudges,
    recipients,
    enabled: raw.reminders_enabled !== false,
    // Send hour in the team's local time, expressed as an hour plus an offset
    // from UTC, so it stays correct on a UTC server.
    hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? Math.floor(hour) : defaults.reminder_hour,
    utcOffset: Number.isFinite(offset) && Math.abs(offset) <= 14 ? offset : defaults.reminder_utc_offset
  };
}

/**
 * Convert an instant in the team's local zone (hour:00, `daysAhead` days on)
 * into a UTC Date. Local = UTC + offset, so UTC = local - offset.
 */
function localHourToUtc({ daysAhead, hour, utcOffset, from = new Date() }) {
  const offsetMs = utcOffset * 3_600_000;
  // Shift "now" into local wall-clock time, then zero it to the target hour.
  const local = new Date(from.getTime() + offsetMs);
  const target = new Date(Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() + daysAhead,
    hour,
    0,
    0,
    0
  ));
  // Convert the chosen local wall-clock instant back to a real UTC instant.
  return new Date(target.getTime() - offsetMs);
}

/**
 * The next moment the digest may go out: `intervalDays` from now, but snapped
 * to the configured local hour. If that snap lands in the past (because the
 * sweep is running late in the day), roll forward one more day.
 */
function nextNudgeAt({ intervalDays, hour, utcOffset, from = new Date() }) {
  let at = localHourToUtc({ daysAhead: intervalDays, hour, utcOffset, from });
  if (at.getTime() <= from.getTime()) {
    at = localHourToUtc({ daysAhead: intervalDays + 1, hour, utcOffset, from });
  }
  return at;
}

/**
 * Is it currently inside the send window? The sweep runs every 10 minutes, so
 * we allow the whole hour starting at the configured local hour. This makes the
 * send resilient to a restarted service or a missed tick: any tick within the
 * window still fires, and the lead is only stamped once.
 */
function withinSendWindow({ hour, utcOffset, from = new Date() }) {
  const local = new Date(from.getTime() + utcOffset * 3_600_000);
  return local.getUTCHours() === hour;
}

/** Leads whose follow-up is due and that still have nudges left. */
async function loadDueLeads(maxNudges) {
  const { rows } = await query(
    `SELECT c.id, c.name, c.business_name, c.mobile, c.email,
            c.next_follow_up_at, c.follow_up_count, c.last_follow_up_at, c.notes,
            c.next_meeting_at, c.created_at
     FROM clients c
     WHERE c.status = 'lead'
       AND c.follow_up_count < $1
       AND c.next_follow_up_at IS NOT NULL
       AND c.next_follow_up_at <= now()
     ORDER BY c.next_follow_up_at ASC
     LIMIT ${MAX_PER_DIGEST}`,
    [maxNudges]
  );
  return rows;
}

function daysInPipeline(createdAt) {
  if (!createdAt) return null;
  const then = new Date(createdAt).getTime();
  if (!Number.isFinite(then)) return null;
  return Math.max(0, Math.floor((Date.now() - then) / 86_400_000));
}

function leadLine(lead) {
  const bits = [`${lead.name}${lead.business_name ? ` (${lead.business_name})` : ''}`];
  bits.push(lead.mobile || 'no phone');
  if (lead.email) bits.push(lead.email);
  const waiting = daysInPipeline(lead.created_at);
  if (waiting !== null) bits.push(`in pipeline ${waiting}d`);
  const nudge = lead.follow_up_count + 1;
  bits.push(`nudge ${nudge}`);
  if (lead.next_meeting_at) bits.push(`meeting ${formatDate(lead.next_meeting_at)}`);
  const note = String(lead.notes || '').trim().replace(/\s+/g, ' ');
  const line = `• ${bits.join(' · ')}`;
  return note ? `${line}\n    ↳ ${note.slice(0, 160)}` : line;
}

/**
 * Build and send one digest email to the team. Returns how many leads were
 * stamped, or 0 if nothing to do / sending failed outright.
 */
async function sendDigest(leads, { intervalDays, maxNudges, hour, utcOffset } = {}) {
  const settings = await getSettings({ fresh: true });
  const team = reminderSettings(settings);
  const telegram = telegramSettings(settings);
  const telegramLeadDigest = telegram.enabled && telegram.events.leadDigest && telegram.chatIds.length > 0;
  if (team.recipients.length === 0 && !telegramLeadDigest) return 0;

  const stale = leads.filter((lead) => lead.follow_up_count + 1 >= maxNudges);
  const title = stale.length && stale.length === leads.length
    ? 'Stale leads — max nudges reached'
    : 'Leads awaiting follow-up';

  const lines = leads.map(leadLine).join('\n\n');
  const staleNote = stale.length
    ? `\n\nThese leads have had all ${maxNudges} follow-up nudges. Mark them confirmed, or archive them if they have gone cold:\n${stale.map((lead) => `• ${lead.name}`).join('\n')}`
    : '';

  const body = `Hi team,

${leads.length} lead${leads.length === 1 ? '' : 's'} in the pipeline ${leads.length === 1 ? 'is' : 'are'} due for a follow-up. Discussion is still ongoing — these are not confirmed clients yet.

${lines}${staleNote}

Open the CRM → Clients → Leads to record what was discussed, reschedule the next nudge, or confirm the lead (which sends the welcome note and quotation).

— ${settings.business?.name || 'Eneru'} CRM`;

  const subject = stale.length && stale.length === leads.length
    ? `CRM: ${leads.length} lead${leads.length === 1 ? '' : 's'} gone stale — ${new Date().toLocaleDateString('en-IN')}`
    : `CRM: ${leads.length} lead${leads.length === 1 ? '' : 's'} awaiting follow-up — ${new Date().toLocaleDateString('en-IN')}`;

  const accepted = [];
  for (const recipient of team.recipients) {
    try {
      const result = await sendEmail({
        to: recipient,
        subject,
        text: body,
        html: renderEmailHtml({ text: body, business: settings.business })
      });
      if (result?.status === 'sent' || result?.status === 'simulated') accepted.push(recipient);
    } catch (error) {
      console.error(`[reminders] digest to ${recipient} failed:`, error.message);
    }
  }

  // Mirror the digest into Telegram. Queueing counts as accepted: the outbox
  // retries on its own, and a Telegram-only setup must still advance the clock.
  if (telegramLeadDigest) {
    try {
      const today = new Date(Date.now() + team.utcOffset * 3_600_000).toISOString().slice(0, 10);
      const telegramBody = `CRM: ${leads.length} lead${leads.length === 1 ? '' : 's'} awaiting follow-up\n\n${lines}${staleNote}\n\nOpen the CRM: ${config.appUrl}/app#/clients`;
      const queued = await queueTeamAlert({
        kind: 'lead_digest',
        body: telegramBody,
        dedupeKey: `lead:${today}`,
        settings
      });
      if (queued.length > 0) accepted.push('telegram');
    } catch (error) {
      console.error('[reminders] Telegram digest queue failed:', error.message);
    }
  }

  if (accepted.length === 0) return 0;

  // Stamp every lead we just reported on, advancing the clock to the next
  // local send hour rather than "now + interval", so nudges stay at 10 AM.
  const nextAt = nextNudgeAt({ intervalDays, hour: team.hour, utcOffset: team.utcOffset });
  for (const lead of leads) {
    const nextCount = lead.follow_up_count + 1;
    await query(
      `UPDATE clients
       SET follow_up_count = $2,
           last_follow_up_at = now(),
           next_follow_up_at = $3
       WHERE id = $1 AND status = 'lead'`,
      [lead.id, nextCount, nextAt]
    );
    await logActivity({
      clientId: lead.id,
      entityType: 'client',
      entityId: lead.id,
      action: nextCount >= maxNudges ? 'lead.stale_nudge' : 'lead.follow_up_nudge',
      message:
        nextCount >= maxNudges
          ? `Follow-up nudge ${nextCount}/${maxNudges} for ${lead.name} sent to the team — lead is now stale.`
          : `Follow-up nudge ${nextCount}/${maxNudges} for ${lead.name} sent to the team.`
    });
  }

  return leads.length;
}

export async function runReminderSweep() {
  const settings = await getSettings({ fresh: true });
  const team = reminderSettings(settings);
  const telegram = telegramSettings(settings);

  // The daily due digest is independent of the lead-reminder switch: it has
  // its own enable toggle and dedupe key, and shares the same send hour.
  await maybeSendDueDigest({ settings }).catch((error) =>
    console.error('[reminders] due digest failed:', error.message)
  );

  if (!team.enabled) return { sent: 0, leads: 0 };
  if (team.recipients.length === 0 && !(telegram.enabled && telegram.events.leadDigest && telegram.chatIds.length > 0)) {
    return { sent: 0, leads: 0 };
  }

  // Only send inside the configured local hour (default 10:00 IST). The sweep
  // still runs every 10 min; it just stays quiet outside the window.
  if (!withinSendWindow({ hour: team.hour, utcOffset: team.utcOffset })) {
    return { sent: 0, leads: 0, skipped: 'outside-send-window' };
  }

  const leads = await loadDueLeads(team.maxNudges);
  if (!leads.length) return { sent: 0, leads: 0 };

  const count = await sendDigest(leads, {
    intervalDays: team.intervalDays,
    maxNudges: team.maxNudges,
    hour: team.hour,
    utcOffset: team.utcOffset
  });
  return { sent: count > 0 ? 1 : 0, leads: count };
}

/** Fire one immediate digest for testing (ignores the due clock). */
export async function sendReminderDigestNow() {
  const settings = await getSettings({ fresh: true });
  const team = reminderSettings(settings);
  const { rows } = await query(
    `SELECT id, name, business_name, mobile, email, next_follow_up_at,
            follow_up_count, last_follow_up_at, notes, next_meeting_at, created_at
     FROM clients WHERE status = 'lead'
     ORDER BY next_follow_up_at ASC NULLS LAST
     LIMIT ${MAX_PER_DIGEST}`
  );
  if (!rows.length) return { leads: 0, recipients: team.recipients };
  const count = await sendDigest(rows, {
    intervalDays: team.intervalDays,
    maxNudges: team.maxNudges
  });
  return { leads: count, recipients: team.recipients };
}

let timer = null;
let running = false;

export function startReminderWorker() {
  if (timer) return timer;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await runReminderSweep();
      if (result.leads > 0) console.log(`[reminders] followed up ${result.leads} lead(s)`);
    } catch (error) {
      console.error('[reminders] sweep failed:', error.message);
    } finally {
      running = false;
    }
  };
  // First sweep shortly after boot, then on an interval.
  setTimeout(tick, 20_000).unref?.();
  timer = setInterval(tick, SWEEP_INTERVAL_MS);
  timer.unref?.();
  return timer;
}

export { reminderSettings, nextNudgeAt, withinSendWindow };
