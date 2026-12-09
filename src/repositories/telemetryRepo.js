// Telemetry samples, heartbeats and raw event audit.
export function createTelemetryRepo(pool) {
  return {
    async record(deviceId, metricType, value, source = "device") {
      await pool.query(
        `INSERT INTO device_telemetry (device_id, metric_type, metric_value, metric_source)
         VALUES ($1,$2,$3,$4)`,
        [deviceId, metricType, value === undefined ? null : JSON.stringify(value), source]
      );
    },
    async latest(deviceId, metricType) {
      const { rows } = await pool.query(
        `SELECT metric_value, metric_source, recorded_at FROM device_telemetry
         WHERE device_id=$1 AND metric_type=$2 ORDER BY recorded_at DESC LIMIT 1`,
        [deviceId, metricType]
      );
      return rows[0] || null;
    },
    async list(deviceId, limit = 200) {
      const { rows } = await pool.query(
        `SELECT metric_type, metric_value, metric_source, recorded_at FROM device_telemetry
         WHERE device_id=$1 ORDER BY recorded_at DESC LIMIT $2`,
        [deviceId, limit]
      );
      return rows;
    },
  };
}

export function createHeartbeatRepo(pool) {
  return {
    async recent(deviceId, limit = 100) {
      const { rows } = await pool.query(
        `SELECT received_at, source_ip, endpoint, response_time_ms, status
         FROM device_heartbeats WHERE device_id=$1 ORDER BY received_at DESC LIMIT $2`,
        [deviceId, limit]
      );
      return rows;
    },
    async intervals(deviceId, limit = 50) {
      // Compute gaps between consecutive heartbeats (ascending).
      const { rows } = await pool.query(
        `SELECT received_at, EXTRACT(EPOCH FROM received_at - lag(received_at) OVER (ORDER BY received_at))::numeric AS gap
         FROM (SELECT received_at FROM device_heartbeats WHERE device_id=$1 ORDER BY received_at DESC LIMIT $2) s
         ORDER BY received_at DESC`,
        [deviceId, limit]
      );
      return rows.map((r) => (r.gap == null ? null : Number(r.gap))).filter((g) => g != null && g > 0);
    },
  };
}

export function createEventRepo(pool) {
  return {
    async record(e) {
      await pool.query(
        `INSERT INTO device_events (device_id, request_id, event_type, endpoint, method, source_ip,
            protocol, processing_status, error_code, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          e.deviceId || null, e.requestId || null, e.eventType, e.endpoint || null, e.method || null,
          e.sourceIp || null, e.protocol || null, e.processingStatus || "received",
          e.errorCode || null, JSON.stringify(e.metadata || {}),
        ]
      );
    },
    async list(deviceId, limit = 100) {
      const { rows } = await pool.query(
        `SELECT id, request_id, event_type, endpoint, method, processing_status, error_code,
                metadata, received_at FROM device_events WHERE device_id=$1 ORDER BY received_at DESC LIMIT $2`,
        [deviceId, limit]
      );
      return rows;
    },
  };
}
