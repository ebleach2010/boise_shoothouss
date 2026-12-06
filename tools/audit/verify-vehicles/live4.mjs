// Back-to-back L then X presses (exactly what tools/e2e/two-clients.mjs:43 does), but wait for convergence instead of sleeping 400 ms.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const URL = 'http://localhost:2622'; const log = (...a) => console.log(...a); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (w, h, quality) => { const ctx = await browser.newContext({ viewport: { width: w, height: h } }); if (quality) await ctx.addInitScript((q) => { try { localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q })); } catch {} }, quality); const page = await ctx.newPage(); page.on('pageerror', (e) => log('PAGE ERROR', e.message)); await page.goto(URL); return page; };
const a = await mk(1280, 720, null), b = await mk(480, 270, 'low'); // A = the e2e's exact desktop configuration (default quality 'high')
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await sleep(2500);
const hud = () => a.evaluate(() => ({ e: window.__dr.hud.engine, l: window.__dr.hud.lights, fps: window.__dr.hud.fps, ping: window.__dr.hud.ping }));
const vid = await a.evaluate(() => window.__dr.game.debugState().vh);
for (let t = 0; t < 6; t++) {
  const h0 = await hud(); const t0 = Date.now();
  await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX');
  await sleep(400); const at400 = await hud();
  const ok = await a.waitForFunction(([e, l]) => window.__dr.hud.engine === e && window.__dr.hud.lights === l, [!h0.e, !h0.l], { timeout: 10000 }).then(() => true, () => false); const dt = Date.now() - t0;
  await sleep(300); const fB = await b.evaluate((vid) => window.__dr.game.vehicles.get(vid).s.f, vid);
  log(`trial ${t}: before eng=${h0.e} lights=${h0.l} fps=${h0.fps} ping=${h0.ping} | 400 ms after L+X (when the e2e reads): eng=${at400.e} lights=${at400.l} -> e2e-style read ${at400.e === !h0.e && at400.l === !h0.l ? 'OK' : 'STALE'} | both toggles eventually on HUD=${ok} after ${dt} ms | server flags via client B=${fB}`);
}
await browser.close();
