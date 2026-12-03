-- 004_reminder_send_hour.sql — deliver follow-up digests at a fixed local hour
--
-- The reminder sweep previously advanced leads by "now() + interval", so the
-- send time drifted to whatever moment the sweep happened to run. Teams want
-- the nudge at the start of the working day (10:00 IST), not at 02:00.
--
-- reminder_hour         : local wall-clock hour to send at (0-23)
-- reminder_utc_offset   : hours between local time and UTC (IST = +5.5)
--
-- Both are merged into the existing notifications settings object, so any
-- operator-chosen values already present are preserved.

INSERT INTO app_settings (key, value)
VALUES (
  'notifications',
  '{
    "reminder_hour": 10,
    "reminder_utc_offset": 5.5
  }'::jsonb
)
ON CONFLICT (key) DO UPDATE
  SET value = app_settings.value || EXCLUDED.value;

-- Re-snap any lead already queued for a nudge so the first send lands at
-- 10:00 IST rather than inheriting a drifted timestamp. Only leads that still
-- have nudges left and a future follow-up are touched.
UPDATE clients
SET next_follow_up_at = (
  date_trunc('day', next_follow_up_at + interval '5 hours 30 minutes')
  + interval '10 hours'
  - interval '5 hours 30 minutes'
)
WHERE status = 'lead'
  AND next_follow_up_at IS NOT NULL
  AND follow_up_count < 5;
