import { arena, setKills, world, playerRadius, emptyInput, aim, run } from './common.ts';
const w = world();
// rocket detonating on a parked car: victim in the open 2.5 m from the impact point, on the shooter's side
{ let n = 0, noDmg = 0;
  for (const c of w.cars) { if (n >= 200) break; if (Math.hypot(c.x, c.z) > 900) continue; const nx = -c.uz, nz = c.ux; // side normal
    let ok = true; for (let d = 1.4; d <= 11 && ok; d += 0.6) for (const s of [-3, 0, 3]) { const q = { x: c.x + nx * d + c.ux * s, z: c.z + nz * d + c.uz * s }; if (w.buildingAt(q.x, q.z) || w.collideCircle({ ...q }, 0.4, 1.2, {})) ok = false; } if (!ok) continue;
    const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 3); setKills(B, 3); A.protectedUntil = B.protectedUntil = 0; A.owned.add('rocket'); A.ammo.rocket = { mag: 1, reserve: 0 }; A.weapon = 'rocket';
    A.x = c.x + nx * 10; A.z = c.z + nz * 10; B.x = c.x + nx * 1.6 + c.ux * 2.5; B.z = c.z + nz * 1.6 + c.uz * 2.5; const hp0 = B.hp; m.fire(A.id, [-nx, 0, -nz]); for (let i = 0; i < 40; i++) m.tick(); n++; if (B.hp === hp0) noDmg++; }
  console.log(`rocket -> parked car, victim in the open ~2.6 m from the impact (blast radius 8 m): no damage in ${noDmg}/${n}`); }
// lag compensation trusts the client's own RTT claim (Room: rewind = rtt/2 + 110 ms, rtt taken from the client's ping message, capped 1000)
{ const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 3); setKills(B, 3); A.protectedUntil = B.protectedUntil = 0; B.x = A.x + 12; B.z = A.z; let seq = 0;
  for (let i = 0; i < 30; i++) { const inp = emptyInput(++seq); inp.yaw = Math.PI; inp.my = 1; m.queueInput(B.id, inp); m.tick(); } // B runs along +z for 1 s
  const old = B.hist[B.hist.length - 10]; const d = [old.x - A.x, B.h * 0.5 - A.h * 0.62, old.z - A.z]; const gap = Math.hypot(B.x - old.x, B.z - old.z);
  const h0 = B.hp; m.fire(A.id, d, 0); const missNoRewind = B.hp === h0; A.nextFireAt = 0; m.fire(A.id, d, (1000 / 2 + 110) / 1000); const hitWithClaim = B.hp < h0;
  console.log(`lag comp: aiming where a 1.22 m runner was 0.3 s ago (${gap.toFixed(2)} m behind, hitbox radius ${playerRadius(B.h).toFixed(2)} m): honest rewind 0 -> ${missNoRewind ? 'miss' : 'hit'}; client that reports rtt=1000 ms -> ${hitWithClaim ? 'HIT' : 'miss'}`); }
