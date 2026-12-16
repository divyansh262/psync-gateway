// Heartbeat + online/offline detection.
//
// A device is:
//   HEALTHY  - communicated within its expected interval
//   WARNING  - heartbeat delayed beyond expected interval
//   OFFLINE  - no valid communication for OFFLINE_AFTER_SECONDS (or a multiple
//              of the device's expected interval, whichever is larger)
//   ERROR    - repeated protocol/ingestion failures (handled via consecutive_failures)
//
// Thresholds are per-device (expected_heartbeat_seconds) with safe global
// fallbacks. Operating-hours awareness suppresses critical alerts outside a
// device's configured opening hours.
import { metrics } from "../../metrics/registry.js";

export function createHeartbeatService({ deviceRepo, heartbeatRepo, alertRepo, gymos, config, logger }) {
  const syncEnabled = config?.GYMOS_SYNC_ENABLED !== false;
  function expectedInterval(device) {
    const exp = device.expected_heartbeat_seconds;
    if (exp && exp >= config.HEARTBEAT_MIN_INTERVAL_SECONDS) {
      return Math.min(exp, config.HEARTBEAT_MAX_INTERVAL_SECONDS);
    }
    return config.OFFLINE_AFTER_SECONDS;
  }

  function withinOperatingHours(device, at = new Date()) {
    const oh = device.operating_hours;
    if (!oh || !oh.enabled) return true;
    // oh: { enabled, open:"06:00", close:"23:00", tz }
    try {
      const tz = oh.tz || device.timezone || "Asia/Kolkata";
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false,
      }).formatToParts(at).reduce((a, p) => (p.type !== "literal" ? (a[p.type] = p.value, a) : a), {});
      const cur = `${parts.hour}:${parts.minute}`;
      return cur >= oh.open && cur <= oh.close;
    } catch {
      return true;
    }
  }

  return {
    expectedInterval,
    withinOperatingHours,

    // Run periodically: detect offline / warning transitions and raise/resolve alerts.
    async monitor() {
      const devices = await deviceRepo.allForMonitor();
      const now = Date.now();
      let online = 0;
      for (const d of devices) {
        const last = d.last_success_at || d.last_seen_at;
        if (!last) continue;
        const gapMs = now - new Date(last).getTime();
        const expectedMs = expectedInterval(d) * 1000;
        const offlineMs = Math.max(config.OFFLINE_AFTER_SECONDS * 1000, expectedMs * config.HEARTBEAT_GRACE_MULTIPLIER);

        if (gapMs <= expectedMs) {
          online++;
          if (d.status === "OFFLINE" || d.status === "ERROR") {
            await deviceRepo.setStatus(d.id, "ACTIVE");
            await alertRepo.resolve("offline", d.id);
            await alertRepo.resolve("error", d.id);
          }
          continue;
        }

        if (gapMs >= offlineMs) {
          if (d.status !== "OFFLINE") {
            await deviceRepo.setStatus(d.id, "OFFLINE");
            const inHours = withinOperatingHours(d);
            await alertRepo.open({
              deviceId: d.id, gymId: d.gym_id, branchId: d.branch_id,
              alertType: "offline",
              severity: inHours ? "critical" : "warning",
              message: inHours
                ? `Device ${d.serial_number} offline for ${Math.round(gapMs / 1000)}s during operating hours`
                : `Device ${d.serial_number} offline outside operating hours`,
            });
            logger.warn({ deviceId: d.id, serial: d.serial_number, gapSec: Math.round(gapMs / 1000) }, "device offline");
            if (syncEnabled) {
              gymos.notifyDeviceStatus({ device_id: d.id, gym_id: d.gym_id, status: "OFFLINE" });
            }
          }
        } else if (gapMs > expectedMs && d.status === "ACTIVE") {
          await deviceRepo.setStatus(d.id, "ACTIVE"); // stay active but could warn
        }
      }
      metrics.devicesOnline.set(online);
      return { checked: devices.length, online };
    },

    async recentIntervals(deviceId) {
      return heartbeatRepo.intervals(deviceId);
    },
  };
}
