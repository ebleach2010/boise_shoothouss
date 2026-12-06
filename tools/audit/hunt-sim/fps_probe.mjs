import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5141';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); await page.goto(URL); return page; };
const a = await mk(), b = await mk({ ...devices['iPhone 13 landscape'] });
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.tap('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(2000);
for (const [name, p] of [['A 1280x720 desktop', a], ['B iPhone 13 landscape', b]]) {
  const r = await p.evaluate(() => new Promise((res) => { let n = 0, max = 0, last = performance.now(); const t0 = last; const f = () => { const now = performance.now(); n++; max = Math.max(max, now - last); last = now; if (now - t0 < 6000) requestAnimationFrame(f); else res({ real: n / ((now - t0) / 1000), max, hud: window.__dr.hud.fps }); }; requestAnimationFrame(f); }));
  console.log(`${name}: real requestAnimationFrame rate ${r.real.toFixed(1)} fps (worst frame ${r.max.toFixed(0)} ms) while the in-game HUD counter says ${r.hud} fps`);
}
await browser.close();
