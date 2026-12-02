import express from 'express';
import { query, queryOne } from '../db.js';
import { asyncRoute } from '../lib/http.js';
import { requireAuth } from '../lib/middleware.js';

const router = express.Router();
router.use(requireAuth);

const MONTHLY_FACTORS = {
  weekly: 52 / 12,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
  'one-time': 0
};

router.get(
  '/',
  asyncRoute(async (req, res) => {
    const scope = req.query.scope === 'all' ? 'all' : 'active';
    const statuses = scope === 'all' ? ['active', 'completed', 'archived'] : ['active'];

    const [serviceRows, softwareRows, clientRows, trendRows, clientCountRow] = await Promise.all([
      query(
        `SELECT min(cs.service_name) AS service_name,
                COALESCE(max(sc.category), 'Custom') AS category,
                bool_or(sc.id IS NOT NULL) AS in_catalog,
                count(DISTINCT cs.client_id)::int AS client_count,
                count(*)::int AS work_count,
                count(*) FILTER (WHERE cs.status IN ('open', 'in_progress'))::int AS active_works,
                count(*) FILTER (WHERE cs.status = 'completed')::int AS completed_works,
                COALESCE(sum(cs.outsourced_amount), 0)::float8 AS outsourced,
                COALESCE(sum(cs.my_amount), 0)::float8 AS mine,
                COALESCE(sum(cs.total_amount), 0)::float8 AS total,
                COALESCE(sum((SELECT count(*) FROM work_software w WHERE w.client_service_id = cs.id)), 0)::int AS software_count,
                COALESCE(sum((
                  SELECT sum(CASE w.billing_cycle
                               WHEN 'monthly' THEN w.subscription_amount
                               WHEN 'yearly' THEN w.subscription_amount / 12.0
                               WHEN 'quarterly' THEN w.subscription_amount / 3.0
                               WHEN 'weekly' THEN w.subscription_amount * 52.0 / 12.0
                               ELSE 0 END)
                  FROM work_software w WHERE w.client_service_id = cs.id
                )), 0)::float8 AS software_monthly
         FROM client_services cs
         JOIN clients c ON c.id = cs.client_id
         LEFT JOIN services_catalog sc ON sc.id = cs.service_id
         WHERE c.status = ANY($1::text[]) AND cs.status <> 'cancelled'
         GROUP BY lower(trim(cs.service_name))
         ORDER BY total DESC`,
        [statuses]
      ),
      query(
        `SELECT min(w.software_name) AS software_name,
                lower(trim(w.software_name)) AS software_key,
                string_agg(DISTINCT NULLIF(w.vendor_name, ''), ', ') AS vendors,
                count(DISTINCT cs.client_id)::int AS client_count,
                count(DISTINCT w.client_service_id)::int AS work_count,
                COALESCE(sum(w.subscription_amount) FILTER (WHERE w.billing_cycle = 'weekly'), 0)::float8 AS weekly,
                COALESCE(sum(w.subscription_amount) FILTER (WHERE w.billing_cycle = 'monthly'), 0)::float8 AS monthly,
                COALESCE(sum(w.subscription_amount) FILTER (WHERE w.billing_cycle = 'quarterly'), 0)::float8 AS quarterly,
                COALESCE(sum(w.subscription_amount) FILTER (WHERE w.billing_cycle = 'yearly'), 0)::float8 AS yearly,
                COALESCE(sum(w.subscription_amount) FILTER (WHERE w.billing_cycle = 'one-time'), 0)::float8 AS one_time
         FROM work_software w
         JOIN client_services cs ON cs.id = w.client_service_id
         JOIN clients c ON c.id = cs.client_id
         WHERE c.status = ANY($1::text[]) AND cs.status <> 'cancelled'
         GROUP BY lower(trim(w.software_name))`,
        [statuses]
      ),
      query(
        `SELECT c.id, c.name, c.business_name, c.status,
                count(cs.id) FILTER (WHERE cs.status <> 'cancelled')::int AS work_count,
                COALESCE(sum(cs.total_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS total,
                COALESCE(sum(cs.my_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS mine,
                COALESCE(sum(cs.outsourced_amount) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS outsourced,
                COALESCE(sum((
                  SELECT sum(CASE w.billing_cycle
                               WHEN 'monthly' THEN w.subscription_amount
                               WHEN 'yearly' THEN w.subscription_amount / 12.0
                               WHEN 'quarterly' THEN w.subscription_amount / 3.0
                               WHEN 'weekly' THEN w.subscription_amount * 52.0 / 12.0
                               ELSE 0 END)
                  FROM work_software w WHERE w.client_service_id = cs.id
                )) FILTER (WHERE cs.status <> 'cancelled'), 0)::float8 AS software_monthly
         FROM clients c
         LEFT JOIN client_services cs ON cs.client_id = c.id
         WHERE c.status = ANY($1::text[])
         GROUP BY c.id
         ORDER BY total DESC
         LIMIT 10`,
        [statuses]
      ),
      query(
        `SELECT to_char(date_trunc('month', cs.created_at), 'YYYY-MM') AS month,
                COALESCE(sum(cs.total_amount), 0)::float8 AS total,
                count(*)::int AS works
         FROM client_services cs
         JOIN clients c ON c.id = cs.client_id
         WHERE c.status = ANY($1::text[])
           AND cs.status <> 'cancelled'
           AND cs.created_at >= date_trunc('month', now()) - interval '5 months'
         GROUP BY 1
         ORDER BY 1`,
        [statuses]
      ),
      queryOne(
        `SELECT count(DISTINCT cs.client_id)::int AS clients
         FROM client_services cs JOIN clients c ON c.id = cs.client_id
         WHERE c.status = ANY($1::text[]) AND cs.status <> 'cancelled'`,
        [statuses]
      )
    ]);

    const serviceTotal = serviceRows.rows.reduce((sum, row) => sum + Number(row.total), 0);
    const services = serviceRows.rows.map((row) => ({
      ...row,
      share: serviceTotal > 0 ? Number(row.total) / serviceTotal : 0
    }));

    const software = softwareRows.rows
      .map((row) => {
        const monthlyEquivalent =
          Number(row.monthly) +
          Number(row.yearly) / 12 +
          Number(row.quarterly) / 3 +
          Number(row.weekly) * (52 / 12);
        return {
          ...row,
          monthly_equivalent: round2(monthlyEquivalent),
          annual_total: round2(monthlyEquivalent * 12),
          monthly_factor_note: null
        };
      })
      .sort((a, b) => b.monthly_equivalent - a.monthly_equivalent);

    const categoryMap = new Map();
    for (const row of serviceRows.rows) {
      const category = row.category || 'Custom';
      const entry = categoryMap.get(category) ?? { category, work_count: 0, client_count: 0, total: 0 };
      entry.work_count += row.work_count;
      entry.client_count = Math.max(entry.client_count, row.client_count);
      entry.total += Number(row.total);
      categoryMap.set(category, entry);
    }
    const categories = [...categoryMap.values()]
      .map((entry) => ({ ...entry, total: round2(entry.total), share: serviceTotal > 0 ? entry.total / serviceTotal : 0 }))
      .sort((a, b) => b.total - a.total);

    const softwareMonthly = software.reduce((sum, row) => sum + row.monthly_equivalent, 0);
    const oneTimeSoftware = software.reduce((sum, row) => sum + Number(row.one_time), 0);
    const totals = {
      service_total: round2(serviceTotal),
      outsourced: round2(services.reduce((sum, row) => sum + Number(row.outsourced), 0)),
      mine: round2(services.reduce((sum, row) => sum + Number(row.mine), 0)),
      work_count: services.reduce((sum, row) => sum + row.work_count, 0),
      active_works: services.reduce((sum, row) => sum + row.active_works, 0),
      completed_works: services.reduce((sum, row) => sum + row.completed_works, 0),
      client_count: clientCountRow?.clients ?? 0,
      service_count: services.length,
      software_monthly: round2(softwareMonthly),
      software_annual: round2(softwareMonthly * 12),
      software_one_time: round2(oneTimeSoftware)
    };

    // Last six calendar months, including months with no work.
    const months = [];
    const now = new Date();
    for (let offset = 5; offset >= 0; offset -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const found = trendRows.rows.find((row) => row.month === key);
      months.push({
        month: key,
        label: new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' }).format(date),
        total: found?.total ?? 0,
        works: found?.works ?? 0
      });
    }

    res.json({
      scope,
      services,
      categories,
      software,
      clients: clientRows.rows.map((row) => ({ ...row, total: round2(row.total), software_monthly: round2(row.software_monthly) })),
      timeline: months,
      totals
    });
  })
);

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export default router;
