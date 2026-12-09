import express from 'express';
import { query } from '../db.js';
import { asyncRoute } from '../lib/http.js';
import { requireAuth } from '../lib/middleware.js';
import { recentActivity } from '../lib/activity.js';
import { getSettings } from '../lib/settings.js';
import { daysUntil, dueLabel, formatDate, isoDate } from '../lib/util.js';
import { priorityLabels, serviceStatusLabels, serviceTypeLabels } from '../defaults.js';

const router = express.Router();
router.use(requireAuth);

const PRIORITY_WEIGHT = { urgent: 4, high: 3, normal: 2, low: 1 };

function enrichWork(row) {
  const days = daysUntil(row.due_date);
  const due = dueLabel(row.due_date);
  let bucket = 'later';
  if (row.due_date && days < 0) bucket = 'overdue';
  else if (row.due_date && days === 0) bucket = 'today';
  else if (row.due_date && days <= 7) bucket = 'week';
  else if (!row.due_date) bucket = 'unscheduled';

  return {
    ...row,
    days_until: days,
    due_label: due.label,
    due_tone: due.tone,
    bucket,
    priority_label: priorityLabels[row.priority] || row.priority,
    status_label: serviceStatusLabels[row.status] || row.status,
    service_type_label: serviceTypeLabels[row.service_type] || row.service_type,
    priority_weight: PRIORITY_WEIGHT[row.priority] || 2
  };
}

router.get(
  '/',
  asyncRoute(async (_req, res) => {
    const settings = await getSettings();

    const [statsRow, meetingRows, priorityRows, outsourcedRows, historyRows, activity, clientCounts] =
      await Promise.all([
        query(`
          SELECT
            count(*) FILTER (WHERE c.status = 'active')::int AS active_clients,
            count(*) FILTER (WHERE c.status = 'completed')::int AS completed_clients,
            count(*) FILTER (WHERE c.status = 'completed' AND c.completed_at >= date_trunc('month', now()))::int AS completed_this_month,
            count(*)::int AS total_clients
          FROM clients c
        `),
        query(`
          SELECT c.id, c.name, c.business_name, c.mobile, c.next_meeting_at
          FROM clients c
          WHERE c.status = 'active' AND c.next_meeting_at IS NOT NULL
            AND c.next_meeting_at >= now() - interval '2 days'
          ORDER BY c.next_meeting_at ASC
          LIMIT 6
        `),
        query(`
          SELECT c.id AS client_id, c.name AS client_name, c.business_name,
                 min(cs.due_date) AS next_due,
                 json_agg(
                   json_build_object(
                     'id', cs.id,
                     'service_name', cs.service_name,
                     'short_name', cs.short_name,
                     'status', cs.status,
                     'priority', cs.priority,
                     'service_type', cs.service_type,
                     'due_date', to_char(cs.due_date, 'YYYY-MM-DD'),
                     'vendor_name', cs.vendor_name,
                     'outsourced_amount', cs.outsourced_amount::float8,
                     'my_amount', cs.my_amount::float8,
                     'total_amount', cs.total_amount::float8
                   )
                   ORDER BY (cs.due_date IS NULL) ASC, cs.due_date ASC,
                     CASE cs.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END ASC
                 ) AS services
          FROM clients c
          JOIN client_services cs ON cs.client_id = c.id
          WHERE c.status = 'active' AND cs.status IN ('open', 'in_progress')
          GROUP BY c.id, c.name, c.business_name
          ORDER BY (min(cs.due_date) IS NULL) ASC, min(cs.due_date) ASC
          LIMIT 10
        `),
        query(`
          SELECT cs.id, cs.service_name, cs.status,
                 to_char(cs.due_date, 'YYYY-MM-DD') AS due_date,
                 cs.vendor_name, cs.outsourced_amount::float8 AS outsourced_amount,
                 c.id AS client_id, c.name AS client_name, c.business_name, c.mobile
          FROM client_services cs
          JOIN clients c ON c.id = cs.client_id
          WHERE c.status = 'active'
            AND cs.status IN ('open', 'in_progress')
            AND NULLIF(trim(COALESCE(cs.vendor_name, '')), '') IS NOT NULL
            AND cs.due_date IS NOT NULL
            AND cs.due_date <= CURRENT_DATE
          ORDER BY cs.due_date ASC
          LIMIT 8
        `),
        query(`
          SELECT c.id, c.name, c.business_name, c.mobile, c.email, c.quote_number,
                 c.completed_at, c.next_meeting_at,
                 COALESCE(sum(cs.total_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS total_value,
                 COALESCE(sum(cs.my_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS my_value,
                 COALESCE(sum(cs.outsourced_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS outsourced_value,
                 count(cs.id) FILTER (WHERE cs.status <> 'cancelled')::int AS service_count
          FROM clients c
          LEFT JOIN client_services cs ON cs.client_id = c.id
          WHERE c.status = 'completed'
          GROUP BY c.id
          ORDER BY c.completed_at DESC NULLS LAST
          LIMIT 6
        `),
        recentActivity(10),
        query(`
          SELECT status, count(*)::int AS count FROM clients GROUP BY status
        `)
      ]);

    const workStats = await query(`
      SELECT
        count(*) FILTER (WHERE cs.status IN ('open', 'in_progress'))::int AS open_works,
        count(*) FILTER (WHERE cs.status IN ('open', 'in_progress') AND cs.due_date < CURRENT_DATE)::int AS overdue,
        count(*) FILTER (WHERE cs.status IN ('open', 'in_progress') AND cs.due_date = CURRENT_DATE)::int AS due_today,
        count(*) FILTER (WHERE cs.status IN ('open', 'in_progress') AND cs.due_date > CURRENT_DATE AND cs.due_date <= CURRENT_DATE + 7)::int AS due_week,
        count(*) FILTER (WHERE cs.status IN ('open', 'in_progress') AND cs.due_date IS NULL)::int AS unscheduled,
        COALESCE(sum(cs.total_amount) FILTER (WHERE cs.status IN ('open', 'in_progress')), 0)::float8 AS active_value,
        COALESCE(sum(cs.outsourced_amount) FILTER (WHERE cs.status IN ('open', 'in_progress') AND cs.outsourced_amount > 0), 0)::float8 AS vendor_pending
      FROM client_services cs
      JOIN clients c ON c.id = cs.client_id
      WHERE c.status = 'active'
    `);

    const stats = statsRow.rows[0] || {};
    const work = workStats.rows[0] || {};
    const statusCounts = { active: 0, completed: 0, archived: 0 };
    for (const row of clientCounts.rows) statusCounts[row.status] = row.count;

    // Flatten the grouped rows back into per-service items. The flat list keeps
    // powering the stat filters and counts; the grouped list drives the new
    // collapsible client view. Both come from the same query, so they can never
    // disagree.
    const priorities = [];
    const clientGroups = priorityRows.rows.map((group) => {
      const services = (group.services || []).map((service) => {
        const enriched = enrichWork({
          ...service,
          client_id: group.client_id,
          client_name: group.client_name,
          business_name: group.business_name
        });
        priorities.push(enriched);
        return enriched;
      });
      const counts = {
        overdue: services.filter((item) => item.bucket === 'overdue').length,
        today: services.filter((item) => item.bucket === 'today').length
      };
      const nextDue = enrichWork({
        // next_due is min(cs.due_date), which pg returns as a Date. Stringifying
        // a Date yields "Wed Dec 09 2026..." and slicing gives "Wed Dec 09" ->
        // Invalid Date -> NaN downstream. Normalise via isoDate() instead.
        due_date: group.next_due ? isoDate(group.next_due) : null
      });
      return {
        client_id: group.client_id,
        client_name: group.client_name,
        business_name: group.business_name,
        services,
        service_count: services.length,
        overdue_count: counts.overdue,
        due_today_count: counts.today,
        next_due: group.next_due ? isoDate(group.next_due) : null,
        next_due_label: nextDue.due_label,
        next_due_tone: nextDue.due_tone,
        // Groups holding anything overdue or due today start expanded so urgent
        // work is never hidden behind a click.
        default_open: counts.overdue > 0 || counts.today > 0,
        total_amount: services.reduce((sum, item) => sum + (Number(item.total_amount) || 0), 0)
      };
    });
    const outsourcedToday = outsourcedRows.rows.map((row) => {
      const enriched = enrichWork(row);
      return {
        ...enriched,
        vendor_due_label:
          daysUntil(row.due_date) < 0
            ? `${Math.abs(daysUntil(row.due_date))} day${Math.abs(daysUntil(row.due_date)) === 1 ? '' : 's'} overdue`
            : 'Expected today'
      };
    });

    res.json({
      stats: {
        ...stats,
        ...work,
        ...statusCounts,
        active_value: Number(work.active_value) || 0,
        vendor_pending: Number(work.vendor_pending) || 0
      },
      priorities,
      client_groups: clientGroups,
      urgent: priorities.filter((item) => item.bucket === 'overdue'),
      due_today: priorities.filter((item) => item.bucket === 'today'),
      due_week: priorities.filter((item) => item.bucket === 'week'),
      outsourced_today: outsourcedToday,
      meetings: meetingRows.rows.map((row) => ({
        ...row,
        when_label: row.next_meeting_at ? formatDate(row.next_meeting_at) : null
      })),
      history: historyRows.rows,
      activity,
      business: settings.business,
      generated_at: new Date().toISOString()
    });
  })
);

export default router;
