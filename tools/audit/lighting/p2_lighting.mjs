// Probe 2: what the lights actually do. Screenshots at one street location + pixel measurements of a character under each light.
import { launch, startMatch, settle, probe, frameStats, shot, save, sleep } from './lib.mjs';
const browser = await launch(); const R = {};
const m = await startMatch(browser, { quality: 'high' }); const { page, B, send } = m;
const bsend = (o) => B.send(o);
const btp = async (x, z) => { bsend({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
const atp = async (x, z) => { await send({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
const look = (yaw, pitch) => page.evaluate(([y, p]) => { const g = window.__dr.game; g.camYaw = y; g.camPitch = p; }, [yaw, pitch]);
const lit = async () => (await probe(page)).lights.filter((l) => l.intensity > 0).map((l) => `${l.type}:${l.intensity}`);

// in-page measuring tool: render with a detached camera, read back a centre patch. opts can zero light pools for A/B comparison.
await page.evaluate(() => {
  window.__audit = {
    patch(cam, look, opt = {}) {
      const g = window.__dr.game; const r = g.renderer; const gl = r.getContext(); const half = opt.half ?? 6;
      const saved = []; const zero = (arr) => { for (const l of arr) { saved.push([l, l.intensity]); l.intensity = 0; } };
      if (opt.noInterior) zero(g.city.interiorLights); if (opt.noSpots) zero(g.spots); if (opt.noAmbient) zero([g.hemi, g.moon]);
      const c = g.camera.clone(); c.fov = opt.fov ?? 30; c.near = 0.005; c.far = 2000; c.position.set(cam[0], cam[1], cam[2]); c.lookAt(look[0], look[1], look[2]); c.updateProjectionMatrix(); c.updateMatrixWorld(true);
      r.render(g.scene, c);
      const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const n = half * 2; const buf = new Uint8Array(n * n * 4);
      gl.readPixels(Math.floor(W / 2) - half, Math.floor(H / 2) - half, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      for (const [l, i] of saved) l.intensity = i;
      let R = 0, G = 0, B = 0; for (let i = 0; i < n * n; i++) { R += buf[i * 4]; G += buf[i * 4 + 1]; B += buf[i * 4 + 2]; } R /= n * n; G /= n * n; B /= n * n;
      return { rgb: [Math.round(R), Math.round(G), Math.round(B)], luma: +(0.2126 * R + 0.7152 * G + 0.0722 * B).toFixed(1) };
    },
    /** luma of the other player's body (seen from `dir` side, 0.45 m away) and of the ground beside them */
    body(dir, opt) { const g = window.__dr.game; const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); const y = b.s.h * 0.55; return this.patch([b.x + dir[0] * 0.45, y + 0.02, b.z + dir[1] * 0.45], [b.x, y, b.z], opt); },
    ground(x, z, opt) { return this.patch([x + 0.03, 0.6, z], [x, 0, z], opt); },
    other() { const g = window.__dr.game; const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); return { x: b.x, z: b.z, h: b.s.h, f: b.s.f, vh: b.s.vh }; },
  };
});
const body = (dir, opt) => page.evaluate(([d, o]) => window.__audit.body(d, o), [dir, opt ?? {}]);
const ground = (x, z, opt) => page.evaluate(([x, z, o]) => window.__audit.ground(x, z, o), [x, z, opt ?? {}]);

// ---------- 0. headlights in the taxi at spawn
await sleep(1500); await settle(page);
R.spawnLightsOff = { lit: await lit(), frame: await frameStats(page) }; await shot(page, 'p2-00-taxi-lights-off');
await send({ t: 'act', a: 'lights' }); await sleep(900);
R.spawnLightsOn = { lit: await lit(), frame: await frameStats(page) }; await shot(page, 'p2-01-taxi-headlights-on');
await send({ t: 'act', a: 'lights' }); await sleep(300);

// ---------- 1. the one street location: outside the door of the restaurant nearest the map origin
const door = await page.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const b of w.buildings) { if (!b.doorEdges || b.cat !== 'restaurant') continue; const d = Math.hypot(b.cx, b.cz); if (!best || d < best.d) best = { d, b }; } const b = best.b; const dr = w.getInterior(b).doors[0]; return { id: b.id, name: b.name ?? '', cat: b.cat, cx: b.cx, cz: b.cz, area: b.area, h: b.h, x: dr.x, z: dr.z, nx: dr.nx, nz: dr.nz, lightDist: Math.max(14, Math.sqrt(b.area) * 1.3) }; });
R.door = door; console.log('door', JSON.stringify(door));
const S = { x: door.x + door.nx * 3.0, z: door.z + door.nz * 3.0 };           // 3 m out from the door, on the street side
await send({ t: 'act', a: 'exit' }); await sleep(400); await send({ t: 'dbg', c: 'grow', a: 0 }); await atp(S.x, S.z);
bsend({ t: 'dbg', c: 'tp', a: S.x + 300, b: S.z + 300 }); await sleep(300);    // other player far away
const yawIn = Math.atan2(door.nx, door.nz);                                    // facing the building
await look(yawIn + Math.PI / 2, 0.02); await sleep(1200); await settle(page);
R.streetAlong = { lit: await lit(), frame: await frameStats(page) }; await shot(page, 'p2-10-street-on-foot-along-street');
await look(yawIn, 0.05); await sleep(900);
R.streetFacing = { lit: await lit(), frame: await frameStats(page) }; await shot(page, 'p2-11-street-on-foot-facing-building');
await send({ t: 'act', a: 'flash' }); await sleep(900);
R.streetFacingFlash = { lit: await lit(), frame: await frameStats(page) }; await shot(page, 'p2-12-street-flashlight-facing-building');
await look(yawIn + Math.PI / 2, 0.02); await sleep(900);
R.streetAlongFlash = { lit: await lit(), frame: await frameStats(page) }; await shot(page, 'p2-13-street-flashlight-along-street');
await send({ t: 'act', a: 'flash' }); await sleep(400);
await atp(door.x - door.nx * 2.2, door.z - door.nz * 2.2); await look(yawIn, 0.05); await sleep(1300);
R.interior = { lit: await lit(), frame: await frameStats(page), inside: await page.evaluate((id) => { const g = window.__dr.game; return g.world.pointInBuilding(g.world.buildings[id], g.me.x, g.me.z); }, door.id) };
await shot(page, 'p2-14-inside-lit-interior');
await look(yawIn + Math.PI, 0.05); await sleep(900); await shot(page, 'p2-15-inside-looking-out-door');

// ---------- 2. does a character pick up the interior lamp, and does a wall stop it?  (B walks a line through the door)
await atp(S.x, S.z); await look(yawIn, 0.05); await sleep(600);
bsend({ t: 'in', s: 1, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 });
const side = [-door.nz, door.nx];                                              // camera looks at B from along the wall, same view at every step
R.doorLine = [];
for (const t of [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 6, 8, 12, 16, 20]) {
  const x = door.x + door.nx * t, z = door.z + door.nz * t; await btp(x, z); const o = await page.evaluate(() => window.__audit.other());
  if (Math.hypot(o.x - x, o.z - z) > 0.3) { R.doorLine.push({ t, skipped: 'collision moved B', at: o }); continue; }
  R.doorLine.push({ t, distToLamp: +Math.hypot(o.x - door.cx, o.z - door.cz).toFixed(1), body: await body(side), bodyNoInterior: await body(side, { noInterior: true }), ground: await ground(o.x + side[0] * 0.3, o.z + side[1] * 0.3) });
}
console.log('doorLine', JSON.stringify(R.doorLine));

// ---------- 3. light through a solid wall: B stands outside the wall of the lit building that is nearest its lamp (no door there)
const wallSpot = await page.evaluate((id) => {
  const g = window.__dr.game, w = g.world, b = w.buildings[id]; const doors = new Set(w.getInterior(b).doors.map((d) => d.edge)); let best = null;
  for (let e = 0; e < b.n; e++) { if (doors.has(e)) continue; const ed = w.edge(b, e); if (ed.len < 2) continue; const mx = (ed.ax + ed.bx) / 2, mz = (ed.az + ed.bz) / 2; const d = Math.hypot(mx - b.cx, mz - b.cz);
    const px = mx + ed.nx * 1.0, pz = mz + ed.nz * 1.0; if (w.buildingAt(px, pz)) continue; const los = w.lineOfSight(b.cx, 2.8, b.cz, px, 0.08, pz);
    if (!best || d < best.d) best = { d, e, px, pz, nx: ed.nx, nz: ed.nz, los }; }
  return best;
}, door.id);
R.wallSpot = wallSpot;
if (wallSpot) {
  await btp(wallSpot.px, wallSpot.pz); const o = await page.evaluate(() => window.__audit.other());
  R.wallLeak = { at: o, movedBy: +Math.hypot(o.x - wallSpot.px, o.z - wallSpot.pz).toFixed(2), distToLamp: +Math.hypot(o.x - door.cx, o.z - door.cz).toFixed(1), lampHasLineOfSight: wallSpot.los, lit: await lit(),
    bodyWallSide: await body([-wallSpot.nx, -wallSpot.nz]), bodyWallSideNoInterior: await body([-wallSpot.nx, -wallSpot.nz], { noInterior: true }),
    ground: await ground(o.x, o.z + 0.2), groundNoInterior: await ground(o.x, o.z + 0.2, { noInterior: true }) };
  console.log('wallLeak', JSON.stringify(R.wallLeak));
  // real game-camera screenshot of it: A stands 1.5 m further out, looking at B and the wall
  await atp(wallSpot.px + wallSpot.nx * 1.2, wallSpot.pz + wallSpot.nz * 1.2); await look(Math.atan2(wallSpot.nx, wallSpot.nz), 0.0); await sleep(1200); await shot(page, 'p2-20-outside-solid-wall-of-lit-building');
}

// ---------- 4. open street vs narrow alley, all player lights off: is the alley any darker?
const spots = await page.evaluate(() => {
  const g = window.__dr.game, w = g.world; let alley = null, open = null;
  for (let x = -400; x <= 400; x += 1.5) for (let z = -400; z <= 400; z += 1.5) {
    if (w.buildingAt(x, z)) continue;
    for (const a of [0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4]) {
      const dx = Math.cos(a), dz = Math.sin(a); const h1 = w.raycast(x, 1, z, dx, 0, dz, 3), h2 = w.raycast(x, 1, z, -dx, 0, -dz, 3);
      if (h1.kind !== 'building' || h2.kind !== 'building' || h1.id === h2.id || h1.t < 0.7 || h2.t < 0.7) continue;
      const hA = w.buildings[h1.id].h, hB = w.buildings[h2.id].h; if (Math.min(hA, hB) < 9) continue;
      const ax = -dz, az = dx; const c1 = w.raycast(x, 0.08, z, ax, 0, az, 5), c2 = w.raycast(x, 0.08, z, -ax, 0, -az, 5); if (c1.kind !== 'none' || c2.kind !== 'none') continue;
      // must be unlit by any interior lamp candidate: no enterable building within 60 m
      let nearDoor = false; for (const b of w.buildings) if (b.doorEdges && Math.hypot(b.cx - x, b.cz - z) < 75) { nearDoor = true; break; }
      const width = h1.t + h2.t; const score = Math.min(hA, hB) / width - (nearDoor ? 100 : 0);
      if (!alley || score > alley.score) alley = { x, z, ax, az, width: +width.toFixed(2), hA, hB, nearDoor, score };
    }
  }
  for (let r = 0; r < 600 && !open; r += 3) for (let k = 0; k < 16 && !open; k++) {
    const x = Math.cos(k * 0.3927) * r, z = Math.sin(k * 0.3927) * r; if (w.buildingAt(x, z)) continue; let ok = true;
    for (let j = 0; j < 8; j++) { const h = w.raycast(x, 0.08, z, Math.cos(j * 0.785), 0, Math.sin(j * 0.785), 12); if (h.kind !== 'none') ok = false; }
    for (const b of w.buildings) if (b.doorEdges && Math.hypot(b.cx - x, b.cz - z) < 75) { ok = false; break; }
    if (ok) open = { x, z };
  }
  return { alley, open };
});
R.spots = spots; console.log('spots', JSON.stringify(spots));
const cmp = {};
for (const [name, p] of [['open', spots.open], ['alley', spots.alley]]) {
  if (!p) continue;
  await atp(p.x + spots.alley.ax * 2.5, p.z + spots.alley.az * 2.5); await btp(p.x, p.z);
  await look(Math.atan2(spots.alley.ax, spots.alley.az), 0.03); await sleep(1200); await settle(page);
  const o = await page.evaluate(() => window.__audit.other());
  cmp[name] = { at: o, movedBy: +Math.hypot(o.x - p.x, o.z - p.z).toFixed(2), lit: await lit(),
    bodyFromAxisPlus: await body([spots.alley.ax, spots.alley.az]), bodyFromAxisMinus: await body([-spots.alley.ax, -spots.alley.az]),
    ground: await ground(o.x + spots.alley.ax * 0.4, o.z + spots.alley.az * 0.4), frame: await frameStats(page) };
  await shot(page, `p2-30-${name}-other-player-2.5m-no-lights`);
}
R.openVsAlley = cmp; console.log('openVsAlley', JSON.stringify(cmp));

// ---------- 5. flashlight falloff on a character: A shines down a clear 40 m line, B steps away along the beam
const lane = await page.evaluate(() => {
  const g = window.__dr.game, w = g.world;
  for (let r = 0; r < 700; r += 4) for (let k = 0; k < 24; k++) {
    const x = Math.cos(k * 0.2618) * r, z = Math.sin(k * 0.2618) * r; if (w.buildingAt(x, z)) continue;
    let far = false; for (const b of w.buildings) if (b.doorEdges && Math.hypot(b.cx - x, b.cz - z) < 110) { far = true; break; } if (far) continue;
    for (let j = 0; j < 8; j++) { const dx = Math.cos(j * 0.785), dz = Math.sin(j * 0.785); if (w.raycast(x, 0.09, z, dx, 0, dz, 42).kind === 'none' && w.raycast(x + dz * 0.3, 0.09, z - dx * 0.3, dx, 0, dz, 42).kind === 'none') return { x, z, dx, dz }; }
  }
  return null;
});
R.lane = lane; console.log('lane', JSON.stringify(lane));
if (lane) {
  await atp(lane.x, lane.z); const yaw = Math.atan2(-lane.dx, -lane.dz); await look(yaw, 0); await sleep(700);
  bsend({ t: 'in', s: 2, mx: 0, my: 0, yw: +yaw.toFixed(4), pt: 0, b: 0, th: 0, st: 0 });   // B faces away from A: camera sees plain back
  const run = async (label) => { const out = []; for (const d of [0.6, 1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 26, 27.5, 29, 32, 38]) { await btp(lane.x + lane.dx * d, lane.z + lane.dz * d); const o = await page.evaluate(() => window.__audit.other()); out.push({ d, moved: +Math.hypot(o.x - (lane.x + lane.dx * d), o.z - (lane.z + lane.dz * d)).toFixed(2), body: (await body([-lane.dx, -lane.dz])).luma, ground: (await ground(o.x - lane.dx * 0.3, o.z - lane.dz * 0.3)).luma }); } console.log(label, JSON.stringify(out)); return out; };
  R.falloffOff = await run('flash off');
  await send({ t: 'act', a: 'flash' }); await sleep(700); R.flashLit = await lit();
  R.falloffOn = await run('flash on');
  await btp(lane.x + lane.dx * 4, lane.z + lane.dz * 4); await sleep(500); await shot(page, 'p2-40-flashlight-on-other-player-4m');
  await btp(lane.x + lane.dx * 20, lane.z + lane.dz * 20); await sleep(500); await shot(page, 'p2-41-flashlight-on-other-player-20m');
  // exposure marker? diff HUD text + scene object count while B is held in the beam for 2 s
  const before = await page.evaluate(() => ({ hud: document.querySelector('.hud')?.innerText ?? '', objs: (() => { let n = 0; window.__dr.game.scene.traverse(() => n++); return n; })(), hudKeys: Object.keys(window.__dr.hud).join(',') }));
  await btp(lane.x + lane.dx * 3, lane.z + lane.dz * 3); await sleep(2000);
  const after = await page.evaluate(() => ({ hud: document.querySelector('.hud')?.innerText ?? '', objs: (() => { let n = 0; window.__dr.game.scene.traverse(() => n++); return n; })(), bang: [...document.querySelectorAll('.hud *')].filter((e) => e.children.length === 0 && /^!+$/.test(e.textContent.trim())).length }));
  R.exposure = { hudKeys: before.hudKeys, hudTextChanged: before.hud !== after.hud, hudBefore: before.hud.replace(/\s+/g, ' ').slice(0, 400), hudAfter: after.hud.replace(/\s+/g, ' ').slice(0, 400), sceneObjectsBefore: before.objs, sceneObjectsAfter: after.objs, bangElements: after.bang };
  console.log('exposure', JSON.stringify(R.exposure));
  // muzzle flash: fire once, sample the pooled flash lights
  await page.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await sleep(250); await page.evaluate(() => { window.__dr.game.input.fire = false; });
  R.muzzle = await page.evaluate(() => window.__dr.game.fx.flashes.map((f) => ({ peak: +f.peak.toFixed(3), max: f.max, range: f.l.distance, castShadow: f.l.castShadow })));
  console.log('muzzle', JSON.stringify(R.muzzle));
  await send({ t: 'act', a: 'flash' });
}
R.ambient = await page.evaluate(() => { const g = window.__dr.game; return { hemi: g.hemi.intensity, moon: g.moon.intensity, hemiSky: g.hemi.color.getHexString(), hemiGround: g.hemi.groundColor.getHexString(), moonCastShadow: g.moon.castShadow }; });
R.errors = m.errors;
save('p2-lighting', R); B.close(); await browser.close(); console.log('done');
