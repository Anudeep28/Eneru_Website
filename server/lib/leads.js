/**
 * Shared client-lead helpers.
 *
 * A "lead" is a real row in `clients` (status = 'lead') — that is what the CRM
 * pipeline and the follow-up reminder sweep already understand. Both the
 * authenticated "Add client" route and the public website enquiry endpoint go
 * through these helpers, so the two paths can never drift apart.
 */
import { logActivity } from './activity.js';
import { reminderSettings, nextNudgeAt } from './reminders.js';

/**
 * Insert a client row. Callers decide the status (`lead` or `active`) and pass
 * the quote-related fields (`services`) separately — this helper only touches
 * the columns the two creation paths share.
 */
export async function insertClientRecord(runner, record) {
  const { rows } = await runner(
    `INSERT INTO clients (name, business_name, mobile, email, address, notes,
                          next_meeting_at, created_by, status, lead_source, next_follow_up_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      record.name,
      record.businessName || '',
      record.mobile,
      record.email || null,
      record.address ?? null,
      record.notes ?? null,
      record.nextMeetingAt ?? null,
      record.createdBy ?? null,
      record.status,
      record.leadSource ?? null,
      record.followUpAt ?? null
    ]
  );
  return rows[0];
}

/** First follow-up timestamp for a new lead, snapped to the configured send window. */
export async function firstFollowUpFor(settings) {
  const team = reminderSettings(settings);
  return nextNudgeAt({
    intervalDays: team.intervalDays,
    hour: team.hour,
    utcOffset: team.utcOffset
  });
}

/** Record a lead.created activity entry with the source that produced it. */
export async function recordLeadCreated(runner, client, { actorId = null, source = null, message } = {}) {
  await logActivity(
    {
      actorId,
      clientId: client.id,
      entityType: 'client',
      entityId: client.id,
      action: 'lead.created',
      message:
        message ||
        `Added ${client.name}${client.business_name ? ` (${client.business_name})` : ''} as a lead${source ? ` from ${source}` : ''} — follow-up reminders started.`,
      meta: { follow_up_at: client.next_follow_up_at, ...(source ? { source } : {}) }
    },
    runner
  );
}

/** Build the stored notes for a website enquiry (kept human-readable in the CRM). */
export function websiteLeadNotes(payload) {
  const lines = [
    'Website enquiry',
    `Interest: ${payload.interest || 'not specified'}`,
    `Data: ${payload.data_place || 'not specified'}`,
    '',
    payload.message
  ];
  return lines.join('\n');
}
