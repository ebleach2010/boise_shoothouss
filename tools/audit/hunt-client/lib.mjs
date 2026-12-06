// shared helpers for the hunt-client audit sessions
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
export { devices };
export const S = '/tmp/claude-0/s/403591834359/scratchpad/audit/hunt-client';
export const SHOTS = S + '/shots';
fs.mkdirSync(SHOTS, { recursive: true });
export const URL = process.env.CLIENT_URL ?? 'http://localhost:5142';
export const logs = [];
export const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(s); logs.push(s); };
export async function launch() {
  return chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
}
export const issues = [];
export async function mk(browser, name, opts = {}) {
  const { quality, stats, ...copts } = opts;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...copts });
  if (quality || stats) await ctx.addInitScript(([q, st]) => { try { const cur = JSON.parse(localStorage.getItem('dr.settings.v1') || '{}'); if (q) cur.quality = q; if (st) cur.showStats = true; localStorage.setItem('dr.settings.v1', JSON.stringify(cur)); } catch {} }, [quality ?? null, !!stats]);
  const page = await ctx.newPage(); page.__ctx = ctx;
  page.__name = name;
  page.on('pageerror', (e) => { issues.push(`[${name}] PAGEERROR ${e.message}`); console.log(`[${name}] PAGEERROR`, e.message, (e.stack || '').split('\n').slice(0, 4).join(' | ')); });
  page.on('console', (m) => { const t = m.type(); if (t === 'error' || t === 'warning') { const txt = m.text(); issues.push(`[${name}] console.${t} ${txt}`); console.log(`[${name}] console.${t}`, txt.slice(0, 300)); } });
  page.on('requestfailed', (r) => { issues.push(`[${name}] REQFAILED ${r.url()} ${r.failure()?.errorText}`); });
  await page.goto(URL);
  return page;
}
export const phoneOpts = () => ({ ...(devices['iPhone 13 landscape'] ?? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }) });
export const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, destroyed: s.destroyed, speed: s.speed, cam: s.cam, draws: s.draws, tris: s.tris, camYaw: g.camYaw, camPitch: g.camPitch, hud: { ...window.__dr.hud, feed: window.__dr.hud.feed.map((f) => f.text + ' | ' + (f.sub ?? '')), lobby: undefined } }; });
export const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
export const wait = (p, fn, arg, timeout = 20000) => p.waitForFunction(fn, arg, { timeout });
export const shot = async (p, n) => { const f = `${SHOTS}/${n}.png`; await p.screenshot({ path: f }); return f; };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** host creates, others join by code, optional bots, start; resolves when all pages run with a snapshot */
export async function startMatch(host, others = [], { bots = 0, names = ['Alice', 'Bob', 'Cara', 'Dan'] } = {}) {
  await host.fill('.inp', names[0]); await host.click('text=CREATE LOBBY'); await host.waitForSelector('[data-testid=code]');
  const code = (await host.textContent('[data-testid=code]')).trim();
  let i = 1;
  for (const o of others) {
    await o.fill('.inp', names[i++]);
    await o.locator('text=JOIN LOBBY').click(); await o.fill('.inp.code', code); await o.locator('button:has-text("JOIN")').click(); await o.waitForSelector('[data-testid=code]');
  }
  for (let b = 0; b < bots; b++) { await host.click('text=+ TEST BOT'); await host.waitForTimeout(200); }
  await host.click('text=START GAME');
  for (const p of [host, ...others]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
  return code;
}
export const tp = async (p, x, z) => { await send(p, { t: 'dbg', c: 'tp', a: x, b: z }); };
export const grow = async (p, k) => { await send(p, { t: 'dbg', c: 'grow', a: k }); };
export const setCam = (p, yaw, pitch) => p.evaluate(([y, pt]) => { const g = window.__dr.game; g.camYaw = y; g.camPitch = pt; }, [yaw, pitch]);
/** aim page p's crosshair at another player id (or first other) from the camera position, iteratively */
export async function aimAt(p, targetId = null) {
  for (let k = 0; k < 4; k++) {
    await p.evaluate((tid) => { const g = window.__dr.game; const s = g.debugState(); const B = s.players.find((q) => (tid === null ? q.id !== s.you : q.id === tid)); const [cx, cy, cz] = s.cam; const ty = B.s.h * 0.5; g.camYaw = Math.atan2(-(B.x - cx), -(B.z - cz)); g.camPitch = Math.atan2(ty - cy, Math.hypot(B.x - cx, B.z - cz)); }, targetId);
    await p.waitForTimeout(120);
  }
}
export const fireOnce = async (p, ms = 350) => { await p.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await p.waitForTimeout(ms); await p.evaluate(() => { window.__dr.game.input.fire = false; }); };
export const mem = (p) => p.evaluate(() => { const g = window.__dr.game; const r = g.renderer; const m = performance.memory; return { heapMB: m ? +(m.usedJSHeapSize / 1048576).toFixed(1) : null, totalMB: m ? +(m.totalJSHeapSize / 1048576).toFixed(1) : null, geos: r.info.memory.geometries, tex: r.info.memory.textures, programs: r.info.programs?.length ?? null, sceneChildren: g.scene.children.length, fps: window.__dr.hud.fps, draws: r.info.render.calls, tris: r.info.render.triangles }; });
