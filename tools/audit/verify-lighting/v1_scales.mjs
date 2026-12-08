// Skeptic probe 1: FPS counter honesty, and how the "real" lights behave at the extreme player scales.
import { launch, startMatch, settle, probe, frameStats, shot, save, sleep } from './lib.mjs';
const browser = await launch(); const out = {};
const { page, B, send } = await startMatch(browser, { quality: process.env.Q ?? 'high' });
const ev = (f, a) => page.evaluate(f, a);
// ---- (a) real frame rate vs. the HUD's FPS number (in the taxi at spawn, i.e. the exact situation the HUD stat is quoted for)
const realFps = async (ms = 4000) => ev((ms) => new Promise((res) => { const ts = []; const t0 = performance.now(); const f = (t) => { ts.push(t); if (performance.now() - t0 < ms) requestAnimationFrame(f); else { const d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]); d.sort((a, b) => a - b); res({ frames: d.length, realFps: +(1000 * d.length / (ts.at(-1) - ts[0])).toFixed(2), medianMs: +d[d.length >> 1].toFixed(0), p95Ms: +d[Math.floor(d.length * 0.95)].toFixed(0), maxMs: +d.at(-1).toFixed(0), hudFps: window.__dr.hud.fps, statsText: document.querySelector('.stats')?.textContent }); } }; requestAnimationFrame(f); }), ms);
await sleep(2500); out.fpsTaxi = await realFps(); console.log('fpsTaxi', JSON.stringify(out.fpsTaxi));
// ---- on foot at a fixed open street position
const at = [216.189, -89.545]; // the prior auditor's "open street" spot (nothing within 43 m)
await send({ t: 'dbg', c: 'tp', a: at[0], b: at[1] }); B.send({ t: 'dbg', c: 'tp', a: at[0] + 900, b: at[1] }); await sleep(800); await settle(page);
await ev(() => { const g = window.__dr.game; g.camYaw = 0.6; g.camPitch = -0.12; }); await sleep(600);
out.fpsFoot = await realFps(); console.log('fpsFoot', JSON.stringify(out.fpsFoot));
// ---- (b) own flashlight on/off at each scale
const spotInfo = () => ev(() => window.__dr.game.spots.filter((s) => s.intensity > 0).map((s) => ({ intensity: Math.round(s.intensity), distance: +s.distance.toFixed(1), decay: s.decay, y: +s.position.y.toFixed(2) })));
out.flash = [];
for (const k of [0, 4, 7, 9, 11]) {
  await send({ t: 'dbg', c: 'grow', a: k }); await sleep(1200); await settle(page, 90000);
  await ev(() => { const g = window.__dr.game; g.camYaw = 0.6; g.camPitch = -0.3; }); await sleep(700);
  const h = await ev(() => window.__dr.game.me.h);
  const off = await frameStats(page); if (k === 0 || k === 11) await shot(page, `v1-flash-off-k${k}`);
  await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === true, null, { timeout: 15000 }); await sleep(500);
  const on = await frameStats(page); const spots = await spotInfo(); await shot(page, `v1-flash-on-k${k}`);
  // muzzle flash measured at its peak: drive the pooled light exactly the way the 'shot' handler does (Game.ts:170) and render before it decays
  await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === false, null, { timeout: 15000 }); await sleep(300);
  const mz = await ev(() => { const g = window.__dr.game; const p = g.players.get(g.you); const h = p.s.h; const o = p.char.muzzle(new (g.camera.position.constructor)()); g.fx.muzzle(o, Math.max(0.25, h * 0.5)); g.fx.update(0); const f = g.fx.flashes.reduce((a, b) => (a.l.intensity > b.l.intensity ? a : b)); return { peak: +f.peak.toFixed(2), range: +f.l.distance.toFixed(1), life: f.max }; });
  const muzzleFrame = await frameStats(page); if (k === 11) await shot(page, `v1-muzzle-peak-k${k}`);
  await ev(() => { const g = window.__dr.game; for (const f of g.fx.flashes) { f.life = 0; f.l.intensity = 0; } });
  const row = { k, h: +h.toFixed(3), off: { mean: off.meanLuma, pct200: off.pctAbove200 }, flashOn: { mean: on.meanLuma, pct200: on.pctAbove200, pct96: on.pctAbove96, spots }, muzzle: { ...mz, mean: muzzleFrame.meanLuma, pct200: muzzleFrame.pctAbove200, pct96: muzzleFrame.pctAbove96 } };
  out.flash.push(row); console.log('flash', JSON.stringify(row));
}
out.giantProbe = await probe(page).then((p) => ({ draws: p.draws, tris: p.tris, chunksActive: p.chunksActive, camFar: p.camFar, camNear: p.camNear, fog: p.fog, lightsLit: p.lightsLit, hemi: p.lights.find((l) => l.type === 'HemisphereLight'), moon: p.lights.find((l) => l.type === 'DirectionalLight'), interiorMeshes: p.interiorMeshes }));
console.log('giantProbe', JSON.stringify(out.giantProbe));
out.fpsGiant = await realFps(); console.log('fpsGiant', JSON.stringify(out.fpsGiant));
save('v1-scales', out); B.close(); await browser.close(); console.log('done');
