-- 005_service_tasks.sql
--
-- Per-service task checklists.
--
-- A service ("work item") is the unit that carries money and a due date. Inside
-- it, an admin needs a lightweight list of the small concrete jobs that make the
-- service up — "write meta titles", "collect logo", "submit sitemap" — each of
-- which can be ticked off independently.
--
-- Deliberately NOT modelled as client_services rows: those carry pricing and
-- appear on the quotation. A task is internal execution detail with no value of
-- its own, so it gets its own table, created without touching any existing
-- column or constraint.

CREATE TABLE IF NOT EXISTS service_tasks (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_service_id   uuid NOT NULL REFERENCES client_services(id) ON DELETE CASCADE,
  title               text NOT NULL,
  done                boolean NOT NULL DEFAULT false,
  due_date            date,
  sort_order          integer NOT NULL DEFAULT 0,
  completed_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS service_tasks_work_idx ON service_tasks (client_service_id);
CREATE INDEX IF NOT EXISTS service_tasks_done_idx ON service_tasks (done);
