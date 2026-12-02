import express from 'express';
import { query, queryOne } from '../db.js';
import { asyncRoute, notFound, pagination } from '../lib/http.js';
import { requireAuth, uuidParam } from '../lib/middleware.js';
import { notificationCounts, retryNotification, drainNotifications } from '../lib/notify.js';
import { logActivity } from '../lib/activity.js';

const router = express.Router();
router.use(requireAuth);

router.get(
  '/',
  asyncRoute(async (req, res) => {
    const { page, limit, offset } = pagination(req.query, { defaultLimit: 30, maxLimit: 100 });
    const filters = [];
    const params = [];

    if (req.query.channel && ['email', 'whatsapp'].includes(req.query.channel)) {
      params.push(req.query.channel);
      filters.push(`n.channel = $${params.length}`);
    }
    if (req.query.status && ['pending', 'sending', 'sent', 'simulated', 'failed'].includes(req.query.status)) {
      params.push(req.query.status);
      filters.push(`n.status = $${params.length}`);
    }
    if (req.query.kind && ['welcome', 'quote', 'completion', 'thank_you', 'custom', 'test'].includes(req.query.kind)) {
      params.push(req.query.kind);
      filters.push(`n.kind = $${params.length}`);
    }
    if (req.query.client_id) {
      params.push(req.query.client_id);
      filters.push(`n.client_id = $${params.length}`);
    }
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      filters.push(`(n.recipient ILIKE $${params.length} OR n.body ILIKE $${params.length} OR COALESCE(n.subject,'') ILIKE $${params.length})`);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const countRow = await queryOne(`SELECT count(*)::int AS count FROM notifications n ${where}`, params);
    params.push(limit, offset);
    const { rows } = await query(
      `SELECT n.*, c.name AS client_name, c.business_name AS client_business, cs.service_name AS service_name
       FROM notifications n
       LEFT JOIN clients c ON c.id = n.client_id
       LEFT JOIN client_services cs ON cs.id = n.client_service_id
       ${where}
       ORDER BY n.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({
      notifications: rows,
      counts: await notificationCounts(),
      pagination: { page, limit, total: countRow?.count ?? 0 }
    });
  })
);

router.get(
  '/counts',
  asyncRoute(async (_req, res) => {
    res.json({ counts: await notificationCounts() });
  })
);

router.post(
  '/:id/retry',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne('SELECT * FROM notifications WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That notification could not be found.');
    const updated = await retryNotification(current.id);
    await drainNotifications({ limit: 5, maxBatches: 2 });
    const row = await queryOne('SELECT * FROM notifications WHERE id = $1', [updated.id]);
    await logActivity({
      actorId: req.user.id,
      action: 'notification.retried',
      message: `Retried ${row.channel} notification to ${row.recipient}.`
    });
    res.json({ notification: row });
  })
);

router.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const row = await queryOne('DELETE FROM notifications WHERE id = $1 RETURNING id', [req.params.id]);
    if (!row) throw notFound('That notification could not be found.');
    res.json({ deleted: true });
  })
);

export default router;
