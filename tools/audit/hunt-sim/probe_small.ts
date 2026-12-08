import { arena, setKills, world, stepPlayer, MoveState, playerRadius, DT, emptyInput, heightForKills, GameEvent } from './common.ts';
const w = world(); const none = new Set<number>();
// tiny players vs parked cars (clearance 0.19 m)
const car = w.cars.find((c) => Math.hypot(c.x, c.z) < 600 && !w.buildingAt(c.x + c.uz * 3, c.z - c.ux * 3) && !w.buildingAt(c.x - c.uz * 3, c.z + c.ux * 3))!;
for (const k of [0, 1, 3]) { const h = heightForKills(k); const p: MoveState = { x: car.x - car.uz * 3, z: car.z + car.ux * 3, yaw: Math.atan2(-car.uz, car.ux), h, cover: null, rampage: false, peek: 0, moving: 0 }; let minD = 1e9;
  for (let t = 0; t < 400; t++) { const i = emptyInput(t); i.yaw = p.yaw; i.my = 1; stepPlayer(p, i, DT, w, none); minD = Math.min(minD, Math.hypot(p.x - car.x, p.z - car.z)); }
  const { m, ps, events } = arena(2); const [A, B] = ps; setKills(A, k); setKills(B, k); A.protectedUntil = B.protectedUntil = 0; A.x = car.x - car.uz * 3; A.z = car.z + car.ux * 3; B.x = car.x + car.uz * 3; B.z = car.z - car.ux * 3; const hp0 = B.hp; m.fire(A.id, [car.uz, 0, -car.ux]);
  console.log(`h=${h.toFixed(2)} m vs parked car: walking straight at it, closest approach to its centre ${minD.toFixed(2)} m (${minD < 0.3 ? 'walks UNDER it' : 'blocked'}); pistol shot fired under/through it at a same-size player on the far side: ${B.hp < hp0 ? 'hits' : 'blocked'}`); }
// taxi (clear 0.2 in its hit box) is not in collideCircle at all -> covered in probe_vehicle D
