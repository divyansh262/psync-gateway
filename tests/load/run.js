#!/usr/bin/env node
// Lightweight load test: boots the real gateway against the test database,
// hammers the device listener with concurrent handshakes + attendance uploads,
// and asserts throughput/latency budgets. No external tools required.
//
// Usage:
//   npm run test:load
//   LOAD_DURATION_MS=10000 LOAD_CONCURRENCY=50 LOAD_BASELINE_RPS=100 npm run test:load
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { makeContext, resetDb, seedGym } from "../helpers/context.js";

const DURATION_MS = Number(process.env.LOAD_DURATION_MS || 8000);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY || 40);
const BASELINE_RPS = Number(process.env.LOAD_BASELINE_RPS || 80);
const P95_BUDGET_MS = Number(process.env.LOAD_P95_BUDGET_MS || 250);

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main() {
  const ctx = await makeContext();
  seedGym(ctx.mock);
  await resetDb(ctx.pool);
  await ctx.app.start();
  const port = ctx.app.deviceApp.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const latencies = [];
  let ok = 0;
  let failed = 0;
  const started = Date.now();

  async function worker(workerId) {
    const serial = `LOAD${String(workerId).padStart(4, "0")}`;
    // One handshake to register the device.
    try {
      const hs = await fetch(
        `${base}/iclock/cdata?SN=${serial}&options=all&push=1&ver=5.7.1&mfr=eSSL`
      );
      if (!hs.ok) throw new Error(`handshake ${hs.status}`);
      ok++;
    } catch {
      failed++;
      return;
    }

    while (Date.now() - started < DURATION_MS) {
      const t0 = process.hrtime.bigint();
      try {
        const uid = `U${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
        const packed = new Date()
          .toISOString()
          .slice(0, 19)
          .replace(/[-:T]/g, "");
        const res = await fetch(`${base}/iclock/cdata?SN=${serial}&table=attlog`, {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: `${uid}\t${packed}\t0\t1\t`,
        });
        if (!res.ok) throw new Error(`upload ${res.status}`);
        const text = await res.text();
        if (!text.startsWith("OK")) throw new Error(`bad ack: ${text}`);
        ok++;
        latencies.push(Number(process.hrtime.bigint() - t0) / 1e6);
      } catch {
        failed++;
      }
      // Small gap so we measure request cost, not a pure tight loop.
      await sleep(5);
    }
  }

  console.log(
    `load: duration=${DURATION_MS}ms concurrency=${CONCURRENCY} baseline=${BASELINE_RPS} rps p95<=${P95_BUDGET_MS}ms`
  );

  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i + 1)));

  const elapsedSec = (Date.now() - started) / 1000;
  const rps = ok / elapsedSec;
  const sorted = [...latencies].sort((a, b) => a - b);
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);

  const summary = {
    ok,
    failed,
    rps: Math.round(rps * 10) / 10,
    p50Ms: Math.round(p50 * 10) / 10,
    p95Ms: Math.round(p95 * 10) / 10,
    p99Ms: Math.round(p99 * 10) / 10,
    elapsedSec: Math.round(elapsedSec * 10) / 10,
  };
  console.log("load results:", JSON.stringify(summary, null, 2));

  // Sanity: the run must have actually exercised the system.
  assert.ok(ok > 0, "at least some requests must succeed");
  assert.ok(failed / Math.max(1, ok + failed) < 0.05, `failure rate too high: ${failed} failed`);

  // Throughput / latency budgets (overridable for slow CI machines).
  assert.ok(
    summary.rps >= BASELINE_RPS,
    `RPS ${summary.rps} below baseline ${BASELINE_RPS}`
  );
  assert.ok(
    summary.p95Ms <= P95_BUDGET_MS,
    `p95 ${summary.p95Ms}ms exceeds budget ${P95_BUDGET_MS}ms`
  );

  // Attendance must have landed in Postgres.
  const att = await ctx.pool.query(
    `SELECT count(*)::int n FROM attendance_logs WHERE device_serial LIKE 'LOAD%'`
  );
  assert.ok(att.rows[0].n > 0, "load attendance rows should be stored");

  await ctx.close();
  console.log("load: PASS");
}

main().catch((err) => {
  console.error("load: FAIL", err);
  process.exit(1);
});
