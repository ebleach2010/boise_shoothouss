// Probe 5: open street vs narrow alley (3.4 m wide, between an 81 m and a 31 m tower). Is a player in the alley any darker?
// Only hemisphere + moon are left on (interior lamps and spot pool zeroed for the measuring render). 8 camera directions, B's yaw pinned to 0.
import { launch, startMatch, settle, shot, save, sleep } from './lib.mjs';
const browser = await launch(); const R = {};
const m = await startMatch(browser, { quality: 'high' }); const { page, B, send } = m;
const btp = async (x, z) => { B.send({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
const atp = async (x, z) => { await send({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
await sleep(1200); await send({ t: 'act', a: 'exit' }); await sleep(300);
const meas = () => page.evaluate(() => {
  const g = window.__dr.game; const r = g.renderer; const gl = r.getContext(); const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); const pv = g.players.get(b.id); const y = b.s.h * 0.55; const res = {};
  const patch = (cam, look) => {
    const saved = g.city.interiorLights.map((l) => l.intensity); g.city.interiorLights.forEach((l) => { l.intensity = 0; }); const sp = g.spots.map((l) => l.intensity); g.spots.forEach((l) => { l.intensity = 0; });
    const c = g.camera.clone(); c.fov = 30; c.near = 0.005; c.far = 2000; c.position.set(...cam); c.lookAt(...look); c.updateProjectionMatrix(); c.updateMatrixWorld(true); r.render(g.scene, c);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const buf = new Uint8Array(12 * 12 * 4); gl.readPixels(W / 2 - 6, H / 2 - 6, 12, 12, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    g.city.interiorLights.forEach((l, i) => { l.intensity = saved[i]; }); g.spots.forEach((l, i) => { l.intensity = sp[i]; });
    let L = 0; for (let i = 0; i < 144; i++) L += 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2]; return +(L / 144).toFixed(1);
  };
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; const dx = Math.sin(a), dz = -Math.cos(a); const cx = b.x + dx * 0.45, cz = b.z + dz * 0.45; res['az' + k * 45] = g.world.buildingAt(cx, cz) || !g.world.lineOfSight(cx, y, cz, b.x, y, b.z) ? null : patch([cx, y + 0.02, cz], [b.x, y, b.z]); }
  res.top = patch([b.x + 0.01, b.s.h + 0.45, b.z], [b.x, b.s.h, b.z]);                  // straight down on the head/hat
  res.ground = patch([b.x + 0.33, 0.6, b.z + 0.3], [b.x + 0.3, 0, b.z + 0.3]);
  return { at: [b.x, b.z], yawInSnapshot: b.s.yw, shownHeight: +pv.char.displayHeight.toFixed(4), h: b.s.h, ...res };
});
for (const [name, p] of [['open', { x: 216.189, z: -89.545 }], ['alley', { x: -46, z: 89 }], ['open_again', { x: 216.189, z: -89.545 }]]) {
  await atp(p.x - 0.7071 * 2.5, p.z + 0.7071 * 2.5); await btp(p.x, p.z); B.send({ t: 'in', s: 10 + Object.keys(R).length, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 });
  await page.evaluate(() => { const g = window.__dr.game; g.camYaw = Math.atan2(-0.7071, 0.7071) + Math.PI; g.camPitch = 0.03; }); await sleep(1500); await settle(page);
  R[name] = await meas(); console.log(name, JSON.stringify(R[name]));
  if (name !== 'open_again') await shot(page, `p5-${name}-other-player-2.5m`);
}
const walls = await page.evaluate(() => { const g = window.__dr.game, w = g.world; const out = {}; for (const [n, x, z] of [['alley', -46, 89], ['open', 216.189, -89.545]]) { out[n] = []; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; const h = w.raycast(x, 1, z, Math.sin(a), 0, -Math.cos(a), 60); out[n].push(h.kind === 'building' ? `${h.t.toFixed(1)}m to ${w.buildings[h.id].h}m-tall` : h.kind + ' ' + h.t.toFixed(0)); } } return out; });
R.surroundings = walls; console.log('surroundings', JSON.stringify(walls));
save('p5-alley', R); B.close(); await browser.close(); console.log('done');
