-- Capture full device info, biometric templates, operation logs, attendance
-- metadata (punch state, work code), attendance photos, and raw user attributes.

ALTER TABLE devices
  ADD COLUMN IF NOT EXISTS lan_ip TEXT,
  ADD COLUMN IF NOT EXISTS device_info JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE device_users
  ADD COLUMN IF NOT EXISTS raw_name TEXT,
  ADD COLUMN IF NOT EXISTS verify_type TEXT;

ALTER TABLE attendance_logs
  ADD COLUMN IF NOT EXISTS punch_state TEXT,
  ADD COLUMN IF NOT EXISTS punch_status_code TEXT,
  ADD COLUMN IF NOT EXISTS work_code TEXT,
  ADD COLUMN IF NOT EXISTS raw_meta JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS device_user_biometrics (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id      UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  device_user_id TEXT NOT NULL,
  biometric_type TEXT NOT NULL
                 CHECK (biometric_type IN ('fingerprint','face','palm','iris','photo','other')),
  bio_index      TEXT NOT NULL DEFAULT '0',
  bio_no         TEXT,
  valid          BOOLEAN NOT NULL DEFAULT true,
  duress         BOOLEAN NOT NULL DEFAULT false,
  major_ver      TEXT,
  minor_ver      TEXT,
  format         TEXT,
  size_bytes     INTEGER,
  template_data  TEXT,
  raw_meta       JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT device_user_biometrics_uniq UNIQUE (device_id, device_user_id, biometric_type, bio_index)
);

CREATE INDEX IF NOT EXISTS idx_devbio_device_user
  ON device_user_biometrics (device_id, device_user_id);

DROP TRIGGER IF EXISTS trg_device_user_biometrics_updated ON device_user_biometrics;
CREATE TRIGGER trg_device_user_biometrics_updated BEFORE UPDATE ON device_user_biometrics
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS device_operation_logs (
  id          BIGSERIAL PRIMARY KEY,
  device_id   UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  op_type     TEXT NOT NULL,
  op_name     TEXT,
  op_who      TEXT NOT NULL DEFAULT '0',
  occurred_at TIMESTAMPTZ,
  value1      TEXT NOT NULL DEFAULT '0',
  value2      TEXT NOT NULL DEFAULT '0',
  value3      TEXT NOT NULL DEFAULT '0',
  raw_meta    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_device_operation_logs_dedup
  ON device_operation_logs (device_id, op_type, op_who, occurred_at, value1, value2, value3)
  WHERE occurred_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_device_oplogs_device_time
  ON device_operation_logs (device_id, occurred_at DESC NULLS LAST, id DESC);

CREATE TABLE IF NOT EXISTS device_attendance_photos (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id      UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  device_user_id TEXT,
  file_name      TEXT,
  size_bytes     INTEGER,
  photo_data     TEXT,
  punched_at     TIMESTAMPTZ,
  raw_meta       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_device_att_photos_file
  ON device_attendance_photos (device_id, file_name)
  WHERE file_name IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_device_att_photos_device
  ON device_attendance_photos (device_id, created_at DESC);
