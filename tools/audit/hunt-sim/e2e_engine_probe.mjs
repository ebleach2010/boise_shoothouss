// Instrumented replay of the e2e step "engine and headlights toggle independently":
// how long after KeyL+KeyX does window.__dr.hud show lights=true / engine=false, and what would the test have read at +400 ms?
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5141'; const TRIALS = Number(process.env.TRIALS ?? 12);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const a = await mk('A'), b = await mk('B', { ...devices['iPhone 13 landscape'] });
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.tap('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(1500);
await a.evaluate(() => {
  const P = (window.__probe = { t0: 0, hudL: 0, hudE: 0, snapL: 0, snapE: 0, frames: 0, maxFrame: 0, lastFrame: 0, sentL: 0, sentE: 0 });
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyL') { Object.assign(P, { t0: performance.now(), hudL: 0, hudE: 0, snapL: 0, snapE: 0, frames: 0, maxFrame: 0, lastFrame: performance.now(), want: !window.__dr.hud.lights, wantE: !window.__dr.hud.engine }); } }, true);
  const tick = () => { const g = window.__dr.game, h = window.__dr.hud; const v = g.vehicles.get(g.myVeh)?.s; const now = performance.now(); if (P.t0) {
      if (!P.hudL && h.lights === P.want) P.hudL = now - P.t0; if (!P.hudE && h.engine === P.wantE) P.hudE = now - P.t0;
      if (!P.snapL && v && !!(v.f & 2) === P.want) P.snapL = now - P.t0; if (!P.snapE && v && !!(v.f & 1) === P.wantE) P.snapE = now - P.t0; } };
  setInterval(tick, 4);
  const raf = () => { const now = performance.now(); if (P.t0) { P.frames++; P.maxFrame = Math.max(P.maxFrame, now - P.lastFrame); P.lastFrame = now; } requestAnimationFrame(raf); }; requestAnimationFrame(raf);
});
// drive first, exactly like the e2e script does
await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW'); await a.waitForTimeout(400);
const rows = []; let wouldFail = 0;
for (let i = 0; i < TRIALS; i++) {
  const before = await a.evaluate(() => ({ l: window.__dr.hud.lights, e: window.__dr.hud.engine }));
  await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX'); await a.waitForTimeout(400);
  const at400 = await a.evaluate(() => ({ l: window.__dr.hud.lights, e: window.__dr.hud.engine, fps: window.__dr.hud.fps, t: performance.now() - window.__probe.t0 }));
  await a.waitForTimeout(1600);
  const p = await a.evaluate(() => ({ ...window.__probe }));
  const ok400 = at400.l === !before.l && at400.e === !before.e; if (!ok400) wouldFail++;
  rows.push(`trial ${String(i + 1).padStart(2)}: server snapshot showed lights@${p.snapL.toFixed(0)}ms engine@${p.snapE.toFixed(0)}ms | HUD showed lights@${p.hudL.toFixed(0)}ms engine@${p.hudE.toFixed(0)}ms | test read at ${at400.t.toFixed(0)}ms -> ${ok400 ? 'PASS' : 'FAIL (HUD stale: lights=' + at400.l + ' engine=' + at400.e + ')'} | fps=${at400.fps} worst frame ${p.maxFrame.toFixed(0)}ms`);
}
console.log(rows.join('\n')); console.log(`\n${wouldFail}/${TRIALS} trials would have FAILED the e2e assertion (fixed 400 ms wait)`);
await browser.close();
