// Application composition root. Builds the two independent Fastify listeners
// (device + management), wires repositories and services, and exposes a clean
// start/stop lifecycle with graceful shutdown.
import Fastify from "fastify";
import { createPool } from "../database/pool.js";
import { createLogger } from "../logging/logger.js";
import { loadConfig } from "../config/index.js";
import { createProtocolRegistry } from "../protocols/registry.js";
import { createDeviceRepo } from "../repositories/deviceRepo.js";
import { createAttendanceRepo } from "../repositories/attendanceRepo.js";
import { createTelemetryRepo, createHeartbeatRepo, createEventRepo } from "../repositories/telemetryRepo.js";
import { createCommandRepo } from "../repositories/commandRepo.js";
import { createMemberMappingRepo, createAlertRepo } from "../repositories/mappingRepo.js";
import { createDeviceUserRepo } from "../repositories/deviceUserRepo.js";
import { createDeviceDataRepo } from "../repositories/deviceDataRepo.js";
import { createOutboxRepo } from "../repositories/outboxRepo.js";
import { createDeviceDiscoveryService } from "../services/device-discovery/deviceDiscoveryService.js";
import { createDeviceRegistryService } from "../services/device-registry/deviceRegistryService.js";
import { createAttendanceService } from "../services/attendance/attendanceService.js";
import { createHeartbeatService } from "../services/heartbeat/heartbeatService.js";
import { createHealthService } from "../services/health/healthService.js";
import { createAlertService } from "../services/alerts/alertService.js";
import { createCommandQueueService } from "../services/command-queue/commandQueueService.js";
import { createOutboxService } from "../services/outbox/outboxService.js";
import { createRabbitQueue } from "../services/queue/rabbitQueue.js";
import { createGymosClient } from "../services/gymos/gymosClient.js";
import { requestIdPlugin } from "../middleware/requestId.js";
import { managementAuthPlugin } from "../middleware/auth.js";
import { rateLimitPlugin } from "../middleware/rateLimit.js";
import { errorHandlerPlugin } from "../middleware/errorHandler.js";
import iclockRoutes from "../transports/http/iclock.js";
import apiRoutes from "../api/routes.js";
import { createScheduler } from "../jobs/scheduler.js";
import { metrics } from "../metrics/registry.js";

export async function buildApp(overrides = {}) {
  // When a full config is supplied (tests), use it verbatim; otherwise load
  // and validate from the environment.
  const config = overrides.config || loadConfig();
  const logger = overrides.logger || createLogger({ level: config.LOG_LEVEL, isProd: config.isProd });
  const startedAt = Date.now();

  const pool = overrides.pool || createPool(config, logger);
  const registry = createProtocolRegistry();
  const gymos = overrides.gymos || createGymosClient(config, logger);
  const rabbitQueue = overrides.rabbitQueue || createRabbitQueue({ config, logger });

  // Repositories
  const deviceRepo = createDeviceRepo(pool);
  const attendanceRepo = createAttendanceRepo(pool);
  const telemetryRepo = createTelemetryRepo(pool);
  const heartbeatRepo = createHeartbeatRepo(pool);
  const eventRepo = createEventRepo(pool);
  const commandRepo = createCommandRepo(pool);
  const mappingRepo = createMemberMappingRepo(pool);
  const deviceUserRepo = createDeviceUserRepo(pool);
  const deviceDataRepo = createDeviceDataRepo(pool);
  const alertRepo = createAlertRepo(pool);
  const outboxRepo = createOutboxRepo(pool);

  // Services
  const discovery = createDeviceDiscoveryService({ deviceRepo, eventRepo, logger });
  const deviceRegistry = createDeviceRegistryService({ deviceRepo, claimRepo: deviceRepo, gymos, config, logger });
  const attendance = createAttendanceService({ deviceRepo, attendanceRepo, mappingRepo, outboxRepo, rabbitQueue, telemetryRepo, gymos, config, logger });
  const heartbeat = createHeartbeatService({ deviceRepo, heartbeatRepo, alertRepo, gymos, config, logger });
  const healthService = createHealthService({ deviceRepo, attendanceRepo, telemetryRepo, heartbeatRepo, alertRepo, pool, rabbitQueue, config, startedAt });
  const alertService = createAlertService({ alertRepo });
  const commandService = createCommandQueueService({ commandRepo, deviceRepo, registry, config, logger });
  const outbox = createOutboxService({ outboxRepo, rabbitQueue, gymos, config, logger });

  const shared = {
    config, logger, registry, discovery, deviceRegistry, attendance, heartbeat,
    healthService, alertService, commandService, outbox, rabbitQueue, gymos, pool, startedAt,
    deviceRepo, attendanceRepo, telemetryRepo, heartbeatRepo, eventRepo, commandRepo,
    mappingRepo, deviceUserRepo, deviceDataRepo, alertRepo, outboxRepo,
  };

  // ---- Device listener (legacy HTTP, isolated) ----
  const deviceApp = Fastify({
    logger: false,
    bodyLimit: config.MAX_BODY_BYTES,
    trustProxy: true,
    routerOptions: { caseSensitive: false },
    genReqId: (req) => req.headers["x-request-id"] || undefined,
  });
  // Apply middleware directly on the instance so the route plugin (a child)
  // inherits the hooks/decorators.
  requestIdPlugin(deviceApp);
  rateLimitPlugin(deviceApp, { config });
  errorHandlerPlugin(deviceApp, { logger });
  await deviceApp.register(iclockRoutes, shared);
  deviceApp.get("/health", async () => ({ ok: true, listener: "device" }));

  // ---- Management listener (TLS at proxy, token auth) ----
  const mgmtApp = Fastify({
    logger: false,
    bodyLimit: config.MAX_BODY_BYTES,
    trustProxy: true,
    genReqId: (req) => req.headers["x-request-id"] || undefined,
  });
  requestIdPlugin(mgmtApp);
  managementAuthPlugin(mgmtApp, { config });
  rateLimitPlugin(mgmtApp, { config });
  errorHandlerPlugin(mgmtApp, { logger });
  await mgmtApp.register(apiRoutes, shared);
  mgmtApp.get("/", async () => ({ service: "psync-biometric-gateway", version: "1.0.0" }));
  // Public health endpoints (not behind management auth).
  mgmtApp.get("/health", async () => ({ ok: true }));
  mgmtApp.get("/health/live", async () => ({ status: "live" }));
  mgmtApp.get("/health/ready", async (_req, reply) => {
    const g = await healthService.gateway();
    if (g.database !== "up") return reply.code(503).send({ status: "not_ready", database: g.database, queue: g.queue });
    return { status: "ready", uptimeSeconds: g.uptimeSeconds, database: g.database, queue: g.queue };
  });

  const scheduler = createScheduler({ heartbeat, outbox, commandService, alertService, pool, config, logger });

  // Refresh device gauges periodically.
  const gaugeTimer = setInterval(async () => {
    try {
      const counts = await deviceRepo.countByStatus();
      for (const c of counts) metrics.devicesTotal.set({ status: c.status }, c.n);
      const online = counts.find((c) => c.status === "ACTIVE")?.n || 0;
      metrics.devicesOnline.set(online);
    } catch { /* ignore */ }
  }, 30000);
  gaugeTimer.unref?.();

  let started = false;
  return {
    config, logger, pool, shared,
    async start() {
      if (started) return;
      await outbox.startConsumer();
      await deviceApp.listen({ host: config.HOST, port: config.DEVICE_HTTP_PORT });
      await mgmtApp.listen({ host: config.HOST, port: config.MGMT_PORT });
      scheduler.start();
      started = true;
      logger.info(
        { devicePort: config.DEVICE_HTTP_PORT, mgmtPort: config.MGMT_PORT, env: config.NODE_ENV, queue: rabbitQueue.isEnabled() ? "rabbitmq" : "postgres-outbox" },
        "gateway started"
      );
    },
    async stop() {
      scheduler.stop();
      clearInterval(gaugeTimer);
      await Promise.allSettled([rabbitQueue.close(), deviceApp.close(), mgmtApp.close(), pool.end()]);
      logger.info("gateway stopped");
    },
    deviceApp, mgmtApp,
  };
}
