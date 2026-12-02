-- 001_init.sql — core schema for the Eneru CRM
-- Applied inside a transaction by server/migrate.js

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  email         text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'manager')),
  phone         text,
  is_active     boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   text NOT NULL UNIQUE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE services_catalog (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  category    text NOT NULL DEFAULT 'General',
  description text,
  is_system   boolean NOT NULL DEFAULT false,
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX services_catalog_name_lower_idx ON services_catalog (lower(name));

CREATE TABLE clients (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  business_name     text NOT NULL DEFAULT '',
  mobile            text NOT NULL,
  email             text,
  address           text,
  notes             text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  next_meeting_at   timestamptz,
  quote_token       text UNIQUE,
  quote_number      text UNIQUE,
  quote_issued_on   date NOT NULL DEFAULT CURRENT_DATE,
  welcome_sent_at   timestamptz,
  completed_at      timestamptz,
  is_sample         boolean NOT NULL DEFAULT false,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clients_status_idx ON clients (status);
CREATE INDEX clients_name_lower_idx ON clients (lower(name));
CREATE INDEX clients_meeting_idx ON clients (next_meeting_at) WHERE next_meeting_at IS NOT NULL;

CREATE SEQUENCE quote_number_seq START WITH 1001;

CREATE TABLE client_services (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id             uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  service_id            uuid REFERENCES services_catalog(id) ON DELETE SET NULL,
  service_name          text NOT NULL,
  status                text NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  priority              text NOT NULL DEFAULT 'normal'
                          CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  service_type          text NOT NULL DEFAULT 'one-time'
                          CHECK (service_type IN ('one-time', 'daily', 'weekly', 'short-term', 'long-term', 'monthly')),
  due_date              date,
  start_date            date,
  vendor_name           text,
  outsourced_amount     numeric(12, 2) NOT NULL DEFAULT 0 CHECK (outsourced_amount >= 0),
  my_amount             numeric(12, 2) NOT NULL DEFAULT 0 CHECK (my_amount >= 0),
  total_amount          numeric(12, 2) GENERATED ALWAYS AS (outsourced_amount + my_amount) STORED,
  notes                 text,
  sort_order            integer NOT NULL DEFAULT 100,
  completed_at          timestamptz,
  completion_notified_at timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_services_client_idx ON client_services (client_id, sort_order);
CREATE INDEX client_services_due_idx ON client_services (status, due_date);
CREATE INDEX client_services_completed_idx ON client_services (completed_at DESC);

CREATE TABLE work_software (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_service_id   uuid NOT NULL REFERENCES client_services(id) ON DELETE CASCADE,
  software_name       text NOT NULL,
  vendor_name         text,
  subscription_amount numeric(12, 2) NOT NULL DEFAULT 0 CHECK (subscription_amount >= 0),
  billing_cycle       text NOT NULL DEFAULT 'monthly'
                        CHECK (billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly', 'one-time')),
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX work_software_work_idx ON work_software (client_service_id);
CREATE INDEX work_software_name_lower_idx ON work_software (lower(software_name));

CREATE TABLE notifications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id           uuid REFERENCES clients(id) ON DELETE SET NULL,
  client_service_id   uuid REFERENCES client_services(id) ON DELETE SET NULL,
  channel             text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  kind                text NOT NULL CHECK (kind IN ('welcome', 'quote', 'completion', 'custom', 'test')),
  recipient           text NOT NULL,
  subject             text,
  body                text NOT NULL,
  status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'sending', 'sent', 'simulated', 'failed', 'skipped')),
  provider            text,
  provider_message_id text,
  error               text,
  attempts            integer NOT NULL DEFAULT 0,
  next_attempt_at     timestamptz NOT NULL DEFAULT now(),
  payload             jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_status_idx ON notifications (status, next_attempt_at);
CREATE INDEX notifications_client_idx ON notifications (client_id, created_at DESC);

CREATE TABLE activity_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  client_id   uuid REFERENCES clients(id) ON DELETE CASCADE,
  entity_type text,
  entity_id   uuid,
  action      text NOT NULL,
  message     text NOT NULL,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_log_client_idx ON activity_log (client_id, created_at DESC);
CREATE INDEX activity_log_recent_idx ON activity_log (created_at DESC);

CREATE TABLE app_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER clients_updated_at BEFORE UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER client_services_updated_at BEFORE UPDATE ON client_services
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER work_software_updated_at BEFORE UPDATE ON work_software
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER services_catalog_updated_at BEFORE UPDATE ON services_catalog
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER app_settings_updated_at BEFORE UPDATE ON app_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
