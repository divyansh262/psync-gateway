// Attendance staging + idempotency + delivery tracking.
export function createAttendanceRepo(pool) {
  return {
    // Returns { inserted: bool, row }. Idempotent on source_event_id.
    // The punch and its forwarding job are written in one transaction: a
    // failed outbox insert rolls back the punch, so the next retry is treated
    // as a new punch rather than an already-delivered duplicate.
    async insertIdempotent(rec) {
      const { rows } = await pool.query(
        `WITH inserted AS (
           INSERT INTO attendance_logs
             (gym_id, branch_id, device_id, device_serial, member_id, device_user_id,
              punched_at, verify_method, punch_state, punch_status_code, work_code, raw_meta,
              source_event_id, match_status, delivery_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'pending')
           ON CONFLICT (source_event_id) WHERE source_event_id IS NOT NULL DO NOTHING
           RETURNING id
         ), queued AS (
           INSERT INTO outbox (kind, payload)
           SELECT 'attendance', $15::jsonb
           FROM inserted
           WHERE $15::jsonb IS NOT NULL
         )
         SELECT id FROM inserted`,
        [
          rec.gymId || null,
          rec.branchId || null,
          rec.deviceId || null,
          rec.deviceSerial || null,
          rec.memberId || null,
          rec.deviceUserId || null,
          rec.punchedAt,
          rec.verifyMethod || null,
          rec.punchState || null,
          rec.punchStatusCode || null,
          rec.workCode || null,
          JSON.stringify(rec.rawMeta || {}),
          rec.sourceEventId || null,
          rec.matchStatus || "matched",
          rec.forwardPayload ? JSON.stringify(rec.forwardPayload) : null,
        ]
      );
      return { inserted: rows.length > 0, id: rows[0]?.id || null };
    },
    async listByDevice({ deviceId, limit = 100, offset = 0 }) {
      const { rows } = await pool.query(
        `SELECT a.id, a.gym_id, a.branch_id, a.device_id, a.device_serial, a.member_id, a.device_user_id,
                a.punched_at, a.verify_method, a.punch_state, a.punch_status_code, a.work_code, a.raw_meta,
                a.source_event_id, a.match_status, a.delivery_status, a.created_at,
                d.device_name,
                d.timezone AS device_timezone,
                COALESCE(dm.full_name, du.name) AS member_name,
                dm.full_name AS linked_member_name,
                dm.member_code AS member_code,
                du.name AS device_user_name,
                du.raw_name AS device_user_raw_name,
                du.card AS device_user_card
         FROM attendance_logs a
         LEFT JOIN devices d ON d.id = a.device_id
         LEFT JOIN device_members dm ON dm.device_id = a.device_id AND dm.device_user_id = a.device_user_id
         LEFT JOIN device_users du ON du.device_id = a.device_id AND du.device_user_id = a.device_user_id
         WHERE a.device_id=$1 ORDER BY a.punched_at DESC, a.created_at DESC LIMIT $2 OFFSET $3`,
        [deviceId, limit, offset]
      );
      return rows;
    },
    async listRecent({ gymId, deviceId, limit = 100, offset = 0 } = {}) {
      const params = [];
      const where = [];
      if (gymId) {
        params.push(gymId);
        where.push(`a.gym_id = $${params.length}`);
      }
      if (deviceId) {
        params.push(deviceId);
        where.push(`a.device_id = $${params.length}`);
      }
      const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT a.id, a.gym_id, a.branch_id, a.device_id, a.device_serial, a.member_id, a.device_user_id,
                a.punched_at, a.verify_method, a.punch_state, a.punch_status_code, a.work_code, a.raw_meta,
                a.match_status, a.delivery_status, a.created_at,
                d.device_name,
                d.timezone AS device_timezone,
                COALESCE(dm.full_name, du.name) AS member_name,
                dm.full_name AS linked_member_name,
                dm.member_code AS member_code,
                du.name AS device_user_name,
                du.raw_name AS device_user_raw_name,
                du.card AS device_user_card
         FROM attendance_logs a
         LEFT JOIN devices d ON d.id = a.device_id
         LEFT JOIN device_members dm ON dm.device_id = a.device_id AND dm.device_user_id = a.device_user_id
         LEFT JOIN device_users du ON du.device_id = a.device_id AND du.device_user_id = a.device_user_id
         ${clause} ORDER BY a.punched_at DESC, a.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return rows;
    },
    // Raw incoming feed: every stored punch, no gym/match/status filter and no
    // limit. Ordered by arrival so newly received check-ins appear at the top.
    async listIncoming() {
      const { rows } = await pool.query(
        `SELECT a.id, a.gym_id, a.branch_id, a.device_id, a.device_serial, a.member_id,
                a.device_user_id, a.punched_at, a.created_at, a.verify_method,
                a.punch_state, a.punch_status_code, a.work_code, a.raw_meta,
                a.source_event_id, a.match_status, a.delivery_status,
                d.device_name,
                d.timezone AS device_timezone,
                COALESCE(dm.full_name, du.name) AS member_name,
                dm.full_name AS linked_member_name,
                du.name AS device_user_name,
                du.raw_name AS device_user_raw_name
         FROM attendance_logs a
         LEFT JOIN devices d ON d.id = a.device_id
         LEFT JOIN device_members dm ON dm.device_id = a.device_id AND dm.device_user_id = a.device_user_id
         LEFT JOIN device_users du ON du.device_id = a.device_id AND du.device_user_id = a.device_user_id
         ORDER BY a.created_at DESC, a.id DESC`
      );
      return rows;
    },
    async listUnmatched({ gymId, deviceId, limit = 100, offset = 0 } = {}) {
      const params = [];
      const where = ["a.match_status = 'unmatched'"];
      if (gymId) { params.push(gymId); where.push(`a.gym_id = $${params.length}`); }
      if (deviceId) { params.push(deviceId); where.push(`a.device_id = $${params.length}`); }
      const clause = `WHERE ${where.join(" AND ")}`;
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT a.id, a.gym_id, a.branch_id, a.device_id, a.device_serial, a.member_id, a.device_user_id,
                a.punched_at, a.verify_method, a.punch_state, a.punch_status_code, a.work_code,
                a.match_status, a.delivery_status, a.created_at,
                d.device_name,
                d.timezone AS device_timezone,
                COALESCE(dm.full_name, du.name) AS member_name,
                dm.full_name AS linked_member_name,
                du.name AS device_user_name,
                du.raw_name AS device_user_raw_name,
                du.card AS device_user_card
         FROM attendance_logs a
         LEFT JOIN devices d ON d.id = a.device_id
         LEFT JOIN device_members dm ON dm.device_id = a.device_id AND dm.device_user_id = a.device_user_id
         LEFT JOIN device_users du ON du.device_id = a.device_id AND du.device_user_id = a.device_user_id
         ${clause} ORDER BY a.punched_at DESC, a.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return rows;
    },
    async listFailed({ gymId, deviceId, limit = 100, offset = 0 } = {}) {
      const params = [];
      const where = ["a.delivery_status = 'failed'"];
      if (gymId) { params.push(gymId); where.push(`a.gym_id = $${params.length}`); }
      if (deviceId) { params.push(deviceId); where.push(`a.device_id = $${params.length}`); }
      const clause = `WHERE ${where.join(" AND ")}`;
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT a.id, a.gym_id, a.branch_id, a.device_id, a.device_serial, a.member_id, a.device_user_id,
                a.punched_at, a.verify_method, a.punch_state, a.match_status, a.delivery_status, a.created_at,
                d.device_name,
                d.timezone AS device_timezone,
                COALESCE(dm.full_name, du.name) AS member_name,
                dm.full_name AS linked_member_name,
                du.name AS device_user_name,
                du.raw_name AS device_user_raw_name
         FROM attendance_logs a
         LEFT JOIN devices d ON d.id = a.device_id
         LEFT JOIN device_members dm ON dm.device_id = a.device_id AND dm.device_user_id = a.device_user_id
         LEFT JOIN device_users du ON du.device_id = a.device_id AND du.device_user_id = a.device_user_id
         ${clause} ORDER BY a.punched_at DESC, a.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return rows;
    },
    async summary({ gymId, deviceId } = {}) {
      const params = [];
      const where = [];
      if (gymId) { params.push(gymId); where.push(`gym_id = $${params.length}`); }
      if (deviceId) { params.push(deviceId); where.push(`device_id = $${params.length}`); }
      const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const { rows } = await pool.query(
        `SELECT
           count(*)::int AS total,
           count(*) FILTER (
             WHERE punched_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
           )::int AS today,
           count(*) FILTER (WHERE match_status='matched')::int AS matched,
           count(*) FILTER (WHERE match_status='unmatched')::int AS unmatched,
           count(*) FILTER (WHERE delivery_status='pending')::int AS pending,
           count(*) FILTER (WHERE delivery_status='delivered')::int AS delivered,
           count(*) FILTER (WHERE delivery_status='failed')::int AS failed,
           max(punched_at) AS last_punch
         FROM attendance_logs ${clause}`,
        params
      );
      return rows[0];
    },
    async statsByDevice(deviceId) {
      const { rows } = await pool.query(
        `SELECT
           count(*)::int AS total,
           count(*) FILTER (WHERE match_status='matched')::int AS matched,
           count(*) FILTER (WHERE match_status='unmatched')::int AS unmatched,
           count(*) FILTER (WHERE match_status='invalid')::int AS invalid,
           count(*) FILTER (WHERE delivery_status='delivered')::int AS delivered,
           count(*) FILTER (WHERE delivery_status='failed')::int AS failed,
           max(punched_at) AS last_punch
         FROM attendance_logs WHERE device_id=$1`,
        [deviceId]
      );
      return rows[0];
    },
    async countTodayByGym(gymId) {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM attendance_logs
         WHERE gym_id=$1 AND punched_at >= date_trunc('day', now())`,
        [gymId]
      );
      return rows[0].n;
    },
    async listUnmatchedByDeviceUser(deviceId, deviceUserId) {
      const { rows } = await pool.query(
        `SELECT id, gym_id, branch_id, device_id, device_serial, device_user_id,
                punched_at, verify_method, punch_state, work_code, source_event_id
         FROM attendance_logs
         WHERE device_id=$1 AND device_user_id=$2 AND match_status='unmatched'
         ORDER BY punched_at ASC, created_at ASC`,
        [deviceId, deviceUserId]
      );
      return rows;
    },
    // Mark previously unmatched rows and enqueue their delivery together.
    // forwardPayloads is aligned with ids; a null entry is not queued.
    async markMatched(ids, memberId, forwardPayloads = []) {
      if (!ids || ids.length === 0) return 0;
      const payloadByID = {};
      ids.forEach((id, i) => {
        if (forwardPayloads[i]) payloadByID[String(id)] = forwardPayloads[i];
      });
      const { rows } = await pool.query(
        `WITH marked AS (
           UPDATE attendance_logs
           SET member_id=$2, match_status='matched'
           WHERE id = ANY($1) AND match_status='unmatched'
           RETURNING id
         ), queued AS (
           INSERT INTO outbox (kind, payload)
           SELECT 'attendance', ($3::jsonb -> m.id::text)
           FROM marked m
           WHERE ($3::jsonb -> m.id::text) IS NOT NULL
         )
         SELECT id FROM marked`,
        [ids, memberId, JSON.stringify(payloadByID)]
      );
      return rows.length;
    },
  };
}
