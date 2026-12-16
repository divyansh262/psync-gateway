// Repository for users enrolled directly on biometric devices (pulled via OPERLOG/USERINFO).
export function createDeviceUserRepo(pool) {
  return {
    async upsertMany(deviceId, users) {
      if (!users || users.length === 0) return 0;
      let count = 0;
      for (const u of users) {
        if (!u.deviceUserId) continue;
        await pool.query(
          `INSERT INTO device_users (device_id, device_user_id, name, raw_name, privilege, card, group_id, verify_type, has_password, raw_meta, last_seen_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
           ON CONFLICT (device_id, device_user_id) DO UPDATE SET
             name = COALESCE(NULLIF(EXCLUDED.name, ''), device_users.name),
             raw_name = COALESCE(NULLIF(EXCLUDED.raw_name, ''), device_users.raw_name),
             privilege = COALESCE(EXCLUDED.privilege, device_users.privilege),
             card = COALESCE(NULLIF(EXCLUDED.card, ''), device_users.card),
             group_id = COALESCE(EXCLUDED.group_id, device_users.group_id),
             verify_type = COALESCE(EXCLUDED.verify_type, device_users.verify_type),
             has_password = EXCLUDED.has_password,
             raw_meta = EXCLUDED.raw_meta,
             last_seen_at = now(),
             updated_at = now()`,
          [
            deviceId,
            u.deviceUserId,
            u.name || null,
            u.rawName || u.name || null,
            u.privilege ?? null,
            u.card || null,
            u.groupId || null,
            u.verifyType ?? null,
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
        `SELECT u.id, u.device_id, u.device_user_id, u.name, u.raw_name, u.privilege, u.card,
                u.group_id, u.verify_type, u.has_password, u.raw_meta,
                u.last_seen_at, u.created_at, u.updated_at,
                dm.member_id AS linked_member_id,
                dm.member_code AS linked_member_code,
                dm.full_name AS linked_full_name,
                COALESCE(bio.fingerprint_count, 0)::int AS fingerprint_count,
                COALESCE(bio.face_count, 0)::int AS face_count,
                COALESCE(bio.palm_count, 0)::int AS palm_count,
                COALESCE(bio.photo_count, 0)::int AS photo_count,
                COALESCE(bio.finger_ids, ARRAY[]::text[]) AS finger_ids,
                COALESCE(bio.biometric_types, ARRAY[]::text[]) AS biometric_types
         FROM device_users u
         LEFT JOIN device_members dm
           ON dm.device_id = u.device_id AND dm.device_user_id = u.device_user_id
         LEFT JOIN LATERAL (
           SELECT
             count(*) FILTER (WHERE biometric_type = 'fingerprint') AS fingerprint_count,
             count(*) FILTER (WHERE biometric_type = 'face') AS face_count,
             count(*) FILTER (WHERE biometric_type = 'palm') AS palm_count,
             count(*) FILTER (WHERE biometric_type = 'photo') AS photo_count,
             array_agg(DISTINCT bio_index) FILTER (WHERE biometric_type = 'fingerprint') AS finger_ids,
             array_agg(DISTINCT biometric_type) AS biometric_types
           FROM device_user_biometrics b
           WHERE b.device_id = u.device_id AND b.device_user_id = u.device_user_id
         ) bio ON true
         WHERE u.device_id = $1
         ORDER BY (CASE WHEN u.device_user_id ~ '^[0-9]+$' THEN u.device_user_id::bigint ELSE NULL END) NULLS LAST, u.device_user_id
         LIMIT $2`,
        [deviceId, limit]
      );
      return rows;
    },
    async updateName(deviceId, deviceUserId, name) {
      const trimmed = name ? String(name).trim() : null;
      const { rows } = await pool.query(
        `UPDATE device_users
         SET name = $3, updated_at = now()
         WHERE device_id = $1 AND device_user_id = $2
         RETURNING *`,
        [deviceId, String(deviceUserId), trimmed || null]
      );
      return rows[0] || null;
    },
  };
}
