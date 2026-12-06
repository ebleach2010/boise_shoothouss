// Quick visual smoke test: two independent browser contexts, one lobby, screenshots of what each sees.
// Usage: node tools/e2e/smoke.mjs [outDir]   (dev server + client must be running)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // resolves a global install too (NODE_PATH)
import fs from 'node:fs';
const out = process.argv[2] ?? 'test-results'; fs.mkdirSync(out, { recursive: true });
const URL = process.env.CLIENT_URL ?? 'http://localhost:5173';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('console', (m) => { if (m.type() === 'error') console.log(`[${name}] console error:`, m.text()); }); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = await a.textContent('[data-testid=code]'); console.log('lobby code', code);
await a.screenshot({ path: `${out}/01-lobby-host.png` });
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('text=READY'); await a.screenshot({ path: `${out}/02-lobby-two.png` });
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && window.__dr.game.debugState().snap, null, { timeout: 30000 });
await a.waitForTimeout(2500);
console.log('A', JSON.stringify(await a.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, vh: s.vh, draws: s.draws, tris: s.tris, fps: window.__dr.hud.fps }; })));
await a.screenshot({ path: `${out}/03-A-taxi.png` }); await b.screenshot({ path: `${out}/03-B-taxi.png` });
await browser.close();
