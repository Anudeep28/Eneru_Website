import express from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import config from '../config.js';
import { asyncRoute, notFound, badRequest, pagination } from '../lib/http.js';
import {
  parse,
  clientCreateSchema,
  clientUpdateSchema,
  serviceInputSchema,
  serviceUpdateSchema,
  softwareInputSchema,
  softwareUpdateSchema,
  purchaseInputSchema,
  purchaseUpdateSchema,
  taskInputSchema,
  taskUpdateSchema,
  journalInputSchema,
  journalUpdateSchema
} from '../lib/validation.js';
import { requireAuth, uuidParam } from '../lib/middleware.js';
import { logActivity, clientActivity } from '../lib/activity.js';
import { getSettings } from '../lib/settings.js';
import { ensureQuoteIdentity } from '../lib/quote-data.js';
import { queueWelcomeNotifications, queueCompletionNotifications, queueThankYouNotifications, queueQuoteUpdateNotifications, quoteUrl } from '../lib/notify.js';
import { sendReminderDigestNow, reminderSettings, nextNudgeAt } from '../lib/reminders.js';
import { insertClientRecord, firstFollowUpFor } from '../lib/leads.js';
import { formatDateTime, formatDate, daysUntil } from '../lib/util.js';

const clientsRouter = express.Router();
const servicesRouter = express.Router();
const softwareRouter = express.Router();
const tasksRouter = express.Router();
const purchasesRouter = express.Router();
const journalRouter = express.Router();

for (const router of [clientsRouter, servicesRouter, softwareRouter, tasksRouter, purchasesRouter, journalRouter]) {
  router.use(requireAuth);
}

const SERVICE_COLUMNS = `
  cs.id,
  cs.client_id,
  cs.service_id,
  cs.service_name,
  cs.short_name,
  cs.status,
  cs.priority,
  cs.service_type,
  to_char(cs.due_date, 'YYYY-MM-DD') AS due_date,
  to_char(cs.start_date, 'YYYY-MM-DD') AS start_date,
  cs.vendor_name,
  cs.outsourced_amount::float8 AS outsourced_amount,
  cs.my_amount::float8 AS my_amount,
  cs.total_amount::float8 AS total_amount,
  cs.notes,
  cs.sort_order,
  cs.completed_at,
  cs.completion_notified_at,
  cs.created_at,
  cs.updated_at,
  COALESCE((
    SELECT json_agg(json_build_object(
      'id', w.id,
      'software_name', w.software_name,
      'vendor_name', w.vendor_name,
      'subscription_amount', w.subscription_amount::float8,
      'billing_cycle', w.billing_cycle,
      'billing_mode', w.billing_mode,
      'notes', w.notes,
      'purchase_total', COALESCE((
        SELECT SUM(p.amount)::float8 FROM software_purchases p WHERE p.software_id = w.id
      ), 0),
      'purchase_count', COALESCE((
        SELECT COUNT(*) FROM software_purchases p WHERE p.software_id = w.id
      ), 0)
    ) ORDER BY w.created_at)
    FROM work_software w WHERE w.client_service_id = cs.id
  ), '[]'::json) AS software`;

async function loadServices(clientId) {
  const { rows } = await query(
    `SELECT ${SERVICE_COLUMNS}
     FROM client_services cs
     WHERE cs.client_id = $1
     ORDER BY cs.sort_order ASC, cs.created_at ASC`,
    [clientId]
  );
  if (!rows.length) return rows;

  // Attach tasks in ONE query rather than per-service (avoids an N+1 that would
  // grow with every service on the client).
  const { rows: tasks } = await query(
    `SELECT id, client_service_id, title, done, to_char(due_date, 'YYYY-MM-DD') AS due_date,
            sort_order, completed_at, created_at
     FROM service_tasks
     WHERE client_service_id = ANY($1::uuid[])
     ORDER BY done ASC, sort_order ASC, created_at ASC`,
    [rows.map((row) => row.id)]
  );
  const byService = new Map();
  for (const task of tasks) {
    if (!byService.has(task.client_service_id)) byService.set(task.client_service_id, []);
    byService.get(task.client_service_id).push(task);
  }
  for (const row of rows) {
    const list = byService.get(row.id) || [];
    row.tasks = list;
    row.task_count = list.length;
    row.task_done_count = list.filter((task) => task.done).length;
  }

  // Internal journal entries — newest first, capped per service so a long
  // history cannot bloat the client-detail payload. The full list is fetched
  // on demand when the notepad is expanded.
  const { rows: journalRows } = await query(
    `SELECT * FROM (
       SELECT id, client_service_id, body, created_at, updated_at,
              row_number() OVER (PARTITION BY client_service_id ORDER BY created_at DESC) AS rn
       FROM service_journal
       WHERE client_service_id = ANY($1::uuid[])
     ) j
     WHERE rn <= 20
     ORDER BY created_at DESC`,
    [rows.map((row) => row.id)]
  );
  const journalByService = new Map();
  for (const entry of journalRows) {
    if (!journalByService.has(entry.client_service_id)) journalByService.set(entry.client_service_id, []);
    journalByService.get(entry.client_service_id).push(entry);
  }
  for (const row of rows) {
    const list = journalByService.get(row.id) || [];
    row.journal = list;
    row.journal_count = list.length;
    row.journal_last_at = list.length ? list[0].created_at : null;
  }
  return rows;
}

async function loadService(serviceId) {
  return queryOne(
    `SELECT ${SERVICE_COLUMNS}, c.name AS client_name, c.business_name AS client_business
     FROM client_services cs
     JOIN clients c ON c.id = cs.client_id
     WHERE cs.id = $1`,
    [serviceId]
  );
}

function summariseServices(services) {
  const openStatuses = new Set(['open', 'in_progress']);
  const totals = services.reduce(
    (accumulator, service) => {
      const amount = Number(service.total_amount) || 0;
      if (service.status === 'cancelled') {
        accumulator.cancelledCount += 1;
        return accumulator;
      }
      accumulator.total += amount;
      accumulator.outsourced += Number(service.outsourced_amount) || 0;
      accumulator.mine += Number(service.my_amount) || 0;
      if (openStatuses.has(service.status)) {
        accumulator.active += amount;
        accumulator.openCount += 1;
        if (service.due_date && daysUntil(service.due_date) < 0) accumulator.overdueCount += 1;
      }
      if (service.status === 'completed') accumulator.completedCount += 1;
      return accumulator;
    },
    { total: 0, outsourced: 0, mine: 0, active: 0, openCount: 0, completedCount: 0, overdueCount: 0, cancelledCount: 0 }
  );
  return totals;
}

async function loadClientDetail(clientId) {
  let client = await queryOne(
    `SELECT c.*,
            to_char(c.quote_issued_on, 'YYYY-MM-DD') AS quote_issued_on,
            u.name AS created_by_name
     FROM clients c
     LEFT JOIN users u ON u.id = c.created_by
     WHERE c.id = $1`,
    [clientId]
  );
  if (!client) return null;
  if (!client.quote_token) {
    await ensureQuoteIdentity(clientId);
    client = await queryOne(
      `SELECT c.*, to_char(c.quote_issued_on, 'YYYY-MM-DD') AS quote_issued_on,
              u.name AS created_by_name
       FROM clients c LEFT JOIN users u ON u.id = c.created_by WHERE c.id = $1`,
      [clientId]
    );
  }

  const [services, notifications, activity] = await Promise.all([
    loadServices(clientId),
    query(
      `SELECT id, channel, kind, recipient, subject, body, status, provider, error, sent_at, created_at, payload
       FROM notifications WHERE client_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [clientId]
    ),
    clientActivity(clientId, 40)
  ]);

  const totals = summariseServices(services);

  return {
    client: {
      ...client,
      quote_url: client.quote_token ? quoteUrl(client.quote_token) : null
    },
    services,
    totals,
    notifications: notifications.rows,
    activity,
    meta: { currency: 'INR', today: new Date().toISOString().slice(0, 10) }
  };
}

/* ------------------------------------------------------------------ */
/* Clients                                                             */
/* ------------------------------------------------------------------ */

clientsRouter.get(
  '/',
  asyncRoute(async (req, res) => {
    const { page, limit, offset } = pagination(req.query, { defaultLimit: 50, maxLimit: 200 });
    const filters = [];
    const params = [];
    const status = String(req.query.status || 'active');
    if (['lead', 'active', 'completed', 'archived'].includes(status)) {
      params.push(status);
      filters.push(`c.status = $${params.length}`);
    }
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      filters.push(
        `(c.name ILIKE $${params.length} OR c.business_name ILIKE $${params.length} OR c.mobile ILIKE $${params.length} OR COALESCE(c.email,'') ILIKE $${params.length})`
      );
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const sortMap = {
      recent: 'c.created_at DESC',
      completed: 'c.completed_at DESC NULLS LAST',
      name: 'lower(c.name) ASC',
      meeting: 'c.next_meeting_at ASC NULLS LAST',
      due: 's.next_due ASC NULLS LAST',
      quote: 's.total_amount DESC'
    };
    const orderBy = sortMap[String(req.query.sort || 'recent')] || sortMap.recent;

    const [listResult, countResult] = await Promise.all([
      query(
        `SELECT c.id, c.name, c.business_name, c.mobile, c.email, c.status,
                c.next_meeting_at, c.completed_at, c.created_at, c.quote_number, c.quote_token,
                c.welcome_sent_at, c.is_sample,
                c.lead_source, c.next_follow_up_at, c.follow_up_count, c.last_follow_up_at,
                s.service_count, s.open_count, s.completed_count, s.overdue_count,
                s.next_due, s.total_amount, s.my_amount, s.outsourced_amount
         FROM clients c
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS service_count,
                  count(*) FILTER (WHERE cs.status IN ('open', 'in_progress'))::int AS open_count,
                  count(*) FILTER (WHERE cs.status = 'completed')::int AS completed_count,
                  count(*) FILTER (WHERE cs.status IN ('open', 'in_progress') AND cs.due_date < CURRENT_DATE)::int AS overdue_count,
                  to_char(min(cs.due_date) FILTER (WHERE cs.status IN ('open', 'in_progress')), 'YYYY-MM-DD') AS next_due,
                  COALESCE(sum(cs.total_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS total_amount,
                  COALESCE(sum(cs.my_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS my_amount,
                  COALESCE(sum(cs.outsourced_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS outsourced_amount
           FROM client_services cs
           WHERE cs.client_id = c.id
         ) s ON true
         ${where}
         ORDER BY ${orderBy}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
      query(`SELECT count(*)::int AS total FROM clients c ${where}`, params)
    ]);

    const { rows: statusRows } = await query('SELECT status, count(*)::int AS count FROM clients GROUP BY status');
    const statusCounts = { lead: 0, active: 0, completed: 0, archived: 0 };
    for (const row of statusRows) statusCounts[row.status] = row.count;
    const total = countResult.rows[0]?.total ?? 0;

    res.json({
      clients: listResult.rows.map((row) => ({
        ...row,
        quote_url: row.quote_token ? quoteUrl(row.quote_token) : null
      })),
      counts: statusCounts,
      pagination: {
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
        hasMore: offset + listResult.rows.length < total
      }
    });
  })
);

clientsRouter.post(
  '/',
  asyncRoute(async (req, res) => {
    const data = parse(clientCreateSchema, req.body);
    const isLead = data.status === 'lead';
    // Snapping a new lead's first nudge to the team's send hour (default 10:00
    // IST) keeps follow-ups out of the middle of the night.
    const followUpAt = isLead
      ? data.next_follow_up_at ?? (await firstFollowUpFor(await getSettings({ fresh: true })))
      : null;

    const client = await transaction(async (tx) => {
      const created = await insertClientRecord(tx, {
        name: data.name,
        businessName: data.business_name,
        mobile: data.mobile,
        email: data.email,
        address: data.address,
        notes: data.notes,
        nextMeetingAt: data.next_meeting_at,
        createdBy: req.user.id,
        status: isLead ? 'lead' : 'active',
        leadSource: isLead ? data.lead_source : null,
        followUpAt
      });
      let sortOrder = 10;
      for (const service of data.services) {
        await insertService(tx, created.id, service, sortOrder);
        sortOrder += 10;
      }
      await logActivity(
        {
          actorId: req.user.id,
          clientId: created.id,
          entityType: 'client',
          entityId: created.id,
          action: isLead ? 'lead.created' : 'client.created',
          message: isLead
            ? `Added ${created.name}${created.business_name ? ` (${created.business_name})` : ''} as a lead — follow-up reminders started.`
            : `Added ${created.name}${created.business_name ? ` (${created.business_name})` : ''} with ${data.services.length} service${data.services.length === 1 ? '' : 's'}.`,
          meta: isLead ? { follow_up_at: created.next_follow_up_at } : { service_count: data.services.length }
        },
        tx
      );
      return created;
    });

    let notified = [];
    let warning = null;
    if (!isLead && data.send_welcome) {
      try {
        notified = await queueWelcomeNotifications(client, { actorId: req.user.id });
      } catch (error) {
        console.error('[clients] welcome queue failed after create:', error.message);
        warning = 'Client saved, but the welcome messages could not be queued. Use “Resend quote” on the client page to try again.';
      }
    }
    const detail = await loadClientDetail(client.id);
    res.status(201).json({
      ...detail,
      notified: notified.length,
      warning,
      message:
        warning ||
        (isLead
          ? 'Lead saved. No messages were sent — you will be nudged to follow up every 3 days.'
          : notified.length > 0
            ? 'Client added. Welcome message and quotation queued for email and WhatsApp.'
            : 'Client added. Welcome message was not queued (check notification settings or client contact details).')
    });
  })
);

/* ------------------------------------------------------------------ */
/* Reminders — must be declared before "/:id" so the literal path wins */
/* ------------------------------------------------------------------ */

// Send the follow-up digest to the team right now, without waiting for the sweep.
clientsRouter.post(
  '/reminders/send-now',
  asyncRoute(async (_req, res) => {
    const result = await sendReminderDigestNow();
    res.json({
      leads: result.leads,
      recipients: result.recipients,
      message: result.leads
        ? `Follow-up digest sent to ${result.recipients.length} recipient${result.recipients.length === 1 ? '' : 's'}.`
        : 'There are no leads in the pipeline to report.'
    });
  })
);

clientsRouter.get(
  '/reminders/settings',
  asyncRoute(async (_req, res) => {
    const settings = await getSettings({ fresh: true });
    res.json({ reminders: reminderSettings(settings) });
  })
);

clientsRouter.get(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const detail = await loadClientDetail(req.params.id);
    if (!detail) throw notFound('That client could not be found.');
    res.json(detail);
  })
);

clientsRouter.patch(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(clientUpdateSchema, req.body);
    const current = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That client could not be found.');

    const sets = [];
    const params = [];
    const assign = (column, value) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (data.name !== undefined) assign('name', data.name);
    if (data.business_name !== undefined) assign('business_name', data.business_name || '');
    if (data.mobile !== undefined) assign('mobile', data.mobile);
    if (data.email !== undefined) assign('email', data.email || null);
    if (data.address !== undefined) assign('address', data.address);
    if (data.notes !== undefined) assign('notes', data.notes);
    if (data.next_meeting_at !== undefined) assign('next_meeting_at', data.next_meeting_at);

    if (sets.length === 0) throw badRequest('There is nothing to update.');

    params.push(current.id);
    await query(`UPDATE clients SET ${sets.join(', ')} WHERE id = $${params.length}`, params);

    const meetingChanged =
      data.next_meeting_at !== undefined &&
      String(data.next_meeting_at ?? '') !== String(current.next_meeting_at ?? '');
    await logActivity({
      actorId: req.user.id,
      clientId: current.id,
      entityType: 'client',
      entityId: current.id,
      action: meetingChanged ? 'client.meeting' : 'client.updated',
      message: meetingChanged
        ? `Next meeting with ${current.name} set for ${data.next_meeting_at ? formatDateTime(data.next_meeting_at) : 'not scheduled'}.`
        : `Updated details for ${current.name}.`
    });

    const detail = await loadClientDetail(current.id);
    res.json(detail);
  })
);

clientsRouter.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne('SELECT id, name, business_name FROM clients WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That client could not be found.');
    await transaction(async (tx) => {
      await tx('DELETE FROM notifications WHERE client_id = $1', [current.id]);
      await tx('DELETE FROM clients WHERE id = $1', [current.id]);
      await logActivity(
        {
          actorId: req.user.id,
          action: 'client.deleted',
          message: `Deleted client ${current.name}${current.business_name ? ` (${current.business_name})` : ''}.`
        },
        tx
      );
    });
    res.json({ deleted: true });
  })
);

clientsRouter.post(
  '/:id/complete',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That client could not be found.');
    await transaction(async (tx) => {
      await tx(
        `UPDATE client_services
         SET status = 'completed', completed_at = COALESCE(completed_at, now())
         WHERE client_id = $1 AND status IN ('open', 'in_progress')`,
        [current.id]
      );
      await tx(`UPDATE clients SET status = 'completed', completed_at = now() WHERE id = $1`, [current.id]);
      await logActivity(
        {
          actorId: req.user.id,
          clientId: current.id,
          entityType: 'client',
          entityId: current.id,
          action: 'client.completed',
          message: `${current.name} moved to completed history.`
        },
        tx
      );
    });
    const thankYou = await queueThankYouNotifications(current.id, { actorId: req.user.id });
    const detail = await loadClientDetail(current.id);
    res.json({
      ...detail,
      thankYou: thankYou.length,
      message: thankYou.length
        ? 'Client moved to history. A heartfelt thank-you note was queued for WhatsApp and email.'
        : 'Client moved to history.'
    });
  })
);

clientsRouter.post(
  '/:id/reopen',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That client could not be found.');
    // Reopening a finished engagement must also reopen its completed work,
    // otherwise the client shows as active with zero open work items.
    await transaction(async (tx) => {
      await tx(
        `UPDATE client_services
         SET status = 'open', completed_at = NULL, completion_notified_at = NULL
         WHERE client_id = $1 AND status = 'completed'`,
        [current.id]
      );
      await tx(
        `UPDATE clients
         SET status = 'active', completed_at = NULL, thank_you_sent_at = NULL
         WHERE id = $1`,
        [current.id]
      );
    });
    await logActivity({
      actorId: req.user.id,
      clientId: current.id,
      entityType: 'client',
      entityId: current.id,
      action: 'client.reopened',
      message: `${current.name} reopened from history.`
    });
    const detail = await loadClientDetail(current.id);
    res.json({ ...detail, message: 'Client reopened. Previously completed work is open again.' });
  })
);

/* ------------------------------------------------------------------ */
/* Leads — pipeline follow-up                                          */
/* ------------------------------------------------------------------ */

// Confirm a lead: it becomes a real client, needs at least one service, and
// the welcome + quotation go out only at this point (never on lead creation).
clientsRouter.post(
  '/:id/confirm',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(clientCreateSchema.partial().extend({ status: z.literal('active').optional() }), {
      ...req.body,
      status: 'active'
    });
    const current = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That client could not be found.');
    if (current.status !== 'lead') throw badRequest('Only a lead can be confirmed.');
    if (!current.mobile) throw badRequest('Add a mobile number before confirming this lead.');

    // Merge any scope supplied with the confirmation over what is stored.
    const services = Array.isArray(data.services) ? data.services : [];
    if (services.length === 0) {
      throw badRequest('Add at least one service before confirming — the welcome note carries a quotation.');
    }

    await transaction(async (tx) => {
      const sets = ['status = $2', 'confirmed_at = now()', 'next_follow_up_at = NULL'];
      const params = [current.id, 'active'];
      if (data.name !== undefined) {
        params.push(data.name);
        sets.push(`name = $${params.length}`);
      }
      if (data.business_name !== undefined) {
        params.push(data.business_name || '');
        sets.push(`business_name = $${params.length}`);
      }
      if (data.email !== undefined) {
        params.push(data.email || null);
        sets.push(`email = $${params.length}`);
      }
      if (data.address !== undefined) {
        params.push(data.address);
        sets.push(`address = $${params.length}`);
      }
      if (data.notes !== undefined) {
        params.push(data.notes);
        sets.push(`notes = $${params.length}`);
      }
      if (data.next_meeting_at !== undefined) {
        params.push(data.next_meeting_at);
        sets.push(`next_meeting_at = $${params.length}`);
      }
      await tx(`UPDATE clients SET ${sets.join(', ')} WHERE id = $1`, params);

      let sortOrder = 10;
      for (const service of services) {
        await insertService(tx, current.id, service, sortOrder);
        sortOrder += 10;
      }
      await logActivity(
        {
          actorId: req.user.id,
          clientId: current.id,
          entityType: 'client',
          entityId: current.id,
          action: 'lead.confirmed',
          message: `${current.name} confirmed as a client with ${services.length} service${services.length === 1 ? '' : 's'}. Welcome note queued.`
        },
        tx
      );
    });

    const fresh = await queryOne('SELECT * FROM clients WHERE id = $1', [current.id]);
    let notified = [];
    let warning = null;
    try {
      notified = await queueWelcomeNotifications(fresh, { actorId: req.user.id });
    } catch (error) {
      console.error('[clients] welcome queue failed after confirm:', error.message);
      warning = 'Lead confirmed, but the welcome message could not be queued. Use “Resend quote” to try again.';
    }
    const detail = await loadClientDetail(current.id);
    res.json({
      ...detail,
      notified: notified.length,
      warning,
      message:
        warning ||
        (notified.length
          ? 'Lead confirmed. Welcome note and quotation are on their way.'
          : 'Lead confirmed. Welcome note was not queued (check contact details / notification settings).')
    });
  })
);

// Snooze the next reminder by N days (default: the configured interval).
clientsRouter.post(
  '/:id/snooze',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That client could not be found.');
    if (current.status !== 'lead') throw badRequest('Only leads have follow-up reminders.');
    const days = Math.min(90, Math.max(1, Number.parseInt(req.body?.days ?? '3', 10) || 3));
    const team = reminderSettings(await getSettings({ fresh: true }));
    const nextAt = nextNudgeAt({ intervalDays: days, hour: team.hour, utcOffset: team.utcOffset });
    const row = await queryOne(
      `UPDATE clients
       SET next_follow_up_at = $2
       WHERE id = $1 RETURNING next_follow_up_at`,
      [current.id, nextAt]
    );
    await logActivity({
      actorId: req.user.id,
      clientId: current.id,
      entityType: 'client',
      entityId: current.id,
      action: 'lead.snoozed',
      message: `Follow-up for ${current.name} snoozed ${days} day${days === 1 ? '' : 's'}.`
    });
    res.json({
      ...(await loadClientDetail(current.id)),
      message: `Follow-up snoozed for ${days} day${days === 1 ? '' : 's'}.`
    });
  })
);

// Archive a lead that has gone cold.
clientsRouter.post(
  '/:id/archive',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That client could not be found.');
    await query(`UPDATE clients SET status = 'archived', next_follow_up_at = NULL WHERE id = $1`, [current.id]);
    await logActivity({
      actorId: req.user.id,
      clientId: current.id,
      entityType: 'client',
      entityId: current.id,
      action: 'client.archived',
      message: `${current.name} archived — reminders stopped.`
    });
    res.json({ ...(await loadClientDetail(current.id)), message: `${current.name} archived. Reminders stopped.` });
  })
);

// Send the follow-up digest to the team right now (route declared above).

clientsRouter.post(
  '/:id/send-welcome',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const client = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!client) throw notFound('That client could not be found.');
    const notified = await queueWelcomeNotifications(client, { actorId: req.user.id, force: true });
    if (notified.length === 0) {
      throw badRequest('No email or mobile number is available for this client. Add contact details first.');
    }
    const detail = await loadClientDetail(client.id);
    res.json({
      ...detail,
      notified: notified.length,
      message: `Welcome message and quotation resent (${notified.length} messages).`
    });
  })
);

// Tell an existing client their quotation changed after scope was added.
// Keeps the existing quote_token, so links already sent keep working.
clientsRouter.post(
  '/:id/notify-quote',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const client = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!client) throw notFound('That client could not be found.');
    if (client.status === 'lead') {
      throw badRequest('This is still a lead — confirm it first. Leads must never be emailed automatically.');
    }
    if (!client.email && !client.mobile) {
      throw badRequest('Add an email or mobile number before notifying the client.');
    }
    const notified = await queueQuoteUpdateNotifications(client.id, { actorId: req.user.id });
    if (notified.length === 0) {
      throw badRequest('The quotation could not be built. Add at least one service first.');
    }
    const detail = await loadClientDetail(client.id);
    res.json({
      ...detail,
      notified: notified.length,
      message: `Updated quotation sent to ${client.name} (${notified.length} message${notified.length === 1 ? '' : 's'}).`
    });
  })
);

clientsRouter.post(
  '/:id/services',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(serviceInputSchema, req.body);
    const client = await queryOne('SELECT * FROM clients WHERE id = $1', [req.params.id]);
    if (!client) throw notFound('That client could not be found.');

    const serviceId = await transaction(async (tx) => {
      const row = await queryOne('SELECT COALESCE(max(sort_order), 0) + 10 AS next FROM client_services WHERE client_id = $1', [client.id]);
      const id = await insertService(tx, client.id, data, Number(row?.next) || 10);
      await logActivity(
        {
          actorId: req.user.id,
          clientId: client.id,
          entityType: 'client_service',
          entityId: id,
          action: 'service.added',
          message: `Added ${data.service_name} to ${client.name}'s work.`
        },
        tx
      );
      return id;
    });

    res.status(201).json({ service: await loadService(serviceId), message: 'Service added.' });
  })
);

/* ------------------------------------------------------------------ */
/* Work items                                                          */
/* ------------------------------------------------------------------ */

async function applyServiceUpdate(req, serviceId, patch, { activityAction } = {}) {
  const current = await queryOne(
    `SELECT cs.*, c.name AS client_name
     FROM client_services cs JOIN clients c ON c.id = cs.client_id
     WHERE cs.id = $1`,
    [serviceId]
  );
  if (!current) throw notFound('That work item could not be found.');

  const sets = [];
  const params = [];
  const assign = (column, value) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };

  if (patch.service_id) {
    const catalogItem = await queryOne('SELECT id FROM services_catalog WHERE id = $1', [patch.service_id]);
    if (!catalogItem) patch.service_id = null;
  }

  for (const field of [
    'service_id',
    'service_name',
    'short_name',
    'service_type',
    'priority',
    'due_date',
    'start_date',
    'vendor_name',
    'outsourced_amount',
    'my_amount',
    'notes'
  ]) {
    if (patch[field] !== undefined) assign(field, patch[field]);
  }

  let completedNow = false;
  if (patch.status !== undefined) {
    assign('status', patch.status);
    if (patch.status === 'completed' && current.status !== 'completed') {
      assign('completed_at', new Date().toISOString());
      completedNow = true;
    } else if (patch.status !== 'completed' && current.status === 'completed') {
      assign('completed_at', null);
      assign('completion_notified_at', null);
    }
  }

  if (sets.length === 0) throw badRequest('There is nothing to update.');
  params.push(serviceId);
  await query(`UPDATE client_services SET ${sets.join(', ')} WHERE id = $${params.length}`, params);

  let action = activityAction || 'service.updated';
  let message = `Updated ${patch.service_name || current.service_name} for ${current.client_name}.`;
  if (completedNow) {
    action = 'service.completed';
    message = `Completed ${current.service_name} for ${current.client_name}.`;
  } else if (patch.due_date !== undefined) {
    message = `Due date for ${current.service_name} (${current.client_name}) set to ${patch.due_date ? formatDate(patch.due_date) : 'none'}.`;
  }
  await logActivity({
    actorId: req.user.id,
    clientId: current.client_id,
    entityType: 'client_service',
    entityId: serviceId,
    action,
    message
  });

  let notifications = [];
  let thankYou = [];
  if (completedNow) {
    notifications = await queueCompletionNotifications(serviceId, { actorId: req.user.id });
    // If that was the last open piece of work, send the relationship thank-you.
    thankYou = await queueThankYouNotifications(current.client_id, { actorId: req.user.id });
  }

  return { service: await loadService(serviceId), notifications, thankYou };
}

servicesRouter.patch(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(serviceUpdateSchema, req.body);
    const result = await applyServiceUpdate(req, req.params.id, data);
    const extras = [];
    if (result.notifications.length) extras.push('Completion message queued for the client.');
    if (result.thankYou.length) extras.push('All work is finished — a heartfelt thank-you note was queued too.');
    res.json({
      ...result,
      message: extras.length ? `Work updated. ${extras.join(' ')}` : 'Work updated.'
    });
  })
);

servicesRouter.post(
  '/:id/complete',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const result = await applyServiceUpdate(req, req.params.id, { status: 'completed' });
    const extras = [];
    if (result.notifications.length) extras.push('Client notified by email and WhatsApp.');
    if (result.thankYou.length) extras.push('All work is finished — a heartfelt thank-you note was queued too.');
    res.json({
      ...result,
      message: extras.length ? `Work marked complete. ${extras.join(' ')}` : 'Work marked complete.'
    });
  })
);

servicesRouter.post(
  '/:id/reopen',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const result = await applyServiceUpdate(req, req.params.id, { status: 'in_progress' });
    res.json({ ...result, message: 'Work reopened.' });
  })
);

servicesRouter.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne(
      `SELECT cs.id, cs.client_id, cs.service_name, c.name AS client_name
       FROM client_services cs JOIN clients c ON c.id = cs.client_id WHERE cs.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That work item could not be found.');
    await query('DELETE FROM client_services WHERE id = $1', [current.id]);
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'client_service',
      entityId: current.id,
      action: 'service.deleted',
      message: `Removed ${current.service_name} from ${current.client_name}'s work.`
    });
    res.json({ deleted: true });
  })
);

servicesRouter.post(
  '/:id/software',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(softwareInputSchema, req.body);
    const work = await queryOne(
      `SELECT cs.id, cs.service_name, cs.client_id, c.name AS client_name
       FROM client_services cs JOIN clients c ON c.id = cs.client_id WHERE cs.id = $1`,
      [req.params.id]
    );
    if (!work) throw notFound('That work item could not be found.');
    const row = await queryOne(
      `INSERT INTO work_software (client_service_id, software_name, vendor_name, subscription_amount, billing_cycle, billing_mode, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [work.id, data.software_name, data.vendor_name, data.subscription_amount, data.billing_cycle, data.billing_mode, data.notes]
    );
    await logActivity({
      actorId: req.user.id,
      clientId: work.client_id,
      entityType: 'work_software',
      entityId: row.id,
      action: 'software.added',
      message: `Added ${row.software_name} to ${work.service_name} (${work.client_name}).`
    });
    res.status(201).json({ software: row, message: 'Software added.' });
  })
);

softwareRouter.patch(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(softwareUpdateSchema, req.body);
    const current = await queryOne(
      `SELECT w.*, cs.client_id, cs.service_name FROM work_software w
       JOIN client_services cs ON cs.id = w.client_service_id WHERE w.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That software entry could not be found.');
    const sets = [];
    const params = [];
    for (const field of ['software_name', 'vendor_name', 'subscription_amount', 'billing_cycle', 'billing_mode', 'notes']) {
      if (data[field] !== undefined) {
        params.push(data[field]);
        sets.push(`${field} = $${params.length}`);
      }
    }
    if (sets.length === 0) throw badRequest('There is nothing to update.');
    params.push(current.id);
    const row = await queryOne(
      `UPDATE work_software SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'work_software',
      entityId: current.id,
      action: 'software.updated',
      message: `Updated software ${current.software_name} for ${current.service_name}.`
    });
    res.json({ software: row, message: 'Software updated.' });
  })
);

softwareRouter.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne(
      `SELECT w.*, cs.client_id FROM work_software w
       JOIN client_services cs ON cs.id = w.client_service_id WHERE w.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That software entry could not be found.');
    await query('DELETE FROM work_software WHERE id = $1', [current.id]);
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'work_software',
      entityId: current.id,
      action: 'software.deleted',
      message: `Removed ${current.software_name} from ${current.service_name}.`
    });
    res.json({ deleted: true });
  })
);

/* ------------------------------------------------------------------ */
/* Service tasks — the small jobs inside a work item                   */
/* ------------------------------------------------------------------ */

tasksRouter.post(
  '/',
  asyncRoute(async (req, res) => {
    const data = parse(taskInputSchema, req.body);
    const work = await queryOne(
      `SELECT cs.id, cs.service_name, cs.client_id, c.name AS client_name
       FROM client_services cs JOIN clients c ON c.id = cs.client_id WHERE cs.id = $1`,
      [data.client_service_id]
    );
    if (!work) throw notFound('Pick the work item this task belongs to.');

    const row = await queryOne(
      `INSERT INTO service_tasks (client_service_id, title, done, due_date, sort_order, completed_at)
       VALUES ($1, $2, $3, $4,
               COALESCE((SELECT max(sort_order) + 10 FROM service_tasks WHERE client_service_id = $1), 10),
               CASE WHEN $3 THEN now() ELSE NULL END)
       RETURNING id`,
      [work.id, data.title, data.done, data.due_date]
    );
    await logActivity({
      actorId: req.user.id,
      clientId: work.client_id,
      entityType: 'service_task',
      entityId: row.id,
      action: 'task.added',
      message: `Added task "${data.title}" to ${work.service_name} (${work.client_name}).`
    });
    res.status(201).json({ task: await loadTask(row.id), message: 'Task added.' });
  })
);

tasksRouter.patch(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(taskUpdateSchema, req.body);
    const current = await queryOne(
      `SELECT t.*, cs.client_id, cs.service_name, c.name AS client_name
       FROM service_tasks t
       JOIN client_services cs ON cs.id = t.client_service_id
       JOIN clients c ON c.id = cs.client_id
       WHERE t.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That task could not be found.');

    const sets = [];
    const params = [];
    const assign = (column, value) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };

    if (data.title !== undefined) assign('title', data.title);
    if (data.due_date !== undefined) assign('due_date', data.due_date);
    if (data.done !== undefined) {
      assign('done', data.done);
      // Stamp completion time on the transition only, so re-saving a done task
      // does not keep moving its completed_at.
      if (data.done && !current.done) assign('completed_at', new Date().toISOString());
      else if (!data.done) assign('completed_at', null);
    }
    if (sets.length === 0) throw badRequest('There is nothing to update.');

    params.push(current.id);
    await query(
      `UPDATE service_tasks SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}`,
      params
    );

    const toggled = data.done !== undefined && data.done !== current.done;
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'service_task',
      entityId: current.id,
      action: toggled ? (data.done ? 'task.done' : 'task.reopened') : 'task.updated',
      message: toggled
        ? `Task "${current.title}" ${data.done ? 'completed' : 'reopened'} on ${current.service_name} (${current.client_name}).`
        : `Updated task on ${current.service_name} (${current.client_name}).`
    });

    res.json({ task: await loadTask(current.id), message: 'Task updated.' });
  })
);

tasksRouter.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne(
      `SELECT t.id, t.title, cs.client_id, cs.service_name, c.name AS client_name
       FROM service_tasks t
       JOIN client_services cs ON cs.id = t.client_service_id
       JOIN clients c ON c.id = cs.client_id
       WHERE t.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That task could not be found.');
    await query('DELETE FROM service_tasks WHERE id = $1', [current.id]);
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'service_task',
      entityId: current.id,
      action: 'task.deleted',
      message: `Removed task "${current.title}" from ${current.service_name} (${current.client_name}).`
    });
    res.json({ deleted: true, message: 'Task removed.' });
  })
);

async function loadTask(taskId) {
  return queryOne(
    `SELECT id, client_service_id, title, done, to_char(due_date, 'YYYY-MM-DD') AS due_date,
            sort_order, completed_at, created_at
     FROM service_tasks WHERE id = $1`,
    [taskId]
  );
}

/* ------------------------------------------------------------------ */
/* Service journal — operator-only running notes, NEVER client-facing  */
/* ------------------------------------------------------------------ */
/* client_services.notes is CLIENT-FACING (printed on the quotation    */
/* HTML and PDF). These entries are internal only and must never be    */
/* selected by quote-data.js / quote-document.js / notify.js.          */

journalRouter.get(
  '/:serviceId',
  uuidParam('serviceId'),
  asyncRoute(async (req, res) => {
    const work = await queryOne(
      `SELECT id, service_name, client_id FROM client_services WHERE id = $1`,
      [req.params.serviceId]
    );
    if (!work) throw notFound('That work item could not be found.');

    const { rows } = await query(
      `SELECT id, client_service_id, body, created_at, updated_at
       FROM service_journal WHERE client_service_id = $1
       ORDER BY created_at DESC`,
      [work.id]
    );
    res.json({ entries: rows, count: rows.length });
  })
);

journalRouter.post(
  '/',
  asyncRoute(async (req, res) => {
    const data = parse(journalInputSchema, req.body);
    const work = await queryOne(
      `SELECT cs.id, cs.service_name, cs.client_id, c.name AS client_name
       FROM client_services cs JOIN clients c ON c.id = cs.client_id WHERE cs.id = $1`,
      [data.client_service_id]
    );
    if (!work) throw notFound('Pick the work item this note belongs to.');

    const row = await queryOne(
      `INSERT INTO service_journal (client_service_id, body)
       VALUES ($1, $2) RETURNING id`,
      [work.id, data.body]
    );

    // Deliberately logs the service, NOT the note body: the activity feed is
    // visible in the app and the note content is private working detail.
    await logActivity({
      actorId: req.user.id,
      clientId: work.client_id,
      entityType: 'service_journal',
      entityId: row.id,
      action: 'journal.added',
      message: `Added a working note to ${work.service_name} (${work.client_name}).`
    });
    res.status(201).json({ entry: await loadJournal(row.id), message: 'Note saved.' });
  })
);

journalRouter.patch(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(journalUpdateSchema, req.body);
    const current = await queryOne(
      `SELECT j.id, j.body, cs.client_id, cs.service_name, c.name AS client_name
       FROM service_journal j
       JOIN client_services cs ON cs.id = j.client_service_id
       JOIN clients c ON c.id = cs.client_id
       WHERE j.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That note could not be found.');
    if (data.body === undefined) throw badRequest('There is nothing to update.');

    await query(`UPDATE service_journal SET body = $1, updated_at = now() WHERE id = $2`, [
      data.body,
      current.id
    ]);
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'service_journal',
      entityId: current.id,
      action: 'journal.updated',
      message: `Edited a working note on ${current.service_name} (${current.client_name}).`
    });
    res.json({ entry: await loadJournal(current.id), message: 'Note updated.' });
  })
);

journalRouter.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne(
      `SELECT j.id, cs.client_id, cs.service_name, c.name AS client_name
       FROM service_journal j
       JOIN client_services cs ON cs.id = j.client_service_id
       JOIN clients c ON c.id = cs.client_id
       WHERE j.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That note could not be found.');

    await query('DELETE FROM service_journal WHERE id = $1', [current.id]);
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'service_journal',
      entityId: current.id,
      action: 'journal.deleted',
      message: `Deleted a working note from ${current.service_name} (${current.client_name}).`
    });
    res.json({ deleted: true, message: 'Note removed.' });
  })
);

async function loadJournal(entryId) {
  return queryOne(
    `SELECT id, client_service_id, body, created_at, updated_at
     FROM service_journal WHERE id = $1`,
    [entryId]
  );
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

async function insertService(runner, clientId, service, sortOrder) {
  const { rows } = await runner(
    `INSERT INTO client_services
       (client_id, service_id, service_name, short_name, status, priority, service_type, due_date, start_date,
        vendor_name, outsourced_amount, my_amount, notes, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [
      clientId,
      service.service_id ?? null,
      service.service_name,
      service.short_name ?? null,
      service.status || 'open',
      service.priority || 'normal',
      service.service_type || 'one-time',
      service.due_date ?? null,
      service.start_date ?? null,
      service.vendor_name ?? null,
      service.outsourced_amount ?? 0,
      service.my_amount ?? 0,
      service.notes ?? null,
      sortOrder
    ]
  );
  const serviceId = rows[0].id;
  for (const item of service.software || []) {
    await runner(
      `INSERT INTO work_software (client_service_id, software_name, vendor_name, subscription_amount, billing_cycle, billing_mode, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        serviceId,
        item.software_name,
        item.vendor_name ?? null,
        item.subscription_amount ?? 0,
        item.billing_cycle || 'monthly',
        item.billing_mode || 'subscription',
        item.notes ?? null
      ]
    );
  }
  return serviceId;
}

/* ------------------------------------------------------------------ */
/* Usage purchases — INTERNAL COST TRACKING ONLY                       */
/*                                                                     */
/* These never appear on the client quotation, PDF or any email.       */
/* server/lib/quote-data.js must contain no reference to               */
/* software_purchases; that is the structural guarantee (same rule as  */
/* service_tasks). Do not add them to quote or notify templates.       */
/* ------------------------------------------------------------------ */

purchasesRouter.post(
  '/',
  asyncRoute(async (req, res) => {
    const data = parse(purchaseInputSchema, req.body);
    // Resolve client through the join — never trust a client id from the body.
    const software = await queryOne(
      `SELECT w.id, w.software_name, cs.id AS client_service_id, cs.client_id, cs.service_name,
              c.name AS client_name
       FROM work_software w
       JOIN client_services cs ON cs.id = w.client_service_id
       JOIN clients c ON c.id = cs.client_id
       WHERE w.id = $1`,
      [data.software_id]
    );
    if (!software) throw notFound('That software entry could not be found.');

    const row = await queryOne(
      `INSERT INTO software_purchases (software_id, description, amount, purchased_at, notes)
       VALUES ($1, $2, $3, COALESCE($4::date, CURRENT_DATE), $5) RETURNING *`,
      [software.id, data.description, data.amount, data.purchased_at ?? null, data.notes]
    );
    await logActivity({
      actorId: req.user.id,
      clientId: software.client_id,
      entityType: 'software_purchase',
      entityId: row.id,
      action: 'purchase.added',
      message: `Recorded usage purchase ${row.description} (${row.amount}) for ${software.software_name} on ${software.service_name} (${software.client_name}).`
    });
    res.status(201).json({ purchase: row, message: 'Purchase recorded.' });
  })
);

purchasesRouter.patch(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(purchaseUpdateSchema, req.body);
    const current = await queryOne(
      `SELECT p.*, w.software_name, cs.client_id, cs.service_name, c.name AS client_name
       FROM software_purchases p
       JOIN work_software w ON w.id = p.software_id
       JOIN client_services cs ON cs.id = w.client_service_id
       JOIN clients c ON c.id = cs.client_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That purchase could not be found.');

    const sets = [];
    const params = [];
    for (const field of ['description', 'amount', 'purchased_at', 'notes']) {
      if (data[field] !== undefined) {
        params.push(data[field]);
        sets.push(`${field} = $${params.length}`);
      }
    }
    if (sets.length === 0) throw badRequest('There is nothing to update.');
    params.push(current.id);
    const row = await queryOne(
      `UPDATE software_purchases SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'software_purchase',
      entityId: current.id,
      action: 'purchase.updated',
      message: `Updated usage purchase ${current.description} for ${current.software_name}.`
    });
    res.json({ purchase: row, message: 'Purchase updated.' });
  })
);

purchasesRouter.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne(
      `SELECT p.*, w.software_name, cs.client_id
       FROM software_purchases p
       JOIN work_software w ON w.id = p.software_id
       JOIN client_services cs ON cs.id = w.client_service_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That purchase could not be found.');
    await query('DELETE FROM software_purchases WHERE id = $1', [current.id]);
    await logActivity({
      actorId: req.user.id,
      clientId: current.client_id,
      entityType: 'software_purchase',
      entityId: current.id,
      action: 'purchase.deleted',
      message: `Deleted usage purchase ${current.description} for ${current.software_name}.`
    });
    res.json({ deleted: true });
  })
);

// List purchases for one software line, newest first.
purchasesRouter.get(
  '/by-software/:softwareId',
  asyncRoute(async (req, res) => {
    const software = await queryOne(
      `SELECT w.id, w.software_name, cs.client_id, cs.service_name
       FROM work_software w
       JOIN client_services cs ON cs.id = w.client_service_id
       WHERE w.id = $1`,
      [req.params.softwareId]
    );
    if (!software) throw notFound('That software entry could not be found.');
    const { rows } = await query(
      `SELECT id, software_id, description, amount::float8 AS amount,
              to_char(purchased_at, 'YYYY-MM-DD') AS purchased_at, notes, created_at
       FROM software_purchases
       WHERE software_id = $1
       ORDER BY purchased_at DESC, created_at DESC`,
      [software.id]
    );
    const total = rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    res.json({ purchases: rows, total, count: rows.length });
  })
);

export { servicesRouter, softwareRouter, tasksRouter, purchasesRouter, journalRouter };
export default clientsRouter;
