// Data access for devices, claims and status transitions.
const COLS = `id, gym_id, branch_id, serial_number, manufacturer, model, firmware_version,
  protocol, protocol_version, device_name, lan_ip, device_info, timezone,
  punch_mode, debounce_seconds, status, last_seen_at, last_heartbeat_at,
  last_attendance_at, last_success_at, source_ip, source_port, connection_attempts,
  failed_requests, consecutive_failures, expected_heartbeat_seconds, operating_hours,
  claimed_at, first_seen_at, created_at, updated_at`;

export function createDeviceRepo(pool) {
  return {
    async bySerial(serial) {
      const { rows } = await pool.query(`SELECT ${COLS} FROM devices WHERE serial_number = $1`, [serial]);
      return rows[0] || null;
    },
    async byId(id) {
      const { rows } = await pool.query(`SELECT ${COLS} FROM devices WHERE id = $1`, [id]);
      return rows[0] || null;
    },
    async list({ gymId, status, limit = 100, offset = 0 } = {}) {
      const where = [];
      const params = [];
      if (gymId) { params.push(gymId); where.push(`gym_id = $${params.length}`); }
      if (status) { params.push(status); where.push(`status = $${params.length}`); }
      const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT ${COLS} FROM devices ${clause} ORDER BY first_seen_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return rows;
    },
    async listDiscovered({ gymId, limit = 100, offset = 0 } = {}) {
      const params = [];
      let clause = `WHERE status IN ('DISCOVERED','UNCLAIMED')`;
      if (gymId) { params.push(gymId); clause += ` AND gym_id = $${params.length}`; }
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT ${COLS} FROM devices ${clause} ORDER BY last_seen_at DESC NULLS LAST LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return rows;
    },
    async upsertDiscovered({ serial, manufacturer, model, firmware, protocol, protocolVersion, deviceName, sourceIp, sourcePort }) {
      const { rows } = await pool.query(
        `INSERT INTO devices (serial_number, manufacturer, model, firmware_version, protocol,
            protocol_version, device_name, source_ip, source_port, status, last_seen_at, connection_attempts)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'DISCOVERED', now(), 1)
         ON CONFLICT (serial_number) DO UPDATE SET
            last_seen_at = now(),
            source_ip = EXCLUDED.source_ip,
            source_port = EXCLUDED.source_port,
            connection_attempts = devices.connection_attempts + 1,
            manufacturer = CASE
              WHEN EXCLUDED.manufacturer = 'eSSL' THEN 'eSSL'
              ELSE COALESCE(devices.manufacturer, EXCLUDED.manufacturer)
            END,
            model = CASE
              WHEN devices.model IN ('att', 'acc') THEN COALESCE(EXCLUDED.model, devices.device_name)
              ELSE COALESCE(devices.model, EXCLUDED.model)
            END,
            firmware_version = COALESCE(EXCLUDED.firmware_version, devices.firmware_version),
            protocol = COALESCE(EXCLUDED.protocol, devices.protocol),
            protocol_version = COALESCE(EXCLUDED.protocol_version, devices.protocol_version),
            device_name = COALESCE(EXCLUDED.device_name, devices.device_name),
            updated_at = now()
         RETURNING ${COLS}`,
        [serial, manufacturer || null, model || null, firmware || null, protocol || null,
         protocolVersion || null, deviceName || null, sourceIp || null, sourcePort || null]
      );
      return rows[0];
    },
    async touch({ id, sourceIp, sourcePort, endpoint, responseTimeMs, status }) {
      // Single atomic update of connectivity + heartbeat bookkeeping.
      const { rows } = await pool.query(
        `UPDATE devices SET
            last_seen_at = now(),
            last_success_at = now(),
            source_ip = COALESCE($2, source_ip),
            source_port = COALESCE($3, source_port),
            consecutive_failures = 0,
            status = CASE WHEN status IN ('DISCOVERED','UNCLAIMED') THEN status
                          WHEN status = 'DISABLED' THEN status
                          ELSE 'ACTIVE' END,
            updated_at = now()
         WHERE id = $1 RETURNING ${COLS}`,
        [id, sourceIp || null, sourcePort || null]
      );
      await pool.query(
        `INSERT INTO device_heartbeats (device_id, source_ip, endpoint, response_time_ms, status)
         VALUES ($1,$2,$3,$4,$5)`,
        [id, sourceIp || null, endpoint || null, responseTimeMs ?? null, status || "ok"]
      );
      return rows[0];
    },
    async recordFailure(id) {
      const { rows } = await pool.query(
        `UPDATE devices SET
            failed_requests = failed_requests + 1,
            consecutive_failures = consecutive_failures + 1,
            status = CASE WHEN consecutive_failures + 1 >= 5 THEN 'ERROR' ELSE status END,
            updated_at = now()
         WHERE id = $1 RETURNING ${COLS}`,
        [id]
      );
      return rows[0];
    },
    async markAttendance(id) {
      await pool.query(`UPDATE devices SET last_attendance_at = now(), updated_at = now() WHERE id = $1`, [id]);
    },
    async claim({ deviceId, gymId, branchId, claimedBy, claimMethod, claimToken }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Lock the device row so two gyms cannot claim concurrently.
        const dev = (
          await client.query(`SELECT id, status FROM devices WHERE id = $1 FOR UPDATE`, [deviceId])
        ).rows[0];
        if (!dev) throw Object.assign(new Error("Device not found"), { code: "NOT_FOUND" });
        if (dev.status === "DISABLED") throw Object.assign(new Error("Device disabled"), { code: "CONFLICT" });
        await client.query(
          `UPDATE devices SET gym_id=$2, branch_id=$3, status='CLAIMED', claimed_at=now(), updated_at=now() WHERE id=$1`,
          [deviceId, gymId, branchId || null]
        );
        await client.query(
          `INSERT INTO device_claims (device_id, gym_id, branch_id, claimed_by, claim_method, claim_token)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [deviceId, gymId, branchId || null, claimedBy || null, claimMethod || "admin", claimToken || null]
        );
        await client.query("COMMIT");
        return this.byId(deviceId);
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
    async setStatus(id, status) {
      const { rows } = await pool.query(
        `UPDATE devices SET status=$2, updated_at=now() WHERE id=$1 RETURNING ${COLS}`,
        [id, status]
      );
      return rows[0] || null;
    },
    async setConfig(id, { timezone, expectedHeartbeatSeconds, operatingHours, punchMode, debounceSeconds }) {
      const { rows } = await pool.query(
        `UPDATE devices SET
            timezone = COALESCE($2, timezone),
            expected_heartbeat_seconds = COALESCE($3, expected_heartbeat_seconds),
            operating_hours = COALESCE($4, operating_hours),
            punch_mode = COALESCE($5, punch_mode),
            debounce_seconds = COALESCE($6, debounce_seconds),
            updated_at = now()
         WHERE id=$1 RETURNING ${COLS}`,
        [
          id,
          timezone || null,
          expectedHeartbeatSeconds ?? null,
          operatingHours ? JSON.stringify(operatingHours) : null,
          punchMode || null,
          debounceSeconds ?? null,
        ]
      );
      return rows[0] || null;
    },
    async updateInfo(id, { firmware, model, deviceName, lanIp, deviceInfo } = {}) {
      const { rows } = await pool.query(
        `UPDATE devices SET
            firmware_version = COALESCE($2, firmware_version),
            model = CASE
              WHEN model IS NULL OR model IN ('att', 'acc') THEN COALESCE($3, $4, model)
              ELSE COALESCE($3, model)
            END,
            device_name = COALESCE($4, device_name),
            lan_ip = COALESCE($5, lan_ip),
            device_info = COALESCE(device_info, '{}'::jsonb) || COALESCE($6::jsonb, '{}'::jsonb),
            updated_at = now()
         WHERE id=$1 RETURNING ${COLS}`,
        [
          id,
          firmware || null,
          model || null,
          deviceName || null,
          lanIp || null,
          deviceInfo ? JSON.stringify(deviceInfo) : null,
        ]
      );
      return rows[0] || null;
    },
    async countByStatus() {
      const { rows } = await pool.query(`SELECT status, count(*)::int AS n FROM devices GROUP BY status`);
      return rows;
    },
    async allForMonitor() {
      const { rows } = await pool.query(
        `SELECT ${COLS} FROM devices WHERE status NOT IN ('DISABLED') AND last_seen_at IS NOT NULL`
      );
      return rows;
    },
  };
}
