// Versioned management API (GymOS -> gateway). All routes require the
// management token. These are application routes, NOT device firmware endpoints.
import { z } from "zod";
import { Errors } from "../utils/errors.js";

const claimSchema = z.object({
  device_id: z.string().uuid(),
  gym_id: z.string().uuid(),
  branch_id: z.string().uuid().optional().nullable(),
  claim_token: z.string().optional(),
});

const configSchema = z.object({
  timezone: z.string().optional(),
  expected_heartbeat_seconds: z.number().int().positive().optional(),
  punch_mode: z.enum(["toggle", "in_only", "out_only", "device_state"]).optional(),
  debounce_seconds: z.number().int().min(0).max(3600).optional(),
  operating_hours: z
    .object({ enabled: z.boolean(), open: z.string(), close: z.string(), tz: z.string().optional() })
    .optional(),
});

const commandSchema = z.object({
  command_type: z.enum([
    "set_time",
    "read_info",
    "pull_options",
    "reset_stamps",
    "pull_logs",
    "check",
    "pull_attendance",
    "pull_users",
    "pull_biodata",
    "pull_userpic",
    "reboot",
    "sync_users",
    "delete_user",
    "disable_user",
    "enable_user",
    "clear_logs",
    "raw",
  ]),
  payload: z.record(z.any()).default({}),
});

const mappingSchema = z.object({
  device_user_id: z.string().min(1),
  member_id: z.string().uuid(),
  member_code: z.string().optional(),
  full_name: z.string().optional(),
});

export default async function apiRoutes(app, opts) {
  const {
    config, health, deviceRegistry, discovery, attendance, attendanceRepo, telemetryRepo,
    heartbeatRepo, eventRepo, commandService, alertService, mappingRepo, deviceUserRepo, deviceDataRepo, deviceRepo, gymos, healthService,
  } = opts;
  const syncEnabled = config?.GYMOS_SYNC_ENABLED !== false;

  // Health endpoints are registered on the management instance (public) in
  // app.js, NOT here, so they are not behind management auth.

  // Everything below requires management auth.
  app.addHook("preHandler", app.requireManagementAuth);

  // ---- Discovery / devices ----
  app.get("/api/v1/devices/discovered", async (req) => {
    const q = z.object({ gym_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().default(0) }).parse(req.query);
    return { devices: await discovery.listDiscovered({ gymId: q.gym_id, limit: q.limit, offset: q.offset }) };
  });

  app.get("/api/v1/devices", async (req) => {
    const q = z.object({ gym_id: z.string().uuid().optional(), status: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().default(0) }).parse(req.query);
    return { devices: await deviceRegistry.list({ gymId: q.gym_id, status: q.status, limit: q.limit, offset: q.offset }) };
  });

  app.get("/api/v1/devices/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { device: await deviceRegistry.get(id) };
  });

  app.post("/api/v1/devices/claim", async (req) => {
    const body = claimSchema.parse(req.body);
    const device = await deviceRegistry.claim({
      deviceId: body.device_id, gymId: body.gym_id, branchId: body.branch_id ?? null,
      claimedBy: req.auth?.userId || null, claimToken: body.claim_token,
    });
    return { device };
  });

  app.post("/api/v1/devices/:id/disable", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { device: await deviceRegistry.disable(id, req.auth?.userId || null) };
  });

  app.post("/api/v1/devices/:id/reassign", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ gym_id: z.string().uuid(), branch_id: z.string().uuid().optional().nullable() }).parse(req.body);
    return { device: await deviceRegistry.reassign({ deviceId: id, gymId: body.gym_id, branchId: body.branch_id ?? null, approvedBy: req.auth?.userId || null }) };
  });

  app.patch("/api/v1/devices/:id/config", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = configSchema.parse(req.body);
    return {
      device: await deviceRegistry.setConfig(id, {
        timezone: body.timezone,
        expectedHeartbeatSeconds: body.expected_heartbeat_seconds,
        operatingHours: body.operating_hours,
        punchMode: body.punch_mode,
        debounceSeconds: body.debounce_seconds,
      }),
    };
  });

  // ---- Telemetry ----
  app.get("/api/v1/devices/:id/telemetry", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { telemetry: await telemetryRepo.list(id) };
  });
  app.get("/api/v1/devices/:id/heartbeats", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { heartbeats: await heartbeatRepo.recent(id) };
  });
  app.get("/api/v1/devices/:id/events", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { events: await eventRepo.list(id) };
  });
  app.get("/api/v1/devices/:id/health", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const h = await healthService.deviceHealth(id);
    if (!h) throw Errors.notFound("Device not found");
    return h;
  });
  app.get("/api/v1/devices/:id/statistics", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return healthService.statistics(id);
  });

  // ---- Attendance ----
  app.get("/api/v1/devices/:id/attendance", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().default(0) }).parse(req.query);
    return { attendance: await attendanceRepo.listByDevice({ deviceId: id, ...q }) };
  });
  app.get("/api/v1/attendance/summary", async (req) => {
    const q = z.object({ gym_id: z.string().uuid().optional(), device_id: z.string().uuid().optional() }).parse(req.query);
    return { summary: await attendanceRepo.summary({ gymId: q.gym_id, deviceId: q.device_id }) };
  });
  app.get("/api/v1/attendance", async (req) => {
    const q = z.object({ gym_id: z.string().uuid().optional(), device_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().default(0) }).parse(req.query);
    return { attendance: await attendanceRepo.listRecent({ gymId: q.gym_id, deviceId: q.device_id, limit: q.limit, offset: q.offset }) };
  });
  // Unfiltered incoming feed — every punch as it arrives from a device.
  app.get("/api/v1/attendance/incoming", async () => {
    return { attendance: await attendanceRepo.listIncoming() };
  });
  app.get("/api/v1/attendance/unmatched", async (req) => {
    const q = z.object({ gym_id: z.string().uuid().optional(), device_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().default(0) }).parse(req.query);
    return { attendance: await attendanceRepo.listUnmatched({ gymId: q.gym_id, deviceId: q.device_id, limit: q.limit, offset: q.offset }) };
  });
  app.get("/api/v1/attendance/failed", async (req) => {
    const q = z.object({ gym_id: z.string().uuid().optional(), device_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().default(0) }).parse(req.query);
    return { attendance: await attendanceRepo.listFailed({ gymId: q.gym_id, deviceId: q.device_id, limit: q.limit, offset: q.offset }) };
  });

  // ---- Enrolled users, biometrics, operation logs & photos reported by device ----
  app.get("/api/v1/devices/:id/users", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { users: deviceUserRepo ? await deviceUserRepo.listByDevice(id) : [] };
  });
  app.patch("/api/v1/devices/:id/users/:deviceUserId", async (req) => {
    const { id, deviceUserId } = z.object({
      id: z.string().uuid(),
      deviceUserId: z.string().min(1),
    }).parse(req.params);
    const body = z.object({ name: z.string().trim().max(120).nullable().optional() }).parse(req.body || {});
    await deviceRegistry.get(id);
    if (!deviceUserRepo) throw Errors.notFound("Device users not enabled");
    const user = await deviceUserRepo.updateName(id, deviceUserId, body.name ?? null);
    if (!user) throw Errors.notFound("Device user not found");
    return { user };
  });
  app.get("/api/v1/devices/:id/biometrics", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({
      user_id: z.string().optional(),
      include_template: z.coerce.boolean().default(false),
      limit: z.coerce.number().int().min(1).max(500).default(500),
    }).parse(req.query);
    return {
      biometrics: deviceDataRepo
        ? await deviceDataRepo.listBiometrics(id, {
            deviceUserId: q.user_id,
            includeTemplate: q.include_template,
            limit: q.limit,
          })
        : [],
    };
  });
  app.get("/api/v1/devices/:id/operation-logs", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({
      limit: z.coerce.number().int().min(1).max(500).default(200),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    return {
      operation_logs: deviceDataRepo ? await deviceDataRepo.listOperationLogs(id, q) : [],
    };
  });
  app.get("/api/v1/devices/:id/photos", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({
      limit: z.coerce.number().int().min(1).max(200).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    return {
      photos: deviceDataRepo ? await deviceDataRepo.listAttPhotos(id, q) : [],
    };
  });
  app.post("/api/v1/devices/:id/sync", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const createdBy = req.auth?.userId || null;
    const cmds = [];
    // ADMS devices push new ATTLOG on their own, while DATA QUERY USERINFO /
    // INFO / CHECK bootstrap device metadata and enrolled users.
    for (const [commandType, payload] of [
      ["read_info", {}],
      ["pull_users", {}],
      ["pull_logs", {}],
      ["check", {}],
    ]) {
      cmds.push(await commandService.enqueue({ deviceId: id, commandType, payload, createdBy }));
    }
    return { commands: cmds };
  });
  app.post("/api/v1/devices/:id/pull-attendance", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({ start_time: z.string().optional(), end_time: z.string().optional() }).parse(req.body || {});
    const createdBy = req.auth?.userId || null;
    const cmds = [];
    const pullPayload = {};
    if (q.start_time) pullPayload.startTime = q.start_time;
    if (q.end_time) pullPayload.endTime = q.end_time;
    for (const [commandType, payload] of [
      ["reset_stamps", { table: "attlog" }],
      ["pull_attendance", pullPayload],
      ["check", {}],
    ]) {
      cmds.push(await commandService.enqueue({ deviceId: id, commandType, payload, createdBy }));
    }
    return { commands: cmds };
  });

  // ---- Member mapping (device_user_id <-> GymOS member) ----
  app.get("/api/v1/devices/:id/members", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { mappings: await mappingRepo.listByDevice(id) };
  });
  app.post("/api/v1/devices/:id/members", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const device = await deviceRegistry.get(id);
    if (!device.gym_id) {
      throw Errors.conflict("Device must be claimed to a gym before mapping members");
    }
    const body = mappingSchema.parse(req.body);
    const m = await mappingRepo.upsert({
      gymId: device.gym_id, branchId: device.branch_id, deviceId: id,
      deviceUserId: body.device_user_id, memberId: body.member_id,
      memberCode: body.member_code, fullName: body.full_name,
    });
    const reconciled = attendance ? await attendance.reconcileUnmatched(device, body.device_user_id, m) : 0;
    return { mapping: m, reconciled };
  });
  app.post("/api/v1/devices/:id/auto-map", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const device = await deviceRegistry.get(id);
    if (!device.gym_id) {
      throw Errors.conflict("Device must be claimed to a gym before auto-mapping members");
    }
    const [deviceUsers, gymMembersRes] = await Promise.all([
      deviceUserRepo ? deviceUserRepo.listByDevice(id) : Promise.resolve([]),
      syncEnabled ? gymos.listMembers(device.gym_id, device.branch_id) : Promise.resolve({ members: [] }),
    ]);
    const members = gymMembersRes?.members || [];
    const result = attendance
      ? await attendance.autoMapDeviceUsers({ device, deviceUsers, members })
      : { mapped: 0, reconciled: 0, skipped: deviceUsers.length };
    return { ok: true, ...result };
  });
  app.delete("/api/v1/devices/:id/members/:userId", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { userId } = z.object({ userId: z.string().min(1) }).parse(req.params);
    await mappingRepo.delete(id, userId);
    return { ok: true };
  });

  // ---- Commands ----
  app.get("/api/v1/devices/:id/commands", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { commands: await commandService.list(id) };
  });
  app.post("/api/v1/devices/:id/commands", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = commandSchema.parse(req.body);
    const cmd = await commandService.enqueue({ deviceId: id, commandType: body.command_type, payload: body.payload, createdBy: req.auth?.userId || null });
    return { command: cmd };
  });
  app.get("/api/v1/commands/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { command: await commandService.get(id) };
  });
  app.post("/api/v1/commands/:id/retry", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { command: await commandService.retry(id) };
  });

  // ---- Monitoring ----
  app.get("/api/v1/metrics", async (_req, reply) => {
    const { register } = await import("../metrics/registry.js");
    reply.type(register.contentType);
    return register.metrics();
  });
  app.get("/api/v1/alerts", async (req) => {
    const q = z.object({ gym_id: z.string().uuid().optional(), status: z.string().default("open") }).parse(req.query);
    return { alerts: await alertService.list({ gymId: q.gym_id, status: q.status }) };
  });

  // ---- GymOS member directory (proxy for mapping UI) ----
  app.get("/api/v1/gymos/members", async (req) => {
    const q = z.object({ gym_id: z.string().uuid(), branch_id: z.string().uuid().optional() }).parse(req.query);
    if (!syncEnabled) return { members: [], syncDisabled: true };
    return gymos.listMembers(q.gym_id, q.branch_id);
  });
}
