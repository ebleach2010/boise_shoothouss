import { arena, mk, setKills, world, openSpot, CONFIG, WEAPONS, playerRadius, DT, emptyInput, heightForKills, GameEvent, aim, run } from './common.ts';
const w = world();
const ev = (events: GameEvent[], k: string) => events.filter((e) => e.k === k);
// ---- 1. simultaneous kills (both fire in the same tick, each shot lethal)
{ const { m, ps, events } = arena(2); const [A, B] = ps; B.x = A.x + 3; A.hp = 10; B.hp = 10;
  m.fire(A.id, aim(A, B)); m.fire(B.id, aim(B, A)); m.tick();
  console.log(`1. two lethal pistol shots in the same tick: A alive=${A.alive} kills=${A.kills}; B alive=${B.alive} kills=${B.kills}; kill events=${JSON.stringify(ev(events, 'kill'))} (first message processed wins; hitscan is instant so a true trade is impossible)`); }
// ---- 2. mutual grenades: both die in the same explosion tick
{ const { m, ps, events } = arena(2); const [A, B] = ps; B.x = A.x + 1; A.grenades = B.grenades = 1; A.weapon = B.weapon = 'grenade';
  m.fire(A.id, [0, 0, 1]); m.fire(B.id, [0, 0, 1]); run(m, 3);
  console.log(`2. A and B each drop a grenade at their feet: ${JSON.stringify(ev(events, 'kill'))} A.kills=${A.kills} B.kills=${B.kills} A.deaths=${A.deaths} B.deaths=${B.deaths}`); }
// ---- 3. kill credit when the killer is already dead (grenade outlives the thrower)
{ const { m, ps, events } = arena(3); const [A, B, C] = ps; B.x = A.x + 4; C.x = A.x + 300; C.z = A.z; A.grenades = 1; A.weapon = 'grenade';
  m.fire(A.id, [1, 0.05, 0]); run(m, 0.2); m.damage(A, C, 1e6, 0, 1); const aDead = !A.alive; run(m, 2.5);
  console.log(`3. A throws a grenade at B, A is killed by C before it explodes (A dead=${aDead}): kill events=${JSON.stringify(ev(events, 'kill'))} -> B's death credited to ${(ev(events, 'kill') as any[]).find((e) => e.v === B.id)?.by} (-1 = nobody; A.kills=${A.kills})`); }
// ---- 4. rocket outlives its owner's death AND respawn: who gets credit, and how is damage scaled?
{ const { m, ps, events } = arena(3); const [A, B, C] = ps; setKills(A, 9); setKills(B, 9); A.protectedUntil = B.protectedUntil = 0;
  const far = 1100; A.x = -550; A.z = 0; B.x = A.x + far; B.z = A.z; C.x = 0; C.z = 1500;
  // clear line? fire high over the rooftops at B's upper body
  A.owned.add('rocket'); A.ammo.rocket = { mag: 1, reserve: 0 }; A.weapon = 'rocket';
  const d = [B.x - A.x, B.h * 0.8 - A.h * 0.62, B.z - A.z]; m.fire(A.id, d); const pr = m.projectiles[0];
  const flight = far / Math.hypot(pr.vx, pr.vy, pr.vz);
  run(m, 0.1); m.damage(A, C, 1e12, 0, 1); const died = !A.alive; let respawned = false, t = 0; const hp0 = B.hp;
  while (m.projectiles.length && t < 30) { m.tick(); t += DT; if (A.alive && !respawned) { respawned = true; } }
  const k = (ev(events, 'kill') as any[]).find((e) => e.v === B.id); const dm = (ev(events, 'dmg') as any[]).filter((e) => e.i === B.id);
  console.log(`4. 78 m A fires a rocket at 78 m B ${far} m away (flight ${flight.toFixed(1)} s, rocket life ${(WEAPONS.rocket.range * (A.h > 1 ? 1 : 1)).toFixed(0)}..). A is killed 0.1 s later (dead=${died}) and respawns at 6 inches (respawned before impact=${respawned}).`);
  console.log(`   B hp ${hp0} -> ${B.hp.toFixed(0)}; dmg events on B=${JSON.stringify(dm)}; kill=${JSON.stringify(k)}; A after: alive=${A.alive} h=${A.h.toFixed(3)} kills=${A.kills} (fresh life credited with a kill made by the previous life: ${!!k && k.by === A.id})`); }
// ---- 5. blade through walls / floors? victim inside an enterable building, attacker outside against the wall
{ let done = false; for (const b of w.buildings) { if (done) break; if (!b.doorEdges) continue; const it = w.getInterior(b);
    for (let e = 0; e < b.n && !done; e++) { if (b.doorEdges.includes(e)) continue; const ed = w.edge(b, e); if (ed.len < 4) continue; const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2;
      const { m, ps, events } = arena(2); const [A, B] = ps; setKills(A, 3); setKills(B, 3); A.protectedUntil = B.protectedUntil = 0; const r = playerRadius(A.h);
      const out = { x: mx + ed.nx * (r + 0.12), z: mz + ed.nz * (r + 0.12) }, inn = { x: mx - ed.nx * (r + 0.12), z: mz - ed.nz * (r + 0.12) };
      if (w.buildingAt(out.x, out.z) || !w.pointInBuilding(b, inn.x, inn.z)) continue; const q1 = { ...out }, q2 = { ...inn }; if (w.collideCircle(q1, r, A.h, {}) || w.collideCircle(q2, r, B.h, {})) continue;
      A.x = out.x; A.z = out.z; B.x = inn.x; B.z = inn.z; A.weapon = 'blade'; const hp0 = B.hp; m.fire(A.id, [-ed.nx, 0, -ed.nz]); m.tick();
      const los = w.lineOfSight(A.x, A.h * 0.62, A.z, B.x, B.h * 0.5, B.z);
      console.log(`5. blade through an exterior wall (building ${b.id}, attacker outside, victim inside, ${Math.hypot(A.x - B.x, A.z - B.z).toFixed(2)} m apart, LOS=${los}): victim hp ${hp0} -> ${B.hp} ${B.hp < hp0 ? '<-- hit through wall' : '(blocked, ok)'}; pistol: ${(() => { A.weapon = 'pistol'; A.nextFireAt = 0; const h1 = B.hp; m.fire(A.id, [-ed.nx, 0, -ed.nz]); return B.hp < h1 ? 'HIT through wall' : 'blocked, ok'; })()}`); done = true; void it; } } }
// ---- 6. stomp keeps firing from a giant that has stopped sending input (stale p.moving)
{ const { m, ps, events } = arena(2); const [A, B] = ps; setKills(A, 6); A.protectedUntil = 0; B.x = 1400; B.z = 0;
  let seq = 0; for (let i = 0; i < 10; i++) { const inp = emptyInput(++seq); inp.my = 1; m.queueInput(A.id, inp); m.tick(); }
  for (let i = 0; i < 60; i++) m.tick(); // connected, but 2 s of silence
  B.x = A.x + 0.5; B.z = A.z; B.protectedUntil = 0; const hp0 = B.hp; events.length = 0; m.tick();
  console.log(`6. 9.75 m giant walked, then sent nothing for 2 s (p.moving stuck at ${A.moving.toFixed(2)}): tiny player placed at its feet: hp ${hp0} -> ${B.hp.toFixed(0)} alive=${B.alive} ${JSON.stringify(ev(events, 'kill'))}`); }
// ---- 7. dead players: actions / fire / pickup / heal / enter rejected?
{ const { m, ps, events } = arena(2); const [A, B] = ps; B.x = A.x + 2; m.damage(A, B, 1e6, 0, 1); events.length = 0; const before = JSON.stringify({ x: A.x, z: A.z, w: A.weapon, hp: A.hp, v: A.vehicle, f: A.flash });
  for (const a of ['reload', 'flash', 'weapon', 'heal', 'pickup', 'enter', 'exit', 'engine', 'lights']) m.action(A.id, a, 1); m.fire(A.id, [1, 0, 0]); const inp = emptyInput(999); inp.my = 1; m.queueInput(A.id, inp); m.tick();
  console.log(`7. dead player sends every action + fire + move: state changed=${before !== JSON.stringify({ x: A.x, z: A.z, w: A.weapon, hp: A.hp, v: A.vehicle, f: A.flash })} events=${events.length}`);
  // input queued while dead must not be replayed after respawn
  for (let i = 0; i < 20; i++) { const q = emptyInput(1000 + i); q.my = 1; q.yaw = 1; m.queueInput(A.id, q); } run(m, 3.1); const sx = A.x, sz = A.z; m.tick(); m.tick();
  console.log(`   after respawn alive=${A.alive} moved without new input=${Math.hypot(A.x - sx, A.z - sz).toFixed(3)} m hp=${A.hp}/${A.maxHp} h=${A.h}`); }
// ---- 8. spawn protection: does a protected player deal damage? can they be rammed/stomped/destroy-crushed?
{ const { m, ps } = arena(2); const [A, B] = ps; B.x = A.x + 2; m.damage(A, B, 1e6, 0, 1); run(m, 3.05); B.x = A.x + 1.5; B.z = A.z; B.protectedUntil = 0;
  const prot = m.time < A.protectedUntil; const h0 = A.hp; m.fire(B.id, aim(B, A)); const blocked = A.hp === h0;
  A.weapon = 'blade'; const b0 = B.hp; m.fire(A.id, aim(A, B)); const stillProt = m.time < A.protectedUntil;
  console.log(`8. respawned player protected=${prot}; incoming shot blocked=${blocked}; its own attack lands (hp ${b0}->${B.hp}) and ends protection=${!stillProt}`); }
// ---- 9. heal / hp bounds, healing at full, heal overflow
{ const { m, ps } = arena(2); const [A] = ps; A.healthPacks = 2; A.hp = 95; m.action(A.id, 'heal'); const h1 = A.hp; m.action(A.id, 'heal'); console.log(`9. heal at 95/100 -> ${h1} packs left ${A.healthPacks} (second heal at full is refused: ${A.healthPacks === 1})`); }
// ---- 10. growth keeps hp percentage; win condition
{ const { m, ps, events } = arena(2, { winHeight: 0.6 }); const [A, B] = ps; B.x = A.x + 2; A.hp = 50; m.damage(B, A, 1e6, 0, 1); const s1 = `${A.hp}/${A.maxHp}`; run(m, 3.1); B.protectedUntil = 0; m.damage(B, A, 1e6, 0, 1);
  console.log(`10. growth: 50/100 -> ${s1} after 1 kill; win at h>=0.6: over=${m.over} winner=${m.winner} h=${A.h}; ticks after win advance time: ${(() => { const t = m.time; m.tick(); return m.time !== t; })()}; win events=${ev(events, 'win').length}`); }
