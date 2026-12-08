// Session 6: interiors (0.15 m and 1.2 m), camera indoors, missing interior mesh case, wall-on-the-right camera clip.
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { stats: true });
await startMatch(a, [], { bots: 1 });
await a.waitForTimeout(1500);
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0);
const probe = () => a.evaluate(() => { const g = window.__dr.game, w = g.world, c = g.camera; const p = c.position; const b = w.buildingAt(p.x, p.z, g.destroyed); const pb = w.buildingAt(g.me.x, g.me.z, g.destroyed);
  return { h: +g.me.h.toFixed(3), me: [+g.me.x.toFixed(2), +g.me.z.toFixed(2)], playerIn: pb ? pb.id : -1, cam: [+p.x.toFixed(2), +p.y.toFixed(3), +p.z.toFixed(2)], camIn: b ? b.id : -1, camBuildingH: b ? b.h : null, camDist: +g.camDist.toFixed(3), interiorsBuilt: [...g.city.interiors.keys()], lights: g.city.interiorLights.map((l) => +l.intensity.toFixed(0)) }; });
const rest = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const b of w.buildings) { if (!b.doorEdges || b.cat !== 'restaurant') continue; const it = w.getInterior(b); if (it.boxes.filter((x) => x.kind === 'table').length < 4) continue; const d = Math.hypot(b.cx, b.cz); if (!best || d < best.d) best = { d, b, it }; } const dr = best.it.doors[0]; const t = best.it.boxes.find((x) => x.kind === 'table'); return { id: best.b.id, name: best.b.name ?? '', area: best.b.area, h: best.b.h, dx: dr.x, dz: dr.z, nx: dr.nx, nz: dr.nz, table: { x: t.x, z: t.z, clear: t.clear, h: t.h }, kinds: best.it.boxes.reduce((m, x) => { m[x.kind] = (m[x.kind] || 0) + 1; return m; }, {}), cx: best.b.cx, cz: best.b.cz }; });
log('restaurant', rest);
// 0.15 m: just inside the door looking in
await tp(a, rest.dx - rest.nx * 0.8, rest.dz - rest.nz * 0.8); await a.waitForTimeout(900);
await setCam(a, Math.atan2(rest.nx, rest.nz), 0.1); await a.waitForTimeout(1500);
log('0.15m inside door', await probe()); await shot(a, 's6-01-rest-0.15m-door');
// under a table
await tp(a, rest.table.x, rest.table.z); await a.waitForTimeout(900); await setCam(a, Math.atan2(rest.nx, rest.nz) + 0.6, 0.25); await a.waitForTimeout(1200);
const ut = await probe(); log('0.15m under table (teleported to table centre)', ut, 'dist from table centre', Math.hypot(ut.me[0] - rest.table.x, ut.me[1] - rest.table.z).toFixed(2)); await shot(a, 's6-02-rest-0.15m-under-table');
// flashlight indoors
await a.keyboard.press('KeyF'); await a.waitForTimeout(900); await shot(a, 's6-03-rest-0.15m-flashlight'); await a.keyboard.press('KeyF');
// 1.2 m tall
await grow(a, 3); await a.waitForTimeout(400);
await tp(a, rest.dx - rest.nx * 2.2, rest.dz - rest.nz * 2.2); await a.waitForTimeout(900);
await setCam(a, Math.atan2(rest.nx, rest.nz), -0.1); await a.waitForTimeout(1800);
log('1.2m indoors level', await probe()); await shot(a, 's6-04-rest-1.2m-level');
await setCam(a, Math.atan2(rest.nx, rest.nz), -1.2); await a.waitForTimeout(1200);
const dn = await probe(); log('1.2m indoors look-down', dn, 'ceiling=3.2 -> camera above the ceiling?', dn.cam[1] > 3.2); await shot(a, 's6-05-rest-1.2m-lookdown');
await setCam(a, Math.atan2(rest.nx, rest.nz) + Math.PI, -0.1); await a.waitForTimeout(1200);
log('1.2m indoors facing the door (camera behind = deeper inside)', await probe()); await shot(a, 's6-06-rest-1.2m-facing-door');
// just outside, back to the door: camera goes inside?
await grow(a, 0); await a.waitForTimeout(300);
// ---- building 1345: interior mesh never selected at some inside points
for (const [id, x, z] of [[1345, -333.6, 118.7]]) {
  await tp(a, x, z); await a.waitForTimeout(1200); await setCam(a, 0.5, -0.05); await a.waitForTimeout(1500);
  const p = await probe(); log(`building ${id}: player inside=${p.playerIn === id}, interior mesh built for it=${p.interiorsBuilt.includes(id)}`, p); await shot(a, `s6-07-b${id}-no-interior`);
  const col = await a.evaluate((id) => { const g = window.__dr.game, w = g.world; const it = w.getInterior(w.buildings[id]); return { boxes: it.boxes.length, partitions: it.partitions.length }; }, id);
  log(`   collision set for ${id}:`, col);
}
// ---- wall on the right, non-enterable building, 0.15 m
const wall = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (bl.doorEdges || bl.h < 6 || bl.area < 400) continue; const d = Math.hypot(bl.cx, bl.cz); for (let e = 0; e < bl.n; e++) { const ed = w.edge(bl, e); if (ed.len < 12) continue; const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * 0.5, z = ed.az + ed.tz * ed.len / 2 + ed.nz * 0.5; if (w.buildingAt(x, z)) continue; let clear = true; for (const off of [1, 2, 3]) if (w.buildingAt(x + ed.nx * off, z + ed.nz * off)) clear = false; if (!clear) continue; if (!best || d < best.d) best = { d, mx: ed.ax + ed.tx * ed.len / 2, mz: ed.az + ed.tz * ed.len / 2, nx: ed.nx, nz: ed.nz, tx: ed.tx, tz: ed.tz, id: bl.id, h: bl.h, len: ed.len }; } } return best; });
log('solid wall', wall);
for (const [k, label] of [[0, '0.15m'], [3, '1.2m'], [5, '4.9m']]) {
  await grow(a, k); await a.waitForTimeout(300); const h = 0.1524 * 2 ** k; const r = 0.28 * h;
  await tp(a, wall.mx + wall.nx * (r + 0.005), wall.mz + wall.nz * (r + 0.005)); await a.waitForTimeout(900);
  let worst = null;
  for (const dir of [1, -1]) { // look along the wall both ways: in one of them the wall is on the right
    const yaw = Math.atan2(-wall.tx * dir, -wall.tz * dir); await setCam(a, yaw, -0.1); await a.waitForTimeout(1400);
    const p = await probe(); const inSolid = p.camIn === wall.id && p.cam[1] < wall.h;
    log(`${label} hugging wall, looking along it (dir ${dir}): camera inside the solid building=${inSolid}`, { cam: p.cam, me: p.me, camDist: p.camDist });
    if (inSolid) { worst = dir; await shot(a, `s6-08-wallright-${label}`); }
  }
  if (worst === null) await shot(a, `s6-08-wallright-${label}-ok`);
}
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
