-- 003_leads_and_reminders.sql — lead pipeline + follow-up reminders
--
-- Adds a 'lead' client status for enquiries that are still in discussion but
-- not yet confirmed. Leads carry no quotation and receive no client-facing
-- mail. Instead the CRM nudges the team on a fixed cadence until either the
-- lead is confirmed (-> 'active', welcome + quotation sent) or goes stale
-- after MAX_FOLLOW_UPS nudges.

-- 1. New client status 'lead'
ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_status_check;
ALTER TABLE clients ADD CONSTRAINT clients_status_check
  CHECK (status IN ('lead', 'active', 'completed', 'archived'));

-- 2. Follow-up tracking
ALTER TABLE clients ADD COLUMN IF NOT EXISTS confirmed_at        timestamptz;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS next_follow_up_at   timestamptz;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS follow_up_count     integer NOT NULL DEFAULT 0;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS last_follow_up_at   timestamptz;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS lead_source         text;

-- Cheap index for the reminder sweep: only leads due now.
CREATE INDEX IF NOT EXISTS clients_follow_up_idx
  ON clients (next_follow_up_at)
  WHERE status = 'lead' AND next_follow_up_at IS NOT NULL;

-- 3. New notification kinds: team-facing follow-up digest + stale notice
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('welcome', 'quote', 'completion', 'thank_you', 'follow_up', 'custom', 'test'));

-- 4. Reminder settings, seeded once. The reminder sweep runs inside the Node
--    process, so these live in app_settings alongside the other knobs.
INSERT INTO app_settings (key, value)
VALUES (
  'notifications',
  '{
    "reminder_interval_days": 3,
    "reminder_max_nudges": 5,
    "reminder_recipients": ["bhagyashree@eneruopc.in", "patilanudeep28@gmail.com"],
    "reminders_enabled": true
  }'::jsonb
)
ON CONFLICT (key) DO UPDATE
  SET value = app_settings.value || EXCLUDED.value;
