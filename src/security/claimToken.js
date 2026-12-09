// Claim token helpers. Tokens are one-time, high-entropy, and stored hashed.
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";

export function generateClaimToken() {
  return randomBytes(24).toString("hex");
}

export function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function verifyToken(token, storedHash) {
  if (!token || !storedHash) return false;
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
