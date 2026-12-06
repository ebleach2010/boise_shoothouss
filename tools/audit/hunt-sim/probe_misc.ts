import { arena, mk, setKills, world, openSpot, stepPlayer, MoveState, CONFIG, WEAPONS, WeaponId, playerRadius, playerSpeed, DT, emptyInput, heightForKills, GameEvent, run } from './common.ts';
const w = world(); const none = new Set<number>(); const tmp = { e: 0, x: 0, z: 0, s: 0 };
const solidFor = (x: number, z: number, h: number, destroyed = none) => { const b = w.buildingAt(x, z, destroyed); return b && !w.isEnterable(b, h) ? b : null; };

// ---- 1. enter a taxi through a wall / exit a taxi into a building
{ let shown = 0, nEnter = 0, nExitIn = 0, tried = 0;
  for (const b of w.buildings) { if (!b.doorEdges || Math.hypot(b.cx, b.cz) > 800) continue;
    for (let e = 0; e < b.n; e++) { if (b.doorEdges.includes(e)) continue; const ed = w.edge(b, e); if (ed.len < 7) continue; const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2;
      // taxi parked outside, parallel to the wall, 1.0 m from it; must be a legal pose
      const tx = mx + ed.nx * 1.0, tz = mz + ed.nz * 1.0; let ok = true; for (const o of [-1.45, 0, 1.45]) { const q = { x: tx + ed.tx * o, z: tz + ed.tz * o }; if (w.collideCircle(q, 0.95, 1.5, { vehicle: true })) ok = false; } if (!ok) continue;
      const { m, ps } = arena(2); const [A] = ps; setKills(A, 3); const r = playerRadius(A.h); const inn = { x: mx - ed.nx * (r + 0.11), z: mz - ed.nz * (r + 0.11) }; if (!w.pointInBuilding(b, inn.x, inn.z) || w.collideCircle({ ...inn }, r, A.h, {})) continue; tried++;
      const veh = m.vehicles[0]; veh.x = tx; veh.z = tz; veh.speed = 0;
      // yaw so that the DRIVER'S side (exit side = -right) faces the wall: right = (cos yaw, -sin yaw) must equal the outward normal
      veh.yaw = Math.atan2(-ed.nz, ed.nx); A.x = inn.x; A.z = inn.z; const los = w.lineOfSight(A.x, A.h * 0.62, A.z, veh.x, 0.8, veh.z);
      m.action(A.id, 'enter'); const entered = A.vehicle === 0; if (entered && !los) nEnter++;
      // now a player who was legitimately outside exits on the wall side
      if (!entered) { A.vehicle = 0; veh.driver = A.id; } m.action(A.id, 'exit'); const insideAfter = w.pointInBuilding(b, A.x, A.z); if (insideAfter) nExitIn++;
      if (shown++ < 2) console.log(`   e.g. building ${b.id} edge ${e}: player inside against the wall, taxi parked outside 1.0 m from the wall (${Math.hypot(inn.x - tx, inn.z - tz).toFixed(2)} m away, line of sight=${los}) -> enter accepted=${entered}; exit on the wall side puts the player ${insideAfter ? 'INSIDE the building' : 'outside'}`);
      if (tried >= 200) break; } if (tried >= 200) break; }
  console.log(`1. taxi parked against an exterior wall of an enterable building (${tried} walls): entered THROUGH the wall with no line of sight in ${nEnter}; exiting on the wall side teleported the player through the wall into the interior in ${nExitIn}`); }

// ---- 2. growing while indoors: a 1.22 m player inside an interior becomes 2.44 m (interiors allow h < 2.3)
{ let n = 0, ejectedFar = 0, stuck = 0, maxJump = 0, intoSolid = 0; const ex: string[] = [];
  for (const b of w.buildings) { if (!b.doorEdges) continue; const it = w.getInterior(b); if (!it.spots.length) continue; const [sx, sz] = it.spots[0];
    const p: MoveState = { x: sx, z: sz, yaw: 0, h: heightForKills(3), cover: null, rampage: false, peek: 0, moving: 0 }; stepPlayer(p, emptyInput(1), DT, w, none); if (!w.pointInBuilding(b, p.x, p.z)) continue; n++;
    p.h = heightForKills(4); const x0 = p.x, z0 = p.z; stepPlayer(p, emptyInput(2), DT, w, none); const jump = Math.hypot(p.x - x0, p.z - z0); if (jump > maxJump) maxJump = jump; if (jump > 3) ejectedFar++;
    // then try to walk away in 8 directions for 3 s
    let free = false; const base = { ...p };
    for (let d = 0; d < 8 && !free; d++) { Object.assign(p, base); let moved = 0; for (let t = 0; t < 90; t++) { const i2 = emptyInput(3 + t); i2.yaw = d * 0.785; i2.my = 1; const px = p.x, pz = p.z; stepPlayer(p, i2, DT, w, none); } if (!solidFor(p.x, p.z, p.h) && Math.hypot(p.x - base.x, p.z - base.z) > 3) free = true; void moved; }
    if (solidFor(base.x, base.z, p.h)) intoSolid++;
    if (!free) { stuck++; if (ex.length < 3) ex.push(`building ${b.id} (${b.cat}, h=${b.h}) spot (${sx.toFixed(2)},${sz.toFixed(2)}): after growth pushed ${jump.toFixed(1)} m to (${base.x.toFixed(2)},${base.z.toFixed(2)}), inside solid=${solidFor(base.x, base.z, p.h)?.id ?? 'no'}; cannot get 3 m away in any of 8 directions`); } }
  console.log(`2. kill-growth 1.22 m -> 2.44 m while standing at an interior loot spot (${n} enterable buildings): instantly displaced >3 m in ${ejectedFar} (max ${maxJump.toFixed(1)} m); centre still inside a solid footprint after the push in ${intoSolid}; permanently stuck (cannot walk 3 m away in any direction within 3 s) in ${stuck}`);
  for (const s of ex) console.log('     ', s); }

// ---- 3. doors: can a player actually walk in through door 0 of every enterable building?
for (const k of [0, 3]) { let n = 0, okc = 0; const bad: number[] = []; const h = heightForKills(k), r = playerRadius(h);
  for (const b of w.buildings) { if (!b.doorEdges) continue; const it = w.getInterior(b); n++; let entered = false;
    for (const d of it.doors) { const p: MoveState = { x: d.x + d.nx * (r + 0.6), z: d.z + d.nz * (r + 0.6), yaw: Math.atan2(d.nx, d.nz), h, cover: null, rampage: false, peek: 0, moving: 0 };
      const ticks = Math.ceil((2 * r + 2.2) / (playerSpeed(h) * DT)) + 30; for (let t = 0; t < ticks; t++) { const i2 = emptyInput(t + 1); i2.yaw = p.yaw; i2.my = 1; stepPlayer(p, i2, DT, w, none); }
      if (w.pointInBuilding(b, p.x, p.z) && w.closestOnOutline(b, p.x, p.z, tmp) > r + 0.3) { entered = true; break; } }
    if (entered) okc++; else bad.push(b.id); }
  console.log(`3. walking straight in through a door at h=${h.toFixed(2)} m: ${okc}/${n} enterable buildings can be entered through at least one of their doors; blocked: ${bad.length} (e.g. ${bad.slice(0, 8).join(',')})`); }

// ---- 4. respawn sanity: 400 respawns, where do people land?
{ const { m, ps, events } = arena(4); let inSolid = 0, inInterior = 0, nearEnemy = 0, n = 0, minEnemy = 1e9; const used = new Map<string, number>();
  for (let i = 0; i < 400; i++) { const v = ps[i % 4], k = ps[(i + 1) % 4]; if (!v.alive) { run(m, 0.1); continue; } v.protectedUntil = 0; m.damage(v, k, 1e9, 0, 1); run(m, 3.1); if (!v.alive) continue; n++;
    const b = w.buildingAt(v.x, v.z, m.destroyedSet); if (b && !w.isEnterable(b, v.h)) inSolid++; else if (b) inInterior++;
    let d = 1e9; for (const q of ps) if (q !== v && q.alive) d = Math.min(d, Math.hypot(q.x - v.x, q.z - v.z)); if (d < 15) nearEnemy++; if (d < minEnemy) minEnemy = d; used.set(`${v.x.toFixed(0)},${v.z.toFixed(0)}`, 1); for (const q of ps) if (q.alive && q.kills > 6) setKills(q, 2); }
  console.log(`4. ${n} respawns: inside a solid footprint=${inSolid}, inside an interior=${inInterior}, within 15 m of a living opponent=${nearEnemy} (closest ${minEnemy.toFixed(1)} m), distinct spawn locations used=${used.size} of ${w.map.spawns.length}`); }

// ---- 5. fire-rate gate vs. tick-quantised server clock: emulate Room timing (fire handled between ticks, time only advances per tick)
for (const wid of ['smg', 'rifle', 'pistol'] as WeaponId[]) for (const fps of [60, 144]) {
  const { m, ps, events } = arena(2); const [A, B] = ps; B.x = 1400; B.z = 0; A.owned.add(wid); A.ammo[wid] = { mag: 9999, reserve: 0 }; A.weapon = wid; const def = WEAPONS[wid];
  let sent = 0, lastFire = -1e9; const frame = 1000 / fps, tick = 1000 / 30; let nextTick = tick; const T = 10000;
  for (let now = 0; now < T; now += frame) { while (nextTick <= now + 20) { A.ammo[wid].mag = 9999; A.reloadUntil = 0; m.tick(); nextTick += tick; } // +20 ms network latency
    if (now - lastFire >= def.fireInterval * 1000) { lastFire = now; sent++; m.fire(A.id, [1, 0, 0]); } }
  const acc = events.filter((e) => e.k === 'shot').length;
  console.log(`5. ${wid.padEnd(6)} held for 10 s by a ${String(fps).padStart(3)} fps client (client gate ${def.fireInterval * 1000} ms): fire messages sent ${sent}, accepted by server ${acc} (${(100 * acc / sent).toFixed(0)}%), effective ${(acc / 10).toFixed(1)} shots/s vs configured ${(1 / def.fireInterval).toFixed(1)}/s`); }
