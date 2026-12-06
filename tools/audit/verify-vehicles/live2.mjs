// Live: the driver's page hangs (main thread blocked, websocket stays open) while the taxi is at speed.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-vehicles/shots'; fs.mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:5122';
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name) => {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: 'low' })); } catch {} });
  const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page;
};
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const h = window.__dr.hud; return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, speed: s.speed, hud: { fps: h.fps, ping: h.ping, feed: h.feed.map((f) => f.text + ' | ' + (f.sub ?? '')) }, veh: [...g.vehicles.values()].map((v) => ({ id: v.id, s: v.s, x: v.x, z: v.z })) }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await sleep(2500);
const sa = await st(a); const vidA = sa.vh;
log(`start: A vh=${sa.vh} fps=${sa.hud.fps}`);
await a.keyboard.down('KeyW'); await sleep(2600);
const pre = (await st(b)).veh.find((v) => v.id === vidA).s;
// block A's main thread for 9 s: no frames, no inputs, but the TCP/WebSocket connection stays up
const hang = a.evaluate(() => { const t = Date.now(); while (Date.now() - t < 9000); return true; });
await sleep(1500); const f1 = await st(b); const v1 = f1.veh.find((v) => v.id === vidA).s;
await sleep(3000); const f2 = await st(b); const v2 = f2.veh.find((v) => v.id === vidA).s; const pa = f2.players.find((p) => p.id === sa.you).s;
log(`seen by client B -> before hang: sp=${pre.sp} m/s. 1.5 s into the hang: pos=(${v1.x},${v1.z}) sp=${v1.sp}; 4.5 s into the hang: pos=(${v2.x},${v2.z}) sp=${v2.sp}; taxi moved ${Math.hypot(v2.x - v1.x, v2.z - v1.z).toFixed(3)} m in 3 s while reporting ${v2.sp} m/s (${(v2.sp * 2.23694).toFixed(0)} mph); driver=${v2.dr}; A connected bit ${pa.f & 32 ? 'SET' : 'clear'}`);
const hp0 = f2.snap.hp; await send(b, { t: 'dbg', c: 'tp', a: v2.x + 0.4, b: v2.z }); await sleep(1300); const f3 = await st(b);
const pa3 = f3.players.find((p) => p.id === sa.you).s; const v3 = f3.veh.find((v) => v.id === vidA).s;
log(`B steps onto the motionless taxi (dbg tp to ${0.4} m from its centre): B hp ${hp0} -> ${f3.snap.hp}, alive=${!!(f3.snap.f & 1)}, deaths=${f3.snap.d}; A height ${pa.h} -> ${pa3.h}, A streak=${pa3.k}; taxi still at (${v3.x},${v3.z}) sp=${v3.sp}; B's kill feed=${JSON.stringify(f3.hud.feed)}`);
await b.screenshot({ path: `${OUT}/stalled-driver-kill-B-view.png` });
await hang; await a.keyboard.up('KeyW'); await sleep(800);
const f4 = await st(b); const v4 = f4.veh.find((v) => v.id === vidA).s; log(`after the hang ends: taxi pos=(${v4.x},${v4.z}) sp=${v4.sp} (it resumes from where it froze)`);
await browser.close();
