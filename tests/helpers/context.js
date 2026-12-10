// Shared test context: real Postgres (separate test DB), migrations, app build.
import { createPool } from "../../src/database/pool.js";
import { runMigrations } from "../../src/database/migrate.js";
import { buildApp } from "../../src/server/app.js";
import { createLogger } from "../../src/logging/logger.js";
import { startMockGymos } from "./mockGymos.js";

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL || "postgres://postgres:dev-supabase-postgres-pw@127.0.0.1:54322/gateway_test";

export async function resetDb(pool) {
  await pool.query(`
    TRUNCATE outbox, device_alerts, device_commands, device_events, device_heartbeats,
             device_telemetry, device_operation_logs, device_attendance_photos,
             device_user_biometrics, attendance_logs, device_users, device_members, device_claims, devices
    RESTART IDENTITY CASCADE`);
}

export async function makeContext({ gymos = true } = {}) {
  const logger = createLogger({ level: "silent" });
  const pool = createPool(
    { DATABASE_URL: TEST_DATABASE_URL, PG_POOL_MAX: 5, PG_IDLE_MS: 5000, PG_CONN_TIMEOUT_MS: 5000 },
    logger
  );
  await runMigrations({ pool, logger });
  await resetDb(pool);

  const mock = gymos ? await startMockGymos() : null;

  const config = {
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    HOST: "127.0.0.1",
    DEVICE_HTTP_PORT: 0,
    MGMT_PORT: 0,
    DATABASE_URL: TEST_DATABASE_URL,
    PG_POOL_MAX: 5,
    PG_IDLE_MS: 5000,
    PG_CONN_TIMEOUT_MS: 5000,
    GYMOS_BASE_URL: mock ? mock.base : "http://127.0.0.1:1",
    GYMOS_SHARED_SECRET: "test-secret",
    GYMOS_TIMEOUT_MS: 2000,
    MGMT_API_TOKEN: "test-token",
    CLAIM_TOKEN_TTL_SECONDS: 3600,
    HEARTBEAT_GRACE_MULTIPLIER: 3,
    HEARTBEAT_MIN_INTERVAL_SECONDS: 30,
    HEARTBEAT_MAX_INTERVAL_SECONDS: 3600,
    OFFLINE_AFTER_SECONDS: 300,
    HEARTBEAT_MONITOR_INTERVAL_MS: 30000,
    OUTBOX_BATCH: 100,
    OUTBOX_INTERVAL_MS: 5000,
    OUTBOX_MAX_ATTEMPTS: 12,
    COMMAND_DISPATCH_INTERVAL_MS: 10000,
    COMMAND_TTL_SECONDS: 86400,
    ALERTS_INTERVAL_MS: 60000,
    MAX_BODY_BYTES: 1048576,
    RATE_LIMIT_MAX: 100000,
    RATE_LIMIT_WINDOW_MS: 60000,
    DEVICE_ALLOWED_CIDRS: [],
    isProd: false,
    isTest: true,
    retention: { eventDays: 30, heartbeatDays: 90, telemetryDays: 180 },
  };

  const app = await buildApp({ config, logger, gymos: mock ? undefined : undefined });
  // buildApp created its own gymos client pointing at config.GYMOS_BASE_URL (the mock).
  return {
    app, pool, logger, mock, config,
    async close() {
      await app.stop();
      if (mock) await mock.close();
    },
  };
}

// Seed a gym in the mock and return ids.
export function seedGym(mock, { gymId = "11111111-1111-1111-1111-111111111111", branchId = "22222222-2222-2222-2222-222222222222" } = {}) {
  mock.state.gyms.set(gymId, { id: gymId, name: "Test Gym", branches: [{ id: branchId, name: "Main" }] });
  return { gymId, branchId };
}
