-- Enrolled users reported by biometric devices (e.g. ADMS OPERLOG / DATA QUERY USERINFO).
CREATE TABLE IF NOT EXISTS device_users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id      UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  device_user_id TEXT NOT NULL,
  name           TEXT,
  privilege      TEXT,
  card           TEXT,
  group_id       TEXT,
  has_password   BOOLEAN NOT NULL DEFAULT false,
  raw_meta       JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT device_users_uniq UNIQUE (device_id, device_user_id)
);

CREATE INDEX IF NOT EXISTS idx_device_users_device ON device_users (device_id, device_user_id);

DROP TRIGGER IF EXISTS trg_device_users_updated ON device_users;
CREATE TRIGGER trg_device_users_updated BEFORE UPDATE ON device_users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
