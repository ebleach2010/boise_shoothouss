// Skeptic probe 10 (LOW preset): headlights + flashlight through a building, headlight starvation, minimap rule, material census.
import { launch, startMatch, settle, save, sleep, shot } from './lib.mjs';
const browser = await launch(); const out = {};
const { page, B, send } = await startMatch(browser, { quality: 'low' }); const ev = (f, a) => page.evaluate(f, a); await sleep(1500);
await send({ t: 'act', a: 'lights' }); await page.waitForFunction(() => window.__dr.hud.lights === true, null, { timeout: 30000 });
await send({ t: 'act', a: 'exit' }); await page.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 30000 }); await sleep(800); await settle(page);
// ---- (1) a spot inside the headlight cone and inside flashlight range of A, but with a building between it and both lamps
const plan = await ev(() => { const g = window.__dr.game, w = g.world, none = new Set(); const s = g.debugState(); const me = { x: s.x, z: s.z }; const v = [...g.vehicles.values()].reduce((a, b) => (Math.hypot(a.x - me.x, a.z - me.z) < Math.hypot(b.x - me.x, b.z - me.z) ? a : b));
  const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw); const lamp = { x: v.x + fx * 2.2, y: 0.9, z: v.z + fz * 2.2 }; let best = null;
  for (let r = 6; r <= 24 && !best; r += 0.5) for (const da of [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3, 0.4, -0.4]) { const a = Math.atan2(fz, fx) + da; const dx = Math.cos(a), dz = Math.sin(a); const P = { x: lamp.x + dx * r, z: lamp.z + dz * r }, Q = { x: P.x - dx * 0.7, z: P.z - dz * 0.7 };
    if (w.buildingAt(P.x, P.z, none) || w.buildingAt(Q.x, Q.z, none)) continue; const t = { ...P }; if (w.collideCircle(t, 0.05, 0.16, { destroyed: none })) continue;
    if (w.lineOfSight(lamp.x, lamp.y, lamp.z, P.x, 0.08, P.z, none) || w.lineOfSight(lamp.x, lamp.y, lamp.z, Q.x, 0.08, Q.z, none) || w.lineOfSight(me.x, 0.09, me.z, P.x, 0.08, P.z, none)) continue;
    const hit = w.raycast(lamp.x, lamp.y, lamp.z, dx, (0.08 - lamp.y) / r, dz, r, none); if (hit.kind !== 'building') continue; const b = w.buildings[hit.id];
    best = { P, r, offAxisRad: da, blocker: { id: hit.id, name: b.name ?? null, h: b.h, hitAt: +hit.t.toFixed(2) }, lamp, me, taxiYaw: v.yaw, dir: [dx, dz] }; break; }
  return best; });
out.plan = plan; console.log('plan', JSON.stringify(plan));
if (plan) {
  B.send({ t: 'dbg', c: 'tp', a: plan.P.x, b: plan.P.z }); await sleep(900);
  await ev((p) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(p.P.x - p.me.x), -(p.P.z - p.me.z)); g.camPitch = 0; }, plan); await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === true, null, { timeout: 30000 }); await sleep(800);
  out.throughWall = await ev((p) => { const g = window.__dr.game, w = g.world, none = new Set(); const r = g.renderer, gl = r.getContext(); const s = g.debugState(); const b = s.players.find((q) => q.id !== s.you); const mz = g.players.get(s.you).char.muzzle(new (g.camera.position.constructor)());
    const head = g.spots.find((l) => Math.round(l.intensity) === 4312), flash = g.spots.find((l) => Math.round(l.intensity) === 431); const others = [...g.city.interiorLights, ...g.fx.flashes.map((f) => f.l)];
    const lum = (cam, look) => { const c = g.camera.clone(); c.fov = 8; c.near = 0.005; c.far = 2000; c.position.set(...cam); c.lookAt(...look); c.updateProjectionMatrix(); c.updateMatrixWorld(true); r.render(g.scene, c); const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, n = 8; const buf = new Uint8Array(n * n * 4); gl.readPixels((W >> 1) - 4, (H >> 1) - 4, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf); let R = 0, G = 0, Bq = 0; for (let i = 0; i < n * n; i++) { R += buf[i * 4]; G += buf[i * 4 + 1]; Bq += buf[i * 4 + 2]; } return +((0.2126 * R + 0.7152 * G + 0.0722 * Bq) / (n * n)).toFixed(1); };
    const cam = [b.x - p.dir[0] * 0.4, 0.2, b.z - p.dir[1] * 0.4]; const gcam = [b.x - p.dir[0] * 0.25, 0.5, b.z - p.dir[1] * 0.25]; const gl2 = [b.x - p.dir[0] * 0.25, 0, b.z - p.dir[1] * 0.2501];
    const sv = [head?.intensity ?? 0, flash?.intensity ?? 0, ...others.map((l) => l.intensity)]; others.forEach((l) => (l.intensity = 0)); const res = {};
    for (const [label, hI, fI] of [['noSpots', 0, 0], ['headlightOnly', 1, 0], ['flashlightOnly', 0, 1], ['both', 1, 1]]) { if (head) head.intensity = hI * sv[0]; if (flash) flash.intensity = fI * sv[1]; res[label] = { targetBody: lum(cam, [b.x, 0.085, b.z]), groundAtTarget: lum(gcam, gl2) }; }
    if (head) head.intensity = sv[0]; if (flash) flash.intensity = sv[1]; others.forEach((l, i) => (l.intensity = sv[2 + i]));
    return { target: [+b.x.toFixed(2), +b.z.toFixed(2)], headlightSpotFound: !!head, flashlightSpotFound: !!flash, distLampToTarget: +Math.hypot(b.x - p.lamp.x, b.z - p.lamp.z).toFixed(1), distMuzzleToTarget: +Math.hypot(b.x - mz.x, b.z - mz.z).toFixed(1),
      lineOfSight_lampToTarget: w.lineOfSight(p.lamp.x, p.lamp.y, p.lamp.z, b.x, 0.08, b.z, none), lineOfSight_muzzleToTarget: w.lineOfSight(mz.x, mz.y, mz.z, b.x, 0.08, b.z, none), lineOfSight_lampToTargetHead: w.lineOfSight(p.lamp.x, p.lamp.y, p.lamp.z, b.x, 0.15, b.z, none), luma: res }; }, plan);
  console.log('throughWall', JSON.stringify(out.throughWall)); await shot(page, 'v10-through-wall-A-view');
  await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === false, null, { timeout: 30000 });
}
// ---- (2) headlight starvation on LOW: A 9 m behind its taxi with flashlight on, B beside A with flashlight on => taxi is the 3rd source
const tx = await ev(() => { const g = window.__dr.game; const v = [...g.vehicles.values()].find((v) => v.s.f & 2); return { x: v.x, z: v.z, fx: -Math.sin(v.yaw), fz: -Math.cos(v.yaw) }; });
const ax = tx.x - tx.fx * 9, az = tx.z - tx.fz * 9; await send({ t: 'dbg', c: 'tp', a: ax, b: az }); B.send({ t: 'dbg', c: 'tp', a: ax + tx.fz * 0.8, b: az - tx.fx * 0.8 }); await sleep(1000);
await ev((t) => { const g = window.__dr.game; g.camYaw = Math.atan2(t.fx, t.fz) + Math.PI / 2; g.camPitch = -0.1; }, tx); // A looks sideways, away from the taxi's beam
const groundInBeam = () => ev((t) => { const g = window.__dr.game; const r = g.renderer, gl = r.getContext(); const c = g.camera.clone(); c.fov = 10; c.near = 0.01; c.far = 500; const px = t.x + t.fx * 8, pz = t.z + t.fz * 8; c.position.set(px, 2, pz); c.lookAt(px, 0, pz + 0.001); c.updateProjectionMatrix(); c.updateMatrixWorld(true); r.render(g.scene, c); const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, n = 8; const buf = new Uint8Array(n * n * 4); gl.readPixels((W >> 1) - 4, (H >> 1) - 4, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf); let s = 0; for (let i = 0; i < n * n; i++) s += 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2];
  return { groundLuma8mAheadOfTaxi: +(s / (n * n)).toFixed(1), litSpots: g.spots.filter((l) => l.intensity > 0).map((l) => Math.round(l.intensity)), pool: g.spots.length, taxiBeamConeVisible: [...g.vehicles.values()].some((v) => v.beam.mesh.visible) }; }, tx);
const bFlash = () => ev(() => { const s = window.__dr.game.debugState(); return !!(s.players.find((p) => p.id !== s.you).s.f & 2); });
out.starve = {}; await sleep(600); out.starve.taxiOnly = await groundInBeam();
await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === true, null, { timeout: 30000 }); await sleep(600); out.starve.taxiPlusAFlash = await groundInBeam();
if (!(await bFlash())) B.send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => { const s = window.__dr.game.debugState(); return !!(s.players.find((p) => p.id !== s.you).s.f & 2); }, null, { timeout: 30000 }); await sleep(700); out.starve.taxiPlusAFlashPlusBFlash = await groundInBeam();
console.log('starve', JSON.stringify(out.starve)); await shot(page, 'v10-headlight-starved');
B.send({ t: 'act', a: 'flash' }); await send({ t: 'act', a: 'flash' }); await sleep(600);
// ---- (3) minimap rule: other player 20 m away at 9.75 m (k=6) and 19.5 m (k=7)
const redDots = () => ev(() => { const c = document.querySelector('canvas.minimap'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 1] > 70 && d[i + 1] < 110 && d[i + 2] > 40 && d[i + 2] < 80) n++; return n; });
out.minimap = []; for (const k of [0, 6, 7]) { B.send({ t: 'dbg', c: 'grow', a: k }); B.send({ t: 'dbg', c: 'tp', a: ax + tx.fz * 20, b: az - tx.fx * 20 }); await sleep(1500); const h = await ev(() => { const s = window.__dr.game.debugState(); return s.players.find((p) => p.id !== s.you).s.h; }); out.minimap.push({ k, otherHeightM: +h.toFixed(2), redDotPixels: await redDots() }); }
console.log('minimap', JSON.stringify(out.minimap));
// ---- (4) material / texture census
out.census = await ev(() => { const g = window.__dr.game; const mt = {}; const seen = new Set(); g.scene.traverse((o) => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) { if (seen.has(m)) continue; seen.add(m); mt[m.type] = (mt[m.type] ?? 0) + 1; } }); return { uniqueMaterialsByType: mt, gpuTextures: g.renderer.info.memory.textures, anyMapOtherThanCanvas: [...seen].some((m) => m.map && !m.map.isCanvasTexture), anyNormalOrRoughnessMap: [...seen].some((m) => m.normalMap || m.roughnessMap || m.metalnessMap || m.envMap || m.aoMap || m.lightMap) }; });
console.log('census', JSON.stringify(out.census));
save('v10-walls', out); B.close(); await browser.close(); console.log('done');
