import express from 'express';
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
  softwareUpdateSchema
} from '../lib/validation.js';
import { requireAuth, uuidParam } from '../lib/middleware.js';
import { logActivity, clientActivity } from '../lib/activity.js';
import { ensureQuoteIdentity } from '../lib/quote-data.js';
import { queueWelcomeNotifications, queueCompletionNotifications, queueThankYouNotifications, quoteUrl } from '../lib/notify.js';
import { formatDateTime, formatDate, daysUntil } from '../lib/util.js';

const clientsRouter = express.Router();
const servicesRouter = express.Router();
const softwareRouter = express.Router();

for (const router of [clientsRouter, servicesRouter, softwareRouter]) {
  router.use(requireAuth);
}

const SERVICE_COLUMNS = `
  cs.id,
  cs.client_id,
  cs.service_id,
  cs.service_name,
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
      'notes', w.notes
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
    if (['active', 'completed', 'archived'].includes(status)) {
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
    const statusCounts = { active: 0, completed: 0, archived: 0 };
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
    const notificationQueue = [];

    const client = await transaction(async (tx) => {
      const { rows } = await tx(
        `INSERT INTO clients (name, business_name, mobile, email, address, notes, next_meeting_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          data.name,
          data.business_name || '',
          data.mobile,
          data.email || null,
          data.address ?? null,
          data.notes ?? null,
          data.next_meeting_at ?? null,
          req.user.id
        ]
      );
      const created = rows[0];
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
          action: 'client.created',
          message: `Added ${created.name}${created.business_name ? ` (${created.business_name})` : ''} with ${data.services.length} service${data.services.length === 1 ? '' : 's'}.`,
          meta: { service_count: data.services.length }
        },
        tx
      );
      return created;
    });

    let notified = [];
    let warning = null;
    if (data.send_welcome) {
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
        (notified.length > 0
          ? 'Client added. Welcome message and quotation queued for email and WhatsApp.'
          : 'Client added. Welcome message was not queued (check notification settings or client contact details).')
    });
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
    await query(
      `UPDATE clients
       SET status = 'active', completed_at = NULL, thank_you_sent_at = NULL
       WHERE id = $1`,
      [current.id]
    );
    await logActivity({
      actorId: req.user.id,
      clientId: current.id,
      entityType: 'client',
      entityId: current.id,
      action: 'client.reopened',
      message: `${current.name} reopened from history.`
    });
    const detail = await loadClientDetail(current.id);
    res.json({ ...detail, message: 'Client reopened.' });
  })
);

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
      `INSERT INTO work_software (client_service_id, software_name, vendor_name, subscription_amount, billing_cycle, notes)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [work.id, data.software_name, data.vendor_name, data.subscription_amount, data.billing_cycle, data.notes]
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
    for (const field of ['software_name', 'vendor_name', 'subscription_amount', 'billing_cycle', 'notes']) {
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
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

async function insertService(runner, clientId, service, sortOrder) {
  const { rows } = await runner(
    `INSERT INTO client_services
       (client_id, service_id, service_name, status, priority, service_type, due_date, start_date,
        vendor_name, outsourced_amount, my_amount, notes, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id`,
    [
      clientId,
      service.service_id ?? null,
      service.service_name,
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
      `INSERT INTO work_software (client_service_id, software_name, vendor_name, subscription_amount, billing_cycle, notes)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        serviceId,
        item.software_name,
        item.vendor_name ?? null,
        item.subscription_amount ?? 0,
        item.billing_cycle || 'monthly',
        item.notes ?? null
      ]
    );
  }
  return serviceId;
}

export { servicesRouter, softwareRouter };
export default clientsRouter;
