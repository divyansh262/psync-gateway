import { test } from "node:test";
import assert from "node:assert/strict";
import { createAttendanceService } from "../../src/services/attendance/attendanceService.js";
import { createLogger } from "../../src/logging/logger.js";

const logger = createLogger({ level: "silent" });

test("attendanceService auto-resolves member by PIN via GymOS, sorts batch chronologically, and caches unknown PINs", async () => {
  const upserts = [];
  const insertedLogs = [];
  const forwarded = [];
  const resolvedCalls = [];

  const memberId = "33333333-3333-3333-3333-333333333333";
  const device = {
    id: "dev-1",
    serial_number: "MB20-1",
    gym_id: "11111111-1111-1111-1111-111111111111",
    branch_id: "22222222-2222-2222-2222-222222222222",
    timezone: "Asia/Kolkata",
    punch_mode: "toggle",
    debounce_seconds: 90,
    manufacturer: "eSSL",
  };

  const service = createAttendanceService({
    deviceRepo: { async markAttendance() {} },
    attendanceRepo: {
      async insertIdempotent(rec) {
        insertedLogs.push(rec);
        // The delivery job is now saved atomically with the punch.
        if (rec.forwardPayload) forwarded.push(rec.forwardPayload);
        return { inserted: true, id: `att-${insertedLogs.length}` };
      },
    },
    mappingRepo: {
      async resolve(_devId, pin) {
        return upserts.find((u) => u.deviceUserId === pin) || null;
      },
      async upsert(rec) {
        const row = { ...rec, member_id: rec.memberId, full_name: rec.fullName };
        upserts.push(row);
        return row;
      },
    },
    rabbitQueue: { isEnabled: () => false },
    telemetryRepo: { async record() {} },
    gymos: {
      async resolveMemberByPin(_gymId, pin) {
        resolvedCalls.push(pin);
        if (pin === "101") {
          return { ok: true, member: { id: memberId, full_name: "Rahul", member_code: "M101" } };
        }
        return { ok: false, reason: "not_found" };
      },
    },
    logger,
  });

  // Deliberately send out-of-order batch: 08:00 before 07:00, plus unknown PIN 999 twice.
  const res = await service.ingest(device, [
    { deviceUserId: "101", timeRaw: "2026-12-10 08:00:00", verifyMethod: "fingerprint", verifyCode: "1", punchState: "check_out" },
    { deviceUserId: "999", timeRaw: "2026-12-10 07:30:00", verifyMethod: "fingerprint", verifyCode: "1" },
    { deviceUserId: "101", timeRaw: "2026-12-10 07:00:00", verifyMethod: "fingerprint", verifyCode: "1", punchState: "check_in" },
    { deviceUserId: "999", timeRaw: "2026-12-10 07:45:00", verifyMethod: "fingerprint", verifyCode: "1" },
  ]);

  assert.equal(res.stored, 2);
  assert.equal(res.unmatched, 2);
  // Matched punches carry a forward job; unmatched punches carry null.
  assert.equal(insertedLogs.filter((r) => r.matchStatus === "matched" && r.forwardPayload).length, 2);
  assert.equal(insertedLogs.filter((r) => r.matchStatus === "unmatched" && r.forwardPayload === null).length, 2);
  // Unknown PIN 999 should only trigger one lookup due to short negative cache.
  assert.deepEqual(resolvedCalls, ["101", "999"]);
  // Forwarded in chronological order: 07:00 IST (01:30Z) before 08:00 IST (02:30Z).
  assert.equal(forwarded.length, 2);
  assert.equal(forwarded[0].punched_at, "2026-12-10T01:30:00.000Z");
  assert.equal(forwarded[1].punched_at, "2026-12-10T02:30:00.000Z");
  assert.equal(forwarded[0].punch_mode, "toggle");
  assert.equal(forwarded[0].debounce_seconds, 90);
  assert.equal(forwarded[0].member_id, memberId);
});

test("device-only mode stores punches locally without GymOS lookup or forward jobs", async () => {
  const inserted = [];
  let lookedUp = false;
  let markedPayloads = null;

  const service = createAttendanceService({
    config: { GYMOS_SYNC_ENABLED: false },
    deviceRepo: { async markAttendance() {} },
    attendanceRepo: {
      async insertIdempotent(rec) { inserted.push(rec); return { inserted: true }; },
      async listUnmatchedByDeviceUser() {
        return [{ id: "u1", source_event_id: "SN|101|t|1", device_user_id: "101", punched_at: new Date(), verify_method: "face", punch_state: null, work_code: null }];
      },
      async markMatched(_ids, _memberId, payloads) { markedPayloads = payloads; return 1; },
    },
    mappingRepo: { async resolve() { return null; } },
    rabbitQueue: { isEnabled: () => false },
    telemetryRepo: { async record() {} },
    gymos: { async resolveMemberByPin() { lookedUp = true; return { ok: false }; } },
    logger,
  });

  const device = { id: "dev-1", serial_number: "SN", gym_id: "gym-1", timezone: "Asia/Kolkata" };
  await service.ingest(device, [{ deviceUserId: "101", timeRaw: "2026-12-12 10:00:00", verifyMethod: "face", verifyCode: "15" }]);
  await service.reconcileUnmatched(device, "101", { member_id: "m-1", full_name: "Local Member" });

  assert.equal(lookedUp, false);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].forwardPayload, null);
  assert.deepEqual(markedPayloads, [null]);
});

test("attendanceService autoMapDeviceUsers & reconcileUnmatched backfill historical punches", async () => {
  const unmatchedRows = [
    {
      id: "u1",
      device_user_id: "205",
      punched_at: new Date("2026-12-10T02:00:00.000Z"),
      verify_method: "face",
      punch_state: "check_in",
      work_code: null,
      source_event_id: "SN1|205|2026-12-10 07:30:00|15",
    },
  ];
  const markedIds = [];
  const forwarded = [];
  const upserts = [];

  const service = createAttendanceService({
    deviceRepo: { async markAttendance() {} },
    attendanceRepo: {
      async listUnmatchedByDeviceUser(_devId, pin) {
        return pin === "205" ? unmatchedRows : [];
      },
      async markMatched(ids, _memberId, payloads) {
        markedIds.push(...ids);
        // Marking matched and queuing delivery now happen in one repo call.
        forwarded.push(...(payloads || []).filter(Boolean));
        return ids.length;
      },
    },
    mappingRepo: {
      async upsert(rec) {
        const row = { ...rec, member_id: rec.memberId, full_name: rec.fullName };
        upserts.push(row);
        return row;
      },
    },
    rabbitQueue: { isEnabled: () => false },
    telemetryRepo: { async record() {} },
    logger,
  });

  const device = {
    id: "dev-2",
    serial_number: "SN1",
    gym_id: "11111111-1111-1111-1111-111111111111",
    branch_id: null,
    timezone: "Asia/Kolkata",
    punch_mode: "toggle",
    debounce_seconds: 120,
  };

  const result = await service.autoMapDeviceUsers({
    device,
    deviceUsers: [
      { device_user_id: "205", linked_member_id: null },
      { device_user_id: "300", linked_member_id: null },
    ],
    members: [
      { id: "44444444-4444-4444-4444-444444444444", biometric_pin: "205", member_code: "M205", full_name: "Ananya" },
    ],
  });

  assert.deepEqual(result, { mapped: 1, reconciled: 1, skipped: 1 });
  assert.deepEqual(markedIds, ["u1"]);
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].member_id, "44444444-4444-4444-4444-444444444444");
  assert.equal(forwarded[0].device_user_id, "205");
});
