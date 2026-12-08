// Probe 3: light through walls, network exposure of out-of-sight players, minimap rule, geometry breakdown, toggle latency.
import { launch, startMatch, settle, probe, shot, save, sleep } from './lib.mjs';
const browser = await launch(); const R = {};
const m = await startMatch(browser, { quality: 'high' }); const { page, B, send } = m;
const bsend = (o) => B.send(o);
const btp = async (x, z) => { bsend({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
const atp = async (x, z) => { await send({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
const look = (yaw, pitch) => page.evaluate(([y, p]) => { const g = window.__dr.game; g.camYaw = y; g.camPitch = p; }, [yaw, pitch]);
await page.evaluate(() => {
  window.__audit = {
    patch(cam, look, opt = {}) {
      const g = window.__dr.game; const r = g.renderer; const gl = r.getContext(); const half = opt.half ?? 6;
      const saved = []; const zero = (arr) => { for (const l of arr) { saved.push([l, l.intensity]); l.intensity = 0; } };
      if (opt.noInterior) zero(g.city.interiorLights); if (opt.noSpots) zero(g.spots);
      const c = g.camera.clone(); c.fov = 30; c.near = 0.005; c.far = 2000; c.position.set(cam[0], cam[1], cam[2]); c.lookAt(look[0], look[1], look[2]); c.updateProjectionMatrix(); c.updateMatrixWorld(true);
      r.render(g.scene, c);
      const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const n = half * 2; const buf = new Uint8Array(n * n * 4);
      gl.readPixels(Math.floor(W / 2) - half, Math.floor(H / 2) - half, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      for (const [l, i] of saved) l.intensity = i;
      let R = 0, G = 0, B = 0; for (let i = 0; i < n * n; i++) { R += buf[i * 4]; G += buf[i * 4 + 1]; B += buf[i * 4 + 2]; } R /= n * n; G /= n * n; B /= n * n;
      return { rgb: [Math.round(R), Math.round(G), Math.round(B)], luma: +(0.2126 * R + 0.7152 * G + 0.0722 * B).toFixed(1) };
    },
    body(dir, opt) { const g = window.__dr.game; const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); const y = b.s.h * 0.55; return this.patch([b.x + dir[0] * 0.45, y + 0.02, b.z + dir[1] * 0.45], [b.x, y, b.z], opt); },
    ground(x, z, opt) { return this.patch([x + 0.03, 0.6, z], [x, 0, z], opt); },
    other() { const g = window.__dr.game; const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); return { id: b.id, x: b.x, z: b.z, h: b.s.h, f: b.s.f, vh: b.s.vh, groupVisible: g.players.get(b.id).char.group.visible }; },
    minimapDots() { const c = document.querySelector('.minimap'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 255) < 12 && Math.abs(d[i + 1] - 90) < 14 && Math.abs(d[i + 2] - 60) < 14) n++; return n; },
  };
});
const body = (dir, opt) => page.evaluate(([d, o]) => window.__audit.body(d, o), [dir, opt ?? {}]);
const ground = (x, z, opt) => page.evaluate(([x, z, o]) => window.__audit.ground(x, z, o), [x, z, opt ?? {}]);
const other = () => page.evaluate(() => window.__audit.other());

// ---------- 0. toggle latency in the taxi (the e2e suite gives this 400 ms): key press -> HUD reflects the server's answer
await sleep(1500); await settle(page);
await page.evaluate(() => { window.__dr.game.input.enabled = true; });
R.toggleLatency = [];
for (let i = 0; i < 8; i++) {
  const key = i % 2 ? 'KeyX' : 'KeyL'; const field = i % 2 ? 'engine' : 'lights'; const want = !(await page.evaluate((f) => window.__dr.hud[f], field));
  const t0 = Date.now(); await page.keyboard.press(key);
  let ok = true; try { await page.waitForFunction(([f, w]) => window.__dr.hud[f] === w, [field, want], { timeout: 4000, polling: 20 }); } catch { ok = false; }
  R.toggleLatency.push({ key, ok, ms: Date.now() - t0 }); await sleep(250);
}
// the exact e2e sequence: L then X back to back, read after 400 ms
R.e2eSequence = [];
for (let i = 0; i < 6; i++) {
  const b0 = await page.evaluate(() => ({ lights: window.__dr.hud.lights, engine: window.__dr.hud.engine }));
  await page.keyboard.press('KeyL'); await page.keyboard.press('KeyX'); await sleep(400);
  const b1 = await page.evaluate(() => ({ lights: window.__dr.hud.lights, engine: window.__dr.hud.engine, snapLights: !!(window.__dr.game.vehicles.get(window.__dr.game.myVeh)?.s.f & 2), snapEngine: !!(window.__dr.game.vehicles.get(window.__dr.game.myVeh)?.s.f & 1) }));
  R.e2eSequence.push({ before: b0, after400ms: b1, bothFlippedInHud: b1.lights !== b0.lights && b1.engine !== b0.engine }); await sleep(600);
}
console.log('toggleLatency', JSON.stringify(R.toggleLatency)); console.log('e2eSequence', JSON.stringify(R.e2eSequence));

// ---------- 1. geometry breakdown at street level
await send({ t: 'act', a: 'exit' }); await sleep(400); await atp(0, 0); await look(0, -0.05); await sleep(900); await settle(page);
R.geometry = await page.evaluate(() => {
  const g = window.__dr.game; const tri = (m) => { const geo = m.geometry; const n = geo.index ? geo.index.count : geo.attributes.position.count; return Math.round(n / 3) * (m.isInstancedMesh ? m.count : 1); };
  let ground = 0, groundMeshes = 0, chunkTris = 0, chunkMeshes = 0, hiddenChunkTris = 0, interiorTris = 0;
  for (const c of g.city.root.children) { if (c.isMesh) { ground += tri(c); groundMeshes++; } }
  for (const c of g.city.chunks.values()) if (c.group) c.group.traverse((o) => { if (o.isMesh) { if (c.group.visible) { chunkTris += tri(o); chunkMeshes++; } else hiddenChunkTris += tri(o); } });
  for (const iv of g.city.interiors.values()) iv.group.traverse((o) => { if (o.isMesh) interiorTris += tri(o); });
  let total = 0, built = 0; for (const c of g.city.chunks.values()) { total++; if (c.group) built++; }
  return { alwaysDrawnGroundTris: ground, alwaysDrawnGroundMeshes: groundMeshes, visibleChunkTris: chunkTris, visibleChunkMeshes: chunkMeshes, hiddenChunkTris, interiorTris, interiors: g.city.interiors.size, chunksActive: g.city.activeChunks, chunksBuilt: built, chunksTotal: total, frameDraws: g.renderer.info.render.calls, frameTris: g.renderer.info.render.triangles, fogDensity: g.scene.fog.density, viewRange: 1.75 / g.scene.fog.density };
});
console.log('geometry', JSON.stringify(R.geometry));

// ---------- 2. interior lamp through a solid wall
const wall = await page.evaluate(() => {
  const g = window.__dr.game, w = g.world; let best = null;
  for (const b of w.buildings) {
    if (!b.doorEdges || b.area > 320 || b.area < 60 || Math.hypot(b.cx, b.cz) > 500) continue; const doors = new Set(w.getInterior(b).doors.map((d) => d.edge));
    for (let e = 0; e < b.n; e++) { if (doors.has(e)) continue; const ed = w.edge(b, e); if (ed.len < 3) continue; const mx = (ed.ax + ed.bx) / 2, mz = (ed.az + ed.bz) / 2;
      const px = mx + ed.nx * 1.0, pz = mz + ed.nz * 1.0; let free = !w.buildingAt(px, pz) && !w.buildingAt(mx + ed.nx * 2.2, mz + ed.nz * 2.2) && w.pointInBuilding(b, mx - ed.nx * 0.5, mz - ed.nz * 0.5); if (!free) continue;
      if (w.raycast(px, 0.08, pz, ed.nx, 0, ed.nz, 2).kind !== 'none') continue;
      const d = Math.hypot(px - b.cx, pz - b.cz); const lampRange = Math.max(14, Math.sqrt(b.area) * 1.3); const los = w.lineOfSight(b.cx, 2.8, b.cz, px, 0.085, pz);
      if (los || d > lampRange * 0.6) continue;
      if (!best || d < best.d) best = { id: b.id, cat: b.cat, area: b.area, cx: b.cx, cz: b.cz, d, lampRange, px, pz, nx: ed.nx, nz: ed.nz, los }; }
  }
  return best;
});
R.wall = wall; console.log('wall', JSON.stringify(wall));
if (wall) {
  await atp(wall.px + wall.nx * 1.2, wall.pz + wall.nz * 1.2); await btp(wall.px, wall.pz); await look(Math.atan2(wall.nx, wall.nz), 0.0); await sleep(1300); await settle(page);
  const o = await other(); const lampOn = await page.evaluate((id) => { const g = window.__dr.game; const b = g.world.buildings[id]; return g.city.interiorLights.map((l) => ({ i: l.intensity, atThisBuilding: Math.hypot(l.position.x - b.cx, l.position.z - b.cz) < 0.01, dist: +l.distance.toFixed(1) })); }, wall.id);
  R.wallLeak = { other: o, movedBy: +Math.hypot(o.x - wall.px, o.z - wall.pz).toFixed(2), distToLamp: +wall.d.toFixed(1), lampHasLineOfSightToPlayer: wall.los, lamps: lampOn,
    bodyWallSide: await body([-wall.nx * 0.9, -wall.nz * 0.9]), bodyWallSideLampOff: await body([-wall.nx * 0.9, -wall.nz * 0.9], { noInterior: true }),
    ground: await ground(o.x + wall.nz * 0.3, o.z - wall.nx * 0.3), groundLampOff: await ground(o.x + wall.nz * 0.3, o.z - wall.nx * 0.3, { noInterior: true }) };
  console.log('wallLeak', JSON.stringify(R.wallLeak)); await shot(page, 'p3-10-outside-solid-wall-of-lit-building');
}

// ---------- 3. flashlight through a whole building + network exposure with no line of sight
const thin = await page.evaluate(() => {
  const g = window.__dr.game, w = g.world; let best = null;
  for (const b of w.buildings) {
    if (b.doorEdges || b.h < 4 || Math.hypot(b.cx, b.cz) > 700) continue; const wx = b.maxX - b.minX; if (wx > 12 || wx < 3) continue;
    const ax = b.minX - 1.6, bx = b.maxX + 1.6, z = b.cz; if (w.buildingAt(ax, z) || w.buildingAt(bx, z) || !w.pointInBuilding(b, b.cx, z)) continue;
    if (w.lineOfSight(ax, 0.09, z, bx, 0.085, z)) continue; if (w.raycast(ax, 0.09, z, 1, 0, 0, 3).kind !== 'building' || w.raycast(bx, 0.09, z, -1, 0, 0, 3).kind !== 'building') continue;
    let nearDoor = false; for (const o of w.buildings) if (o.doorEdges && Math.hypot(o.cx - b.cx, o.cz - b.cz) < 90) { nearDoor = true; break; } if (nearDoor) continue;
    if (!best || wx < best.wx) best = { id: b.id, h: b.h, wx, ax, bx, z };
  }
  return best;
});
R.thin = thin; console.log('thin', JSON.stringify(thin));
if (thin) {
  await atp(thin.ax, thin.z); await btp(thin.bx, thin.z); await look(Math.atan2(-1, 0), 0); await sleep(1000); await settle(page);
  const o = await other(); const los = await page.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); return g.world.lineOfSight(g.me.x, 0.09, g.me.z, b.x, 0.085, b.z, g.destroyed); });
  const off = await body([-1, 0]);
  await send({ t: 'act', a: 'flash' }); await sleep(800);
  const lit = (await probe(page)).lights.filter((l) => l.intensity > 0).map((l) => `${l.type}:${l.intensity}`);
  R.flashThroughBuilding = { buildingWidth: +thin.wx.toFixed(1), buildingHeight: thin.h, separation: +(thin.bx - thin.ax).toFixed(1), lineOfSight: los, other: o, lit, bodyFlashOff: off, bodyFlashOn: await body([-1, 0]), bodyFlashOnSpotsZeroed: await body([-1, 0], { noSpots: true }) };
  console.log('flashThroughBuilding', JSON.stringify(R.flashThroughBuilding));
  // what B's socket is told about A, and what A's client knows/draws of B, with a building in between
  const aSnap = B.lastSnap.p.find((p) => p.i !== B.you); const me = await page.evaluate(() => ({ x: window.__dr.game.me.x, z: window.__dr.game.me.z }));
  R.netNoLos = { lineOfSight: los, serverToldB_aboutA: { x: aSnap.x, z: aSnap.z, yw: aSnap.yw, hp: aSnap.hp, w: aSnap.w, mg: aSnap.mg, rs: aSnap.rs, f: aSnap.f }, actualA: me, clientA_knowsB: o, clientA_drawsB: o.groupVisible };
  await send({ t: 'act', a: 'flash' }); await sleep(300);
  // far apart: 1.5 km
  await btp(-1100, -900); await sleep(600); const o2 = await other(); const a2 = B.lastSnap.p.find((p) => p.i !== B.you);
  const n0 = B.snaps, by0 = B.bytes; await sleep(5000);
  R.netFar = { distance: +Math.hypot(o2.x - me.x, o2.z - me.z).toFixed(0), serverToldB_aboutA: { x: a2.x, z: a2.z }, clientA_knowsB: { x: o2.x, z: o2.z }, clientA_drawsB: o2.groupVisible, snapshotsPerSec: (B.snaps - n0) / 5, bytesPerSnapshot: Math.round((B.bytes - by0) / (B.snaps - n0)), playersInSnapshot: B.lastSnap.p.length, snapshotKeys: Object.keys(B.lastSnap.p[0]).join(',') };
  console.log('netNoLos', JSON.stringify(R.netNoLos)); console.log('netFar', JSON.stringify(R.netFar));
}

// ---------- 4. minimap: when is an enemy dot drawn?
await atp(0, 0); await sleep(500);
const mm = [];
const hide = await page.evaluate(() => { const g = window.__dr.game, w = g.world; for (let r = 25; r < 60; r += 2) for (let k = 0; k < 24; k++) { const x = g.me.x + Math.cos(k * 0.2618) * r, z = g.me.z + Math.sin(k * 0.2618) * r; if (w.buildingAt(x, z)) continue; if (!w.lineOfSight(g.me.x, 0.1, g.me.z, x, 0.1, z) && !w.lineOfSight(g.me.x, 0.1, g.me.z, x, 15, z)) return { x, z, r }; } return null; });
const seen = await page.evaluate(() => { const g = window.__dr.game, w = g.world; for (let r = 6; r < 40; r += 2) for (let k = 0; k < 24; k++) { const x = g.me.x + Math.cos(k * 0.2618) * r, z = g.me.z + Math.sin(k * 0.2618) * r; if (w.buildingAt(x, z)) continue; if (w.lineOfSight(g.me.x, 0.1, g.me.z, x, 0.1, z)) return { x, z, r }; } return null; });
R.minimapSpots = { hide, seen };
for (const [label, p, grow] of [['small, in plain view', seen, 0], ['small, behind buildings', hide, 0], ['9.75 m (grow 6), in plain view', seen, 6], ['19.5 m (grow 7), behind buildings', hide, 7], ['19.5 m (grow 7), in plain view', seen, 7]]) {
  if (!p) continue; bsend({ t: 'dbg', c: 'grow', a: grow }); await btp(p.x, p.z); await sleep(700);
  const o = await other(); const los = await page.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const b = s.players.find((q) => q.id !== s.you); return g.world.lineOfSight(g.me.x, 0.1, g.me.z, b.x, Math.min(b.s.h * 0.5, 15), b.z, g.destroyed); });
  mm.push({ label, otherHeight: +o.h.toFixed(2), dist: +Math.hypot(o.x - 0, o.z - 0).toFixed(0), lineOfSight: los, redDotPixels: await page.evaluate(() => window.__audit.minimapDots()) });
}
R.minimap = mm; console.log('minimap', JSON.stringify(mm));
R.errors = m.errors; save('p3-visibility', R); B.close(); await browser.close(); console.log('done');
