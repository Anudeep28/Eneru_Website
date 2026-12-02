import express from 'express';
import { query, queryOne } from '../db.js';
import { asyncRoute, conflict, notFound } from '../lib/http.js';
import { parse, catalogCreateSchema, catalogUpdateSchema } from '../lib/validation.js';
import { requireAuth, uuidParam } from '../lib/middleware.js';
import { logActivity } from '../lib/activity.js';

const router = express.Router();
router.use(requireAuth);

router.get(
  '/',
  asyncRoute(async (req, res) => {
    const includeInactive = req.query.all === '1' || req.query.all === 'true';
    const { rows } = await query(
      `SELECT s.*,
              (SELECT count(*)::int FROM client_services cs WHERE cs.service_id = s.id) AS use_count
       FROM services_catalog s
       ${includeInactive ? '' : 'WHERE s.is_active = true'}
       ORDER BY s.is_active DESC, s.sort_order ASC, s.name ASC`
    );
    res.json({ services: rows });
  })
);

router.post(
  '/',
  asyncRoute(async (req, res) => {
    const data = parse(catalogCreateSchema, req.body);
    const existing = await queryOne('SELECT id FROM services_catalog WHERE lower(name) = lower($1)', [data.name]);
    if (existing) throw conflict('A service with that name already exists.');
    const row = await queryOne(
      `INSERT INTO services_catalog (name, category, description, is_system, sort_order)
       VALUES ($1, $2, $3, false, (SELECT COALESCE(max(sort_order), 0) + 10 FROM services_catalog))
       RETURNING *`,
      [data.name, data.category || 'General', data.description ?? null]
    );
    await logActivity({
      actorId: req.user.id,
      action: 'catalog.added',
      message: `New service added to the catalogue: ${row.name}.`
    });
    res.status(201).json({ service: row });
  })
);

router.patch(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const data = parse(catalogUpdateSchema, req.body);
    const current = await queryOne('SELECT * FROM services_catalog WHERE id = $1', [req.params.id]);
    if (!current) throw notFound('That service could not be found.');
    if (data.name && data.name.toLowerCase() !== current.name.toLowerCase()) {
      const duplicate = await queryOne(
        'SELECT id FROM services_catalog WHERE lower(name) = lower($1) AND id <> $2',
        [data.name, current.id]
      );
      if (duplicate) throw conflict('A service with that name already exists.');
    }
    const row = await queryOne(
      `UPDATE services_catalog SET
         name = COALESCE($2, name),
         category = COALESCE($3, category),
         description = COALESCE($4, description),
         is_active = COALESCE($5, is_active)
       WHERE id = $1
       RETURNING *`,
      [current.id, data.name ?? null, data.category ?? null, data.description ?? null, data.is_active ?? null]
    );
    await logActivity({
      actorId: req.user.id,
      action: 'catalog.updated',
      message: `Service catalogue updated: ${row.name}.`
    });
    res.json({ service: row });
  })
);

router.delete(
  '/:id',
  uuidParam(),
  asyncRoute(async (req, res) => {
    const current = await queryOne(
      `SELECT s.*, (SELECT count(*)::int FROM client_services cs WHERE cs.service_id = s.id) AS use_count
       FROM services_catalog s WHERE s.id = $1`,
      [req.params.id]
    );
    if (!current) throw notFound('That service could not be found.');
    if (current.is_system) {
      await query('UPDATE services_catalog SET is_active = false WHERE id = $1', [current.id]);
      return res.json({ service: { ...current, is_active: false }, archived: true });
    }
    if (current.use_count > 0) {
      await query('UPDATE services_catalog SET is_active = false WHERE id = $1', [current.id]);
      return res.json({ service: { ...current, is_active: false }, archived: true });
    }
    await query('DELETE FROM services_catalog WHERE id = $1', [current.id]);
    await logActivity({
      actorId: req.user.id,
      action: 'catalog.removed',
      message: `Service removed from the catalogue: ${current.name}.`
    });
    res.json({ deleted: true });
  })
);

export default router;
