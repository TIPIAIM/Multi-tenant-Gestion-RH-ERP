import assert from "node:assert/strict";
import { test } from "node:test";
import { passwordPolicyError } from "../src/features/auth/password-policy";

test("password validation counts UTF-8 bytes and preserves valid passphrases", () => {
  assert.ok(passwordPolicyError("short"));
  assert.equal(passwordPolicyError("une phrase de passe unique"), null);
  assert.equal(passwordPolicyError("é".repeat(36)), null);
  assert.ok(passwordPolicyError("é".repeat(37)));
});
