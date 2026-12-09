#!/usr/bin/env node
// Standalone ADMS/PUSH device simulator.
//
// It imitates native PUSH traffic (registration, getrequest polling, attlog
// uploads, duplicate submissions, offline periods, reconnection, unknown serials,
// invalid requests, unsupported firmware, command polling/acks).
//
// It does NOT prove compatibility with real hardware - see
// docs/real-device-checklist.md.
//
// Usage:
//   npm run simulator -- --serial=TEST001 --model=MB20 --interval=30
//   npm run simulator -- --count=10 --attendance-every=5 --base=http://localhost:8080
//   npm run simulator -- --serial=BAD --unknown --unsupported
import { setTimeout as sleep } from "node:timers/promises";

function parseArgs(argv) {
  const out = {};
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const eq = a.match(/^--([^=]+)=(.*)$/);
    if (eq) {
      out[eq[1]] = eq[2];
    } else if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = args[i + 1];
      // Support both `--key value` and boolean `--flag`.
      if (next !== undefined && !next.startsWith("--")) {
        out[key] = next;
        i++;
      } else {
        out[key] = true;
      }
    }
  }
  return out;
}

const args = parseArgs(process.argv);
const BASE = args.base || process.env.SIM_BASE_URL || "http://localhost:8080";
const COUNT = Number(args.count || 1);
const INTERVAL = Number(args.interval || 30) * 1000;
const ATTENDANCE_EVERY = Number(args["attendance-every"] || 0);
const MODEL = args.model || "MB20";
const MANUFACTURER = args.manufacturer || (MODEL.startsWith("MB") ? "eSSL" : "ZKTeco");
const FIRMWARE = args.firmware || "ver 5.7.1";
const UNKNOWN = Boolean(args.unknown);
const UNSUPPORTED = Boolean(args.unsupported);
const OOFFLINE_EVERY = Number(args["offline-every"] || 0); // seconds

function packedTime(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function req(path, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "text/plain", ...headers },
    body,
  });
  const text = await res.text();
  return { status: res.status, text };
}

function makeSerial(i) {
  if (UNKNOWN) return `UNKNOWN${i}`;
  return args.serial ? (COUNT > 1 ? `${args.serial}${i}` : args.serial) : `SIM${String(i).padStart(4, "0")}`;
}

async function runDevice(i) {
  const serial = makeSerial(i);
  const tag = `[dev ${i} ${serial}]`;
  const log = (...a) => console.log(new Date().toISOString(), tag, ...a);
  let tick = 0;
  let offline = false;

  // Registration handshake.
  const hsPath = UNSUPPORTED
    ? `/iclock/cdata?SN=${serial}&options=all&push=1&mfr=UnknownCo&model=X1`
    : `/iclock/cdata?SN=${serial}&options=all&push=1&ver=${encodeURIComponent(FIRMWARE)}&mfr=${MANUFACTURER}`;
  const hs = await req(hsPath);
  log("handshake", hs.status, JSON.stringify(hs.text));

  // Optional one invalid request to exercise error handling.
  if (args.invalid) {
    const bad = await req(`/iclock/cdata?SN=${serial}&table=attlog`, { method: "POST", body: "garbage-without-tabs" });
    log("invalid-request", bad.status, JSON.stringify(bad.text));
  }

  while (true) {
    tick++;
    // Simulate offline periods.
    if (OOFFLINE_EVERY > 0 && tick % OOFFLINE_EVERY === 0) {
      offline = true;
      log("going offline for", INTERVAL / 1000 * 2, "s");
      await sleep(INTERVAL * 2);
      offline = false;
      log("reconnected");
      await req(hsPath);
    }
    if (offline) { await sleep(INTERVAL); continue; }

    // Poll for commands.
    const poll = await req(`/iclock/getrequest?SN=${serial}&INFO=all`);
    if (poll.text && poll.text !== "OK") {
      log("command received:", JSON.stringify(poll.text));
      // Acknowledge (best-effort).
      await req(`/iclock/devicecmd?SN=${serial}`, {
        method: "POST",
        body: `id=1\tresult=OK`,
      });
    }

    // Upload attendance periodically.
    if (ATTENDANCE_EVERY > 0 && tick % ATTENDANCE_EVERY === 0) {
      const uid = `U${String((i * 1000 + tick) % 100000).padStart(5, "0")}`;
      const line = `${uid}\t${packedTime()}\t0\t1\t`;
      const path = `/iclock/cdata?SN=${serial}&table=attlog&Stamp=${Date.now()}`;
      const up = await req(path, { method: "POST", body: line });
      log("attendance", up.status, JSON.stringify(up.text), "uid", uid);
      // Occasionally duplicate the exact same upload.
      if (args.duplicate || tick % 7 === 0) {
        const dup = await req(path, { method: "POST", body: line });
        log("duplicate", dup.status, JSON.stringify(dup.text));
      }
      // Occasionally a large batch.
      if (args.batch) {
        const many = Array.from({ length: 50 }, (_, k) => `${uid}${k}\t${packedTime()}\t0\t1\t`).join("\n");
        const b = await req(path, { method: "POST", body: many });
        log("batch(50)", b.status, JSON.stringify(b.text));
      }
    }

    await sleep(INTERVAL);
  }
}

const workers = Array.from({ length: COUNT }, (_, i) => runDevice(i));
Promise.all(workers).catch((e) => {
  console.error("simulator fatal:", e);
  process.exit(1);
});
