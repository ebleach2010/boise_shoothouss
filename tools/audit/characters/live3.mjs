// Visual check: six-inch observer looking at a giant, with city meshes hidden on the observer so nothing occludes.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = '/tmp/claude-0/s/403591834359/scratchpad/audit/characters/shots';
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, vp) => { const ctx = await browser.newContext({ viewport: vp }); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto('http://localhost:2603'); return page; };
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const wait = (p, fn, arg, timeout = 30000) => p.waitForFunction(fn, arg, { timeout });
const a = await mk('A', { width: 320, height: 180 }), b = await mk('B', { width: 1280, height: 720 });
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0);
await b.keyboard.press('KeyE'); await wait(b, () => window.__dr.game.debugState().vh < 0);
for (const [k, dist] of [[11, 60], [11, 150], [9, 150], [6, 100]]) {
  await send(a, { t: 'dbg', c: 'grow', a: k }); await send(a, { t: 'dbg', c: 'tp', a: -700, b: 0 }); await a.waitForTimeout(2000);
  const sa = await a.evaluate(() => window.__dr.game.debugState().snap); const r = sa.h * 0.28;
  await send(b, { t: 'dbg', c: 'tp', a: sa.x - r - dist, b: sa.z }); await b.waitForTimeout(1500);
  const info = await b.evaluate(([x, z, h]) => { const g = window.__dr.game; g.city.root.visible = false; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); const d = Math.hypot(x - g.me.x, z - g.me.z); g.camPitch = Math.min(1.2, Math.atan2(h * 0.45, d)); const o = [...g.players.values()].find((p) => p.id !== g.you); return { d, fog: o.char.mats.map((m) => m.fog), density: g.scene.fog.density }; }, [sa.x, sa.z, sa.h]);
  await b.waitForTimeout(1800); await b.screenshot({ path: `${out}/vis-k${k}-d${dist}-fogon.png` });
  await b.evaluate(() => { const g = window.__dr.game; const o = [...g.players.values()].find((p) => p.id !== g.you); o.char.group.traverse((m) => { if (m.isMesh) { m.material.fog = false; m.material.needsUpdate = true; } }); }); await b.waitForTimeout(1500); await b.screenshot({ path: `${out}/vis-k${k}-d${dist}-fogoff.png` });
  await b.evaluate(() => { const g = window.__dr.game; const o = [...g.players.values()].find((p) => p.id !== g.you); o.char.group.traverse((m) => { if (m.isMesh) { m.material.fog = true; m.material.needsUpdate = true; } }); });
  log(`k=${k} h=${sa.h.toFixed(1)} centre distance ${info.d.toFixed(0)} m (surface ${(info.d - r).toFixed(0)} m), char material fog flags ${JSON.stringify(info.fog)}, observer fog density ${info.density.toFixed(5)}`);
}
await browser.close();
