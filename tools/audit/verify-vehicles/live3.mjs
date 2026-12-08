// Production bundle (vite build output served by the game server itself on :2622), two clients.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-vehicles/shots'; fs.mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:2622';
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, w, h) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addInitScript(() => { try { localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: 'low' })); } catch {} });
  const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page;
};
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const h = window.__dr.hud; return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, speed: s.speed, hud: { fps: h.fps, ping: h.ping, engine: h.engine, lights: h.lights, tooBig: h.tooBig, canEnter: h.canEnter, banner: h.banner }, veh: [...g.vehicles.values()].map((v) => ({ id: v.id, s: v.s, x: v.x, z: v.z })) }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = async (name, fn) => { log(`\n=== ${name} ===`); try { await fn(); } catch (e) { log('SECTION ERROR:', e.message.split('\n')[0]); } };
const a = await mk('A', 800, 450), b = await mk('B', 480, 270);
const isProd = await a.evaluate(() => [...document.scripts].map((s) => s.src).join(','));
log('script tags:', isProd);
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await sleep(2500);
let sa = await st(a), sb = await st(b); const vidA = sa.vh;
await section('P1 start', async () => { const dom = await a.evaluate(() => document.body.innerText.replace(/\s+/g, ' ')); log(`A vh=${sa.vh} h=${sa.h} fps=${sa.hud.fps} | B vh=${sb.vh}; taxis=${sa.veh.length}; HUD text has MPH=${/MPH/.test(dom)} 'ENGINE ON [X]'=${dom.includes('ENGINE ON [X]')} 'HEADLIGHTS OFF [L]'=${dom.includes('HEADLIGHTS OFF [L]')}`); });
await section('P2 drive + sync', async () => {
  await a.keyboard.down('KeyW'); await sleep(2500); const mid = await st(a); await a.keyboard.up('KeyW'); await a.keyboard.down('Space'); await sleep(2500); await a.keyboard.up('Space'); await sleep(800);
  const ea = await st(a); const eb = await st(b); const vb = eb.veh.find((v) => v.id === vidA);
  log(`peak speed ${mid.speed.toFixed(1)} m/s; at rest: A predicted (${ea.x.toFixed(3)},${ea.z.toFixed(3)}) vs server snapshot seen by B (${vb.s.x},${vb.s.z}) gap ${Math.hypot(ea.x - vb.s.x, ea.z - vb.s.z).toFixed(4)} m; B renders it at gap ${Math.hypot(vb.x - vb.s.x, vb.z - vb.s.z).toFixed(4)} m; moved ${Math.hypot(ea.x - sa.x, ea.z - sa.z).toFixed(1)} m from start`);
});
await section('P3 toggles', async () => {
  await a.keyboard.press('KeyL'); const okL = await a.waitForFunction(() => window.__dr.hud.lights === true, null, { timeout: 8000 }).then(() => true, () => false);
  await a.keyboard.press('KeyX'); const okX = await a.waitForFunction(() => window.__dr.hud.engine === false, null, { timeout: 8000 }).then(() => true, () => false);
  await sleep(600); const h = (await st(a)).hud; const fB = (await st(b)).veh.find((v) => v.id === vidA).s.f; log(`L then X: hud lights=${h.lights} engine=${h.engine} (converged ${okL}/${okX}); flags on client B=${fB}`);
  await a.keyboard.down('KeyW'); await sleep(1200); const s = await st(a); await a.keyboard.up('KeyW'); log(`engine off + W 1.2 s -> speed ${s.speed}`);
  await a.keyboard.press('KeyX'); await a.keyboard.press('KeyL'); await sleep(900);
});
await section('P4 exit / enter', async () => {
  await a.keyboard.press('KeyE'); await a.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 8000 }); await sleep(900); let s = await st(a); const v = s.veh.find((x) => x.id === vidA);
  log(`after E: vh=${s.vh} driver=${v.s.dr} dist=${Math.hypot(s.x - v.s.x, s.z - v.s.z).toFixed(2)} m canEnter=${s.hud.canEnter}`);
  await a.keyboard.press('KeyE'); await a.waitForFunction(() => window.__dr.game.debugState().vh >= 0, null, { timeout: 8000 }); s = await st(a); log(`after E again: vh=${s.vh}`);
});
await section('P5 driver size vs taxi (grow while seated)', async () => {
  for (const k of [0, 2, 3]) {
    await send(a, { t: 'dbg', c: 'grow', a: k }); await sleep(1500);
    await a.evaluate(() => { const g = window.__dr.game; g.input.lastLookAt = performance.now() + 1e9; g.camYaw = g.veh.yaw + 1.15; g.camPitch = -0.12; }); await sleep(1800);
    const s = await st(a); await a.screenshot({ path: `${OUT}/prod-driver-k${k}.png` }); log(`k=${k}: h=${s.snap.h} vh=${s.vh} (screenshot prod-driver-k${k}.png)`);
  }
  await send(a, { t: 'dbg', c: 'grow', a: 4 }); await sleep(1500); const s = await st(a); log(`k=4: h=${s.snap.h} vh=${s.vh} tooBig=${s.hud.tooBig} banner='${s.hud.banner}'`);
  await a.keyboard.press('KeyE'); await sleep(900); log(`E while too big -> vh=${(await st(a)).vh}`);
});
await browser.close();
