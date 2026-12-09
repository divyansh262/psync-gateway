import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../src/config/index.js";

test("config requires DATABASE_URL and secrets", () => {
  assert.throws(() => loadConfig({}), /DATABASE_URL|configuration/i);
});

test("config applies defaults and parses booleans/numbers", () => {
  const c = loadConfig({
    DATABASE_URL: "postgres://x/y",
    GYMOS_SHARED_SECRET: "s",
    MGMT_API_TOKEN: "t",
    METRICS_ENABLED: "true",
    OFFLINE_AFTER_SECONDS: "600",
    DEVICE_ALLOWED_CIDRS: "10.0.0.0/8, 192.168.0.0/16",
  });
  assert.equal(c.DEVICE_HTTP_PORT, 8080);
  assert.equal(c.OFFLINE_AFTER_SECONDS, 600);
  assert.equal(c.METRICS_ENABLED, true);
  assert.deepEqual(c.deviceAllowedCidrs, ["10.0.0.0/8", "192.168.0.0/16"]);
  assert.equal(c.isProd, false);
});
