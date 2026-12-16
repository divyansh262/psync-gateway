// Attendance ingestion with idempotency, PIN-based member resolution,
// chronological ordering, timezone conversion, and durable forwarding to GymOS.
//
// Guarantees:
//   * A device retry never creates a duplicate (unique source_event_id).
//   * Unknown PINs trigger an automatic GymOS lookup (biometric_pin / member_code)
//     and fall back to `unmatched` for manual reconciliation if not found.
//   * Offline batch uploads are sorted chronologically so check-ins precede check-outs.
//   * Linking a PIN later automatically reconciles and forwards past unmatched punches.
import { deviceLocalToUtc } from "../../utils/time.js";
import { metrics } from "../../metrics/registry.js";

function sourceEventId(deviceSerial, p) {
  return `${deviceSerial}|${p.deviceUserId}|${p.timeRaw}|${p.verifyCode || ""}`;
}

function buildForwardPayload({ device, mapping, sid, deviceUserId, punchedAt, verifyMethod, punchState, workCode }) {
  return {
    source_event_id: sid,
    gym_id: device.gym_id,
    branch_id: device.branch_id,
    device_id: device.id,
    device_serial: device.serial_number,
    member_id: mapping.member_id,
    member_name: mapping.full_name || null,
    device_user_id: deviceUserId,
    punched_at: punchedAt instanceof Date ? punchedAt.toISOString() : new Date(punchedAt).toISOString(),
    verify_method: verifyMethod,
    punch_state: punchState || null,
    work_code: workCode || null,
    punch_mode: device.punch_mode || "toggle",
    debounce_seconds: device.debounce_seconds ?? 120,
    device_timezone: device.timezone || "Asia/Kolkata",
  };
}

export function createAttendanceService({
  deviceRepo, attendanceRepo, mappingRepo, outboxRepo, rabbitQueue, telemetryRepo, gymos, config, logger,
}) {
  // Device-only mode keeps punches local: no GymOS PIN lookups and no
  // forwarding jobs. The dashboard reads the stored rows directly.
  const syncEnabled = config?.GYMOS_SYNC_ENABLED !== false;
  // Short-lived negative cache so repeated unknown punches don't hammer GymOS.
  const unknownPinCache = new Map();
  const NEGATIVE_CACHE_TTL_MS = 15_000;

  async function resolveMappingWithPinFallback(device, deviceUserId) {
    const existing = await mappingRepo.resolve(device.id, deviceUserId);
    if (existing) return existing;

    if (!syncEnabled || !device.gym_id || typeof gymos?.resolveMemberByPin !== "function") {
      return null;
    }

    const cacheKey = `${device.gym_id}|${device.branch_id || ""}|${deviceUserId}`;
    const cachedAt = unknownPinCache.get(cacheKey);
    if (cachedAt && Date.now() - cachedAt < NEGATIVE_CACHE_TTL_MS) {
      return null;
    }

    try {
      const res = await gymos.resolveMemberByPin(device.gym_id, deviceUserId, device.branch_id);
      if (res?.ok && res.member?.id) {
        unknownPinCache.delete(cacheKey);
        const created = await mappingRepo.upsert({
          gymId: device.gym_id,
          branchId: device.branch_id,
          deviceId: device.id,
          deviceUserId,
          memberId: res.member.id,
          memberCode: res.member.member_code || null,
          fullName: res.member.full_name || null,
        });
        logger.info(
          { deviceId: device.id, deviceUserId, memberId: res.member.id },
          "auto-resolved device PIN to GymOS member"
        );
        return created || {
          member_id: res.member.id,
          full_name: res.member.full_name || null,
          member_code: res.member.member_code || null,
        };
      }
      unknownPinCache.set(cacheKey, Date.now());
    } catch (err) {
      logger.warn(
        { err: err.message, deviceId: device.id, deviceUserId },
        "pin auto-resolution lookup failed; retaining unmatched"
      );
    }
    return null;
  }

  async function reconcileUnmatched(device, deviceUserId, mapping) {
    if (
      !device?.id ||
      !mapping?.member_id ||
      typeof attendanceRepo.listUnmatchedByDeviceUser !== "function" ||
      typeof attendanceRepo.markMatched !== "function"
    ) {
      return 0;
    }
    const rows = await attendanceRepo.listUnmatchedByDeviceUser(device.id, String(deviceUserId));
    if (!rows.length) return 0;

    // Mark matched and enqueue delivery in one transaction. If either write
    // fails, the reconciliation is rolled back and GymOS never sees a row that
    // is matched but has no delivery job.
    const forwardPayloads = syncEnabled
      ? rows.map((r) => buildForwardPayload({
          device,
          mapping,
          sid: r.source_event_id,
          deviceUserId: r.device_user_id,
          punchedAt: r.punched_at,
          verifyMethod: r.verify_method,
          punchState: r.punch_state,
          workCode: r.work_code,
        }))
      : rows.map(() => null);
    await attendanceRepo.markMatched(rows.map((r) => r.id), mapping.member_id, forwardPayloads);
    logger.info(
      { deviceId: device.id, deviceUserId, count: rows.length, memberId: mapping.member_id },
      "reconciled previously unmatched attendance"
    );
    return rows.length;
  }

  return {
    reconcileUnmatched,

    async autoMapDeviceUsers({ device, deviceUsers, members }) {
      const byPin = new Map();
      const byCode = new Map();
      for (const m of members || []) {
        if (m.biometric_pin) {
          const k = String(m.biometric_pin).trim();
          if (k && !byPin.has(k)) byPin.set(k, m);
        }
        if (m.member_code) {
          const k = String(m.member_code).trim().toLowerCase();
          if (k && !byCode.has(k)) byCode.set(k, m);
        }
      }

      let mapped = 0;
      let reconciled = 0;
      let skipped = 0;
      for (const u of deviceUsers || []) {
        if (!u.device_user_id || u.linked_member_id) {
          skipped++;
          continue;
        }
        const pinKey = String(u.device_user_id).trim();
        const match = byPin.get(pinKey) || byCode.get(pinKey.toLowerCase()) || null;
        if (!match) {
          skipped++;
          continue;
        }
        const mapping = await mappingRepo.upsert({
          gymId: device.gym_id,
          branchId: device.branch_id,
          deviceId: device.id,
          deviceUserId: pinKey,
          memberId: match.id,
          memberCode: match.member_code || null,
          fullName: match.full_name || null,
        });
        mapped++;
        reconciled += await reconcileUnmatched(device, pinKey, mapping || { member_id: match.id, full_name: match.full_name });
      }
      return { mapped, reconciled, skipped };
    },

    // device: resolved device row. punches: parsed by adapter.
    async ingest(device, punches) {
      const summary = { received: punches.length, stored: 0, duplicate: 0, unmatched: 0, invalid: 0, failed: 0 };
      if (!device) return summary;
      const start = process.hrtime.bigint();
      metrics.attendanceReceived.inc({ manufacturer: device.manufacturer || "unknown" }, punches.length);

      const tz = device.timezone || "Asia/Kolkata";
      const prepared = punches.map((p) => ({
        raw: p,
        punchedAt: deviceLocalToUtc(p.timeRaw, tz) || p.punchedAtLocal,
      }));
      // Sort valid punches chronologically so offline backlogs deliver check-ins before check-outs.
      prepared.sort((a, b) => {
        const ta = a.punchedAt && !Number.isNaN(a.punchedAt.getTime()) ? a.punchedAt.getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.punchedAt && !Number.isNaN(b.punchedAt.getTime()) ? b.punchedAt.getTime() : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });

      for (const { raw: p, punchedAt } of prepared) {
        try {
          if (!punchedAt || Number.isNaN(punchedAt.getTime())) {
            summary.invalid++;
            metrics.attendanceProcessed.inc({ result: "invalid" });
            continue;
          }

          // 2. Resolve member mapping (local cache -> automatic GymOS PIN lookup).
          const mapping = await resolveMappingWithPinFallback(device, p.deviceUserId);
          const matchStatus = mapping ? "matched" : "unmatched";
          const sid = sourceEventId(device.serial_number, p);

          // 3. Build the delivery job first, then save the punch and its job
          // atomically. If the second write fails PostgreSQL rolls back both,
          // so a later retry is not mistaken for an already-delivered duplicate.
          const forwardPayload = syncEnabled && matchStatus === "matched"
            ? buildForwardPayload({
                device,
                mapping,
                sid,
                deviceUserId: p.deviceUserId,
                punchedAt,
                verifyMethod: p.verifyMethod,
                punchState: p.punchState,
                workCode: p.workcode,
              })
            : null;

          const { inserted } = await attendanceRepo.insertIdempotent({
            gymId: device.gym_id,
            branchId: device.branch_id,
            deviceId: device.id,
            deviceSerial: device.serial_number,
            memberId: mapping?.member_id || null,
            deviceUserId: p.deviceUserId,
            punchedAt,
            verifyMethod: p.verifyMethod,
            punchState: p.punchState || null,
            punchStatusCode: p.status || null,
            workCode: p.workcode || null,
            rawMeta: p.rawMeta || {},
            sourceEventId: sid,
            matchStatus,
            forwardPayload,
          });

          if (!inserted) {
            summary.duplicate++;
            metrics.attendanceProcessed.inc({ result: "duplicate" });
            continue;
          }

          await deviceRepo.markAttendance(device.id);
          await telemetryRepo.record(device.id, "attendance", { deviceUserId: p.deviceUserId, at: punchedAt.toISOString() }, "gateway");

          if (matchStatus === "matched") {
            summary.stored++;
            metrics.attendanceProcessed.inc({ result: "stored" });
            // Delivery is forwarded by the outbox worker from the job saved
            // alongside the punch above.
          } else {
            summary.unmatched++;
            metrics.attendanceProcessed.inc({ result: "unmatched" });
            logger.warn(
              { deviceId: device.id, serial: device.serial_number, deviceUserId: p.deviceUserId },
              "attendance unmatched - queued for reconciliation"
            );
          }
        } catch (err) {
          summary.failed++;
          metrics.attendanceProcessed.inc({ result: "failed" });
          logger.error({ err: err.message, deviceId: device.id }, "attendance ingest error");
        }
      }

      const secs = Number(process.hrtime.bigint() - start) / 1e9;
      metrics.attendanceLatency.observe(secs);
      logger.info({ deviceId: device.id, ...summary }, "attendance ingested");
      return summary;
    },
  };
}
