import { test } from "node:test";
import assert from "node:assert/strict";
import { generateClaimToken, hashToken, verifyToken } from "../../src/security/claimToken.js";

test("claim tokens are high-entropy and unique", () => {
  const a = generateClaimToken();
  const b = generateClaimToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 32);
});

test("verifyToken validates the correct token only", () => {
  const token = generateClaimToken();
  const hash = hashToken(token);
  assert.equal(verifyToken(token, hash), true);
  assert.equal(verifyToken("wrong", hash), false);
  assert.equal(verifyToken(token, null), false);
  assert.equal(verifyToken(null, hash), false);
});

test("hashToken is stable and not the raw token", () => {
  const token = generateClaimToken();
  assert.equal(hashToken(token), hashToken(token));
  assert.notEqual(hashToken(token), token);
});
