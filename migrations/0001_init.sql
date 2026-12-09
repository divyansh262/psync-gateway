-- ==============================================================================
-- PSync Biometric Gateway - initial schema (gateway's OWN database)
-- This database is SEPARATE from PSync GymOS. gym_id / branch_id / member_id are
-- UUIDs that reference GymOS rows; there are deliberately NO cross-database FKs.
-- All tenant data is isolated by (gym_id, branch_id).
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- devices: one row per physical biometric device, keyed by serial number.
-- A serial number is globally unique; a device can only be claimed once.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS devices (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id                UUID,
  branch_id             UUID,
  serial_number         TEXT NOT NULL,
  manufacturer          TEXT,
  model                 TEXT,
  firmware_version      TEXT,
  protocol              TEXT,
  protocol_version      TEXT,
  device_name           TEXT,
  timezone              TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  status                TEXT NOT NULL DEFAULT 'DISCOVERED'
                        CHECK (status IN ('DISCOVERED','UNCLAIMED','CLAIMED','ACTIVE','OFFLINE','DISABLED','ERROR')),
  -- connectivity
  last_seen_at          TIMESTAMPTZ,
  last_heartbeat_at     TIMESTAMPTZ,
  last_attendance_at    TIMESTAMPTZ,
  last_success_at       TIMESTAMPTZ,
  source_ip             INET,
  source_port           INTEGER,
  -- counters
  connection_attempts   BIGINT NOT NULL DEFAULT 0,
  failed_requests       BIGINT NOT NULL DEFAULT 0,
  consecutive_failures  INTEGER NOT NULL DEFAULT 0,
  -- config
  expected_heartbeat_seconds INTEGER,
  operating_hours       JSONB,
  claimed_at            TIMESTAMPTZ,
  first_seen_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT devices_serial_key UNIQUE (serial_number)
);

CREATE INDEX IF NOT EXISTS idx_devices_gym       ON devices (gym_id);
CREATE INDEX IF NOT EXISTS idx_devices_branch    ON devices (branch_id);
CREATE INDEX IF NOT EXISTS idx_devices_status    ON devices (status);
CREATE INDEX IF NOT EXISTS idx_devices_last_seen ON devices (last_seen_at DESC NULLS LAST);

-- ---------------------------------------------------------------------------
-- device_claims: audit trail of ownership claims / reassignments.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_claims (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id    UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  gym_id       UUID NOT NULL,
  branch_id    UUID,
  claimed_by   UUID,
  claim_method TEXT NOT NULL DEFAULT 'admin',
  claim_token  TEXT,
  claimed_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_claims_device ON device_claims (device_id, claimed_at DESC);

-- ---------------------------------------------------------------------------
-- device_members: mapping of a device user id to a GymOS member.
-- sync_status tracks whether the mapping has been pushed to the device.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_members (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id          UUID NOT NULL,
  branch_id       UUID,
  device_id       UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  device_user_id  TEXT NOT NULL,
  member_id       UUID NOT NULL,
  member_code     TEXT,
  full_name       TEXT,
  sync_status     TEXT NOT NULL DEFAULT 'pending'
                  CHECK (sync_status IN ('pending','synced','failed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT device_members_uniq UNIQUE (device_id, device_user_id)
);
CREATE INDEX IF NOT EXISTS idx_devmembers_gym    ON device_members (gym_id);
CREATE INDEX IF NOT EXISTS idx_devmembers_member ON device_members (member_id);
CREATE INDEX IF NOT EXISTS idx_devmembers_dev    ON device_members (device_id);

-- ---------------------------------------------------------------------------
-- attendance_logs: gateway staging of punches. source_event_id provides
-- idempotency so a device retry never creates a duplicate.
-- delivery_status tracks forwarding to GymOS via the outbox.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_logs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id            UUID,
  branch_id         UUID,
  device_id         UUID REFERENCES devices(id) ON DELETE SET NULL,
  device_serial     TEXT,
  member_id         UUID,
  device_user_id    TEXT,
  punched_at        TIMESTAMPTZ NOT NULL,
  verify_method     TEXT,
  source_event_id   TEXT,
  match_status      TEXT NOT NULL DEFAULT 'matched'
                    CHECK (match_status IN ('matched','unmatched','invalid')),
  delivery_status   TEXT NOT NULL DEFAULT 'pending'
                    CHECK (delivery_status IN ('pending','delivered','failed')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_source_event
  ON attendance_logs (source_event_id) WHERE source_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attendance_gym     ON attendance_logs (gym_id, punched_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_device  ON attendance_logs (device_id, punched_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_match   ON attendance_logs (match_status) WHERE match_status <> 'matched';
CREATE INDEX IF NOT EXISTS idx_attendance_delivery ON attendance_logs (delivery_status) WHERE delivery_status = 'pending';

-- ---------------------------------------------------------------------------
-- device_telemetry: sampled device-reported / derived metrics.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_telemetry (
  id            BIGSERIAL PRIMARY KEY,
  device_id     UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  metric_type   TEXT NOT NULL,
  metric_value  JSONB,
  metric_source TEXT NOT NULL DEFAULT 'device',
  recorded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_telemetry_device ON device_telemetry (device_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_type   ON device_telemetry (device_id, metric_type, recorded_at DESC);

-- ---------------------------------------------------------------------------
-- device_heartbeats: one row per valid device communication.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_heartbeats (
  id               BIGSERIAL PRIMARY KEY,
  device_id        UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_ip        INET,
  endpoint         TEXT,
  response_time_ms INTEGER,
  status           TEXT NOT NULL DEFAULT 'ok'
);
CREATE INDEX IF NOT EXISTS idx_heartbeats_device ON device_heartbeats (device_id, received_at DESC);

-- ---------------------------------------------------------------------------
-- device_events: raw request processing audit (privacy-safe metadata only).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_events (
  id               BIGSERIAL PRIMARY KEY,
  device_id        UUID REFERENCES devices(id) ON DELETE SET NULL,
  request_id       TEXT,
  event_type       TEXT NOT NULL,
  endpoint         TEXT,
  method           TEXT,
  source_ip        INET,
  protocol         TEXT,
  processing_status TEXT NOT NULL DEFAULT 'received',
  error_code       TEXT,
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_events_device ON device_events (device_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_req    ON device_events (request_id);

-- ---------------------------------------------------------------------------
-- device_commands: command queue for devices that poll for commands.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_commands (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id      UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  command_type   TEXT NOT NULL,
  command_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status         TEXT NOT NULL DEFAULT 'QUEUED'
                 CHECK (status IN ('QUEUED','SENT','ACKNOWLEDGED','COMPLETED','FAILED','EXPIRED')),
  retry_count    INTEGER NOT NULL DEFAULT 0,
  created_by     UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at        TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  completed_at   TIMESTAMPTZ,
  expires_at     TIMESTAMPTZ,
  result         JSONB
);
CREATE INDEX IF NOT EXISTS idx_commands_device ON device_commands (device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_commands_status ON device_commands (status) WHERE status IN ('QUEUED','SENT');

-- ---------------------------------------------------------------------------
-- device_alerts: operational alerts (offline, error, unmatched spikes...).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_alerts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id   UUID REFERENCES devices(id) ON DELETE CASCADE,
  gym_id      UUID,
  branch_id   UUID,
  alert_type  TEXT NOT NULL,
  severity    TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  message     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_alerts_open   ON device_alerts (status) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_alerts_gym    ON device_alerts (gym_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_device ON device_alerts (device_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- outbox: durable delivery of attendance to GymOS with bounded backoff.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS outbox (
  id           BIGSERIAL PRIMARY KEY,
  kind         TEXT NOT NULL DEFAULT 'attendance',
  payload      JSONB NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','delivered','failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox (status, next_attempt_at)
  WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- updated_at trigger helper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_devices_updated ON devices;
CREATE TRIGGER trg_devices_updated BEFORE UPDATE ON devices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_devmembers_updated ON device_members;
CREATE TRIGGER trg_devmembers_updated BEFORE UPDATE ON device_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();