-- 002_thank_you.sql — thank-you note when all client work is finished
-- Adds an idempotency timestamp on clients and a new notification kind.

ALTER TABLE clients ADD COLUMN thank_you_sent_at timestamptz;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('welcome', 'quote', 'completion', 'thank_you', 'custom', 'test'));
