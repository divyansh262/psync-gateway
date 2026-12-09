// Management API authentication. All /api/* management endpoints require the
// gateway management token (GymOS -> gateway). Device endpoints are NOT behind
// this (they are isolated on a separate listener + optional IP allowlist).
import { timingSafeEqual } from "node:crypto";
import { Errors } from "../utils/errors.js";

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function managementAuthPlugin(app, { config }) {
  app.decorate("requireManagementAuth", async (req) => {
    const provided = (req.headers["authorization"] || "").replace(/^Bearer\s+/i, "").trim();
    const alt = req.headers["x-gateway-token"];
    if (!safeEqual(provided || alt || "", config.MGMT_API_TOKEN)) {
      throw Errors.unauthorized("Invalid management token");
    }
  });
}
