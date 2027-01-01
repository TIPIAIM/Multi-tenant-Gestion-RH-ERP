/** Opt-in registration layout smoke test. Runs on a synthetic loopback API,
 * with an isolated browser profile. It never submits a registration.
 * node apps/web/test/workspace-registration-browser.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const result = await check(); if (result) return result; } catch { /* still starting */ }
    await sleep(80);
  }
  throw new Error(`Timeout: ${label}`);
}

const root = resolve(import.meta.dirname, "../../..");
const chromePath = [process.env.RH_TEST_CHROME, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(path => path && existsSync(path));
assert.ok(chromePath, "Chromium compatible required; set RH_TEST_CHROME if necessary");
const profile = await mkdtemp(join(tmpdir(), "rh-registration-layout-"));
let registrationRequests = 0;
const api = createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url?.startsWith("/api/v1/tenants/availability/")) {
    res.end(JSON.stringify({ success: true, data: { slug: "organisation-test", available: true, reason: "AVAILABLE" } }));
  } else {
    if (req.url?.startsWith("/api/v1/tenants/register")) registrationRequests++;
    res.statusCode = 401;
    res.end(JSON.stringify({ success: false, error: { code: "AUTH_REQUIRED", message: "Fixture only" } }));
  }
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
const port = api.address().port;
const vitePort = 5194;
const url = `http://127.0.0.1:${vitePort}`;
const vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort"], { cwd: join(root, "apps/web"), env: { ...process.env, VITE_API_URL: `http://127.0.0.1:${port}/api/v1` }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
let viteOutput = "";
vite.stdout.on("data", data => viteOutput += data);
vite.stderr.on("data", data => viteOutput += data);
let chrome, ws;
try {
  await until(async () => (await fetch(url)).ok, "Vite startup");
  const probe = await (await fetch(`${url}/api/v1/tenants/availability/organisation-test`)).json();
  assert.equal(probe.data?.available, true, "mock backend available");
  chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--disable-background-networking", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", windowsHide: true });
  const debugPort = await until(async () => (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0], "isolated test browser");
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  ws = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await once(ws, "open");
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", event => { const message = JSON.parse(event.data); const entry = pending.get(message.id); if (entry) { pending.delete(message.id); message.error ? entry.reject(message.error) : entry.resolve(message.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); ws.send(JSON.stringify({ id: next, method, params })); });
  const js = async expression => { const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.text); return result.result.value; };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });

  async function fit(step, width, height, desktop) {
    await until(() => js(`Boolean(document.querySelector('[data-step="${step}"]'))`), step);
    await sleep(100);
    const layout = await js(`(() => { const root = document.documentElement; const button=document.querySelector('.workspace-form-actions .workspace-primary-button'); const r=button.getBoundingClientRect(); return { width:root.scrollWidth, height:root.scrollHeight, viewportWidth:innerWidth, viewportHeight:innerHeight, ctaTop:r.top, ctaBottom:r.bottom }; })()`);
    assert.ok(layout.width <= layout.viewportWidth + 1, `${width}x${height} ${step}: horizontal overflow ${JSON.stringify(layout)}`);
    if (desktop) {
      assert.ok(layout.height <= layout.viewportHeight + 1, `${width}x${height} ${step}: page scroll ${JSON.stringify(layout)}`);
      assert.ok(layout.ctaTop >= 0 && layout.ctaBottom <= layout.viewportHeight + 1, `${width}x${height} ${step}: hidden action`);
    } else {
      await js("document.querySelector('.workspace-form-actions .workspace-primary-button').scrollIntoView({block:'center'})");
      const visible = await js("(() => { const r=document.querySelector('.workspace-form-actions .workspace-primary-button').getBoundingClientRect(); return r.top>=0 && r.bottom<=innerHeight+1; })()");
      assert.ok(visible, `${width}x${height} ${step}: action not reachable`);
    }
    console.log(`${width}x${height} ${step}: ${desktop ? 'fits viewport' : 'action reachable'}`);
  }

  for (const [width, height, desktop] of [[1896, 912, true], [1366, 768, true], [1024, 600, true], [3840, 2160, true], [390, 844, false], [320, 568, false]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: !desktop });
    await send("Page.navigate", { url: `${url}/register?layout=${width}` });
    await fit("organization", width, height, desktop);
    await js(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; for (const [selector,value] of [['.workspace-field-name input','Organisation test'],['.workspace-field-legal input','Organisation test SARL']]) {const input=document.querySelector(selector);set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));} })()`);
    await until(() => js("!document.querySelector('.workspace-form-actions .workspace-primary-button')?.disabled"), "available slug");
    await js("document.querySelector('.workspace-form-actions .workspace-primary-button').click()");
    await fit("administrator", width, height, desktop);
    await js(`(() => { const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const values=['Administrateur test','test@example.invalid','TestSeulement123!','TestSeulement123!']; document.querySelectorAll('[data-step="administrator"] input').forEach((input,i)=>{set.call(input,values[i]);input.dispatchEvent(new Event('input',{bubbles:true}));}); })()`);
    await until(() => js("!document.querySelector('.workspace-form-actions .workspace-primary-button')?.disabled"), "valid administrator form");
    await js("document.querySelector('.workspace-form-actions .workspace-primary-button').click()");
    await fit("validation", width, height, desktop);
    assert.equal(await js("document.querySelector('.workspace-form-actions .workspace-primary-button').disabled"), true, "terms still required");
  }
  assert.equal(registrationRequests, 0);
} catch (error) {
  console.error(viteOutput.slice(-2500));
  throw error;
} finally {
  ws?.close();
  chrome?.kill();
  vite.kill();
  api.close();
}
