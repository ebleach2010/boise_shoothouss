import { world, stepPlayer, MoveState, CONFIG, playerRadius, playerSpeed, DT, emptyInput, heightForKills } from './common.ts';
const w = world(); const none = new Set<number>(); const tmp = { e: 0, x: 0, z: 0, s: 0 };
// ---- 1. cover engage = instant snap of up to (1.6 h + r) to the nearest wall, through whatever is in between
for (const k of [0, 3, 5, 7]) { const h = heightForKills(k), r = playerRadius(h), reach = Math.max(0.5, h * 1.6) + r; let best = 0, bestInfo = '', crossed = 0, n = 0;
  for (const b of w.buildings) { if (b.h < h * 0.75 || Math.hypot(b.cx, b.cz) > 900) continue;
    for (let e = 0; e < b.n; e += 3) { const ed = w.edge(b, e); if (ed.len < 2 * r + 1) continue; const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2;
      const x = mx + ed.nx * reach * 0.95, z = mz + ed.nz * reach * 0.95; if (w.buildingAt(x, z) || w.collideCircle({ x, z }, r, h, {})) continue; n++;
      const p: MoveState = { x, z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 }; const inp = emptyInput(1); inp.cover = true; stepPlayer(p, inp, DT, w, none); if (!p.cover) continue;
      const d = Math.hypot(p.x - x, p.z - z); // anything solid on the straight line we just skipped over?
      const blocked = !w.lineOfSight(x, Math.min(h * 0.5, 1), z, p.x, Math.min(h * 0.5, 1), p.z); if (blocked && d > 2 * r) crossed++;
      if (d > best) { best = d; bestInfo = `from (${x.toFixed(2)},${z.toFixed(2)}) to wall of building ${p.cover.b}`; } } }
  console.log(`1. h=${h.toFixed(2)} m: one input with cover=true moved the player up to ${best.toFixed(2)} m in a single tick (normal run step ${(playerSpeed(h) * DT).toFixed(3)} m => ${(best / (playerSpeed(h) * DT)).toFixed(0)}x), ${bestInfo}; in ${crossed}/${n} starts the straight line it skipped was blocked by solid geometry (snapped through a car/tree/building corner)`); }
// ---- 2. cover along a building that straddles the world boundary: the boundary clamp is bypassed
{ let worst = 0, info = ''; const h = heightForKills(0), r = playerRadius(h);
  for (const b of w.buildings) { let straddle = false; for (let i = 0; i < b.n; i++) if (Math.hypot(b.pts[i * 2], b.pts[i * 2 + 1]) > w.radius) straddle = true; if (!straddle) continue;
    for (let e = 0; e < b.n; e++) { const ed = w.edge(b, e); const da = Math.hypot(ed.ax, ed.az), db = Math.hypot(ed.bx, ed.bz); if (Math.min(da, db) > w.radius - 1 || Math.max(da, db) < w.radius + 1) continue;
      const s0 = da < db ? 0.3 : ed.len - 0.3; const x = ed.ax + ed.tx * s0 + ed.nx * (r + 0.05), z = ed.az + ed.tz * s0 + ed.nz * (r + 0.05); if (w.buildingAt(x, z) || Math.hypot(x, z) > w.radius - r) continue;
      const p: MoveState = { x, z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 }; const dir = da < db ? 1 : -1;
      for (let t = 0; t < 3000; t++) { const inp = emptyInput(t + 1); inp.cover = true; inp.yaw = Math.atan2(-ed.tx * dir, -ed.tz * dir); inp.my = 1; stepPlayer(p, inp, DT, w, none); if (!p.cover) break; const out = Math.hypot(p.x, p.z) - (w.radius - r); if (out > worst) { worst = out; info = `building ${b.id} edge ${e}, start (${x.toFixed(2)},${z.toFixed(2)}) -> (${p.x.toFixed(2)},${p.z.toFixed(2)})`; } } } }
  console.log(`2. six-inch player sliding in cover along walls that cross the map boundary: got ${worst.toFixed(2)} m outside the playable radius (${info}); free movement afterwards snaps back inside`); }
