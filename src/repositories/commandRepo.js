// Device command queue.
export function createCommandRepo(pool) {
  return {
    async enqueue({ deviceId, commandType, payload = {}, createdBy = null, ttlSeconds = 86400 }) {
      const { rows } = await pool.query(
        `INSERT INTO device_commands (device_id, command_type, command_payload, created_by, expires_at)
         VALUES ($1,$2,$3,$4, now() + ($5 || ' seconds')::interval)
         RETURNING *`,
        [deviceId, commandType, JSON.stringify(payload), createdBy, String(ttlSeconds)]
      );
      return rows[0];
    },
    async listByDevice(deviceId, limit = 100) {
      const { rows } = await pool.query(
        `SELECT * FROM device_commands WHERE device_id=$1 ORDER BY created_at DESC LIMIT $2`,
        [deviceId, limit]
      );
      return rows;
    },
    async byId(id) {
      const { rows } = await pool.query(`SELECT * FROM device_commands WHERE id=$1`, [id]);
      return rows[0] || null;
    },
    // Fetch queued commands for a polling device and mark them SENT atomically.
    async claimNext(deviceId) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          `SELECT * FROM device_commands
           WHERE device_id=$1 AND status='QUEUED' AND (expires_at IS NULL OR expires_at > now())
           ORDER BY created_at ASC LIMIT 5 FOR UPDATE SKIP LOCKED`,
          [deviceId]
        );
        const ids = rows.map((r) => r.id);
        if (ids.length) {
          await client.query(
            `UPDATE device_commands SET status='SENT', sent_at=now(), retry_count=retry_count+1 WHERE id = ANY($1)`,
            [ids]
          );
        }
        await client.query("COMMIT");
        return rows;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
    async acknowledge(id, result = {}) {
      const { rows } = await pool.query(
        `UPDATE device_commands SET status='ACKNOWLEDGED', acknowledged_at=now(), result=$2
         WHERE id=$1 RETURNING *`,
        [id, JSON.stringify(result)]
      );
      return rows[0] || null;
    },
    async complete(id, result = {}) {
      const { rows } = await pool.query(
        `UPDATE device_commands SET status='COMPLETED', completed_at=now(), result=$2 WHERE id=$1 RETURNING *`,
        [id, JSON.stringify(result)]
      );
      return rows[0] || null;
    },
    async fail(id, result = {}) {
      const { rows } = await pool.query(
        `UPDATE device_commands SET status='FAILED', completed_at=now(), result=$2 WHERE id=$1 RETURNING *`,
        [id, JSON.stringify(result)]
      );
      return rows[0] || null;
    },
    async retry(id) {
      const { rows } = await pool.query(
        `UPDATE device_commands SET status='QUEUED', sent_at=NULL, acknowledged_at=NULL, completed_at=NULL
         WHERE id=$1 AND status IN ('FAILED','EXPIRED','SENT') RETURNING *`,
        [id]
      );
      return rows[0] || null;
    },
    async expireStale() {
      await pool.query(
        `UPDATE device_commands SET status='EXPIRED'
         WHERE status IN ('QUEUED','SENT') AND expires_at IS NOT NULL AND expires_at < now()`
      );
    },
  };
}
