// Walk players of every size along real streets (start = each of the 16 spawn points, heading along the road) and measure collision sanity.
import { mk, setKills, CONFIG, playerRadius, playerSpeed, DT, emptyInput, heightForKills } from './common.ts';
const { m, w, ps } = mk(2, { seed: 3, winHeight: 1e9 });
const p = ps[0]; m.action(p.id, 'exit'); const other = ps[1]; m.action(other.id, 'exit'); other.x = 1500; other.z = 0; // keep the other player far away
console.log('k  h(m)    r(m)   rampage | starts  stuck  trappedInSolid  maxJump(xStep)  maxJump(m)  ticksInsideSolid%  avgProgress%');
for (const ramp of [false, true]) for (let k = 0; k <= 11; k++) {
  if (ramp && heightForKills(k) < CONFIG.rampage.minHeight) continue;
  let stuck = 0, trapped = 0, maxJump = 0, maxJumpM = 0, inside = 0, total = 0, prog = 0, starts = 0;
  for (const s of w.map.spawns) for (const dir of [0, Math.PI]) {
    m.destroyed.clear(); m.destroyedSet.clear();
    setKills(p, k); p.cover = null; p.rampage = false; p.alive = true; p.protectedUntil = 1e9;
    const pos = { x: s[0], z: s[1] }; w.collideCircle(pos, playerRadius(p.h), p.h, {}); p.x = pos.x; p.z = pos.z; starts++;
    const yaw = Math.atan2(-Math.cos(s[2]), -Math.sin(s[2])) + dir; // same heading the taxis are given at match start
    const x0 = p.x, z0 = p.z; const step = playerSpeed(p.h) * DT; let seq = p.lastSeq; let lastIn = false;
    const N = 150;
    for (let t = 0; t < N; t++) {
      const inp = emptyInput(++seq); inp.yaw = yaw; inp.my = 1; inp.rampage = ramp; m.queueInput(p.id, inp);
      const px = p.x, pz = p.z; m.tick(); const d = Math.hypot(p.x - px, p.z - pz);
      if (d / step > maxJump) maxJump = d / step; if (d > maxJumpM) maxJumpM = d;
      const b = w.buildingAt(p.x, p.z, m.destroyedSet); lastIn = !!b && !w.isEnterable(b, p.h) && !(p.rampage && p.h > b.h); if (lastIn) inside++; total++;
    }
    const net = Math.hypot(p.x - x0, p.z - z0); prog += Math.min(1, net / (step * N)); if (net < step * N * 0.1) stuck++; if (lastIn) trapped++;
  }
  console.log(`${String(k).padEnd(2)} ${heightForKills(k).toFixed(2).padStart(7)} ${playerRadius(heightForKills(k)).toFixed(2).padStart(6)}  ${ramp ? 'ON ' : 'off'}    | ${starts}      ${String(stuck).padStart(2)}     ${String(trapped).padStart(2)}             ${maxJump.toFixed(1).padStart(7)}       ${maxJumpM.toFixed(1).padStart(7)}      ${(100 * inside / total).toFixed(1).padStart(5)}             ${(100 * prog / starts).toFixed(0)}`);
}
