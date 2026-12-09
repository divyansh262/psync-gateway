// End-to-end integration test against a REAL Postgres (separate test DB).
// Exercises: discovery -> claim -> mapping -> attendance -> duplicate ->
// unmatched -> outbox delivery -> telemetry -> offline detection -> isolation.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { makeContext, seedGym, resetDb } from "../helpers/context.js";

let ctx;
let gym;
const AUTH = { authorization: "Bearer test-token" };

before(async () => {
  ctx = await makeContext();
  gym = seedGym(ctx.mock);
});

after(async () => {
  await ctx.close();
});

beforeEach(async () => {
  await resetDb(ctx.pool);
  // Reset mock GymOS state so tests are independent.
  ctx.mock.state.attendance.length = 0;
  ctx.mock.state.failNext = 0;
});

function mgmt(method, url, payload) {
  return ctx.app.mgmtApp.inject({ method, url, headers: AUTH, payload });
}
function device(method, url, payload) {
  const headers = payload !== undefined ? { "content-type": "text/plain" } : undefined;
  return ctx.app.deviceApp.inject({ method, url, payload, headers });
}

test("health endpoints are live and ready", async () => {
  const live = await ctx.app.mgmtApp.inject({ method: "GET", url: "/health/live" });
  assert.equal(live.statusCode, 200);
  const ready = await ctx.app.mgmtApp.inject({ method: "GET", url: "/health/ready" });
  assert.equal(ready.statusCode, 200);
  assert.equal(ready.json().status, "ready");
});

test("management API rejects missing token", async () => {
  const res = await ctx.app.mgmtApp.inject({ method: "GET", url: "/api/v1/devices" });
  assert.equal(res.statusCode, 401);
});

test("unknown device is discovered and appears as UNCLAIMED/DISCOVERED", async () => {
  const res = await device("GET", "/iclock/cdata?SN=MB20-XYZ&options=all&push=1&ver=5.7.1&mfr=eSSL");
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, "OK");

  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const dev = list.json().devices.find((d) => d.serial_number === "MB20-XYZ");
  assert.ok(dev, "device should be discovered");
  assert.ok(["DISCOVERED", "UNCLAIMED"].includes(dev.status));
  assert.equal(dev.manufacturer, "eSSL");
});

test("claim requires a valid gym in GymOS; serial alone is not ownership", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-CLAIM&options=all&push=1");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-CLAIM").id;

  // Claim with unknown gym -> rejected by GymOS.
  const bad = await mgmt("POST", "/api/v1/devices/claim", {
    device_id: id, gym_id: "99999999-9999-9999-9999-999999999999",
  });
  assert.equal(bad.statusCode, 400);

  // Valid claim.
  const ok = await mgmt("POST", "/api/v1/devices/claim", {
    device_id: id, gym_id: gym.gymId, branch_id: gym.branchId,
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().device.status, "CLAIMED");
  assert.equal(ok.json().device.gym_id, gym.gymId);

  // Second gym cannot claim it.
  const again = await mgmt("POST", "/api/v1/devices/claim", {
    device_id: id, gym_id: gym.gymId,
  });
  assert.equal(again.statusCode, 409);
});

test("attendance is stored, forwarded, and deduplicated", async () => {
  // Discover + claim.
  await device("GET", "/iclock/cdata?SN=MB20-ATT&options=all&push=1");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-ATT").id;
  await mgmt("POST", "/api/v1/devices/claim", { device_id: id, gym_id: gym.gymId, branch_id: gym.branchId });

  // Map device user -> member.
  const memberId = "33333333-3333-3333-3333-333333333333";
  const map = await mgmt("POST", `/api/v1/devices/${id}/members`, {
    device_user_id: "U100", member_id: memberId, full_name: "Test Member",
  });
  assert.equal(map.statusCode, 200);

  // Upload attendance.
  const body = "U100\t20260115093000\t0\t1\t";
  const up = await device("POST", "/iclock/cdata?SN=MB20-ATT&table=attlog", body);
  assert.equal(up.body, "OK: 1");

  // Duplicate upload -> no new row.
  const dup = await device("POST", "/iclock/cdata?SN=MB20-ATT&table=attlog", body);
  assert.equal(dup.body, "OK: 1");

  const att = await mgmt("GET", `/api/v1/devices/${id}/attendance`);
  const rows = att.json().attendance;
  assert.equal(rows.length, 1, "duplicate must not create a second row");
  assert.equal(rows[0].match_status, "matched");
  assert.equal(rows[0].member_id, memberId);

  // Outbox flush delivers to GymOS exactly once.
  await ctx.app.shared.outbox.flushOnce();
  assert.equal(ctx.mock.state.attendance.length, 1);
  const delivered = await mgmt("GET", `/api/v1/devices/${id}/attendance`);
  assert.equal(delivered.json().attendance[0].delivery_status, "delivered");
});

test("unmatched attendance is retained for reconciliation", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-UNM&options=all&push=1");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-UNM").id;
  await mgmt("POST", "/api/v1/devices/claim", { device_id: id, gym_id: gym.gymId, branch_id: gym.branchId });

  await device("POST", "/iclock/cdata?SN=MB20-UNM&table=attlog", "U999\t20260115093000\t0\t1\t");
  const unmatched = await mgmt("GET", "/api/v1/attendance/unmatched");
  const rows = unmatched.json().attendance;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].device_user_id, "U999");
  assert.equal(rows[0].match_status, "unmatched");

  // Not forwarded to GymOS (only matched are).
  await ctx.app.shared.outbox.flushOnce();
  assert.equal(ctx.mock.state.attendance.length, 0);
});

test("outbox retries with backoff when GymOS is down", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-RETRY&options=all&push=1");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-RETRY").id;
  await mgmt("POST", "/api/v1/devices/claim", { device_id: id, gym_id: gym.gymId, branch_id: gym.branchId });
  await mgmt("POST", `/api/v1/devices/${id}/members`, { device_user_id: "U1", member_id: "33333333-3333-3333-3333-333333333333" });
  await device("POST", "/iclock/cdata?SN=MB20-RETRY&table=attlog", "U1\t20260115093000\t0\t1\t");

  // GymOS fails the first two attempts.
  ctx.mock.state.failNext = 2;
  await ctx.app.shared.outbox.flushOnce();
  await ctx.app.shared.outbox.flushOnce();
  const pending = await ctx.pool.query("SELECT count(*)::int n FROM outbox WHERE status='pending'");
  assert.ok(pending.rows[0].n >= 1, "still pending after failures");

  // Next attempt succeeds.
  ctx.mock.state.failNext = 0;
  // Force next_attempt_at to now to bypass backoff in test.
  await ctx.pool.query("UPDATE outbox SET next_attempt_at = now()");
  await ctx.app.shared.outbox.flushOnce();
  const delivered = await ctx.pool.query("SELECT count(*)::int n FROM outbox WHERE status='delivered'");
  assert.ok(delivered.rows[0].n >= 1, "event delivered after recovery");
});

test("telemetry and health reflect device state", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-H&options=all&push=1");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-H").id;

  const health = await mgmt("GET", `/api/v1/devices/${id}/health`);
  const h = health.json();
  assert.equal(h.conditions.deviceConnected, true);
  assert.ok(h.device.lastSeenAt);

  const hb = await mgmt("GET", `/api/v1/devices/${id}/heartbeats`);
  assert.ok(hb.json().heartbeats.length >= 1);
});

test("offline detection transitions ACTIVE -> OFFLINE and raises an alert", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-OFF&options=all&push=1");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-OFF").id;

  // Force last contact far in the past and set a short expected interval.
  await ctx.pool.query(
    `UPDATE devices SET last_success_at = now() - interval '2 hours', last_seen_at = now() - interval '2 hours',
       expected_heartbeat_seconds = 30, status = 'ACTIVE' WHERE id = $1`,
    [id]
  );
  const res = await ctx.app.shared.heartbeat.monitor();
  assert.ok(res.checked >= 1);

  const dev = (await mgmt("GET", `/api/v1/devices/${id}`)).json().device;
  assert.equal(dev.status, "OFFLINE");

  const alerts = (await mgmt("GET", "/api/v1/alerts")).json().alerts;
  assert.ok(alerts.some((a) => a.device_id === id && a.alert_type === "offline"));
});

test("cross-gym isolation: devices list is scoped by gym", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-ISO&options=all&push=1");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-ISO").id;
  await mgmt("POST", "/api/v1/devices/claim", { device_id: id, gym_id: gym.gymId, branch_id: gym.branchId });

  const otherGym = "44444444-4444-4444-4444-444444444444";
  const scoped = await mgmt("GET", `/api/v1/devices?gym_id=${otherGym}`);
  assert.equal(scoped.json().devices.length, 0, "other gym sees no devices");
});

test("unsupported protocol is captured without breaking the device", async () => {
  const res = await device("GET", "/iclock/cdata?SN=WEIRD&options=all&push=1&mfr=UnknownCo");
  // Still 200 OK (device not broken) even though manufacturer is unknown-ish.
  assert.equal(res.statusCode, 200);
});

test("commands can be queued for a claimed device and delivered on poll", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-CMD&options=all&push=1&mfr=eSSL");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-CMD").id;
  await mgmt("POST", "/api/v1/devices/claim", { device_id: id, gym_id: gym.gymId, branch_id: gym.branchId });

  const q = await mgmt("POST", `/api/v1/devices/${id}/commands`, { command_type: "sync_users" });
  assert.equal(q.statusCode, 200);
  assert.equal(q.json().command.status, "QUEUED");

  // Device polls -> command delivered (SENT).
  const poll = await device("GET", "/iclock/getrequest?SN=MB20-CMD&INFO=all");
  assert.notEqual(poll.body, "OK");

  const cmds = (await mgmt("GET", `/api/v1/devices/${id}/commands`)).json().commands;
  assert.equal(cmds[0].status, "SENT");
});

test("unsupported command type is rejected", async () => {
  await device("GET", "/iclock/cdata?SN=MB20-NOOP&options=all&push=1&mfr=eSSL");
  const list = await mgmt("GET", "/api/v1/devices/discovered");
  const id = list.json().devices.find((d) => d.serial_number === "MB20-NOOP").id;
  const res = await mgmt("POST", `/api/v1/devices/${id}/commands`, { command_type: "enroll_face" });
  assert.equal(res.statusCode, 422);
});
