import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceLocalToUtc, formatZkTimeSecond, parsePackedTime } from "../../src/utils/time.js";

test("parsePackedTime parses 14-digit packed time", () => {
  const d = parsePackedTime("20260115093000");
  assert.equal(d.getUTCFullYear(), 2026);
  assert.equal(d.getUTCMonth(), 0);
  assert.equal(d.getUTCDate(), 15);
  assert.equal(d.getUTCHours(), 9);
  assert.equal(d.getUTCMinutes(), 30);
});

test("parsePackedTime rejects malformed input", () => {
  assert.equal(parsePackedTime("2026-01-15"), null);
  assert.equal(parsePackedTime(""), null);
});

test("deviceLocalToUtc converts IST local to UTC (UTC+5:30)", () => {
  // 09:30 IST == 04:00 UTC
  const utc = deviceLocalToUtc("2026-01-15 09:30:00", "Asia/Kolkata");
  assert.equal(utc.toISOString(), "2026-01-15T04:00:00.000Z");
});

test("deviceLocalToUtc handles UTC zone", () => {
  const utc = deviceLocalToUtc("2026-01-15 09:30:00", "UTC");
  assert.equal(utc.toISOString(), "2026-01-15T09:30:00.000Z");
});

test("deviceLocalToUtc returns null on bad input", () => {
  assert.equal(deviceLocalToUtc("not-a-time", "Asia/Kolkata"), null);
});

test("deviceLocalToUtc handles slash separators and single-digit fields", () => {
  const utc = deviceLocalToUtc("2026/9/6 8:05:03", "Asia/Kolkata");
  assert.equal(utc.toISOString(), "2026-09-06T02:35:03.000Z");
});

test("formatZkTimeSecond decodes ZKTeco packed seconds since 2000-01-01", () => {
  // 2026-12-16 10:30:00 -> ((26*12 + 11)*31 + 15)*86400 + 10*3600 + 30*60
  const sec = ((26 * 12 + 11) * 31 + 15) * 86400 + 10 * 3600 + 30 * 60;
  assert.equal(formatZkTimeSecond(String(sec)), "2026-12-16 10:30:00");
});
