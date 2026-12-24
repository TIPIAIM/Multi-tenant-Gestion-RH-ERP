import assert from "node:assert/strict";
import { test } from "node:test";
import { isSafeApiRequestPath } from "../src/lib/api-request-path.ts";

test("authenticated HTTP client only accepts ordinary relative API paths", () => {
  for (const path of ["/auth/login", "/agents/123/photo", "/files/123/download?mode=inline", "/backups"]) {
    assert.equal(isSafeApiRequestPath(path), true, path);
  }
  for (const path of [undefined, "", "https://external.invalid", "//external.invalid", "/\\external.invalid", "/\texternal.invalid", "/%2Fexternal.invalid", "/../private", "/%2e%2e/private", " /auth/login"]) {
    assert.equal(isSafeApiRequestPath(path), false, String(path));
  }
});
