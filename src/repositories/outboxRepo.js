// Durable outbox for forwarding attendance to GymOS.
export function createOutboxRepo(pool) {
  return {
    async enqueue(kind, payload) {
      const { rows } = await pool.query(
        `INSERT INTO outbox (kind, payload) VALUES ($1,$2) RETURNING id`,
        [kind, JSON.stringify(payload)]
      );
      return rows[0].id;
    },
    async claimBatch(limit) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          `SELECT id, kind, payload, attempts FROM outbox
           WHERE status='pending' AND next_attempt_at <= now()
           ORDER BY id ASC LIMIT $1 FOR UPDATE SKIP LOCKED`,
          [limit]
        );
        const ids = rows.map((r) => r.id);
        if (ids.length) {
          await client.query(
            `UPDATE outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '30 seconds' WHERE id = ANY($1)`,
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
    async delivered(id) {
      await pool.query(`UPDATE outbox SET status='delivered', delivered_at=now() WHERE id=$1`, [id]);
    },
    async markDelivered(sourceEventId) {
      await pool.query(
        `UPDATE attendance_logs SET delivery_status='delivered' WHERE source_event_id=$1 AND delivery_status='pending'`,
        [sourceEventId]
      );
    },
    async markAttendanceFailed(sourceEventId) {
      await pool.query(
        `UPDATE attendance_logs SET delivery_status='failed' WHERE source_event_id=$1 AND delivery_status='pending'`,
        [sourceEventId]
      );
    },
    async failed(id, error, maxAttempts) {
      await pool.query(
        `UPDATE outbox SET
            status = CASE WHEN attempts >= $3 THEN 'failed' ELSE 'pending' END,
            last_error = $2,
            next_attempt_at = now() + (least(attempts,10) * interval '30 seconds')
         WHERE id=$1`,
        [id, String(error).slice(0, 500), maxAttempts]
      );
    },
    async pendingCount() {
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM outbox WHERE status='pending'`);
      return rows[0].n;
    },
  };
}
