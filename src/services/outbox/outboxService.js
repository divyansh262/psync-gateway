// Outbox delivery service: consumes attendance forwarding jobs from RabbitMQ
// (primary queue with retry/DLQ) and flushes any Postgres outbox fallback rows
// with bounded exponential backoff.
import { metrics } from "../../metrics/registry.js";

export function createOutboxService({ outboxRepo, rabbitQueue, gymos, config, logger }) {
  let running = false;
  // Device-only deployments keep punches local and never contact GymOS.
  const syncEnabled = config?.GYMOS_SYNC_ENABLED !== false;

  async function deliverAttendance(payload) {
    await gymos.pushAttendance(payload);
    if (payload?.source_event_id) {
      await outboxRepo.markDelivered(payload.source_event_id);
    }
  }

  async function startConsumer() {
    if (!syncEnabled) {
      logger.info("GymOS sync disabled; outbox consumer not started (device-only mode)");
      return;
    }
    if (!rabbitQueue?.isEnabled()) return;
    try {
      await rabbitQueue.startConsumer({
        async onMessage(payload) {
          try {
            await deliverAttendance(payload);
            metrics.gymosDelivery.inc({ result: "ok" });
          } catch (err) {
            metrics.gymosDelivery.inc({ result: err.code === "GYMOS_TIMEOUT" ? "timeout" : "error" });
            throw err;
          }
        },
        async onDeadLetter(payload, err, attempts) {
          if (payload?.source_event_id) {
            await outboxRepo.markAttendanceFailed(payload.source_event_id);
          }
          logger.error(
            { sourceEventId: payload?.source_event_id, attempts, err: err.message },
            "attendance delivery moved to rabbitmq DLQ"
          );
        },
      });
    } catch (err) {
      logger.warn({ err: err.message }, "rabbitmq consumer startup deferred; will auto-reconnect");
    }
  }

  async function flushOnce() {
    if (!syncEnabled) return { processed: 0, skipped: true };
    if (running) return { processed: 0, skipped: true };
    running = true;
    let processed = 0;
    try {
      const batch = await outboxRepo.claimBatch(config.OUTBOX_BATCH);
      for (const row of batch) {
        try {
          if (row.kind === "attendance") {
            if (rabbitQueue?.isEnabled() && rabbitQueue.status() === "up") {
              await rabbitQueue.publishAttendance(row.payload);
            } else {
              await deliverAttendance(row.payload);
              metrics.gymosDelivery.inc({ result: "ok" });
            }
          }
          await outboxRepo.delivered(row.id);
          processed++;
        } catch (err) {
          await outboxRepo.failed(row.id, err.message, config.OUTBOX_MAX_ATTEMPTS);
          metrics.gymosDelivery.inc({ result: err.code === "GYMOS_TIMEOUT" ? "timeout" : "error" });
          logger.warn({ outboxId: row.id, attempts: row.attempts + 1, err: err.message }, "outbox delivery failed");
        }
      }
      const [dbPending, rabbitPending] = await Promise.all([
        outboxRepo.pendingCount(),
        rabbitQueue?.isEnabled() ? rabbitQueue.queueDepth() : Promise.resolve(0),
      ]);
      metrics.outboxPending.set(dbPending + rabbitPending);
    } catch (err) {
      logger.error({ err: err.message }, "outbox flush error");
    } finally {
      running = false;
    }
    return { processed };
  }

  return { startConsumer, flushOnce };
}
