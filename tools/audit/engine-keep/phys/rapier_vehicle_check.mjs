// Sanity check of Rapier's DynamicRayCastVehicleController as the chassis/suspension foundation:
// straight-line acceleration, speed bump, curb strike, slalom, braking. Flat test pad away from the map.
import R from '@dimforge/rapier3d-compat';
await R.init();
function run(name, script, obstacles = []) {
  const world = new R.World({ x: 0, y: -9.81, z: 0 }); world.timestep = 1 / 60;
  world.createCollider(R.ColliderDesc.cuboid(4000, 0.5, 4000).setTranslation(0, -0.5, 0).setFriction(0.9));
  for (const o of obstacles) world.createCollider(R.ColliderDesc.cuboid(o.hx, o.hy, o.hz).setTranslation(o.x, o.hy, o.z ?? 0));
  const chassis = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 0.75, 0).setCanSleep(false).setAdditionalMassProperties(0, { x: 0, y: -0.25, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }));
  world.createCollider(R.ColliderDesc.cuboid(2.2, 0.4, 0.9).setMass(1500).setFriction(0.3), chassis);
  const vc = world.createVehicleController(chassis);
  for (const [wx, wz] of [[1.4, 0.85], [1.4, -0.85], [-1.4, 0.85], [-1.4, -0.85]]) { vc.addWheel({ x: wx, y: -0.25, z: wz }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, 0.3, 0.33); const w = vc.numWheels() - 1; vc.setWheelSuspensionStiffness(w, 30); vc.setWheelMaxSuspensionTravel(w, 0.2); vc.setWheelFrictionSlip(w, 1.6); vc.setWheelSuspensionCompression(w, 3.0); vc.setWheelSuspensionRelaxation(w, 4.0); vc.setWheelSideFrictionStiffness(w, 1.0); }
  let maxSpeed = 0, maxTilt = 0, airborne = 0, maxDrift = 0, steps = 0, stopStep = -1, brakeStartX = null; const marks = [];
  for (let s = 0; s < 60 * 60; s++) {
    const t = s / 60; const v = chassis.linvel(), p = chassis.translation(), q = chassis.rotation(); const sp = Math.hypot(v.x, v.z);
    const c = script(t, sp, p); if (c.done) break;
    vc.setWheelSteering(0, c.steer || 0); vc.setWheelSteering(1, c.steer || 0); vc.setWheelEngineForce(2, c.eng || 0); vc.setWheelEngineForce(3, c.eng || 0); for (let w = 0; w < 4; w++) vc.setWheelBrake(w, c.brake || 0);
    if (c.brake && brakeStartX === null) brakeStartX = { x: p.x, sp };
    vc.updateVehicle(1 / 60); world.step(); steps++;
    maxSpeed = Math.max(maxSpeed, sp);
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z); maxTilt = Math.max(maxTilt, Math.acos(Math.max(-1, Math.min(1, upY))));
    let contacts = 0; for (let w = 0; w < 4; w++) if (vc.wheelIsInContact(w)) contacts++; if (!contacts) airborne++;
    if (!c.steer) maxDrift = Math.max(maxDrift, Math.abs(p.z));
    if (c.brake && sp < 0.1 && stopStep < 0) { stopStep = s; marks.push({ stoppedFromMph: +(brakeStartX.sp * 2.23694).toFixed(0), brakingDistM: +(p.x - brakeStartX.x).toFixed(1) }); }
  }
  const p = chassis.translation();
  return { name, simSeconds: +(steps / 60).toFixed(1), maxMph: +(maxSpeed * 2.23694).toFixed(0), maxTiltDeg: +(maxTilt * 57.2958).toFixed(1), stepsAirborne: airborne, straightLineDriftM: +maxDrift.toFixed(2), final: [+p.x.toFixed(1), +p.y.toFixed(2), +p.z.toFixed(1)], upright: maxTilt < 1.0, ...Object.assign({}, ...marks) };
}
const hold = (target) => (sp) => (sp < target ? 7000 : 0);
const out = [];
out.push(run('full throttle 45 s then brake', (t, sp) => (t < 45 ? { eng: 9000 } : sp > 0.1 || t < 46 ? { brake: 90 } : { done: true })));
out.push(run('crawl: 2% throttle 10 s', (t) => (t < 10 ? { eng: 180 } : { done: true })));
out.push(run('speed bump 0.10 m at ~20 mph', (t, sp, p) => (p.x < 120 ? { eng: hold(8.9)(sp) } : { done: true }), [{ x: 60, hx: 0.3, hy: 0.05, hz: 4 }]));
out.push(run('curb strike 0.15 m at ~15 mph', (t, sp, p) => (p.x < 120 && t < 40 ? { eng: hold(6.7)(sp) } : { done: true }), [{ x: 70, hx: 5, hy: 0.075, hz: 6 }]));
out.push(run('slalom at ~40 mph', (t, sp, p) => (t < 25 ? { eng: hold(17.9)(sp), steer: t > 8 ? Math.sin((t - 8) * 1.6) * 0.18 : 0 } : { done: true })));
out.push(run('60 mph -> brake', (t, sp) => (t < 14 ? { eng: hold(26.8)(sp) } : sp > 0.1 ? { brake: 90 } : { done: true })));
out.push(run('wall hit at ~50 mph', (t, sp, p) => (t < 14 ? { eng: p.x < 190 ? hold(22.4)(sp) : 0 } : { done: true }), [{ x: 203, hx: 1, hy: 3, hz: 20 }]));
for (const o of out) console.log(JSON.stringify(o));
