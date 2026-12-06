// Session 4: camera at 0.15 m, ~20 m, ~300 m, ~600 m: near/far, wall collision, clipping; screenshots.
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { stats: true });
await startMatch(a, [], { bots: 1 });
await a.waitForTimeout(1500);
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0);
const probe = () => a.evaluate(() => { const g = window.__dr.game, w = g.world, c = g.camera; const p = c.position; const b = w.buildingAt(p.x, p.z, g.destroyed); const inside = !!b && p.y < b.h && !(b.doorEdges && g.me.h < 2.3 && w.pointInBuilding(b, g.me.x, g.me.z));
  return { h: +g.me.h.toFixed(3), cam: [+p.x.toFixed(2), +p.y.toFixed(3), +p.z.toFixed(2)], near: +c.near.toFixed(4), far: +c.far.toFixed(0), camDist: +g.camDist.toFixed(3), distToPlayer: +Math.hypot(p.x - g.me.x, p.z - g.me.z).toFixed(3), fog: +g.scene.fog.density.toFixed(5), insideSolid: inside ? (b.name ?? 'b' + b.id) + ' h=' + b.h : false, chunks: g.city.activeChunks, fps: window.__dr.hud.fps }; });
// street spot beside the tallest building
const spot = await a.evaluate(() => { const w = window.__dr.game.world; const t = w.buildings[w.map.meta.tallest.i]; let best = null; for (let e = 0; e < t.n; e++) { const ed = w.edge(t, e); if (ed.len < 8) continue; for (const off of [6, 9, 12]) { const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * off, z = ed.az + ed.tz * ed.len / 2 + ed.nz * off; if (!w.buildingAt(x, z)) { best = best ?? { x, z, nx: ed.nx, nz: ed.nz, wallX: ed.ax + ed.tx * ed.len / 2, wallZ: ed.az + ed.tz * ed.len / 2, id: t.id, name: t.name, h: t.h, cx: t.cx, cz: t.cz }; } } } return best; });
log('spot', spot);
for (const [k, label] of [[0, '0.15m'], [7, '19.5m'], [11, '312m'], [12, '624m']]) {
  await grow(a, k); await a.waitForTimeout(300);
  // stand on the street; look at the tower
  await tp(a, spot.x, spot.z); await a.waitForTimeout(800);
  const yawToTower = Math.atan2(-(spot.cx - spot.x), -(spot.cz - spot.z));
  await setCam(a, yawToTower, -0.1); await a.waitForTimeout(k >= 7 ? 9000 : 2500);
  log(label, 'level', await probe()); await shot(a, `s4-${label}-level`);
  await setCam(a, yawToTower, 1.0); await a.waitForTimeout(1200); log(label, 'up', await probe()); await shot(a, `s4-${label}-up`);
  await setCam(a, yawToTower, -1.2); await a.waitForTimeout(1200); log(label, 'down', await probe()); await shot(a, `s4-${label}-down`);
  // back to the wall: face away from the tower, standing right at it -> camera gets squeezed
  const r = 0.28 * 0.1524 * Math.pow(2, k);
  await tp(a, spot.wallX + spot.nx * (r + 0.02), spot.wallZ + spot.nz * (r + 0.02)); await a.waitForTimeout(700);
  await setCam(a, yawToTower + Math.PI, -0.1); await a.waitForTimeout(1500);
  const pr = await probe(); log(label, 'back-to-wall', pr); await shot(a, `s4-${label}-backwall`);
  // sweep yaw at the wall and count frames with the camera inside a solid building
  let bad = 0; const badAt = [];
  for (let i = 0; i < 12; i++) { const yaw = yawToTower + (i / 12) * Math.PI * 2; await setCam(a, yaw, -0.25); await a.waitForTimeout(450); const p = await probe(); if (p.insideSolid) { bad++; badAt.push({ i, ...p }); if (badAt.length <= 2) await shot(a, `s4-${label}-insideSolid-${i}`); } }
  log(label, `yaw sweep at the wall: camera inside a solid building in ${bad}/12 directions`, badAt.slice(0, 3));
}
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
