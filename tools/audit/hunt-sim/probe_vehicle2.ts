import { mk, world, openSpot, stepVehicle, VehState, CONFIG, DT, emptyInput, mulberry32, fwdX, fwdZ, GameEvent } from './common.ts';
const w = world(); const C = CONFIG.vehicle; const none = new Set<number>();
const inp = (seq: number, o: Partial<ReturnType<typeof emptyInput>>) => ({ ...emptyInput(seq), ...o });
// ---- B'. strict tunnelling test: does the taxi CENTRE path cross a building footprint within a single tick?
for (const speedMph of [120, 60, 30]) { const rnd = mulberry32(5); let n = 0, tunnels = 0, maxDepth = 0; const ex: string[] = []; const tmp = { e: 0, x: 0, z: 0, s: 0 }; const thick: number[] = [];
  while (n < 6000) {
    const b = w.buildings[Math.floor(rnd() * w.buildings.length)]; const e = Math.floor(rnd() * b.n); const ed = w.edge(b, e); if (ed.len < 1) continue;
    const s = rnd() * ed.len; const hx = ed.ax + ed.tx * s, hz = ed.az + ed.tz * s; const ang = (rnd() - 0.5) * 2.8;
    const dx = -ed.nx * Math.cos(ang) + ed.tx * Math.sin(ang), dz = -ed.nz * Math.cos(ang) + ed.tz * Math.sin(ang);
    const run = 6 + rnd() * 3; const sx = hx - dx * run, sz = hz - dz * run; const yaw = Math.atan2(-dx, -dz);
    let ok = true; for (const o of [-1.45, 0, 1.45]) { const q = { x: sx + dx * o, z: sz + dz * o }; if (w.buildingAt(q.x, q.z) || w.collideCircle({ ...q }, 0.95, C.height, { vehicle: true })) ok = false; } if (!ok) continue;
    n++; const v: VehState = { x: sx, z: sz, yaw, speed: speedMph / 2.23694, engine: true }; let found = false;
    for (let t = 0; t < 45 && !found; t++) { const px = v.x, pz = v.z; stepVehicle(v, inp(t, { throttle: 1 }), DT, w, none);
      const L = Math.hypot(v.x - px, v.z - pz); const steps = Math.max(1, Math.ceil(L / 0.05));
      for (let i = 0; i <= steps; i++) { const qx = px + (v.x - px) * i / steps, qz = pz + (v.z - pz) * i / steps; const bb = w.buildingAt(qx, qz); if (bb) { const d = w.closestOnOutline(bb, qx, qz, tmp); if (d > 0.15) { found = true; if (d > maxDepth) maxDepth = d;
            // thickness of that building along the travel direction
            let th = 0; for (let k = -200; k < 200; k++) if (w.pointInBuilding(bb, qx + fwdX(v.yaw) * k * 0.05, qz + fwdZ(v.yaw) * k * 0.05)) th += 0.05; thick.push(th);
            if (ex.length < 4) ex.push(`bld ${bb.id} (h=${bb.h}, ~${th.toFixed(1)} m thick along travel) start=(${sx.toFixed(2)},${sz.toFixed(2)}) yaw=${yaw.toFixed(4)} tick ${t}: (${px.toFixed(2)},${pz.toFixed(2)}) -> (${v.x.toFixed(2)},${v.z.toFixed(2)}), centre ${d.toFixed(2)} m inside the footprint mid-tick; in building at end of tick=${!!w.buildingAt(v.x, v.z)}`); break; } } }
    }
    if (found) tunnels++;
  }
  thick.sort((a, b) => a - b);
  console.log(`B'. ${speedMph} mph into walls from 6-9 m, ${n} runs: taxi CENTRE passed >15 cm inside a building footprint within one tick in ${tunnels} runs (max depth ${maxDepth.toFixed(2)} m; footprint thickness along travel: median ${(thick[thick.length >> 1] ?? 0).toFixed(1)} m, max ${(thick[thick.length - 1] ?? 0).toFixed(1)} m)`);
  for (const s of ex) console.log('     ', s); }

// ---- C'. silent driver: stale speed keeps doing ram damage from a motionless car
{ const { m, ps, events } = mk(2, { seed: 4 }); const [A, B] = ps; const spot = openSpot(w); const veh = m.vehicles[A.vehicle];
  veh.x = spot.x; veh.z = spot.z; veh.yaw = 0; A.x = veh.x; A.z = veh.z; m.action(B.id, 'exit'); B.x = 1000; B.z = 1000;
  let seq = 0; for (let i = 0; i < 45; i++) { m.queueInput(A.id, inp(++seq, { throttle: 1, yaw: 0 })); m.tick(); }
  const sp = veh.speed; const x1 = veh.x, z1 = veh.z; for (let i = 0; i < 150; i++) m.tick();
  console.log(`C'. driver (still connected) sends no input for 5 s at ${sp.toFixed(1)} m/s: car moved ${Math.hypot(veh.x - x1, veh.z - z1).toFixed(2)} m, stored speed ${veh.speed.toFixed(1)} m/s, snapshot sp=${m.snapshot().v[veh.id].sp}`);
  B.protectedUntil = 0; B.x = veh.x + 0.5; B.z = veh.z + 1; const hp0 = B.hp; events.length = 0; m.tick();
  console.log(`    a pedestrian touching the motionless car: hp ${hp0} -> ${B.hp.toFixed(0)} alive=${B.alive}; events=${JSON.stringify(events.filter((e) => e.k === 'dmg' || e.k === 'kill'))}`);
  // and when the client resumes, the car continues from the stale speed
  m.queueInput(A.id, inp(++seq, { throttle: 0, yaw: 0 })); const xb = veh.x, zb = veh.z; m.tick(); console.log(`    first input after the pause: car jumps ${Math.hypot(veh.x - xb, veh.z - zb).toFixed(2)} m in one tick (resumes at ${veh.speed.toFixed(1)} m/s)`); }
