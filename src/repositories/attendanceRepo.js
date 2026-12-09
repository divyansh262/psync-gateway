// Attendance staging + idempotency + delivery tracking.
export function createAttendanceRepo(pool) {
  return {
    // Returns { inserted: bool, row }. Idempotent on source_event_id.
    async insertIdempotent(rec) {
      const { rows } = await pool.query(
        `INSERT INTO attendance_logs
           (gym_id, branch_id, device_id, device_serial, member_id, device_user_id,
            punched_at, verify_method, source_event_id, match_status, delivery_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending')
         ON CONFLICT (source_event_id) WHERE source_event_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [
          rec.gymId || null, rec.branchId || null, rec.deviceId || null, rec.deviceSerial || null,
          rec.memberId || null, rec.deviceUserId || null, rec.punchedAt, rec.verifyMethod || null,
          rec.sourceEventId || null, rec.matchStatus || "matched",
        ]
      );
      return { inserted: rows.length > 0, id: rows[0]?.id || null };
    },
    async listByDevice({ deviceId, limit = 100, offset = 0 }) {
      const { rows } = await pool.query(
        `SELECT id, gym_id, branch_id, device_id, member_id, device_user_id, punched_at,
                verify_method, source_event_id, match_status, delivery_status, created_at
         FROM attendance_logs WHERE device_id=$1 ORDER BY punched_at DESC LIMIT $2 OFFSET $3`,
        [deviceId, limit, offset]
      );
      return rows;
    },
    async listUnmatched({ gymId, limit = 100, offset = 0 } = {}) {
      const params = [];
      let clause = `WHERE match_status = 'unmatched'`;
      if (gymId) { params.push(gymId); clause += ` AND gym_id = $${params.length}`; }
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT id, gym_id, branch_id, device_id, device_serial, device_user_id, punched_at, match_status, created_at
         FROM attendance_logs ${clause} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return rows;
    },
    async listFailed({ gymId, limit = 100, offset = 0 } = {}) {
      const params = [];
      let clause = `WHERE delivery_status = 'failed'`;
      if (gymId) { params.push(gymId); clause += ` AND gym_id = $${params.length}`; }
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT id, gym_id, branch_id, device_id, punched_at, created_at
         FROM attendance_logs ${clause} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return rows;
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
  };
}
