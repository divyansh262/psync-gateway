import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import iclockRoutes from "../../src/transports/http/iclock.js";
import { createProtocolRegistry } from "../../src/protocols/registry.js";

function makeHarness() {
  const calls = { ingested: [], dispatched: 0, completed: [], events: [], users: [], biometrics: [], opLogs: [], telemetry: [], deviceInfoUpdates: [] };
  const app = Fastify({ logger: false, routerOptions: { caseSensitive: false } });
  const fakeDevice = { id: "dev-1", serial_number: "EUF7263000673", manufacturer: "ZKTeco", timezone: "Asia/Kolkata" };

  app.register(iclockRoutes, {
    registry: createProtocolRegistry(),
    discovery: { async discover() { return fakeDevice; } },
    attendance: {
      async ingest(_dev, punches) {
        calls.ingested.push(punches);
        return { received: punches.length, stored: punches.length, duplicate: 0, unmatched: 0, invalid: 0 };
      },
    },
    commandService: {
      async dispatch() {
        calls.dispatched++;
        return { body: "C:cmd-1:GETDEVICEINFO" };
      },
      async complete(id, r) { calls.completed.push({ id, r }); },
      async acknowledge() {},
    },
    deviceRepo: {
      async touch() {},
      async recordFailure() {},
      async updateInfo(_id, patch) { calls.deviceInfoUpdates.push(patch); },
    },
    deviceUserRepo: { async upsertMany(_id, users) { calls.users.push(...users); return users.length; } },
    deviceDataRepo: {
      async upsertBiometrics(_id, bios) { calls.biometrics.push(...bios); return bios.length; },
      async upsertOperationLogs(_id, ops) { calls.opLogs.push(...ops); return ops.length; },
      async upsertAttPhotos() { return 0; },
    },
    telemetryRepo: { async record(_id, type, val) { calls.telemetry.push({ type, val }); } },
    eventRepo: { async record(ev) { calls.events.push(ev); } },
    config: {},
    logger: { warn() {}, error() {}, info() {} },
  });

  return { app, calls };
}

test("iclock routes .aspx handshake options, attendance, getrequest, and devicecmd", async () => {
  const { app, calls } = makeHarness();

  const hs = await app.inject({
    method: "GET",
    url: "/iclock/cdata.aspx?SN=EUF7263000673&options=all&language=69&pushver=2.4.1&DeviceType=att",
  });
  assert.equal(hs.statusCode, 200);
  assert.match(hs.body, /^GET OPTION FROM: EUF7263000673\n/);
  assert.match(hs.body, /Realtime=1/);

  const att = await app.inject({
    method: "POST",
    url: "/iclock/cdata.aspx?SN=EUF7263000673&table=ATTLOG&Stamp=9999",
    headers: { "content-type": "text/plain" },
    payload: "101\t2026-12-09 19:30:00\t0\t1\t\n",
  });
  assert.equal(att.statusCode, 200);
  assert.equal(att.body, "OK: 1");
  assert.equal(calls.ingested.length, 1);
  assert.equal(calls.ingested[0][0].deviceUserId, "101");

  const poll = await app.inject({
    method: "GET",
    url: "/iclock/getrequest.aspx?SN=EUF7263000673&INFO=ZLM60-NF28VA-Ver2.0.12,1,1",
  });
  assert.equal(poll.statusCode, 200);
  assert.equal(poll.body, "C:cmd-1:GETDEVICEINFO");
  assert.equal(calls.dispatched, 1);

  const cmd = await app.inject({
    method: "POST",
    url: "/iclock/devicecmd.aspx?SN=EUF7263000673",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: "ID=cmd-1&Return=OK&CMD=INFO",
  });
  assert.equal(cmd.statusCode, 200);
  assert.equal(cmd.body, "OK");
  assert.equal(calls.completed.length, 1);
  assert.equal(calls.completed[0].id, "cmd-1");

  const oper = await app.inject({
    method: "POST",
    url: "/iclock/cdata.aspx?SN=EUF7263000673&table=OPERLOG&OpStamp=9999",
    headers: { "content-type": "text/plain" },
    payload: [
      "USER PIN=1\tName=Member One\tPri=0\tPasswd=\tCard=123\tGrp=1",
      "FP PIN=1\tFID=6\tSize=12\tValid=1\tTMP=QUJD",
      "OPLOG 4\t0\t2026-12-09 22:10:45\t0\t0\t0\t0",
    ].join("\n"),
  });
  assert.equal(oper.statusCode, 200);
  assert.equal(oper.body, "OK");
  assert.equal(calls.users.length, 1);
  assert.equal(calls.users[0].name, "Member One");
  assert.equal(calls.biometrics.length, 1);
  assert.equal(calls.opLogs.length, 1);
  assert.equal(calls.telemetry[0].val.firmware, "ZLM60-NF28VA-Ver2.0.12");

  const qd = await app.inject({
    method: "POST",
    url: "/iclock/querydata.aspx?SN=EUF7263000673&type=attlog",
    headers: { "content-type": "text/plain" },
    payload: "1\t2026-12-10 10:15:00\t0\t1\t\n",
  });
  assert.equal(qd.statusCode, 200);
  assert.equal(qd.body, "OK");
  assert.equal(calls.ingested.length, 2);

  const ed = await app.inject({
    method: "POST",
    url: "/iclock/edata.aspx?SN=EUF7263000673&table=ATTLOG&Stamp=9999",
    headers: { "content-type": "text/plain" },
    payload: "2\t2026-12-11 08:00:00\t0\t15\t\n",
  });
  assert.equal(ed.statusCode, 200);
  assert.equal(ed.body, "OK: 1");
  assert.equal(calls.ingested.length, 3);
  assert.equal(calls.ingested[2][0].deviceUserId, "2");
  assert.equal(calls.ingested[2][0].verifyMethod, "face");

  const rt = await app.inject({
    method: "GET",
    url: "/iclock/rtdata.aspx?SN=EUF7263000673&type=time",
  });
  assert.equal(rt.statusCode, 200);
  assert.match(rt.body, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

  const regRes = await app.inject({
    method: "POST",
    url: "/iclock/registry?SN=EUF7263000673",
    headers: { "content-type": "text/plain" },
    payload: "~DeviceName=x 2008,IPAddress=192.168.1.31",
  });
  assert.equal(regRes.statusCode, 200);
  assert.match(regRes.body, /^RegistryCode=/);
  assert.ok(calls.telemetry.some((t) => t.type === "device_options"));

  const pushRes = await app.inject({
    method: "POST",
    url: "/iclock/push?SN=EUF7263000673",
  });
  assert.equal(pushRes.statusCode, 200);
  assert.match(pushRes.body, /ServerVersion=3\.0\.1/);

  const txRes = await app.inject({
    method: "POST",
    url: "/iclock/cdata?SN=EUF7263000673&table=transaction",
    headers: { "content-type": "text/plain" },
    payload: "Pin=99\tVerified=1\tInOutState=0\tTime_second=2026-12-16 12:00:00\n",
  });
  assert.equal(txRes.statusCode, 200);
  assert.equal(txRes.body, "OK: 1");
  assert.equal(calls.ingested.length, 4);
  assert.equal(calls.ingested[3][0].deviceUserId, "99");

  const upper = await app.inject({
    method: "GET",
    url: "/ICLOCK/getrequest.aspx?SN=EUF7263000673",
  });
  assert.equal(upper.statusCode, 200);
  assert.equal(upper.body, "C:cmd-1:GETDEVICEINFO");
});

test("iclock never acks an attendance batch that is malformed or not fully stored", async () => {
  let ingestResult = { received: 1, stored: 1, duplicate: 0, unmatched: 0, invalid: 0, failed: 0 };
  let failures = 0;
  const events = [];
  const app = Fastify({ logger: false });
  app.register(iclockRoutes, {
    registry: createProtocolRegistry(),
    discovery: { async discover() { return { id: "dev-1", serial_number: "EUF7263000673", manufacturer: "eSSL", timezone: "Asia/Kolkata" }; } },
    attendance: { async ingest() { return ingestResult; } },
    commandService: { async dispatch() { return { body: "OK" }; }, async complete() {}, async acknowledge() {} },
    deviceRepo: { async touch() {}, async recordFailure() { failures++; }, async updateInfo() {} },
    deviceUserRepo: { async upsertMany() { return 0; } },
    deviceDataRepo: { async upsertBiometrics() { return 0; }, async upsertOperationLogs() { return 0; }, async upsertAttPhotos() { return 0; } },
    telemetryRepo: { async record() {} },
    eventRepo: { async record(ev) { events.push(ev); } },
    config: {},
    logger: { warn() {}, error() {}, info() {} },
  });

  const post = (payload) => app.inject({
    method: "POST",
    url: "/iclock/cdata.aspx?SN=EUF7263000673&table=ATTLOG",
    headers: { "content-type": "text/plain" },
    payload,
  });

  // Malformed: nonblank body that parses no punches must not be acked.
  const malformed = await post("not-a-punch-row\n");
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body, "ERR:MALFORMED");
  assert.equal(events.at(-1).processingStatus, "failed");

  // Storage failure: a failed row must produce a 503 so the device retries.
  ingestResult = { received: 1, stored: 0, duplicate: 0, unmatched: 0, invalid: 0, failed: 1 };
  const failed = await post("101\t2026-12-09 19:30:00\t0\t1\t\n");
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.body, "ERR:STORAGE");
  assert.equal(failures, 2);

  // Already-saved retry and unmatched rows are accounted for before acking.
  ingestResult = { received: 2, stored: 0, duplicate: 1, unmatched: 1, invalid: 0, failed: 0 };
  const ok = await post("101\t2026-12-09 19:30:00\t0\t1\t\n102\t2026-12-09 19:31:00\t0\t1\t\n");
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body, "OK: 2");
});
