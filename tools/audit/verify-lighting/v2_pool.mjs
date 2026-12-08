// Skeptic probe 2 (LOW preset = 2 pooled spots): pool starvation with three light sources, remote flashlight as a real light,
// and whether the muzzle-flash light / sprite / tracer are ever actually on screen at this frame rate.
import { launch, startMatch, settle, patchAt, shot, save, sleep } from './lib.mjs';
const browser = await launch(); const out = {};
const { page, B, send } = await startMatch(browser, { quality: process.env.Q ?? 'low' });
const ev = (f, a) => page.evaluate(f, a);
const st = () => ev(() => { const g = window.__dr.game; const s = g.debugState(); return { x: s.x, z: s.z, vh: s.vh, h: s.h, you: s.you, players: s.players.map((p) => ({ id: p.id, x: p.x, z: p.z, f: p.s?.f, vh: p.s?.vh })), veh: [...g.vehicles.values()].map((v) => ({ id: v.id, x: v.x, z: v.z, yaw: v.yaw, f: v.s.f })) }; });
const spots = () => ev(() => { const g = window.__dr.game; return { pool: g.spots.length, lit: g.spots.filter((s) => s.intensity > 0).map((s) => ({ pos: s.position.toArray().map((v) => +v.toFixed(2)), intensity: Math.round(s.intensity), distance: s.distance, angle: s.angle })), beamsVisible: [...g.players.values()].filter((p) => p.beam.mesh.visible).length + [...g.vehicles.values()].filter((v) => v.beam.mesh.visible).length }; });
await sleep(1500);
// A: headlights on, then get out next to the taxi (lights stay on: match.ts:149 has no "driver left" reset)
await send({ t: 'act', a: 'lights' }); await page.waitForFunction(() => window.__dr.hud.lights === true, null, { timeout: 20000 });
await send({ t: 'act', a: 'exit' }); await page.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 20000 }); await sleep(800);
let s = await st(); const me = s.players.find((p) => p.id === s.you); const myTaxi = s.veh.reduce((a, b) => (Math.hypot(a.x - me.x, a.z - me.z) < Math.hypot(b.x - me.x, b.z - me.z) ? a : b));
out.afterExit = { taxiLightsStillOn: !!(myTaxi.f & 2), distToTaxi: +Math.hypot(myTaxi.x - me.x, myTaxi.z - me.z).toFixed(2), spots: await spots() };
console.log('afterExit', JSON.stringify(out.afterExit));
// B on foot 5 m away from A, on the far side from the taxi, facing A
const dx = me.x - myTaxi.x, dz = me.z - myTaxi.z; const dl = Math.hypot(dx, dz) || 1; const bx = me.x + (dx / dl) * 5, bz = me.z + (dz / dl) * 5;
B.send({ t: 'dbg', c: 'tp', a: bx, b: bz }); await sleep(900);
s = await st(); const b = s.players.find((p) => p.id !== s.you); const me2 = s.players.find((p) => p.id === s.you);
const yawToA = Math.atan2(-(me2.x - b.x), -(me2.z - b.z)); let seq = 1; const faceA = () => B.send({ t: 'in', s: seq++, mx: 0, my: 0, yw: +yawToA.toFixed(4), pt: 0, b: 0, th: 0, st: 0 });
for (let i = 0; i < 6; i++) { faceA(); await sleep(60); }
// camera for the body-luma probe: looks at A's body from B's side (the side B's beam hits), 0.5 m away
const body = async () => { const q = await st(); const a = q.players.find((p) => p.id === q.you), o = q.players.find((p) => p.id !== q.you); const ux = (o.x - a.x), uz = (o.z - a.z); const l = Math.hypot(ux, uz); return (await patchAt(page, [a.x + (ux / l) * 0.5, 0.09, a.z + (uz / l) * 0.5], [a.x, 0.085, a.z], 5, 8)).luma; };
const ground = async () => { const q = await st(); const a = q.players.find((p) => p.id === q.you), o = q.players.find((p) => p.id !== q.you); const mx = (a.x * 0.6 + o.x * 0.4), mz = (a.z * 0.6 + o.z * 0.4); return (await patchAt(page, [mx, 1.2, mz + 0.01], [mx, 0, mz], 5, 10)).luma; };
const cases = [];
const record = async (label) => { await sleep(700); const sp = await spots(); const q = await st(); const row = { label, sources: { aFlash: !!(q.players.find((p) => p.id === q.you).f & 2), bFlash: !!(q.players.find((p) => p.id !== q.you).f & 2), taxiLights: q.veh.filter((v) => v.f & 2).length }, pool: sp.pool, litSpots: sp.lit.length, beamsVisible: sp.beamsVisible, spotAtB: sp.lit.some((l) => Math.hypot(l.pos[0] - q.players.find((p) => p.id !== q.you).x, l.pos[2] - q.players.find((p) => p.id !== q.you).z) < 0.4), aBodyLumaFacingB: await body(), groundBetween: await ground() }; cases.push(row); console.log('case', JSON.stringify(row)); };
await record('taxi lights only (control)');
B.send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.game.debugState().players.some((p) => p.id !== window.__dr.game.debugState().you && p.s && (p.s.f & 2)), null, { timeout: 20000 });
await record('B flashlight aimed at A + taxi lights (2 sources, 2 spots)'); await shot(page, 'v2-B-flash-has-spot');
await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === true, null, { timeout: 20000 });
await record('A flashlight + taxi lights + B flashlight aimed at A (3 sources, 2 spots)'); await shot(page, 'v2-B-flash-starved');
out.cases = cases;
// ---- muzzle flash: (1) what the light does at its peak, rendered inside one JS task so the game loop cannot decay it first
await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === false, null, { timeout: 20000 }); await sleep(400);
out.muzzlePeak = await ev(() => { const g = window.__dr.game; const r = g.renderer, gl = r.getContext(); const p = g.players.get(g.you);
  const lum = () => { r.render(g.scene, g.camera); const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const buf = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf); let sum = 0, b96 = 0, b200 = 0; for (let i = 0; i < W * H; i++) { const l = 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2]; sum += l; if (l > 96) b96++; if (l > 200) b200++; } return { mean: +(sum / (W * H)).toFixed(2), pct96: +(100 * b96 / (W * H)).toFixed(2), pct200: +(100 * b200 / (W * H)).toFixed(2) }; };
  const before = lum(); const o = p.char.muzzle(new (g.camera.position.constructor)()); g.fx.muzzle(o, Math.max(0.25, p.s.h * 0.5)); g.fx.update(0); const f = g.fx.flashes.reduce((a, b) => (a.l.intensity > b.l.intensity ? a : b)); const peak = { intensity: +f.l.intensity.toFixed(3), range: f.l.distance, life: f.max }; const at = lum();
  g.fx.update(1 / 60); const after1FrameAt60 = { intensity: +f.l.intensity.toFixed(3), ...lum() }; for (const x of g.fx.flashes) { x.life = 0; x.l.intensity = 0; } return { h: p.s.h, peak, before, atPeak: at, after1FrameAt60 }; });
console.log('muzzlePeak', JSON.stringify(out.muzzlePeak));
// (2) a real server-confirmed pistol shot: sample the flash light / flash sprite / tracer state at the instant of every real render call
await ev(() => { const g = window.__dr.game; const r = g.renderer; const orig = r.render.bind(r); window.__mz = { shots: 0, renders: 0, maxFlashAtRender: 0, rendersWithFlash: 0, rendersWithTracer: 0, rendersWithAdditivePuff: 0, dts: [] }; let last = performance.now();
  r.render = (sc, cam) => { const m = window.__mz; if (cam === g.camera) { const now = performance.now(); m.dts.push(Math.round(now - last)); last = now; m.renders++; const mx = Math.max(...g.fx.flashes.map((f) => f.l.intensity)); if (mx > 0) m.rendersWithFlash++; m.maxFlashAtRender = Math.max(m.maxFlashAtRender, mx); if (g.fx.tracers.some((t) => t.m.visible && t.life > 0)) m.rendersWithTracer++; if (g.fx.puffs.some((p) => p.s.material.blending === 2)) m.rendersWithAdditivePuff++; } return orig(sc, cam); };
  const oe = g.onEvent.bind(g); g.onEvent = (e) => { if (e.k === 'shot') window.__mz.shots++; return oe(e); }; });
// note: net handler was bound at construction, so count 'shot' events from the raw net stream as well
await ev(() => { window.__dr.net.on((m) => { if (m.t === 'ev' && m.e.k === 'shot') window.__mz.netShots = (window.__mz.netShots ?? 0) + 1; }); });
for (let i = 0; i < 6; i++) { await send({ t: 'fire', d: [0.6, 0.1, 0.4] }); await sleep(700); }
await sleep(800);
out.muzzleReal = await ev(() => { const m = window.__mz; const d = [...m.dts].sort((a, b) => a - b); return { shotEventsReceived: m.netShots ?? 0, renders: m.renders, medianFrameMs: d[d.length >> 1], minFrameMs: d[0], rendersWithFlashLightOn: m.rendersWithFlash, maxFlashIntensityAtAnyRender: +m.maxFlashAtRender.toFixed(4), rendersWithTracerVisible: m.rendersWithTracer, rendersWithMuzzleSpriteAlive: m.rendersWithAdditivePuff }; });
console.log('muzzleReal', JSON.stringify(out.muzzleReal));
save('v2-pool', out); B.close(); await browser.close(); console.log('done');
