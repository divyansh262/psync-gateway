import { test } from "node:test";
import assert from "node:assert/strict";
import { createRabbitQueue } from "../../src/services/queue/rabbitQueue.js";
import { createAttendanceService } from "../../src/services/attendance/attendanceService.js";
import { createOutboxService } from "../../src/services/outbox/outboxService.js";
import { createLogger } from "../../src/logging/logger.js";

const logger = createLogger({ level: "silent" });

test("rabbitQueue reports disabled when RABBITMQ_URL is unset", async () => {
  const q = createRabbitQueue({ config: {}, logger });
  assert.equal(q.isEnabled(), false);
  assert.equal(q.status(), "disabled");
  assert.equal(await q.queueDepth(), 0);
  await q.close();
});

test("attendanceService hands the forward job to the atomic insert for matched punches", async () => {
  const inserted = [];

  const attendanceService = createAttendanceService({
    deviceRepo: { async markAttendance() {} },
    attendanceRepo: {
      async insertIdempotent(rec) {
        inserted.push(rec);
        return { inserted: true };
      },
    },
    mappingRepo: { async resolve() { return { member_id: "33333333-3333-3333-3333-333333333333" }; } },
    rabbitQueue: { isEnabled: () => true },
    telemetryRepo: { async record() {} },
    logger,
  });

  const device = { id: "dev-1", serial_number: "SN1", gym_id: "gym-1", branch_id: null, timezone: "Asia/Kolkata", manufacturer: "eSSL" };
  await attendanceService.ingest(device, [
    { deviceUserId: "101", timeRaw: "2026-12-07 10:00:00", verifyMethod: "fingerprint", verifyCode: "1" },
    { deviceUserId: "102", timeRaw: "2026-12-07 10:01:00", verifyMethod: "fingerprint", verifyCode: "1" },
  ]);

  // Delivery is queued by the outbox worker from the row saved alongside the
  // punch — no separate publish after the insert.
  assert.equal(inserted.length, 2);
  assert.deepEqual(inserted.map((r) => r.forwardPayload.device_user_id), ["101", "102"]);
});

test("outboxService does not start a consumer or deliver in device-only mode", async () => {
  let consumerStarted = false;
  const pushed = [];
  const outbox = createOutboxService({
    outboxRepo: {
      async claimBatch() { throw new Error("must not claim outbox rows"); },
      async pendingCount() { return 0; },
    },
    rabbitQueue: {
      isEnabled: () => true,
      status: () => "up",
      async startConsumer() { consumerStarted = true; },
    },
    gymos: { async pushAttendance(payload) { pushed.push(payload); } },
    config: { GYMOS_SYNC_ENABLED: false, OUTBOX_BATCH: 10, OUTBOX_MAX_ATTEMPTS: 12 },
    logger,
  });

  await outbox.startConsumer();
  const res = await outbox.flushOnce();
  assert.equal(consumerStarted, false);
  assert.equal(res.skipped, true);
  assert.equal(pushed.length, 0);
});

test("outboxService consumer delivers messages, marks DLQ failures, and relays fallback rows", async () => {
  let handlers = null;
  const deliveredIds = [];
  const failedIds = [];
  const pushed = [];
  const relayed = [];
  const markedOutboxDelivered = [];

  const rabbitQueue = {
    isEnabled: () => true,
    status: () => "up",
    async startConsumer(h) { handlers = h; },
    async publishAttendance(payload) { relayed.push(payload); },
    async queueDepth() { return 0; },
  };
  const outboxRepo = {
    async claimBatch() {
      return [{ id: 7, kind: "attendance", payload: { source_event_id: "ev-relay" }, attempts: 0 }];
    },
    async delivered(id) { markedOutboxDelivered.push(id); },
    async markDelivered(sid) { deliveredIds.push(sid); },
    async markAttendanceFailed(sid) { failedIds.push(sid); },
    async pendingCount() { return 0; },
  };
  const gymos = {
    async pushAttendance(payload) { pushed.push(payload); },
  };

  const outbox = createOutboxService({
    outboxRepo,
    rabbitQueue,
    gymos,
    config: { OUTBOX_BATCH: 10, OUTBOX_MAX_ATTEMPTS: 12 },
    logger,
  });

  await outbox.startConsumer();
  assert.ok(handlers);

  await handlers.onMessage({ source_event_id: "ev-1" });
  assert.equal(pushed.length, 1);
  assert.deepEqual(deliveredIds, ["ev-1"]);

  await handlers.onDeadLetter({ source_event_id: "ev-dead" }, new Error("perm"), 12);
  assert.deepEqual(failedIds, ["ev-dead"]);

  const res = await outbox.flushOnce();
  assert.equal(res.processed, 1);
  assert.equal(relayed.length, 1);
  assert.equal(relayed[0].source_event_id, "ev-relay");
  assert.deepEqual(markedOutboxDelivered, [7]);
});
