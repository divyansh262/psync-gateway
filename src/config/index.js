// Central configuration. All values come from environment variables.
// Nothing here is a secret default; production secrets must be provided via env.
import { z } from "zod";

const bool = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined ? def : v === "true" || v === "1"));

const int = (def) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined ? def : Number(v)))
    .pipe(z.number().int().nonnegative());

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  // HTTP listeners
  HOST: z.string().default("0.0.0.0"),
  DEVICE_HTTP_PORT: int(8080),
  MGMT_PORT: int(8081),
  // Set to "true" to terminate TLS on the management listener (device TLS is
  // normally terminated at Caddy). Kept false by default; Caddy handles 443.
  MGMT_TLS: bool(false),

  // Gateway database (self-hosted Supabase PostgreSQL, separate from GymOS).
  DATABASE_URL: z.string().min(1),
  PG_POOL_MAX: int(10),
  PG_IDLE_MS: int(30000),
  PG_CONN_TIMEOUT_MS: int(5000),
  PG_SSL: bool(false),
  PG_SSL_REJECT_UNAUTHORIZED: bool(false),

  // Self-hosted Supabase metadata (optional; gateway uses DATABASE_URL directly)
  SUPABASE_URL: z.string().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),

  // RabbitMQ queue (when RABBITMQ_URL is set, attendance forwarding uses RabbitMQ)
  RABBITMQ_URL: z.string().optional(),
  RABBITMQ_EXCHANGE: z.string().default("psync.attendance"),
  RABBITMQ_QUEUE: z.string().default("attendance.forward"),
  RABBITMQ_PREFETCH: int(20),
  RABBITMQ_RETRY_DELAY_MS: int(30000),

  // GymOS integration (additive HTTP contract; no shared DB).
  // Set false to run device-only: punches are stored locally and shown in the
  // dashboard without any member lookup or attendance forwarding to GymOS.
  GYMOS_SYNC_ENABLED: bool(true),
  GYMOS_BASE_URL: z.string().url().default("https://psync.tech"),
  GYMOS_SHARED_SECRET: z.string().min(1),
  GYMOS_TIMEOUT_MS: int(8000),

  // Management API auth (GymOS -> gateway).
  MGMT_API_TOKEN: z.string().min(1),

  // Device provisioning / claim
  CLAIM_TOKEN_TTL_SECONDS: int(3600),

  // Heartbeat / offline detection
  HEARTBEAT_GRACE_MULTIPLIER: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? 3 : Number(v)))
    .pipe(z.number().positive()),
  HEARTBEAT_MIN_INTERVAL_SECONDS: int(30),
  HEARTBEAT_MAX_INTERVAL_SECONDS: int(3600),
  OFFLINE_AFTER_SECONDS: int(300),
  HEARTBEAT_MONITOR_INTERVAL_MS: int(30000),

  // Outbox / retry
  OUTBOX_BATCH: int(100),
  OUTBOX_INTERVAL_MS: int(5000),
  OUTBOX_MAX_ATTEMPTS: int(12),

  // Command queue
  COMMAND_DISPATCH_INTERVAL_MS: int(10000),
  COMMAND_TTL_SECONDS: int(86400),

  // Alerts
  ALERTS_INTERVAL_MS: int(60000),

  // Security / limits
  MAX_BODY_BYTES: int(1048576),
  RATE_LIMIT_MAX: int(600),
  RATE_LIMIT_WINDOW_MS: int(60000),
  // Comma-separated CIDRs allowed to reach the device listener (empty = all).
  DEVICE_ALLOWED_CIDRS: z.string().default(""),

  // Privacy / retention (days). 0 = keep forever.
  RETENTION_EVENT_DAYS: int(30),
  RETENTION_HEARTBEAT_DAYS: int(90),
  RETENTION_TELEMETRY_DAYS: int(180),

  // Observability
  METRICS_ENABLED: bool(true),
  SENTRY_DSN: z.string().optional(),
  OTEL_ENABLED: bool(false),

  // Simulator defaults
  SIM_ATTENDANCE_EVERY: int(0),
});

export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const c = parsed.data;
  return {
    ...c,
    isProd: c.NODE_ENV === "production",
    isTest: c.NODE_ENV === "test",
    deviceAllowedCidrs: c.DEVICE_ALLOWED_CIDRS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    retention: {
      eventDays: c.RETENTION_EVENT_DAYS,
      heartbeatDays: c.RETENTION_HEARTBEAT_DAYS,
      telemetryDays: c.RETENTION_TELEMETRY_DAYS,
    },
  };
}
