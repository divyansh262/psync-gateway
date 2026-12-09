// Simulator end-to-end: starts the real gateway on ephemeral ports, spawns the
// device simulator as a child process, and verifies real attendance rows land in
// Postgres. No mocks, no dummy data.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { makeContext, resetDb } from "../helpers/context.js";

let ctx;
let devicePort;

before(async () => {
  ctx = await makeContext();
  await resetDb(ctx.pool);
  await ctx.app.start();
  devicePort = ctx.app.deviceApp.server.address().port;
});

after(async () => {
  await ctx.close();
});

test("simulator discovers a device and uploads attendance", async () => {
  const sim = spawn(
    process.execPath,
    ["simulator/index.js", "--base", `http://127.0.0.1:${devicePort}`, "--serial", "SIMTEST", "--interval", "1", "--attendance-every", "1", "--count", "1"],
    { cwd: process.cwd(), stdio: "ignore" }
  );

  // Let it handshake + upload a few times.
  await sleep(4500);
  sim.kill("SIGKILL");
  await sleep(300);

  const dev = await ctx.pool.query("SELECT id, serial_number, status, last_seen_at FROM devices WHERE serial_number='SIMTEST'");
  assert.equal(dev.rows.length, 1, "simulator device should be discovered");
  assert.ok(dev.rows[0].last_seen_at, "last_seen_at should be set");

  const att = await ctx.pool.query("SELECT count(*)::int n FROM attendance_logs WHERE device_serial='SIMTEST'");
  assert.ok(att.rows[0].n >= 1, "simulator attendance should be stored");

  const hb = await ctx.pool.query("SELECT count(*)::int n FROM device_heartbeats WHERE device_id=$1", [dev.rows[0].id]);
  assert.ok(hb.rows[0].n >= 1, "heartbeats should be recorded");
});

test("simulator duplicate uploads do not create duplicate attendance", async () => {
  await resetDb(ctx.pool);
  const sim = spawn(
    process.execPath,
    ["simulator/index.js", "--base", `http://127.0.0.1:${devicePort}`, "--serial", "SIMDUP", "--interval", "1", "--attendance-every", "1", "--duplicate", "--count", "1"],
    { cwd: process.cwd(), stdio: "ignore" }
  );
  await sleep(3500);
  sim.kill("SIGKILL");
  await sleep(300);

  // Each tick uploads the same line twice (original + duplicate). Rows must be
  // unique per (serial,user,time,verify) -> no duplicates for identical lines.
  const dup = await ctx.pool.query(
    `SELECT device_user_id, punched_at, count(*)::int n FROM attendance_logs
     WHERE device_serial='SIMDUP' GROUP BY device_user_id, punched_at HAVING count(*) > 1`
  );
  assert.equal(dup.rows.length, 0, "no duplicate (user,time) rows should exist");
});
