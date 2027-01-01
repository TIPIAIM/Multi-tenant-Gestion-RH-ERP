/** Opt-in visual smoke test. Uses a fresh headless browser profile and a mock
 * loopback API only: never loads a customer workspace or the production API.
 * Run from the repository root: node apps/web/test/landing-motion-browser.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sleep = ms => new Promise(r => setTimeout(r,ms));
async function until(check, timeout=15000, label="condition") {
  const end=Date.now()+timeout;
  let last;
  while(Date.now()<end) { try { last=await check(); if(last) return last; } catch {} await sleep(65); }
  throw new Error(`Timeout: ${label}; last=${JSON.stringify(last)}`);
}
const root=resolve(import.meta.dirname,"../../..");
const serveOnly=process.argv.includes("--serve-only");
const chromePath=[process.env.RH_TEST_CHROME, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(path=>path&&existsSync(path));
assert.ok(serveOnly||chromePath,"Chromium compatible required; set RH_TEST_CHROME if necessary");
const temporary=await mkdtemp(join(tmpdir(),"rh-landing-motion-"));
const profile=join(temporary,"profile");
const api=createServer((req,res)=>{
  res.setHeader("Content-Type","application/json");
  if(req.url?.startsWith("/api/v1/saas/public/landing")) {
    res.end(JSON.stringify({success:true,data:{brand:{displayName:"RH Plateforme",mark:"RH",supportContact:""},plans:[{id:"demo-essentiel",name:"Essentiel",description:"Offre de démonstration",monthlyPriceGnf:200000,maxUsers:8},{id:"demo-pro",name:"Professionnel",description:"Offre de démonstration",monthlyPriceGnf:500000,maxUsers:20},{id:"demo-entreprise",name:"Entreprise",description:"Offre de démonstration",monthlyPriceGnf:1000000,maxUsers:150},{id:"demo-grande",name:"Grandes entreprises",description:"Offre de démonstration",monthlyPriceGnf:2000000,maxUsers:500}],taxRateBps:1800,trialAvailable:false,contactEnabled:true,terms:null,privacy:null}}));
  } else { res.statusCode=401; res.end(JSON.stringify({success:false,error:{code:"AUTH_REQUIRED",message:"Session de test absente"}})); }
});
api.listen(0,"127.0.0.1"); await once(api,"listening");
const port=api.address().port, vitePort=5192;
const vite=spawn(process.execPath,[join(root,"node_modules/vite/bin/vite.js"),"--host","127.0.0.1","--port",String(vitePort),"--strictPort"],{cwd:join(root,"apps/web"),env:{...process.env,VITE_API_URL:`http://127.0.0.1:${port}/api/v1`},stdio:["ignore","pipe","pipe"],windowsHide:true});
let viteOutput=""; vite.stdout.on("data",d=>viteOutput+=d); vite.stderr.on("data",d=>viteOutput+=d);
let chrome, ws;
try {
  const url=`http://127.0.0.1:${vitePort}`;
  await until(async()=> (await fetch(url)).ok,30000,"Vite startup");
  // Confirm the isolated fixture really is the backend before opening a page.
  const probe=await (await fetch(`${url}/api/v1/saas/public/landing`)).json();
  assert.equal(probe.data?.plans?.[0]?.id,"demo-essentiel");
  if(serveOnly) {
    console.log(`MOCK_LANDING_READY=${url}`);
    // Time-limited fixture for manual review, no live API connection.
    await sleep(240000);
    process.exitCode=0;
  } else {
  chrome=spawn(chromePath,["--headless=new","--disable-gpu","--disable-background-networking","--no-first-run","--no-default-browser-check","--remote-debugging-port=0",`--user-data-dir=${profile}`,"about:blank"],{stdio:"ignore",windowsHide:true});
  const devtools=await until(async()=>(await readFile(join(profile,"DevToolsActivePort"),"utf8")).split(/\r?\n/)[0],20000,"browser DevTools");
  const targets=await (await fetch(`http://127.0.0.1:${devtools}/json/list`)).json();
  const page=targets.find(item=>item.type==="page"); assert.ok(page);
  ws=new WebSocket(page.webSocketDebuggerUrl); await once(ws,"open");
  let nextId=1; const pending=new Map();
  ws.addEventListener("message",event=>{const message=JSON.parse(event.data); if(message.id&&pending.has(message.id)){const {ok,fail}=pending.get(message.id);pending.delete(message.id); message.error?fail(new Error(message.error.message)):ok(message.result);}});
  const send=(method,params={})=>new Promise((ok,fail)=>{const id=nextId++;pending.set(id,{ok,fail});ws.send(JSON.stringify({id,method,params}));});
  const js=async expression=>{const result=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value;};
  await send("Page.enable"); await send("Runtime.enable");
  async function viewport(width,height,mobile,reduce=false) {
    await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});
    await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:reduce?"reduce":"no-preference"}]});
    await send("Page.navigate",{url:`${url}/?motion=${width}-${reduce}-${Date.now()}`});
    await until(()=>js(`Boolean(document.querySelector('.rh-landing h1')) && document.querySelector('.rh-landing-mascot')?.dataset.phase==='greeting'`),30000,"greeting loaded");
  }
  const phase=()=>js("document.querySelector('.rh-landing-mascot')?.dataset.phase ?? null");
  async function screenshot(filename) {const image=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false}); await writeFile(join(temporary,filename),Buffer.from(image.data,"base64"));}
  async function verifyGreeting(width,height,mobile) {
    await viewport(width,height,mobile); const start=Date.now();
    const initial=await js(`(()=>{let m=document.querySelector('.rh-landing-mascot');return {pointer:getComputedStyle(m).pointerEvents, aria:m.getAttribute('aria-hidden'),count:document.querySelectorAll('.rh-landing-mascot').length,overflow:document.documentElement.scrollWidth>innerWidth,animation:getComputedStyle(m).animationName}})()`);
    assert.deepEqual(initial,{pointer:"none",aria:"true",count:1,overflow:false,animation:"rh-mascot-arrive"});
    await sleep(850);
    const gesture=await js(`(()=>{let m=document.querySelector('.rh-landing-mascot'),a=m.querySelector('.rh-mascot-arm'),b=m.getBoundingClientRect();return {active:getComputedStyle(a).animationName,arm:getComputedStyle(a).transform,within:b.right<=innerWidth+2&&b.bottom<=innerHeight+2,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
    assert.equal(gesture.active,"rh-mascot-thumb"); assert.equal(gesture.within,true); assert.equal(gesture.overflow,false);
    await screenshot(mobile?"mobile-greeting.png":"desktop-greeting.png");
    if(mobile){await js(`document.querySelector('.rh-menu-toggle').click()`);assert.equal(await js(`getComputedStyle(document.querySelector('.rh-landing-mascot')).visibility`),"hidden");await js(`document.querySelector('.rh-menu-toggle').click()`);}
    await until(async()=>await phase()==="leaving",6500,"smooth exit");
    assert.ok(Date.now()-start>=3000,"mascot must stay for at least three seconds after loading");
    assert.equal(await js(`getComputedStyle(document.querySelector('.rh-landing-mascot')).animationName`),"rh-mascot-depart");
    await until(async()=>await phase()===null,2500,"mascot removed from DOM");
    assert.equal(await js(`document.documentElement.scrollWidth>innerWidth`),false);
    await screenshot(mobile?"mobile-after.png":"desktop-after.png");
    console.log(`${mobile?"MOBILE":"DESKTOP"}: salute, 3s hold, no horizontal overflow, smooth exit, removed`);
  }
  await verifyGreeting(1440,900,false);
  await verifyGreeting(390,844,true);
  // Wider desktop and 4K checks: use only the fixture catalogue.
  for (const [width,height] of [[1920,1080],[2560,1440],[3840,2160]]) {
    await viewport(width,height,false);
    await until(()=>js("document.querySelectorAll('.rh-price-card').length===4"),10000,"four catalogue plans");
    const wide=await js(`(()=>{const header=document.querySelector('.rh-landing-header'),wrap=document.querySelector('.rh-hero-grid');const modules=[...document.querySelectorAll('.rh-price-card')].map(card=>new Set([...card.querySelectorAll('[data-module]')].map(item=>item.dataset.module)).size); return {overflow:document.documentElement.scrollWidth>innerWidth,wrap:wrap.getBoundingClientRect().width,heroSize:parseFloat(getComputedStyle(document.querySelector('.rh-hero-copy h1')).fontSize),logo:!!header.querySelector('.rh-brand-emblem img'),initial:getComputedStyle(header).backgroundColor,modules}})()`);
    assert.equal(wide.overflow,false); assert.ok(wide.wrap>=width*.9); assert.ok(wide.heroSize>=width*.043); assert.equal(wide.logo,true); assert.deepEqual(wide.modules,[21,21,21,21]);
    await js("window.scrollTo({top:900,behavior:'instant'})");
    await until(()=>js(`document.querySelector('.rh-landing-header').dataset.scrolled==='true'`),3000,"sticky navigation changes state");
    await sleep(400);
    assert.notEqual(await js("getComputedStyle(document.querySelector('.rh-landing-header')).backgroundColor"),wide.initial);
    await js("window.scrollTo({top:0,behavior:'instant'})");
    await screenshot(`wide-${width}.png`);
    console.log(`WIDE ${width}: fluid interface, full catalogue, no overflow, sticky navigation`);
  }
  await viewport(390,844,true,true);
  assert.equal(await js(`getComputedStyle(document.querySelector('.rh-landing-mascot')).animationName`),"none");
  await until(async()=>await phase()===null,6000,"reduced motion dismissal");
  console.log("REDUCED MOTION: no animation, automatic dismissal");
  console.log(`SCREENSHOTS=${temporary}`);
  }
} catch(error) {
  console.error(viteOutput.slice(-2500)); throw error;
} finally {
  // Only stop the processes created by this script. Keep screenshots for review.
  ws?.close(); chrome?.kill(); vite.kill(); api.close();
}
