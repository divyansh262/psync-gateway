// Health service: aggregates the four distinct conditions the dashboard must
// distinguish (gateway / device connected / communicating / sync ok) plus
// per-device health and statistics.

export function createHealthService({ deviceRepo, attendanceRepo, telemetryRepo, heartbeatRepo, alertRepo, pool, rabbitQueue, config, startedAt }) {
  const syncEnabled = config?.GYMOS_SYNC_ENABLED !== false;
  async function gateway() {
    let db = false;
    try {
      await pool.query("SELECT 1");
      db = true;
    } catch { db = false; }
    // In device-only mode no delivery queue is used at all.
    const queueStatus = !syncEnabled
      ? "disabled"
      : rabbitQueue?.isEnabled() ? rabbitQueue.status() : "up";
    return {
      status: db ? "ok" : "degraded",
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      database: db ? "up" : "down",
      queue: {
        driver: syncEnabled && rabbitQueue?.isEnabled() ? "rabbitmq" : "none",
        status: queueStatus,
      },
      memory: { rss: process.memoryUsage().rss, heapUsed: process.memoryUsage().heapUsed },
      pid: process.pid,
      node: process.version,
    };
  }

  async function deviceHealth(deviceId) {
    const device = await deviceRepo.byId(deviceId);
    if (!device) return null;
    const [stats, telemetry, heartbeats, alerts] = await Promise.all([
      attendanceRepo.statsByDevice(deviceId),
      telemetryRepo.list(deviceId, 50),
      heartbeatRepo.recent(deviceId, 20),
      alertRepo.list({ status: "open", limit: 100 }),
    ]);
    const last = device.last_success_at || device.last_seen_at;
    const gapSec = last ? Math.round((Date.now() - new Date(last).getTime()) / 1000) : null;
    return {
      device: {
        id: device.id, serial: device.serial_number, manufacturer: device.manufacturer,
        model: device.model, firmware: device.firmware_version, protocol: device.protocol,
        protocolVersion: device.protocol_version, deviceName: device.device_name,
        lanIp: device.lan_ip, deviceInfo: device.device_info || {},
        gymId: device.gym_id, branchId: device.branch_id, status: device.status,
        timezone: device.timezone, lastSeenAt: device.last_seen_at,
        lastHeartbeatAt: device.last_heartbeat_at, lastAttendanceAt: device.last_attendance_at,
        lastSuccessAt: device.last_success_at, secondsSinceContact: gapSec,
        consecutiveFailures: device.consecutive_failures, failedRequests: device.failed_requests,
        connectionAttempts: device.connection_attempts,
      },
      // Four distinct conditions:
      conditions: {
        gateway: "online",
        deviceConnected: Boolean(device.last_seen_at),
        deviceCommunicating: gapSec != null && gapSec <= 300,
        // Device-only mode has nothing to sync; stored punches are current.
        attendanceSyncOk: syncEnabled ? (stats.delivered > 0 || stats.total === 0) : true,
      },
      attendance: stats,
      telemetry,
      heartbeats,
      alerts: alerts.filter((a) => a.device_id === deviceId),
    };
  }

  async function statistics(deviceId) {
    const [att, hb] = await Promise.all([
      attendanceRepo.statsByDevice(deviceId),
      heartbeatRepo.recent(deviceId, 200),
    ]);
    const rtts = hb.map((h) => h.response_time_ms).filter((x) => x != null);
    const avg = rtts.length ? Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length) : null;
    return { attendance: att, avgResponseMs: avg, heartbeatSamples: hb.length };
  }

  return { gateway, deviceHealth, statistics };
}
