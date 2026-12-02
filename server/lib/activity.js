import { query } from '../db.js';

/**
 * Append an entry to the activity timeline.
 * `runner` lets callers pass a transaction client; defaults to the shared pool.
 */
export async function logActivity(
  { actorId = null, clientId = null, entityType = null, entityId = null, action, message, meta = {} },
  runner = query
) {
  await runner(
    `INSERT INTO activity_log (actor_id, client_id, entity_type, entity_id, action, message, meta)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [actorId, clientId, entityType, entityId, action, message, JSON.stringify(meta)]
  );
}

export async function recentActivity(limit = 12) {
  const { rows } = await query(
    `SELECT a.id, a.action, a.message, a.created_at, a.client_id, a.meta, c.name AS client_name
     FROM activity_log a
     LEFT JOIN clients c ON c.id = a.client_id
     WHERE a.action NOT LIKE 'auth.%'
     ORDER BY a.created_at DESC
     LIMIT $1`,
    [limit]
  );
  return rows;
}

export async function clientActivity(clientId, limit = 60) {
  const { rows } = await query(
    `SELECT a.id, a.action, a.message, a.created_at, a.meta
     FROM activity_log a
     WHERE a.client_id = $1
     ORDER BY a.created_at DESC
     LIMIT $2`,
    [clientId, limit]
  );
  return rows;
}
