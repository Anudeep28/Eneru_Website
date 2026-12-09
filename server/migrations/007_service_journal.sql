-- 007_service_journal.sql
--
-- Per-service internal work journal.
--
-- An admin working a service needs a running record of what is happening —
-- "called the vendor", "client sent new logo", "waiting on domain transfer" —
-- so that a service does not have to be reconstructed from memory a week later.
--
-- Deliberately NOT stored in client_services.notes: that column is
-- CLIENT-FACING and is printed on the quotation HTML and the PDF
-- (server/lib/quote-data.js selects cs.notes; server/lib/quote-document.js
-- renders it). Anything written there is quoted to the customer. This journal
-- is operator-internal and must never appear on a quote, invoice, PDF or email.
--
-- Modelled as an append-only chronological child table (one row per entry)
-- rather than a single text field, so yesterday's progress is not overwritten
-- by today's note. Mirrors the service_tasks (005) shape: cascade-deletes with
-- the service, reuses set_updated_at().

CREATE TABLE IF NOT EXISTS service_journal (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_service_id uuid NOT NULL REFERENCES client_services(id) ON DELETE CASCADE,
  body              text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_journal_body_check CHECK (length(btrim(body)) > 0)
);

CREATE INDEX IF NOT EXISTS service_journal_work_idx
  ON service_journal (client_service_id, created_at DESC);

DROP TRIGGER IF EXISTS service_journal_updated_at ON service_journal;
CREATE TRIGGER service_journal_updated_at BEFORE UPDATE ON service_journal
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
