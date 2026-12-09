// Repository for users enrolled directly on biometric devices (pulled via OPERLOG/USERINFO).
export function createDeviceUserRepo(pool) {
  return {
    async upsertMany(deviceId, users) {
      if (!users || users.length === 0) return 0;
      let count = 0;
      for (const u of users) {
        if (!u.deviceUserId) continue;
        await pool.query(
          `INSERT INTO device_users (device_id, device_user_id, name, privilege, card, group_id, has_password, raw_meta, last_seen_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
           ON CONFLICT (device_id, device_user_id) DO UPDATE SET
             name = COALESCE(NULLIF(EXCLUDED.name, ''), device_users.name),
             privilege = COALESCE(EXCLUDED.privilege, device_users.privilege),
             card = COALESCE(NULLIF(EXCLUDED.card, ''), device_users.card),
             group_id = COALESCE(EXCLUDED.group_id, device_users.group_id),
             has_password = EXCLUDED.has_password,
             raw_meta = EXCLUDED.raw_meta,
             last_seen_at = now(),
             updated_at = now()`,
          [
            deviceId,
            u.deviceUserId,
            u.name || null,
            u.privilege ?? null,
            u.card || null,
            u.groupId || null,
            Boolean(u.hasPassword),
            JSON.stringify(u.rawMeta || {}),
          ]
        );
        count++;
      }
      return count;
    },
    async listByDevice(deviceId, limit = 500) {
      const { rows } = await pool.query(
        `SELECT id, device_id, device_user_id, name, privilege, card, group_id, has_password, last_seen_at, created_at, updated_at
         FROM device_users
         WHERE device_id = $1
         ORDER BY (CASE WHEN device_user_id ~ '^[0-9]+$' THEN device_user_id::bigint ELSE NULL END) NULLS LAST, device_user_id
         LIMIT $2`,
        [deviceId, limit]
      );
      return rows;
    },
  };
}
