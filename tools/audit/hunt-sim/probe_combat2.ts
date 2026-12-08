import { arena, setKills, world, CONFIG, WEAPONS, playerRadius, DT, emptyInput, GameEvent, run } from './common.ts';
const w = world(); const ev = (events: GameEvent[], k: string) => events.filter((e) => e.k === k) as any[];
// ---- 2. both drop a grenade straight down, 1 m apart
{ const { m, ps, events } = arena(2); const [A, B] = ps; B.x = A.x + 1; A.grenades = B.grenades = 1; A.weapon = B.weapon = 'grenade';
  m.fire(A.id, [0, -1, 0]); m.fire(B.id, [0, -1, 0]); run(m, 2.5);
  console.log(`2. A and B each drop a grenade at their feet (1 m apart): kill events=${JSON.stringify(ev(events, 'kill'))} | A.kills=${A.kills} B.kills=${B.kills} A.deaths=${A.deaths} B.deaths=${B.deaths} A.h=${A.h} B.h=${B.h}`); }
// ---- 3. grenade outlives the thrower
{ const { m, ps, events } = arena(3); const [A, B, C] = ps; B.x = A.x + 1; C.x = A.x + 300; A.grenades = 1; A.weapon = 'grenade';
  m.fire(A.id, [0, -1, 0]); run(m, 0.2); A.x -= 200; m.damage(A, C, 1e6, 0, 1); const aDead = !A.alive; run(m, 2.5);
  const k = ev(events, 'kill').find((e) => e.v === B.id);
  console.log(`3. A drops a grenade next to B, A is then killed elsewhere by C (A dead=${aDead}) before the fuse ends: B's kill event=${JSON.stringify(k)} -> credited to ${k?.by} (-1 = nobody; the client kill feed prints by=-1 as "<victim> eliminated themselves"); A.kills=${A.kills}`); }
// ---- 4. rocket outlives owner's death + respawn
{ const { m, ps, events } = arena(3); const [A, B, C] = ps; setKills(A, 9); setKills(B, 9);
  // find a clear lane at shoulder height
  let lane: number[] | null = null;
  for (let z = -1500; z <= 1500 && !lane; z += 50) for (let x0 = -1400; x0 <= 200 && !lane; x0 += 100) { const x1 = x0 + 1150; if (Math.hypot(x0, z) > 1550 || Math.hypot(x1, z) > 1550) continue; if (w.raycast(x0, 48, z, 1, 0, 0, 1150).kind === 'none' && w.raycast(x0, 55, z, 1, 0, 0, 1150).kind === 'none') lane = [x0, z, x1]; }
  if (!lane) throw new Error('no lane'); A.x = lane[0]; A.z = lane[1]; B.x = lane[2]; B.z = lane[1]; C.x = 0; C.z = 0; A.protectedUntil = B.protectedUntil = 0;
  A.owned.add('rocket'); A.ammo.rocket = { mag: 1, reserve: 0 }; A.weapon = 'rocket'; B.hp = B.maxHp;
  m.fire(A.id, [1, 0, 0]); const pr = m.projectiles[0]; const sp = Math.hypot(pr.vx, pr.vy, pr.vz); const dmgScaleAtFire = pr.dmgScale;
  // slow the scenario down without touching code: B is far enough that flight time (5.3 s) exceeds respawn delay (3 s)
  run(m, 0.1); m.damage(A, C, 1e12, 0, 1); const died = !A.alive; let respawnT = -1, t = 0.1; const hp0 = B.hp;
  while (m.projectiles.length && t < 30) { m.tick(); t += DT; if (A.alive && respawnT < 0) respawnT = t; }
  const k = ev(events, 'kill').find((e) => e.v === B.id); const dm = ev(events, 'dmg').filter((e) => e.i === B.id);
  const expected = WEAPONS.rocket.damage * dmgScaleAtFire; // direct hit, same size at fire time: no underdog bonus
  console.log(`4. 78 m A fires a rocket (speed ${sp.toFixed(0)} m/s) at 78 m B 1150 m away along a clear lane. A dies at t=0.1 s (dead=${died}), respawns at t=${respawnT.toFixed(2)} s as a 6-inch player; rocket lands at t=${t.toFixed(2)} s.`);
  console.log(`   damage B took=${dm.map((e) => e.a).join(',')} (direct hit when both were 78 m would be ${expected.toFixed(0)}; B maxHp ${B.maxHp}); B hp ${hp0} -> ${B.hp.toFixed(0)}; kill event=${JSON.stringify(k)}`);
  console.log(`   A now: alive=${A.alive} deaths=${A.deaths} kills=${A.kills} h=${A.h.toFixed(4)} maxHp=${A.maxHp}  -> ${k && k.by === A.id ? 'the NEW life was credited (and grew) for a rocket fired by the previous life; damage got the underdog bonus sqrt(78/0.1524)=' + Math.sqrt(B.h / 0.1524).toFixed(1) + 'x of the new tiny body' : 'no credit'}`); }
// ---- 11. ammo box with a full pistol + non-pistol weapon selected, pickup spam, pickup while dead/in vehicle
{ const { m, ps, events } = arena(2); const [A] = ps; const pk = m.pickups.find((p) => p.kind === 'smg')!; A.x = pk.x; A.z = pk.z; events.length = 0;
  for (let i = 0; i < 5; i++) m.action(A.id, 'pickup'); const n = ev(events, 'pk').length; console.log(`11. five pickup presses on one SMG pickup in the same tick: pk events=${n}, ammo=${JSON.stringify(A.ammo.smg)} avail=${pk.avail}`);
  run(m, CONFIG.pickups.respawnSeconds + 0.1); events.length = 0; m.action(A.id, 'pickup'); console.log(`    after ${CONFIG.pickups.respawnSeconds}s it respawned and is taken again: ${JSON.stringify(A.ammo.smg)} (max reserve ${WEAPONS.smg.maxReserve})`); }
