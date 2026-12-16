// Repository for device-reported biometric templates, operation logs, and attendance photos.
export function createDeviceDataRepo(pool) {
  return {
    async upsertBiometrics(deviceId, biometrics) {
      if (!biometrics || biometrics.length === 0) return 0;
      let count = 0;
      for (const b of biometrics) {
        if (!b.deviceUserId || !b.biometricType) continue;
        await pool.query(
          `INSERT INTO device_user_biometrics
             (device_id, device_user_id, biometric_type, bio_index, bio_no, valid, duress,
              major_ver, minor_ver, format, size_bytes, template_data, raw_meta, last_seen_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())
           ON CONFLICT (device_id, device_user_id, biometric_type, bio_index) DO UPDATE SET
             bio_no = COALESCE(EXCLUDED.bio_no, device_user_biometrics.bio_no),
             valid = EXCLUDED.valid,
             duress = EXCLUDED.duress,
             major_ver = COALESCE(EXCLUDED.major_ver, device_user_biometrics.major_ver),
             minor_ver = COALESCE(EXCLUDED.minor_ver, device_user_biometrics.minor_ver),
             format = COALESCE(EXCLUDED.format, device_user_biometrics.format),
             size_bytes = COALESCE(EXCLUDED.size_bytes, device_user_biometrics.size_bytes),
             template_data = COALESCE(EXCLUDED.template_data, device_user_biometrics.template_data),
             raw_meta = EXCLUDED.raw_meta,
             last_seen_at = now(),
             updated_at = now()`,
          [
            deviceId,
            String(b.deviceUserId),
            b.biometricType,
            String(b.bioIndex ?? "0"),
            b.bioNo ?? null,
            b.valid !== false,
            Boolean(b.duress),
            b.majorVer ?? null,
            b.minorVer ?? null,
            b.format ?? null,
            b.sizeBytes ?? null,
            b.templateData ?? null,
            JSON.stringify(b.rawMeta || {}),
          ]
        );
        count++;
      }
      return count;
    },

    async listBiometrics(deviceId, { deviceUserId, includeTemplate = false, limit = 500 } = {}) {
      const cols = includeTemplate
        ? `id, device_id, device_user_id, biometric_type, bio_index, bio_no, valid, duress, major_ver, minor_ver, format, size_bytes, template_data, raw_meta, last_seen_at, created_at, updated_at`
        : `id, device_id, device_user_id, biometric_type, bio_index, bio_no, valid, duress, major_ver, minor_ver, format, size_bytes, raw_meta, last_seen_at, created_at, updated_at`;
      const params = [deviceId];
      let clause = `WHERE device_id = $1`;
      if (deviceUserId) {
        params.push(deviceUserId);
        clause += ` AND device_user_id = $${params.length}`;
      }
      params.push(limit);
      const { rows } = await pool.query(
        `SELECT ${cols} FROM device_user_biometrics ${clause}
         ORDER BY device_user_id, biometric_type, bio_index LIMIT $${params.length}`,
        params
      );
      return rows;
    },

    async upsertOperationLogs(deviceId, logs) {
      if (!logs || logs.length === 0) return 0;
      let count = 0;
      for (const op of logs) {
        if (!op.opType) continue;
        const { rowCount } = await pool.query(
          `INSERT INTO device_operation_logs
             (device_id, op_type, op_name, op_who, occurred_at, value1, value2, value3, raw_meta)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (device_id, op_type, op_who, occurred_at, value1, value2, value3)
             WHERE occurred_at IS NOT NULL DO NOTHING`,
          [
            deviceId,
            String(op.opType),
            op.opName || null,
            String(op.opWho ?? "0"),
            op.occurredAt || null,
            String(op.value1 ?? "0"),
            String(op.value2 ?? "0"),
            String(op.value3 ?? "0"),
            JSON.stringify(op.rawMeta || {}),
          ]
        );
        count += rowCount;
      }
      return count;
    },

    async listOperationLogs(deviceId, { limit = 200, offset = 0 } = {}) {
      const { rows } = await pool.query(
        `SELECT l.id, l.device_id, l.op_type, l.op_name, l.op_who, l.occurred_at,
                l.value1, l.value2, l.value3, l.raw_meta, l.created_at,
                COALESCE(dm.full_name, du.name) AS operator_name,
                du.raw_name AS operator_raw_name
         FROM device_operation_logs l
         LEFT JOIN device_members dm ON dm.device_id = l.device_id AND dm.device_user_id = l.op_who
         LEFT JOIN device_users du ON du.device_id = l.device_id AND du.device_user_id = l.op_who
         WHERE l.device_id = $1
         ORDER BY l.occurred_at DESC NULLS LAST, l.id DESC
         LIMIT $2 OFFSET $3`,
        [deviceId, limit, offset]
      );
      return rows;
    },

    async upsertAttPhotos(deviceId, photos) {
      if (!photos || photos.length === 0) return 0;
      let count = 0;
      for (const p of photos) {
        await pool.query(
          `INSERT INTO device_attendance_photos
             (device_id, device_user_id, file_name, size_bytes, photo_data, punched_at, raw_meta)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (device_id, file_name) WHERE file_name IS NOT NULL DO UPDATE SET
             size_bytes = COALESCE(EXCLUDED.size_bytes, device_attendance_photos.size_bytes),
             photo_data = COALESCE(EXCLUDED.photo_data, device_attendance_photos.photo_data),
             punched_at = COALESCE(EXCLUDED.punched_at, device_attendance_photos.punched_at),
             raw_meta = EXCLUDED.raw_meta`,
          [
            deviceId,
            p.deviceUserId || null,
            p.fileName || null,
            p.sizeBytes ?? null,
            p.photoData || null,
            p.punchedAt || null,
            JSON.stringify(p.rawMeta || {}),
          ]
        );
        count++;
      }
      return count;
    },

    async listAttPhotos(deviceId, { limit = 100, offset = 0 } = {}) {
      const { rows } = await pool.query(
        `SELECT id, device_id, device_user_id, file_name, size_bytes, punched_at, raw_meta, created_at
         FROM device_attendance_photos
         WHERE device_id = $1
         ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [deviceId, limit, offset]
      );
      return rows;
    },
  };
}
