-- 006: software billing mode (subscription vs pay-as-you-go) + ad-hoc purchases
--      ledger, and an optional short name for client services.
--
-- Purchases are INTERNAL COST TRACKING ONLY. They are the operator's real spend
-- and must never appear on the client quotation page, the PDF, or any email.
-- This is enforced structurally: server/lib/quote-data.js contains no reference
-- to software_purchases (same rule as service_tasks in migration 005).
--
-- No explicit BEGIN/COMMIT here: the migration runner already wraps each file
-- in a transaction, and a nested COMMIT would end it early.

-- 1. Software can be subscription-based, pay-as-you-go, or both.
--    'both' = a monthly subscription that ALSO has ad-hoc usage purchases.
ALTER TABLE work_software
  ADD COLUMN IF NOT EXISTS billing_mode text NOT NULL DEFAULT 'subscription';

ALTER TABLE work_software
  DROP CONSTRAINT IF EXISTS work_software_billing_mode_check;

ALTER TABLE work_software
  ADD CONSTRAINT work_software_billing_mode_check
  CHECK (billing_mode IN ('subscription', 'usage', 'both'));

-- A pure pay-as-you-go tool has no fixed subscription; make the amount optional
-- to write as zero rather than misleading. (Column stays NOT NULL DEFAULT 0 so
-- existing rows and arithmetic keep working; the UI simply hides it for 'usage'.)

-- 2. Ad-hoc purchases against a software line — the "I spent ₹X on API credits
--    this month" record. Multiple per software, each with its own date.
CREATE TABLE IF NOT EXISTS software_purchases (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  software_id   uuid NOT NULL REFERENCES work_software(id) ON DELETE CASCADE,
  description   text NOT NULL,
  amount        numeric(12,2) NOT NULL DEFAULT 0,
  purchased_at  date NOT NULL DEFAULT CURRENT_DATE,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT software_purchases_amount_check CHECK (amount >= 0)
);

CREATE INDEX IF NOT EXISTS software_purchases_software_idx
  ON software_purchases (software_id, purchased_at DESC);

CREATE INDEX IF NOT EXISTS software_purchases_date_idx
  ON software_purchases (purchased_at DESC);

-- updated_at trigger, matching every other table in this schema
DROP TRIGGER IF EXISTS software_purchases_updated_at ON software_purchases;
CREATE TRIGGER software_purchases_updated_at
  BEFORE UPDATE ON software_purchases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Optional short name for a client service ("Web App / Dashboard" -> "Web App").
--    Used in the priority queue and lists so long catalogue names stay scannable.
ALTER TABLE client_services
  ADD COLUMN IF NOT EXISTS short_name text;
