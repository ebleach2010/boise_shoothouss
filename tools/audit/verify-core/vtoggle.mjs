// Why does "engine and headlights toggle independently" fail? Time the path key -> server snapshot -> HUD.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:2621';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async () => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); await p.goto(URL); return p; };
const a = await mk(), b = await mk();
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(1500); await a.evaluate(() => { window.__dr.game.input.enabled = true; });
const probe = () => a.evaluate(() => { const g = window.__dr.game, h = window.__dr.hud; const v = g.vehicles.get(g.myVeh)?.s; return { t: Math.round(performance.now()), snapLights: v ? !!(v.f & 2) : null, snapEngine: v ? !!(v.f & 1) : null, hudLights: h.lights, hudEngine: h.engine, fps: h.fps, speed: v?.sp }; });
async function trial(label, drive) {
  if (drive) { await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW'); await a.waitForTimeout(400); }
  const before = await probe();
  // instrument: record when the keydown handlers actually run and when frames run
  await a.evaluate(() => { window.__k = []; window.__f = []; const on = (e) => window.__k.push([e.code, Math.round(performance.now())]); window.addEventListener('keydown', on, { once: false }); window.__off = () => window.removeEventListener('keydown', on); const tick = () => { window.__f.push(Math.round(performance.now())); if (window.__f.length < 400) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  const t0 = (await probe()).t;
  await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX');
  const tPressDone = (await probe()).t;
  let snapAt = -1, hudAt = -1, at400 = null; const start = Date.now();
  while (Date.now() - start < 6000 && (snapAt < 0 || hudAt < 0)) { const p = await probe(); if (!at400 && p.t - tPressDone >= 400) at400 = p; if (snapAt < 0 && p.snapLights === !before.snapLights && p.snapEngine === !before.snapEngine) snapAt = p.t - t0; if (hudAt < 0 && p.hudLights === !before.hudLights && p.hudEngine === !before.hudEngine) hudAt = p.t - t0; await a.waitForTimeout(25); }
  const k = await a.evaluate(() => { window.__off(); const f = window.__f; let worst = 0; for (let i = 1; i < f.length; i++) worst = Math.max(worst, f[i] - f[i - 1]); return { keys: window.__k, frames: f.length, worstFrameGapMs: worst }; });
  console.log(label, JSON.stringify({ before, pressTookMs: tPressDone - t0, keydownHandlersRanAtMsAfterT0: k.keys.map(([c, t]) => [c, t - t0]), msUntilSnapshotShowsBoth: snapAt, msUntilHudShowsBoth: hudAt, stateAt400msAfterPress: at400 && { hudLights: at400.hudLights, hudEngine: at400.hudEngine, snapLights: at400.snapLights, snapEngine: at400.snapEngine }, worstFrameGapMs: k.worstFrameGapMs, fps: before.fps }));
  // restore: lights off, engine on
  await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX'); await a.waitForTimeout(2500);
}
await trial('T1 parked            ', false);
await trial('T2 after 2.5 s drive ', true);
await trial('T3 after 2.5 s drive ', true);
await trial('T4 parked again      ', false);
await browser.close();
