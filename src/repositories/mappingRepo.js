// Device-member mappings and alerts.
export function createMemberMappingRepo(pool) {
  return {
    async upsert({ gymId, branchId, deviceId, deviceUserId, memberId, memberCode, fullName }) {
      const { rows } = await pool.query(
        `INSERT INTO device_members (gym_id, branch_id, device_id, device_user_id, member_id, member_code, full_name, sync_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')
         ON CONFLICT (device_id, device_user_id) DO UPDATE SET
            member_id = EXCLUDED.member_id,
            member_code = EXCLUDED.member_code,
            full_name = EXCLUDED.full_name,
            gym_id = EXCLUDED.gym_id,
            branch_id = EXCLUDED.branch_id,
            sync_status = 'pending',
            updated_at = now()
         RETURNING *`,
        [gymId, branchId || null, deviceId, deviceUserId, memberId, memberCode || null, fullName || null]
      );
      return rows[0];
    },
    async resolve(deviceId, deviceUserId) {
      const { rows } = await pool.query(
        `SELECT * FROM device_members WHERE device_id=$1 AND device_user_id=$2`,
        [deviceId, deviceUserId]
      );
      return rows[0] || null;
    },
    async listByDevice(deviceId) {
      const { rows } = await pool.query(
        `SELECT * FROM device_members WHERE device_id=$1 ORDER BY device_user_id`,
        [deviceId]
      );
      return rows;
    },
    async delete(deviceId, deviceUserId) {
      await pool.query(`DELETE FROM device_members WHERE device_id=$1 AND device_user_id=$2`, [
        deviceId,
        deviceUserId,
      ]);
    },
    async markSynced(id) {
      await pool.query(`UPDATE device_members SET sync_status='synced', updated_at=now() WHERE id=$1`, [id]);
    },
  };
}

export function createAlertRepo(pool) {
  return {
    async open({ deviceId, gymId, branchId, alertType, severity, message }) {
      // Avoid duplicate open alerts of the same type for a device.
      const { rows } = await pool.query(
        `INSERT INTO device_alerts (device_id, gym_id, branch_id, alert_type, severity, message)
         SELECT $1,$2,$3,$4,$5,$6
         WHERE NOT EXISTS (
           SELECT 1 FROM device_alerts WHERE device_id=$1 AND alert_type=$4 AND status='open'
         )
         RETURNING *`,
        [deviceId || null, gymId || null, branchId || null, alertType, severity, message]
      );
      return rows[0] || null;
    },
    async resolve(alertType, deviceId) {
      await pool.query(
        `UPDATE device_alerts SET status='resolved', resolved_at=now()
         WHERE device_id=$1 AND alert_type=$2 AND status='open'`,
        [deviceId, alertType]
      );
    },
    async list({ gymId, status = "open", limit = 100 } = {}) {
      const params = [];
      let clause = "WHERE 1=1";
      if (gymId) { params.push(gymId); clause += ` AND gym_id=$${params.length}`; }
      if (status) { params.push(status); clause += ` AND status=$${params.length}`; }
      params.push(limit);
      const { rows } = await pool.query(
        `SELECT * FROM device_alerts ${clause} ORDER BY created_at DESC LIMIT $${params.length}`,
        params
      );
      return rows;
    },
    async countOpen() {
      const { rows } = await pool.query(
        `SELECT severity, count(*)::int AS n FROM device_alerts WHERE status='open' GROUP BY severity`
      );
      return rows;
    },
  };
}
