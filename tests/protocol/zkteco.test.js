import { test } from "node:test";
import assert from "node:assert/strict";
import { createProtocolRegistry } from "../../src/protocols/registry.js";

test("registry resolves ZKTeco/eSSL devices on /iclock", () => {
  const reg = createProtocolRegistry();
  const a = reg.resolve({ url: "/iclock/cdata?SN=ABC", method: "GET", query: { SN: "ABC" }, headers: {} });
  assert.ok(a);
  assert.ok(["ZKTeco", "eSSL"].includes(a.manufacturer));
});

test("registry returns null for non-iclock traffic", () => {
  const reg = createProtocolRegistry();
  assert.equal(reg.resolve({ url: "/health", method: "GET", query: {}, headers: {} }), null);
});

test("handshake parses serial + firmware from options", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const hs = a.parseHandshake({ query: { SN: "MB20-001", options: "all&push=1&ver=5.7.1&mfr=ZKTeco" } });
  assert.equal(hs.serial, "MB20-001");
  assert.equal(hs.firmware, "5.7.1");
});

test("attlog parsing extracts punches and maps verify method", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("eSSL");
  const body = "U001\t20260115093000\t0\t1\t\nU002\t20260115093100\t0\t15\t";
  const punches = a.parseAttendance({ query: { table: "attlog" }, body });
  assert.equal(punches.length, 2);
  assert.equal(punches[0].deviceUserId, "U001");
  assert.equal(punches[0].verifyMethod, "fingerprint");
  assert.equal(punches[1].verifyMethod, "face");
});

test("attlog ignores malformed lines", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const punches = a.parseAttendance({ query: { table: "attlog" }, body: "garbage\n\nU1\t20260115093000\t0\t1" });
  assert.equal(punches.length, 1);
});

test("attendance ack format is OK: n", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.equal(a.attendanceAck(3), "OK: 3");
  assert.equal(a.handshakeAck(), "OK");
});

test("non-attlog tables produce no punches", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.equal(a.parseAttendance({ query: { table: "operlog2" }, body: "x" }).length, 0);
});

test("attlog handles uppercase table and YYYY-MM-DD HH:MM:SS timestamps from pushver 2.4.1", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("eSSL");
  const body = "101\t2026-12-09 19:30:00\t0\t1\t\n102\t2026-12-09 19:31:00\t0\t15\t";
  const punches = a.parseAttendance({ query: { table: "ATTLOG" }, body });
  assert.equal(punches.length, 2);
  assert.equal(punches[0].deviceUserId, "101");
  assert.equal(punches[0].timeRaw, "2026-12-09 19:30:00");
  assert.equal(punches[0].verifyMethod, "fingerprint");
  assert.equal(punches[1].verifyMethod, "face");
});

test("handshake parses firmware from INFO and protocolVersion from pushver", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const hs = a.parseHandshake({
    query: { SN: "EUF7263000673", pushver: "2.4.1", INFO: "ZLM60-NF28VA-Ver2.0.12,1,1,11,192.168.1.31" },
  });
  assert.equal(hs.serial, "EUF7263000673");
  assert.equal(hs.firmware, "ZLM60-NF28VA-Ver2.0.12");
  assert.equal(hs.protocolVersion, "PUSH-2.4.1");
});

test("parseCommandResult handles key=value devicecmd lines", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const res = a.parseCommandResult({ query: {}, body: "ID=cmd-1&Return=0&CMD=INFO\n" });
  assert.deepEqual(res, [{ id: "cmd-1", result: "0", cmd: "INFO" }]);
});

test("handshakeAck returns ADMS GET OPTION FROM block for pushver/aspx options=all", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const ack = a.handshakeAck({
    endpoint: "/iclock/cdata.aspx",
    query: { SN: "EUF7263000673", options: "all", pushver: "2.4.1" },
  });
  assert.match(ack, /^GET OPTION FROM: EUF7263000673\n/);
  assert.match(ack, /Stamp=0/);
  assert.match(ack, /TransFlag=1111111111/);
  assert.match(ack, /Realtime=1/);
  assert.equal(a.handshakeAck(), "OK");
});

test("parseOperlogUsers extracts USER records without storing password", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const users = a.parseOperlogUsers({
    query: { table: "OPERLOG" },
    body: "USER PIN=101\tName=Divyansh\tPri=14\tPasswd=secret123\tCard=4455\tGrp=1\nOPLOG 3\t0\t2026-12-09\n",
  });
  assert.equal(users.length, 1);
  assert.equal(users[0].deviceUserId, "101");
  assert.equal(users[0].name, "Divyansh");
  assert.equal(users[0].privilege, "14");
  assert.equal(users[0].card, "4455");
  assert.equal(users[0].hasPassword, true);
  assert.equal(users[0].rawMeta.Passwd, undefined);
});

test("serializeCommand emits real ADMS opcodes", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.equal(a.serializeCommand("read_info", {}), "INFO");
  assert.equal(
    a.serializeCommand("pull_attendance", {}),
    "DATA QUERY ATTLOG StartTime=2020-01-01 00:00:00\tEndTime=2035-12-31 23:59:59"
  );
  assert.equal(a.serializeCommand("pull_users", {}), "DATA QUERY USERINFO");
  assert.equal(a.serializeCommand("check", {}), "CHECK");
});

test("buildCommandResponse strips hyphens and parseCommandResult restores UUID", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const id = "fe3663cc-7803-43c7-a2ad-4e3b8d9554c5";
  const framed = a.buildCommandResponse(null, [{ id, command_type: "check", command_payload: {} }]);
  assert.equal(framed, "C:fe3663cc780343c7a2ad4e3b8d9554c5:CHECK");
  const parsed = a.parseCommandResult({ query: {}, body: "ID=fe3663cc780343c7a2ad4e3b8d9554c5&Return=0&CMD=CHECK" });
  assert.deepEqual(parsed, [{ id, result: "0", cmd: "CHECK" }]);
});




