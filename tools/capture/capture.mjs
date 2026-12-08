// Before/after capture: one screenshot per fixed scene (client/src/game/bench.ts), same place and camera pose on
// every build, so two builds can be compared like for like. Two real clients are in the match so that the shots
// with another player in them are real too. Needs the server running with DEBUG_HOOKS=1.
//   node tools/capture/capture.mjs <outDir> [quality]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'test-results/capture'; const quality = process.argv[3] ?? 'high'; fs.mkdirSync(out, { recursive: true });
const URL = process.env.CLIENT_URL ?? 'http://localhost:5173';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (w, h, q) => { const ctx = await browser.newContext({ viewport: { width: w, height: h } }); await ctx.addInitScript((q) => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q })), q); const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); await p.goto(URL); return p; };
const a = await mk(1280, 720, quality), b = await mk(320, 180, 'low');
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
await a.fill('.inp', 'Riley'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Sam'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
const place = await a.evaluate(() => window.__dr.bench.place()); const scenes = await a.evaluate(() => window.__dr.bench.scenes());
const shot = async (name) => { await a.screenshot({ path: `${out}/${name}.png` }); console.log('shot', name); };
let n = 0; const d = place.door;
// the second player stands 5 m down the street from the 1 m street scenes, sized like us, so "another player in the dark / in my flashlight" is in frame
const parkB = async () => { await send(b, { t: 'dbg', c: 'grow', a: 3 }); await send(b, { t: 'dbg', c: 'tp', a: d.x + d.nx * 6 - d.nz * 5, b: d.z + d.nz * 6 + d.nx * 5 }); };
for (const s of scenes) {
  if (s.name === 'street-1m') await parkB();
  const ok = await a.evaluate((name) => window.__dr.bench.goto(name, 3500), s.name);
  if (!ok) { console.log('skipped', s.name); continue; }
  await shot(`${String(++n).padStart(2, '0')}-${s.name}`);
}
const info = await a.evaluate(() => ({ ...window.__dr.bench.environment(), draws: window.__dr.hud.draws, tris: window.__dr.hud.tris }));
fs.writeFileSync(`${out}/info.json`, JSON.stringify({ quality, place, scenes, info, when: new Date().toISOString() }, null, 1));
await browser.close();
