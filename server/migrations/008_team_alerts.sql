-- 008_team_alerts.sql — Telegram team-alert outbox
--
-- Separate from `notifications` (client-facing email/WhatsApp). Rows here are
-- internal nudges: new website enquiries, lead follow-up digests and a daily
-- due digest for services and service tasks.

CREATE TABLE IF NOT EXISTS team_alerts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                text NOT NULL CHECK (kind IN ('enquiry', 'lead_digest', 'due_digest', 'test')),
  chat_id             text NOT NULL,
  body                text NOT NULL,
  dedupe_key          text,
  status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  provider_message_id text,
  error               text,
  attempts            integer NOT NULL DEFAULT 0,
  next_attempt_at     timestamptz NOT NULL DEFAULT now(),
  sent_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS team_alerts_dedupe_idx ON team_alerts (dedupe_key);
CREATE INDEX IF NOT EXISTS team_alerts_status_idx ON team_alerts (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS team_alerts_created_idx ON team_alerts (created_at DESC);
