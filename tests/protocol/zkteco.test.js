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
