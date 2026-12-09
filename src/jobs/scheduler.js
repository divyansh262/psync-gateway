// Background scheduler. Runs periodic jobs on independent timers and tracks
// them for graceful shutdown. Each job is wrapped so one failure cannot stop the
// others.
export function createScheduler({ heartbeat, outbox, commandService, alertService, pool, config, logger }) {
  const timers = [];
  const wrap = (name, fn) => async () => {
    try {
      await fn();
    } catch (err) {
      logger.error({ job: name, err: err.message }, "scheduled job failed");
    }
  };

  return {
    start() {
      timers.push(setInterval(wrap("heartbeat.monitor", () => heartbeat.monitor()), config.HEARTBEAT_MONITOR_INTERVAL_MS));
      timers.push(setInterval(wrap("outbox.flush", () => outbox.flushOnce()), config.OUTBOX_INTERVAL_MS));
      timers.push(setInterval(wrap("commands.expire", () => commandService.expireStale()), config.COMMAND_DISPATCH_INTERVAL_MS));
      timers.push(setInterval(wrap("alerts.gauge", () => alertService.refreshGauge()), config.ALERTS_INTERVAL_MS));
      timers.push(setInterval(wrap("retention.cleanup", () => cleanup(config, pool, logger)), 6 * 60 * 60 * 1000));
      for (const t of timers) t.unref?.();
      logger.info({ jobs: timers.length }, "scheduler started");
    },
    stop() {
      for (const t of timers) clearInterval(t);
      timers.length = 0;
    },
  };
}

async function cleanup(config, pool, logger) {
  const { eventDays, heartbeatDays, telemetryDays } = config.retention;
  if (eventDays > 0) await pool.query(`DELETE FROM device_events WHERE received_at < now() - ($1 || ' days')::interval`, [String(eventDays)]);
  if (heartbeatDays > 0) await pool.query(`DELETE FROM device_heartbeats WHERE received_at < now() - ($1 || ' days')::interval`, [String(heartbeatDays)]);
  if (telemetryDays > 0) await pool.query(`DELETE FROM device_telemetry WHERE recorded_at < now() - ($1 || ' days')::interval`, [String(telemetryDays)]);
  logger.debug("retention cleanup complete");
}
