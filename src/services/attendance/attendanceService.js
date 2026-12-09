// Attendance ingestion with idempotency, member resolution, timezone conversion
// and durable forwarding to GymOS via the outbox.
//
// Guarantees:
//   * A device retry never creates a duplicate (unique source_event_id).
//   * Unknown members are retained as `unmatched` for reconciliation.
//   * Attendance is durably accepted (own DB) before the device is ACKed.
//   * Forwarding to GymOS is retried with bounded backoff via the outbox.
import { deviceLocalToUtc } from "../../utils/time.js";
import { metrics } from "../../metrics/registry.js";

function sourceEventId(deviceSerial, p) {
  return `${deviceSerial}|${p.deviceUserId}|${p.timeRaw}|${p.verifyCode || ""}`;
}

export function createAttendanceService({
  deviceRepo, attendanceRepo, mappingRepo, outboxRepo, rabbitQueue, telemetryRepo, logger,
}) {
  return {
    // device: resolved device row. punches: parsed by adapter.
    async ingest(device, punches) {
      const summary = { received: punches.length, stored: 0, duplicate: 0, unmatched: 0, invalid: 0, failed: 0 };
      if (!device) return summary;
      const start = process.hrtime.bigint();
      metrics.attendanceReceived.inc({ manufacturer: device.manufacturer || "unknown" }, punches.length);

      for (const p of punches) {
        try {
          // 1. Convert device-local punch time to UTC using device timezone.
          const punchedAt = deviceLocalToUtc(p.timeRaw, device.timezone || "Asia/Kolkata") || p.punchedAtLocal;
          if (!punchedAt || Number.isNaN(punchedAt.getTime())) {
            summary.invalid++;
            metrics.attendanceProcessed.inc({ result: "invalid" });
            continue;
          }

          // 2. Resolve member mapping.
          const mapping = await mappingRepo.resolve(device.id, p.deviceUserId);
          const matchStatus = mapping ? "matched" : "unmatched";
          const sid = sourceEventId(device.serial_number, p);

          // 3. Idempotent insert.
          const { inserted } = await attendanceRepo.insertIdempotent({
            gymId: device.gym_id,
            branchId: device.branch_id,
            deviceId: device.id,
            deviceSerial: device.serial_number,
            memberId: mapping?.member_id || null,
            deviceUserId: p.deviceUserId,
            punchedAt,
            verifyMethod: p.verifyMethod,
            sourceEventId: sid,
            matchStatus,
          });

          if (!inserted) {
            summary.duplicate++;
            metrics.attendanceProcessed.inc({ result: "duplicate" });
            continue;
          }

          if (matchStatus === "matched") {
            summary.stored++;
            metrics.attendanceProcessed.inc({ result: "stored" });
            // 4. Durably enqueue forwarding to GymOS (RabbitMQ primary, Postgres outbox fallback).
            const forwardPayload = {
              source_event_id: sid,
              gym_id: device.gym_id,
              branch_id: device.branch_id,
              device_id: device.id,
              device_serial: device.serial_number,
              member_id: mapping.member_id,
              device_user_id: p.deviceUserId,
              punched_at: punchedAt.toISOString(),
              verify_method: p.verifyMethod,
            };
            let publishedToRabbit = false;
            if (rabbitQueue?.isEnabled()) {
              try {
                await rabbitQueue.publishAttendance(forwardPayload);
                publishedToRabbit = true;
              } catch (err) {
                logger.warn(
                  { err: err.message, sourceEventId: sid },
                  "rabbitmq publish failed; falling back to postgres outbox"
                );
              }
            }
            if (!publishedToRabbit) {
              await outboxRepo.enqueue("attendance", forwardPayload);
            }
            await deviceRepo.markAttendance(device.id);
            await telemetryRepo.record(device.id, "attendance", { deviceUserId: p.deviceUserId, at: punchedAt.toISOString() }, "gateway");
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
