import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const URL = 'http://localhost:5107'; const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, w, h, q) => { const ctx = await browser.newContext({ viewport: { width: w, height: h } }); await ctx.addInitScript((q) => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q })), q); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
// small viewports + low quality so the software renderer runs fast enough to say something about netcode rather than frame time
const a = await mk('A', 480, 270, 'low'); const b = await mk('B', 480, 270, 'low');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.click('text=READY UP');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(5000);
const info = await a.evaluate(() => ({ ping: window.__dr.net.ping, fps: window.__dr.hud.fps, url: window.__dr.net.ws?.url }));
log(`[latency] client-measured ping ${info.ping.toFixed(0)} ms, fps ${info.fps}, ws ${info.url}`);
// A leaves the taxi and walks; record per-frame: time, predicted pos, server-ack pos, correction offset
await a.evaluate(() => { window.__dr.game.input.enabled = true; }); await a.keyboard.press('KeyE'); await a.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 10000 }); await a.waitForTimeout(1500);
await a.evaluate(() => { const g = window.__dr.game; const T = (window.__t = { rows: [], keyAt: 0 }); window.addEventListener('keydown', (e) => { if (e.code === 'KeyW' && !T.keyAt) T.keyAt = performance.now(); }, true);
  const f = () => { const s = g.debugState(); T.rows.push([performance.now(), g.me.x, g.me.z, s.snap.x, s.snap.z, Math.hypot(g.errX, g.errZ), g.pending.length]); requestAnimationFrame(f); }; requestAnimationFrame(f); });
await a.keyboard.down('KeyW'); await a.waitForTimeout(3000); await a.keyboard.up('KeyW'); await a.waitForTimeout(1500);
const r = await a.evaluate(() => { const T = window.__t; const rows = T.rows.filter((r) => r[0] >= T.keyAt); const p0 = T.rows.filter((r) => r[0] < T.keyAt).at(-1); const d = (r, i) => Math.hypot(r[i] - p0[1], r[i + 1] - p0[2]);
  const firstLocal = rows.find((r) => d(r, 1) > 0.005), firstServer = rows.find((r) => d(r, 3) > 0.005); const end = rows.at(-1);
  return { localMs: firstLocal[0] - T.keyAt, serverMs: firstServer[0] - T.keyAt, maxErr: Math.max(...rows.map((r) => r[5])), maxPending: Math.max(...rows.map((r) => r[6])), finalGap: Math.hypot(end[1] - end[3], end[2] - end[4]), walked: d(end, 1), frames: rows.length }; });
log(`[prediction] after keydown W: own character moved locally after ${r.localMs.toFixed(0)} ms; first server snapshot showing movement after ${r.serverMs.toFixed(0)} ms; un-acked inputs held (max) ${r.maxPending}; max correction offset while walking ${r.maxErr.toFixed(4)} m; walked ${r.walked.toFixed(2)} m; after stopping, predicted vs server position gap ${r.finalGap.toFixed(4)} m`);
// interpolation: B watches A walk; compare B's rendered position of A with the newest snapshot B holds
const ida = await a.evaluate(() => window.__dr.game.debugState().you);
await b.evaluate((ida) => { const g = window.__dr.game; const T = (window.__t = { rows: [] }); const f = () => { const p = g.players.get(ida); if (p && p.s) T.rows.push([performance.now(), p.x, p.z, p.s.x, p.s.z, p.buf.length]); requestAnimationFrame(f); }; requestAnimationFrame(f); }, ida);
await a.keyboard.down('KeyW'); await a.waitForTimeout(3000); const rb = await b.evaluate(() => { const rows = window.__t.rows.slice(-25); const lag = rows.map((r) => Math.hypot(r[1] - r[3], r[2] - r[4])); const distinct = new Set(rows.map((r) => r[1].toFixed(4) + ',' + r[2].toFixed(4))).size; const snapDistinct = new Set(rows.map((r) => r[3] + ',' + r[4])).size; return { n: rows.length, meanLag: lag.reduce((x, y) => x + y, 0) / lag.length, distinct, snapDistinct }; }); await a.keyboard.up('KeyW');
log(`[interpolation] on B, remote player A walking at ~0.64 m/s: rendered position trails newest snapshot by mean ${rb.meanLag.toFixed(3)} m (0.11 s x speed = 0.07 m expected); ${rb.distinct} distinct rendered positions over ${rb.n} frames vs ${rb.snapDistinct} distinct snapshot positions`);
await browser.close(); process.exit(0);
