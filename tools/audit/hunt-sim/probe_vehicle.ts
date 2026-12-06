import { mk, arena, setKills, world, openSpot, stepVehicle, VehState, CONFIG, playerRadius, DT, emptyInput, mulberry32, fwdX, fwdZ, GameEvent } from './common.ts';
const w = world(); const C = CONFIG.vehicle; const none = new Set<number>();
const inp = (seq: number, o: Partial<ReturnType<typeof emptyInput>>) => ({ ...emptyInput(seq), ...o });

// ---- A. top speed / acceleration
{ const v: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true }; let t = 0, dist = 0; const fake = { collideCircle: () => false } as any;
  while (v.speed < C.maxSpeed - 0.01 && t < 120) { stepVehicle(v, inp(0, { throttle: 1 }), DT, fake, none); t += DT; dist += v.speed * DT; }
  console.log(`A. flat-out: reaches ${(v.speed * 2.23694).toFixed(1)} mph after ${t.toFixed(1)} s and ${dist.toFixed(0)} m (map diameter ${(w.radius * 2).toFixed(0)} m)`); }

// ---- B. tunnelling: hit walls at 120 mph from 6 m, many walls and angles
{ const rnd = mulberry32(5); let n = 0, insideTicks = 0, casesInside = 0, crossed = 0, maxPen = 0; const ex: string[] = []; const tmp = { e: 0, x: 0, z: 0, s: 0 };
  while (n < 4000) {
    const b = w.buildings[Math.floor(rnd() * w.buildings.length)]; const e = Math.floor(rnd() * b.n); const ed = w.edge(b, e); if (ed.len < 1) continue;
    const s = rnd() * ed.len; const hx = ed.ax + ed.tx * s, hz = ed.az + ed.tz * s; const ang = (rnd() - 0.5) * 2.8; // approach direction relative to the inward normal
    const dx = -ed.nx * Math.cos(ang) + ed.tx * Math.sin(ang), dz = -ed.nz * Math.cos(ang) + ed.tz * Math.sin(ang);
    const run = 6 + rnd() * 3; const sx = hx - dx * run, sz = hz - dz * run; const yaw = Math.atan2(-dx, -dz);
    // the start pose must be legal (no bumper circle touching anything)
    let ok = true; for (const o of [-1.45, 0, 1.45]) { const q = { x: sx + dx * o, z: sz + dz * o }; if (w.buildingAt(q.x, q.z) || w.collideCircle({ ...q }, 0.95, C.height, { vehicle: true })) ok = false; } if (!ok) continue;
    n++; const v: VehState = { x: sx, z: sz, yaw, speed: C.maxSpeed, engine: true }; let wasInside = false;
    for (let t = 0; t < 45; t++) { stepVehicle(v, inp(t, { throttle: 1 }), DT, w, none);
      for (const o of [-1.45, 0, 1.45]) { const qx = v.x + fwdX(v.yaw) * o, qz = v.z + fwdZ(v.yaw) * o; const bb = w.buildingAt(qx, qz); if (bb) { const pen = w.closestOnOutline(bb, qx, qz, tmp); if (pen > 0.05) { insideTicks++; wasInside = true; if (pen > maxPen) maxPen = pen; } } } }
    if (wasInside) casesInside++;
    // did the car end up on the far side of the building it was aimed at? (start -> end segment passes through a footprint)
    const L = Math.hypot(v.x - sx, v.z - sz); if (L > 1) { const h = w.raycast(sx, 0.5, sz, (v.x - sx) / L, 0, (v.z - sz) / L, L); if (h.kind === 'building' && h.t < L - 1.5 && !w.buildingAt(v.x, v.z)) { // something solid lies between where it started and where it is
        const steps = Math.ceil(L / 0.25); let through = 0; for (let i = 1; i < steps; i++) if (w.buildingAt(sx + (v.x - sx) * i / steps, sz + (v.z - sz) * i / steps)) through++;
        if (through * 0.25 > 0.5) { crossed++; if (ex.length < 5) ex.push(`bld ${h.id} (h=${w.buildings[h.id].h}) start=(${sx.toFixed(2)},${sz.toFixed(2)}) yaw=${yaw.toFixed(3)} end=(${v.x.toFixed(2)},${v.z.toFixed(2)}) footprint crossed=${(through * 0.25).toFixed(1)} m`); } } }
  }
  console.log(`B. 120 mph into walls: ${n} runs. runs with a bumper circle centre >5 cm inside a footprint at end of some tick: ${casesInside} (max penetration ${maxPen.toFixed(2)} m); runs where the taxi passed THROUGH >0.5 m of building footprint: ${crossed}`);
  for (const s of ex) console.log('     ', s); }

// ---- C. connected driver stops sending inputs: car frozen with stale speed still "runs people over"
{ const { m, ps, events } = mk(2, { seed: 4 }); const [A, B] = ps; const spot = openSpot(w); const veh = m.vehicles[A.vehicle];
  veh.x = spot.x; veh.z = spot.z; veh.yaw = 0; A.x = veh.x; A.z = veh.z; m.action(B.id, 'exit'); B.x = 1000; B.z = 1000; B.protectedUntil = 0;
  let seq = 0; for (let i = 0; i < 45; i++) { m.queueInput(A.id, inp(++seq, { throttle: 1, yaw: 0 })); m.tick(); }
  const sp = veh.speed; const x1 = veh.x, z1 = veh.z;
  for (let i = 0; i < 90; i++) m.tick(); // 3 s with NO input from a still-connected client (tab in background, stalled socket, or a modified client)
  console.log(`C. driver goes silent at ${sp.toFixed(1)} m/s: after 3 s car moved ${Math.hypot(veh.x - x1, veh.z - z1).toFixed(2)} m, stored speed still ${veh.speed.toFixed(1)} m/s (snapshot sp=${m.snapshot().v[veh.id].sp})`);
  B.x = veh.x + 1.2; B.z = veh.z; const hp0 = B.hp; events.length = 0; m.tick(); m.tick();
  console.log(`   pedestrian steps next to the motionless car: hp ${hp0} -> ${B.hp.toFixed(0)} alive=${B.alive} events=${JSON.stringify(events.filter((e) => e.k === 'dmg' || e.k === 'kill'))}`); }

// ---- D. taxi vs taxi and taxi vs pedestrian body: any collision at all?
{ const { m, ps } = mk(2, { seed: 4 }); const [A, B] = ps; const spot = openSpot(w); const va = m.vehicles[A.vehicle], vb = m.vehicles[B.vehicle];
  va.x = spot.x; va.z = spot.z + 10; va.yaw = 0; vb.x = spot.x; vb.z = spot.z; vb.yaw = Math.PI / 2; A.protectedUntil = B.protectedUntil = 0;
  let seq = 0, minD = 1e9; for (let i = 0; i < 60; i++) { m.queueInput(A.id, inp(++seq, { throttle: 0.5, yaw: 0 })); m.queueInput(B.id, inp(seq, { yaw: 0 })); m.tick(); minD = Math.min(minD, Math.hypot(va.x - vb.x, va.z - vb.z)); }
  console.log(`D. taxi driven straight at a parked, occupied taxi 10 m ahead: closest centre distance ${minD.toFixed(2)} m (taxi is ${C.length} x ${C.width} m), final gap ${(vb.z - va.z).toFixed(1)} m past it, speed ${va.speed.toFixed(1)} m/s, hp A ${A.hp} B ${B.hp} -> ${minD < 0.5 ? 'PASSED THROUGH (no vehicle-vehicle collision)' : 'blocked'}`); }
{ const { m, ps } = arena(2); const [A, B] = ps; setKills(A, 3); const veh = m.vehicles[0]; const spot = openSpot(w); veh.x = spot.x; veh.z = spot.z; veh.yaw = 0; veh.speed = 0;
  B.x = 1000; B.z = 1000; A.x = spot.x + 5; A.z = spot.z; let seq = 0, minD = 1e9;
  for (let i = 0; i < 120; i++) { m.queueInput(A.id, inp(++seq, { yaw: Math.PI / 2, my: 1 })); m.tick(); minD = Math.min(minD, Math.hypot(A.x - veh.x, A.z - veh.z)); }
  console.log(`   1.22 m pedestrian walks at an empty parked taxi: closest centre distance ${minD.toFixed(2)} m, ended ${(spot.x - A.x).toFixed(1)} m on the other side -> ${minD < 0.3 ? 'WALKED THROUGH the taxi body' : 'blocked'}; yet a bullet fired at it: ${(() => { A.x = spot.x + 5; A.z = spot.z; const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); A.nextFireAt = 0; m.fire(A.id, [-1, 0, 0]); const s = ev.find((e) => e.k === 'shot') as any; return 'stops after ' + Math.hypot(s.e[0] - s.o[0], s.e[2] - s.o[2]).toFixed(2) + ' m (taxi box is solid for hitscan)'; })()}`); }

// ---- E. ram damage numbers
{ for (const mph of [5, 10, 20, 40, 120]) { const { m, ps } = arena(2); const [A, B] = ps; const veh = m.vehicles[0]; const spot = openSpot(w); veh.x = spot.x; veh.z = spot.z; veh.yaw = 0; veh.driver = A.id; A.vehicle = 0; A.x = veh.x; A.z = veh.z; veh.speed = mph / 2.23694;
    B.x = spot.x; B.z = spot.z - 2.5; const hp0 = B.hp; m.queueInput(A.id, inp(1, { throttle: 1, yaw: 0 })); m.tick();
    console.log(`E. taxi at ${mph} mph hits a fresh 6-inch player (100 hp): hp ${hp0} -> ${B.hp.toFixed(0)} ${B.alive ? '' : 'DEAD (instant kill)'}`); } }
