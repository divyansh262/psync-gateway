-- ==============================================================================
-- Biometric gateway integration tables (GymOS side).
--
-- The gateway NEVER writes to these tables directly; it pushes over HTTP with
-- a shared secret. These tables mirror what the gateway sends so GymOS can:
--   * idempotently accept attendance retries (source_event_id unique)
--   * surface device online/offline state in the UI
--   * keep an audit of raw gateway deliveries separate from canonical attendance
--
-- gym_id / branch_id / member_id are GymOS UUIDs (no FK to the gateway DB).
-- ==============================================================================

-- ---------------------------------------------------------------------------
-- Raw attendance events pushed by the gateway. Unique on source_event_id so
-- outbox retries are harmless.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gateway_attendance_events (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_event_id  TEXT NOT NULL,
  gym_id           UUID NOT NULL,
  branch_id        UUID,
  device_id        UUID,
  device_serial    TEXT,
  member_id        UUID NOT NULL,
  device_user_id   TEXT,
  punched_at       TIMESTAMPTZ NOT NULL,
  verify_method    TEXT,
  received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT gateway_attendance_source_uniq UNIQUE (source_event_id)
);

CREATE INDEX IF NOT EXISTS idx_gateway_att_gym ON gateway_attendance_events (gym_id, punched_at DESC);
CREATE INDEX IF NOT EXISTS idx_gateway_att_member ON gateway_attendance_events (member_id, punched_at DESC);
CREATE INDEX IF NOT EXISTS idx_gateway_att_device ON gateway_attendance_events (device_serial, punched_at DESC);

-- ---------------------------------------------------------------------------
-- Device presence mirror. One row per physical device seen by the gateway.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gateway_devices (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id      UUID UNIQUE,
  serial_number  TEXT,
  gym_id         UUID,
  status         TEXT NOT NULL DEFAULT 'UNKNOWN',
  last_seen_at   TIMESTAMPTZ,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT gateway_devices_identity CHECK (device_id IS NOT NULL OR serial_number IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gateway_devices_serial
  ON gateway_devices (serial_number) WHERE serial_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gateway_devices_gym ON gateway_devices (gym_id, status);
CREATE INDEX IF NOT EXISTS idx_gateway_devices_seen ON gateway_devices (last_seen_at DESC NULLS LAST);

-- Keep updated_at fresh without requiring the client to set it.
CREATE OR REPLACE FUNCTION set_gateway_devices_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gateway_devices_updated ON gateway_devices;
CREATE TRIGGER trg_gateway_devices_updated BEFORE UPDATE ON gateway_devices
  FOR EACH ROW EXECUTE FUNCTION set_gateway_devices_updated_at();

-- ---------------------------------------------------------------------------
-- Optional: canonical attendance row written by the gateway push route.
-- If your schema already has an attendance table with a source_event_id
-- column, point the route at that table instead and skip this block.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           UUID NOT NULL,
  branch_id        UUID,
  member_id        UUID NOT NULL,
  punched_at       TIMESTAMPTZ NOT NULL,
  source           TEXT NOT NULL DEFAULT 'manual',
  source_event_id  TEXT,
  device_serial    TEXT,
  verify_method    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT attendance_source_uniq UNIQUE (source_event_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_org_time ON attendance (org_id, punched_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_member_time ON attendance (member_id, punched_at DESC);

-- ---------------------------------------------------------------------------
-- Row Level Security: service-role only. No anon/authenticated access.
-- ---------------------------------------------------------------------------
ALTER TABLE gateway_attendance_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE gateway_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service role only attendance_events" ON gateway_attendance_events;
CREATE POLICY "service role only attendance_events"
  ON gateway_attendance_events FOR ALL
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "service role only gateway_devices" ON gateway_devices;
CREATE POLICY "service role only gateway_devices"
  ON gateway_devices FOR ALL
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "service role only attendance" ON attendance;
CREATE POLICY "service role only attendance"
  ON attendance FOR ALL
  USING (false) WITH CHECK (false);
