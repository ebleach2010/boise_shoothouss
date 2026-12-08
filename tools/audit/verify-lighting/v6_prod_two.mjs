// Skeptic probe 6: PRODUCTION bundle (client/dist served by the game server on :2625) with TWO real browser clients.
// Does the light inventory hold in the minified build, and does client B actually render A's headlights / flashlight as real lights?
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:2625'; const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-lighting/out';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const out = { url: URL, consoleErrors: [] };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, quality) => { const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } }); await ctx.addInitScript((q) => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q, showStats: true, master: 0 })), quality); const page = await ctx.newPage();
  page.on('pageerror', (e) => out.consoleErrors.push(`[${name}] pageerror ${e.message}`)); page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') { const t = m.text(); if (!/GPU stall|Automatic fallback to software WebGL|GL Driver Message|willReadFrequently/.test(t)) out.consoleErrors.push(`[${name}] ${m.type()} ${t.slice(0, 200)}`); } }); await page.goto(URL); return page; };
const a = await mk('A', 'high'), b = await mk('B', 'medium');
out.bundle = await a.evaluate(() => ({ scripts: [...document.scripts].map((s) => s.src.split('/').pop()), hasDebugHandle: !!window.__dr, viteDevClient: !!document.querySelector('script[src*="@vite/client"]') }));
await a.fill('.inp', 'ProdA'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'ProdB'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 90000 });
await sleep(2500);
const inv = (p) => p.evaluate(() => { const g = window.__dr.game; const r = g.renderer; const by = {}; let cast = 0; g.scene.traverse((o) => { if (o.isLight) { by[o.type] = (by[o.type] ?? 0) + 1; if (o.castShadow) cast++; } }); return { quality: JSON.parse(localStorage.getItem('dr.settings.v1')).quality, lightsByType: by, castShadow: cast, shadowMapEnabled: r.shadowMap.enabled, toneMapping: r.toneMapping, environment: !!g.scene.environment, antialias: r.getContext().getContextAttributes().antialias, pixelRatio: r.getPixelRatio(), spotPool: g.spots.length, stats: document.querySelector('.stats')?.textContent }; });
out.inventory = { A: await inv(a), B: await inv(b) }; console.log('inventory', JSON.stringify(out.inventory));
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const lit = (p) => p.evaluate(() => { const g = window.__dr.game; return g.spots.filter((s) => s.intensity > 0).map((s) => ({ pos: s.position.toArray().map((v) => +v.toFixed(2)), intensity: Math.round(s.intensity), distance: s.distance })); });
const pos = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, vh: s.vh }; });
// put B's taxi-less body 12 m from A's taxi so both are in the same chunk and view
const pa = await pos(a); await send(b, { t: 'dbg', c: 'tp', a: pa.x + 12, b: pa.z + 3 }); await sleep(1500);
out.before = { A: await lit(a), B: await lit(b) };
await send(a, { t: 'act', a: 'lights' }); await b.waitForFunction((aid) => { const g = window.__dr.game; const s = g.debugState(); const p = s.players.find((q) => q.id === aid); const v = [...g.vehicles.values()].find((v) => v.id === p.s.vh); return !!v && !!(v.s.f & 2); }, pa.you, { timeout: 30000 }); await sleep(800);
out.headlights = { litOnA: await lit(a), litOnB: await lit(b), aTaxi: [pa.x, pa.z] }; await b.screenshot({ path: `${OUT}/v6-prod-B-sees-A-headlights.png` });
console.log('headlights', JSON.stringify(out.headlights));
await send(a, { t: 'act', a: 'lights' }); await send(a, { t: 'act', a: 'exit' }); await a.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 30000 }); await sleep(800);
await send(a, { t: 'act', a: 'flash' }); await b.waitForFunction((aid) => { const s = window.__dr.game.debugState(); const p = s.players.find((q) => q.id === aid); return !!p.s && !!(p.s.f & 2); }, pa.you, { timeout: 30000 }); await sleep(800);
const pa2 = await pos(a);
out.flashlight = { litOnA: await lit(a), litOnB: await lit(b), aPos: [pa2.x, pa2.z] }; await b.screenshot({ path: `${OUT}/v6-prod-B-sees-A-flashlight.png` });
console.log('flashlight', JSON.stringify(out.flashlight));
out.stats = { A: await a.evaluate(() => document.querySelector('.stats')?.textContent), B: await b.evaluate(() => document.querySelector('.stats')?.textContent) };
console.log('errors', JSON.stringify(out.consoleErrors)); console.log('bundle', JSON.stringify(out.bundle));
fs.writeFileSync(`${OUT}/v6-prod-two.json`, JSON.stringify(out, null, 1)); await browser.close(); console.log('done');
