/** Isolated browser smoke test: synthetic objectives, no API or database. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
const chromePath = [process.env.RH_TEST_CHROME, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "/usr/bin/chromium"].find(p => p && existsSync(p));
assert.ok(chromePath, "Chromium is required");
const profile = await mkdtemp(join(tmpdir(), "rh-roadmap-editor-"));
const url = "http://127.0.0.1:5196";
const vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5196", "--strictPort"], { cwd: join(root, "apps/web"), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
let output = "", chrome, ws;
vite.stdout.on("data", chunk => output += chunk);
vite.stderr.on("data", chunk => output += chunk);
async function until(check, label) {
  const end = Date.now() + 18000;
  while (Date.now() < end) {
    try { const value = await check(); if (value) return value; } catch {}
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  throw Error("Timeout: " + label);
}
try {
  await until(async () => (await fetch(url + "/test/roadmap-editor-fixture.html")).ok, "Vite");
  chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--disable-background-networking", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore", windowsHide: true });
  const port = await until(async () => (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0], "isolated browser");
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  ws = new WebSocket(targets.find(t => t.type === "page").webSocketDebuggerUrl);
  await once(ws, "open");
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", event => { const m = JSON.parse(event.data); const entry = pending.get(m.id); if (entry) { pending.delete(m.id); m.error ? entry.reject(m.error) : entry.resolve(m.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); ws.send(JSON.stringify({ id: next, method, params })); });
  const js = async expression => { const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.text); return result.result.value; };
  await send("Page.enable");
  await send("Runtime.enable");

  for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 650 });
    await send("Page.navigate", { url: url + "/test/roadmap-editor-fixture.html?width=" + width });
    await until(() => js("!!document.querySelector('.roadmap-objective-card.is-open')"), "editor mounted");
    const layout = await js(`(() => {
      const footer = document.querySelector('.roadmap-editor-footer').getBoundingClientRect();
      const scroller = document.querySelector('.roadmap-editor-scroll');
      const dialog = document.querySelector('.roadmap-editor-modal').getBoundingClientRect();
      return { footerBottom: footer.bottom, width: document.documentElement.scrollWidth, viewportWidth: innerWidth, viewportHeight: innerHeight, bodyHeight: scroller.clientHeight, dialogTop: dialog.top };
    })()`);
    assert.ok(layout.width <= layout.viewportWidth + 1 && layout.footerBottom <= layout.viewportHeight + 1 && layout.dialogTop >= 0 && layout.bodyHeight > 100, JSON.stringify(layout));
    assert.equal(await js("document.querySelector('.roadmap-primary-button').disabled"), true);
    await js(`(() => { const inputs = document.querySelectorAll('.roadmap-objective-card.is-open input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; ['Objectif premier','KPI premier','T1','2027-03-31'].forEach((value,i) => { set.call(inputs[i],value); inputs[i].dispatchEvent(new Event('input',{bubbles:true})); }); const textarea=document.querySelector('.roadmap-objective-card textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,'Description conservée'); textarea.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await until(() => js("!document.querySelector('.roadmap-objective-finish').disabled"), "first objective ready");
    await js("document.querySelector('.roadmap-objective-finish').click()");
    await until(() => js("document.querySelectorAll('.roadmap-objective-card.is-open').length===0"), "completed line folded");
    await js("document.querySelector('#roadmap-add-objective').click()");
    await until(() => js("document.querySelectorAll('.roadmap-objective-card').length===2 && document.activeElement.id.startsWith('roadmap-objective-title-')"), "new objective focused");
    await js(`(() => { const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; const [title,kpi]=document.querySelectorAll('.roadmap-objective-card.is-open input'); set.call(title,'Objectif second'); title.dispatchEvent(new Event('input',{bubbles:true})); set.call(kpi,'KPI second'); kpi.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await until(() => js("!document.querySelector('.roadmap-primary-button').disabled"), "all objectives ready");
    await js("document.querySelector('.roadmap-objective-toggle').click()");
    await until(() => js("document.querySelector('.roadmap-objective-card.is-open input').value==='Objectif premier'"), "reopen first objective");
    assert.equal(await js("document.querySelector('.roadmap-objective-card.is-open textarea').value"), "Description conservée");
    await js("document.querySelector('.roadmap-secondary-action').click()");
    await until(() => js("window.roadmapTestSaves.length===1"), "draft callback");
    await js("document.querySelector('.roadmap-primary-button').click()");
    await until(() => js("window.roadmapTestSaves.length===2"), "submit callback");
    const saves = await js("window.roadmapTestSaves");
    assert.equal(saves[0].submit, false);
    assert.equal(saves[1].submit, true);
    assert.deepEqual(saves[0].input, saves[1].input);
    assert.deepEqual(saves[0].input.items, [
      { title: "Objectif premier", description: "Description conservée", kpiLabel: "KPI premier", plannedPeriod: "T1", dueDate: "2027-03-31" },
      { title: "Objectif second", kpiLabel: "KPI second" },
    ]);
    await js("document.querySelectorAll('.roadmap-objective-delete')[0].click()");
    await until(() => js("document.querySelectorAll('.roadmap-objective-card').length===1"), "remove objective");
    console.log(width + "x" + height + ": fixed footer, accordion, focus, retained values, both save modes and removal verified");
  }
} catch (error) { console.error(output.slice(-1500)); throw error; }
finally { ws?.close(); chrome?.kill(); vite.kill(); }
