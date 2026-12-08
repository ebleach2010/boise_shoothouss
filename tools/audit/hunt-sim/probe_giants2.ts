// Same as probe_giants but starting on streets in the downtown core (road vertices within 450 m of 8th & Main), heading along the road.
import { mk, setKills, CONFIG, playerRadius, playerSpeed, DT, emptyInput, heightForKills, mulberry32 } from './common.ts';
const { m, w, ps } = mk(2, { seed: 3, winHeight: 1e9 });
const p = ps[0]; m.action(p.id, 'exit'); const other = ps[1]; m.action(other.id, 'exit'); other.x = 1500; other.z = 0;
const rnd = mulberry32(99); const starts: { x: number; z: number; yaw: number }[] = [];
const roads = w.map.roads.filter((r) => !['footway', 'path', 'steps', 'cycleway', 'service', 'pedestrian'].includes(r.c));
console.log('road classes:', [...new Set(w.map.roads.map((r) => r.c))].join(','), ' spawns r:', w.map.spawns.map((s) => Math.round(Math.hypot(s[0], s[1]))).join(','));
while (starts.length < 60) {
  const r = roads[Math.floor(rnd() * roads.length)]; const n = r.p.length / 2; if (n < 2) continue; const i = Math.floor(rnd() * (n - 1));
  const x = (r.p[i * 2] + r.p[i * 2 + 2]) / 2, z = (r.p[i * 2 + 1] + r.p[i * 2 + 3]) / 2; if (Math.hypot(x, z) > 450 || w.buildingAt(x, z)) continue;
  const dx = r.p[i * 2 + 2] - r.p[i * 2], dz = r.p[i * 2 + 3] - r.p[i * 2 + 1]; starts.push({ x, z, yaw: Math.atan2(-dx, -dz) });
}
console.log('k  h(m)    r(m)   rampage | starts  stuck(<10% progress)  endInsideSolid  maxJump(xStep)  maxJump(m)  ticksInsideSolid%  avgProgress%');
for (const ramp of [false, true]) for (let k = 0; k <= 11; k++) {
  if (ramp && heightForKills(k) < CONFIG.rampage.minHeight) continue;
  let stuck = 0, trapped = 0, maxJump = 0, maxJumpM = 0, inside = 0, total = 0, prog = 0;
  for (const s of starts) {
    m.destroyed.clear(); m.destroyedSet.clear();
    setKills(p, k); p.cover = null; p.rampage = false; p.alive = true; p.protectedUntil = 1e9;
    p.x = s.x; p.z = s.z; // road centre line: where a taxi would drop you
    const x0 = p.x, z0 = p.z; const step = playerSpeed(p.h) * DT; let seq = p.lastSeq; let lastIn = false; const N = 150;
    for (let t = 0; t < N; t++) {
      const inp = emptyInput(++seq); inp.yaw = s.yaw; inp.my = 1; inp.rampage = ramp; m.queueInput(p.id, inp);
      const px = p.x, pz = p.z; m.tick(); const d = Math.hypot(p.x - px, p.z - pz);
      if (t > 0) { if (d / step > maxJump) maxJump = d / step; if (d > maxJumpM) maxJumpM = d; } // ignore the initial settle
      const b = w.buildingAt(p.x, p.z, m.destroyedSet); lastIn = !!b && !w.isEnterable(b, p.h) && !(p.rampage && p.h > b.h); if (lastIn) inside++; total++;
    }
    const net = Math.hypot(p.x - x0, p.z - z0); prog += Math.min(1, net / (step * N)); if (net < step * N * 0.1) stuck++; if (lastIn) trapped++;
  }
  console.log(`${String(k).padEnd(2)} ${heightForKills(k).toFixed(2).padStart(7)} ${playerRadius(heightForKills(k)).toFixed(2).padStart(6)}  ${ramp ? 'ON ' : 'off'}    | ${starts.length}      ${String(stuck).padStart(2)}                    ${String(trapped).padStart(2)}             ${maxJump.toFixed(1).padStart(7)}       ${maxJumpM.toFixed(1).padStart(7)}      ${(100 * inside / total).toFixed(1).padStart(5)}             ${(100 * prog / starts.length).toFixed(0)}`);
}
