import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import express from "express";
import { serveFrontend } from "../src/core/serve-frontend.js";

test("production serves fingerprinted resources with long cache and revalidates HTML", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "rh-cache-test-"));
  const assets = join(directory, "assets");
  const index = join(directory, "index.html");
  const fingerprinted = join(assets, "index-AbCd1234.js");
  const publicAsset = join(assets, "public.js");
  await mkdir(assets);
  await writeFile(index, "<!doctype html><title>RH</title>");
  await writeFile(fingerprinted, "export {};");
  await writeFile(publicAsset, "export {};");
  t.after(async () => {
    await Promise.all([index, fingerprinted, publicAsset].map((file) => unlink(file)));
    await rmdir(assets);
    await rmdir(directory);
  });

  const originalNodeEnv = process.env.NODE_ENV;
  const originalFrontendDir = process.env.FRONTEND_DIST_DIR;
  const app = express();
  app.get("/api/status", (_request, response) => response.json({ ok: true }));
  try {
    process.env.NODE_ENV = "production";
    process.env.FRONTEND_DIST_DIR = directory;
    serveFrontend(app);
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalFrontendDir === undefined) delete process.env.FRONTEND_DIST_DIR;
    else process.env.FRONTEND_DIST_DIR = originalFrontendDir;
  }
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const hashed = await fetch(`${base}/assets/index-AbCd1234.js`);
  assert.equal(hashed.status, 200);
  assert.equal(hashed.headers.get("cache-control"), "public, max-age=31536000, immutable");
  await hashed.text();
  for (const path of ["/", "/dashboard", "/index.html"]) {
    const html = await fetch(`${base}${path}`, { headers: { Accept: "text/html" } });
    assert.equal(html.status, 200);
    assert.equal(html.headers.get("cache-control"), "no-cache");
    assert.match(await html.text(), /<title>RH<\/title>/);
  }
  const unversioned = await fetch(`${base}/assets/public.js`);
  assert.equal(unversioned.status, 200);
  assert.doesNotMatch(unversioned.headers.get("cache-control") ?? "", /immutable/);
  await unversioned.text();
  const api = await fetch(`${base}/api/status`);
  assert.doesNotMatch(api.headers.get("cache-control") ?? "", /immutable/);
  assert.deepEqual(await api.json(), { ok: true });
  const missing = await fetch(`${base}/assets/missing.js`);
  assert.equal(missing.status, 404);
  await missing.text();
});
