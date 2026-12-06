// Skeptic probe 11 (HIGH preset): do the headlight and flashlight SpotLights light a facade that is hidden behind another building?
// Target = the facade of a SECOND building along the beam, with a first building fully in between (world.lineOfSight lamp->facade == false).
import { launch, startMatch, settle, save, sleep, shot } from './lib.mjs';
const browser = await launch(); const out = {};
const { page, B, send } = await startMatch(browser, { quality: 'high' }); const ev = (f, a) => page.evaluate(f, a); await sleep(1500);
await send({ t: 'act', a: 'lights' }); await page.waitForFunction(() => window.__dr.hud.lights === true, null, { timeout: 30000 });
await send({ t: 'act', a: 'exit' }); await page.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 30000 }); await sleep(800); await settle(page);
// shared in-page helpers
await ev(() => { const g = window.__dr.game, w = g.world, none = new Set();
  window.__find = (ox, oy, oz, angles, maxFirst, maxTotal, minGap) => { let best = null; for (const a of angles) { const dx = Math.cos(a), dz = Math.sin(a); const h1 = w.raycast(ox, oy, oz, dx, 0, dz, maxFirst, none); if (h1.kind !== 'building') continue;
      let t = h1.t + 0.5; while (t < maxTotal && w.buildingAt(ox + dx * t, oz + dz * t, none)) t += 0.5; if (t >= maxTotal) continue; const ex = ox + dx * t, ez = oz + dz * t;
      const h2 = w.raycast(ex, oy, ez, dx, 0, dz, maxTotal - t, none); if (h2.kind !== 'building' || h2.id === h1.id || h2.t < minGap) continue; const total = t + h2.t; const fxp = ox + dx * (total - 0.05), fzp = oz + dz * (total - 0.05);
      if (w.lineOfSight(ox, oy, oz, fxp, oy, fzp, none)) continue; if (w.buildings[h2.id].h < oy + 0.5 || w.buildings[h1.id].h < oy + 1.5) continue;
      if (!best || total < best.total) best = { angle: a, dir: [dx, dz], firstBuilding: { id: h1.id, h: w.buildings[h1.id].h, at: +h1.t.toFixed(1), thickness: +(t - h1.t).toFixed(1) }, gap: +h2.t.toFixed(1), secondBuilding: { id: h2.id, h: w.buildings[h2.id].h }, total: +total.toFixed(1), facade: [fxp, oy, fzp], camera: [ox + dx * (total - Math.min(3, h2.t - 0.4)), oy, oz + dz * (total - Math.min(3, h2.t - 0.4))], los: false }; }
    return best; };
  window.__lum = (cam, look) => { const r = g.renderer, gl = r.getContext(); const c = g.camera.clone(); c.fov = 6; c.near = 0.01; c.far = 2000; c.position.set(...cam); c.lookAt(...look); c.updateProjectionMatrix(); c.updateMatrixWorld(true); r.render(g.scene, c); const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, n = 12; const buf = new Uint8Array(n * n * 4); gl.readPixels((W >> 1) - 6, (H >> 1) - 6, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf); let s = 0; for (let i = 0; i < n * n; i++) s += 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2]; return +(s / (n * n)).toFixed(1); };
  window.__onoff = (target, intensityRounded) => { const sp = g.spots.find((l) => Math.round(l.intensity) === intensityRounded); const others = [...g.spots.filter((l) => l !== sp), ...g.city.interiorLights, ...g.fx.flashes.map((f) => f.l)]; const sv = others.map((l) => l.intensity); others.forEach((l) => (l.intensity = 0)); const res = { spotFound: !!sp };
    if (sp) { const keep = sp.intensity; res.on = window.__lum(target.camera, target.facade); sp.intensity = 0; res.off = window.__lum(target.camera, target.facade); sp.intensity = keep; res.spotRange = sp.distance; res.castShadow = sp.castShadow; } others.forEach((l, i) => (l.intensity = sv[i])); res.shadowMapEnabled = g.renderer.shadowMap.enabled; return res; }; });
// ---- headlight: the taxi cannot be re-aimed, so look for a blocked facade anywhere inside its cone
out.headlight = await ev(() => { const g = window.__dr.game; const s = g.debugState(); const v = [...g.vehicles.values()].find((v) => v.s.f & 2); const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw); const base = Math.atan2(fz, fx); const angles = []; for (let d = -0.55; d <= 0.551; d += 0.01) angles.push(base + d);
  const t = window.__find(v.x + fx * 2.2, 0.9, v.z + fz * 2.2, angles, 55, 64, 3); if (!t) return { found: false, taxi: [v.x, v.z] }; return { found: true, offAxisRad: +(t.angle - base).toFixed(2), ...t, measured: window.__onoff(t, 4312) }; });
console.log('headlight', JSON.stringify(out.headlight)); if (out.headlight.found) await shot(page, 'v11-headlight-view');
// ---- flashlight: A can aim anywhere; try A's current spot, then a few known dense places
const tryFlash = async () => ev(() => { const g = window.__dr.game; const s = g.debugState(); const angles = []; for (let a = 0; a < Math.PI * 2; a += 0.02) angles.push(a); const t = window.__find(s.x, 0.6, s.z, angles, 16, 25, 3); return t ? { from: [s.x, s.z], ...t } : null; });
let fl = await tryFlash(); for (const p of [[-46, 89], [250, -244], [40, 40], [-120, -60], [120, 160]]) { if (fl) break; await send({ t: 'dbg', c: 'tp', a: p[0], b: p[1] }); await sleep(900); await settle(page); fl = await tryFlash(); }
if (fl) { // aim the real flashlight (camera yaw/pitch drive it) at the hidden facade point, 0.6 m up
  await ev((t) => { const g = window.__dr.game; const s = g.debugState(); g.camYaw = Math.atan2(-(t.facade[0] - s.x), -(t.facade[2] - s.z)); g.camPitch = Math.atan2(0.6 - 0.09, Math.hypot(t.facade[0] - s.x, t.facade[2] - s.z)); }, fl);
  await send({ t: 'act', a: 'flash' }); await page.waitForFunction(() => window.__dr.hud.flash === true, null, { timeout: 30000 }); await sleep(900);
  out.flashlight = { ...fl, measured: await ev((t) => window.__onoff(t, 431), fl) }; await shot(page, 'v11-flashlight-view'); }
else out.flashlight = { found: false };
console.log('flashlight', JSON.stringify(out.flashlight));
save('v11-through', out); B.close(); await browser.close(); console.log('done');
