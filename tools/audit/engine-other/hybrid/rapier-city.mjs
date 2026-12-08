// Feasibility probe: WASM physics core (Rapier) running in Node against the REAL Boise map.
// Usage: node rapier-city.mjs [compat|det] [--json]
// Measures: world build time, step cost, determinism (same process, fresh worlds), snapshot/rollback cost,
// tiny-vs-giant stability, CCD tunnelling of thrown props, raycast-vehicle behaviour.
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as THREE from 'three';

const variant = process.argv[2] === 'det' ? 'det' : 'compat';
const pkg = variant === 'det' ? '@dimforge/rapier3d-deterministic-compat' : '@dimforge/rapier3d-compat';
const RAPIER = (await import(pkg)).default;
const tInit0 = performance.now();
await RAPIER.init();
const initMs = performance.now() - tInit0;

const MAP = '/home/user/boise_shoothouss/assets/maps/boise.json';
const map = JSON.parse(fs.readFileSync(MAP, 'utf8'));
const HZ = 60, DT = 1 / HZ;

function yawQuat(a) { return { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }; }

function buildingMesh(b) {
  const p = b.p, n = p.length / 2;
  const verts = new Float32Array(n * 2 * 3);
  for (let i = 0; i < n; i++) {
    verts[i * 3] = p[i * 2]; verts[i * 3 + 1] = -0.5; verts[i * 3 + 2] = p[i * 2 + 1];
    verts[(n + i) * 3] = p[i * 2]; verts[(n + i) * 3 + 1] = b.h; verts[(n + i) * 3 + 2] = p[i * 2 + 1];
  }
  const idx = [];
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(i, j, n + j, i, n + j, n + i); }
  const contour = []; for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const t of tris) idx.push(n + t[0], n + t[1], n + t[2]);
  return { verts, idx: new Uint32Array(idx) };
}

const WHEELS = [[-0.85, -0.35, -1.35], [0.85, -0.35, -1.35], [-0.85, -0.35, 1.35], [0.85, -0.35, 1.35]];
function makeVehicle(world, chassis) {
  const vc = world.createVehicleController(chassis);
  vc.indexUpAxis = 1; vc.setIndexForwardAxis = 2;
  for (let i = 0; i < 4; i++) {
    const w = WHEELS[i];
    vc.addWheel({ x: w[0], y: w[1], z: w[2] }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.32, 0.33);
    vc.setWheelSuspensionStiffness(i, 28); vc.setWheelMaxSuspensionTravel(i, 0.25);
    vc.setWheelSuspensionCompression(i, 2.8); vc.setWheelSuspensionRelaxation(i, 3.6);
    vc.setWheelFrictionSlip(i, 2.2); vc.setWheelSideFrictionStiffness(i, 1.0);
  }
  return vc;
}

function makeRagdoll(world, x, z, scale, bodies) {
  // 11-body humanoid, total height ~1.7 m * scale, spherical joints with position motors (active-ragdoll proxy)
  const s = scale, parts = {};
  const part = (name, hx, hy, hz, px, py, pz, mass) => {
    const rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x + px * s, py * s + 0.02 * s, z + pz * s).setCcdEnabled(s < 0.5));
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx * s, hy * s, hz * s).setMass(mass * s * s * s).setFriction(0.9), rb);
    parts[name] = { rb, p: [px, py, pz] }; bodies.push(rb); return rb;
  };
  part('pelvis', 0.16, 0.10, 0.10, 0, 0.95, 0, 12);
  part('torso', 0.18, 0.22, 0.11, 0, 1.28, 0, 24);
  part('head', 0.10, 0.11, 0.10, 0, 1.62, 0, 5);
  for (const sd of [-1, 1]) {
    part('uarm' + sd, 0.05, 0.14, 0.05, sd * 0.25, 1.32, 0, 2.2);
    part('larm' + sd, 0.045, 0.14, 0.045, sd * 0.25, 1.03, 0, 1.6);
    part('thigh' + sd, 0.07, 0.21, 0.07, sd * 0.09, 0.63, 0, 8);
    part('shin' + sd, 0.06, 0.21, 0.06, sd * 0.09, 0.21, 0, 4.5);
  }
  const joints = [];
  const link = (a, b, ax, ay, az) => { // anchor given in ragdoll space
    const A = parts[a], B = parts[b];
    const jd = RAPIER.JointData.spherical({ x: (ax - A.p[0]) * s, y: (ay - A.p[1]) * s, z: (az - A.p[2]) * s }, { x: (ax - B.p[0]) * s, y: (ay - B.p[1]) * s, z: (az - B.p[2]) * s });
    const j = world.createImpulseJoint(jd, A.rb, B.rb, true);
    const k = 60 * s * s * s * s * s, d = 6 * s * s * s * s * s; // torque stiffness scales ~ mass * length^2
    // rapier3d-compat 0.21.0 reports spherical joints as JointType.Generic at runtime, so the typed motor API is missing; use the raw set
    for (const axis of [3, 4, 5]) j.rawSet.jointConfigureMotorPosition(j.handle, axis, 0, k, d);
    joints.push(j);
  };
  link('pelvis', 'torso', 0, 1.06, 0); link('torso', 'head', 0, 1.51, 0);
  for (const sd of [-1, 1]) {
    link('torso', 'uarm' + sd, sd * 0.25, 1.46, 0); link('uarm' + sd, 'larm' + sd, sd * 0.25, 1.175, 0);
    link('pelvis', 'thigh' + sd, sd * 0.09, 0.85, 0); link('thigh' + sd, 'shin' + sd, sd * 0.09, 0.42, 0);
  }
  return { parts, joints };
}

function build({ withCity = true } = {}) {
  const t0 = performance.now();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(2500, 0.5, 2500).setTranslation(0, -0.5, 0).setFriction(1.0));
  let tris = 0, colliders = 1, failed = 0;
  const buildingColliders = [];
  if (withCity) {
    for (const b of map.buildings) {
      const m = buildingMesh(b);
      let desc = null;
      try { desc = RAPIER.ColliderDesc.trimesh(m.verts, m.idx); } catch (e) { failed++; }
      if (!desc) { failed++; buildingColliders.push(null); continue; }
      buildingColliders.push(world.createCollider(desc)); tris += m.idx.length / 3; colliders++;
    }
    for (const c of map.cars) {
      world.createCollider(RAPIER.ColliderDesc.cuboid(2.25, 0.63, 0.92).setTranslation(c[0], 0.19 + 0.63, c[1]).setRotation(yawQuat(-c[2])));
      colliders++;
    }
    for (const t of map.trees) { world.createCollider(RAPIER.ColliderDesc.cylinder(t[2] / 2, 0.25).setTranslation(t[0], t[2] / 2, t[1])); colliders++; }
  }
  const dyn = [];
  // taxi at spawn 0
  const sp = map.spawns[0];
  const chassis = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(sp[0], 0.95, sp[1]).setRotation(yawQuat(sp[2])).setCanSleep(false).setCcdEnabled(true));
  world.createCollider(RAPIER.ColliderDesc.cuboid(0.95, 0.38, 2.3).setMass(1450).setFriction(0.4), chassis);
  dyn.push(chassis);
  const vc = makeVehicle(world, chassis);
  // 3 more taxis (other players), idle
  const others = [];
  for (let i = 1; i < 4; i++) {
    const s2 = map.spawns[i];
    const c2 = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(s2[0], 0.95, s2[1]).setRotation(yawQuat(s2[2])).setCanSleep(false));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.95, 0.38, 2.3).setMass(1450).setFriction(0.4), c2);
    dyn.push(c2); others.push({ chassis: c2, vc: makeVehicle(world, c2) });
  }
  // helicopter: one rigid body driven by forces
  const heli = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(sp[0] + 12, 1.2, sp[1]).setCanSleep(false).setLinearDamping(0.25).setAngularDamping(1.5));
  world.createCollider(RAPIER.ColliderDesc.cuboid(1.1, 1.1, 3.5).setMass(2400), heli); dyn.push(heli);
  // ragdolls at four very different scales, standing in front of the taxi
  const fx = -Math.sin(sp[2]), fz = -Math.cos(sp[2]);
  const scales = process.argv.includes('--no-giants') ? [0.1524 / 1.7, 1, 1, 1] : process.argv.includes('--one-giant') ? [0.1524 / 1.7, 1, 1, 16] : [0.1524 / 1.7, 1, 16, 230];
  const rag = [];
  scales.forEach((s, i) => {
    const d = s <= 1 ? 6 + i * 6 : s < 100 ? 60 : 900;
    const first = dyn.length;
    const r = makeRagdoll(world, sp[0] + fx * d + i * 0.7, sp[1] + fz * d, s, dyn);
    rag.push({ scale: s, first, count: dyn.length - first, ...r });
  });
  // loose props: dropped guns + cans, some thrown hard (CCD on)
  const props = [];
  for (let i = 0; i < 60; i++) {
    const a = i * 2.399963; const r = 3 + (i % 10);
    const rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(sp[0] + Math.cos(a) * r, 0.6 + (i % 5) * 0.3, sp[1] + Math.sin(a) * r).setCcdEnabled(true)
      .setLinvel(Math.cos(a) * (i % 3 === 0 ? 40 : 2), 3, Math.sin(a) * (i % 3 === 0 ? 40 : 2)));
    if (i % 2) world.createCollider(RAPIER.ColliderDesc.cylinder(0.06, 0.033).setMass(0.02).setFriction(0.6).setRestitution(0.3), rb); // drink can
    else world.createCollider(RAPIER.ColliderDesc.cuboid(0.02, 0.07, 0.11).setMass(0.9).setFriction(0.7), rb);                       // pistol-sized box
    dyn.push(rb); props.push(rb);
  }
  return { world, chassis, vc, others, heli, rag, props, dyn, buildMs: performance.now() - t0, tris, colliders, failed, buildingColliders };
}

function controls(step) { // scripted driver
  const t = step * DT;
  if (t < 1) return { thr: 0, steer: 0, brake: 0 };
  if (t < 5) return { thr: 1, steer: 0, brake: 0 };
  if (t < 6.5) return { thr: 0.6, steer: 0.35, brake: 0 };
  if (t < 8) return { thr: 0, steer: 0, brake: 1 };
  if (t < 12) return { thr: 1, steer: -0.2, brake: 0 };
  if (t < 14) return { thr: 0.5, steer: 0.5, brake: 0 };
  return { thr: 1, steer: Math.sin(t) * 0.3, brake: 0 };
}
function applyControls(S, step) {
  const c = controls(step);
  S.vc.setWheelEngineForce(2, -c.thr * 4200); S.vc.setWheelEngineForce(3, -c.thr * 4200);
  S.vc.setWheelSteering(0, c.steer); S.vc.setWheelSteering(1, c.steer);
  for (let i = 0; i < 4; i++) S.vc.setWheelBrake(i, c.brake * 60);
  S.vc.updateVehicle(DT);
  for (const o of S.others) o.vc.updateVehicle(DT);
  // helicopter: collective + a little cyclic after 2 s
  const t = step * DT;
  if (t > 2) { S.heli.resetForces(true); S.heli.addForce({ x: Math.sin(t * 0.4) * 2500, y: 2400 * 9.81 * (t < 8 ? 1.25 : 0.98), z: 1200 }, true); S.heli.resetTorques(true); S.heli.addTorque({ x: 0, y: 600, z: 0 }, true); }
}
function hashState(S) {
  const h = crypto.createHash('sha256'); const f = new Float64Array(S.dyn.length * 13); let o = 0;
  for (const rb of S.dyn) { const t = rb.translation(), r = rb.rotation(), v = rb.linvel(), w = rb.angvel(); f[o++] = t.x; f[o++] = t.y; f[o++] = t.z; f[o++] = r.x; f[o++] = r.y; f[o++] = r.z; f[o++] = r.w; f[o++] = v.x; f[o++] = v.y; f[o++] = v.z; f[o++] = w.x; f[o++] = w.y; f[o++] = w.z; }
  h.update(Buffer.from(f.buffer)); return h.digest('hex').slice(0, 16);
}
function run(S, from, to, times, trace) {
  for (let s = from; s < to; s++) {
    const t0 = performance.now();
    applyControls(S, s); S.world.step();
    if (times) times.push(performance.now() - t0);
    if (trace && s % 30 === 0) { const p = S.chassis.translation(), v = S.chassis.linvel(); trace.push([+(s * DT).toFixed(2), +p.x.toFixed(2), +p.y.toFixed(3), +p.z.toFixed(2), +Math.hypot(v.x, v.z).toFixed(2), [0, 1, 2, 3].map(i => S.vc.wheelIsInContact(i) ? 1 : 0).join('')]); }
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const stats = (a) => ({ mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3), p50: +q(a, 0.5).toFixed(3), p99: +q(a, 0.99).toFixed(3), max: +Math.max(...a).toFixed(3) });

const out = { variant, pkg, node: process.version, wasmInitMs: +initMs.toFixed(1) };
const STEPS = 1200;

// ---- run A (timed + traced)
const rss0 = process.memoryUsage().rss;
const A = build();
out.world = { buildMs: +A.buildMs.toFixed(0), staticColliders: A.colliders, buildingTriangles: A.tris, trimeshFailures: A.failed, dynamicBodies: A.dyn.length, rssDeltaMB: +((process.memoryUsage().rss - rss0) / 1048576).toFixed(0) };
const inPoly0 = (p, x, z) => { let c = false; const n = p.length / 2; for (let i = 0, j = n - 1; i < n; j = i++) { const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
const startInside = A.props.map(p => { const t = p.translation(); return map.buildings.some(b => t.y < b.h - 0.2 && inPoly0(b.p, t.x, t.z)); });
const timesA = [], trace = [];
run(A, 0, 300, timesA, trace);
// snapshot at step 300
let t0 = performance.now(); const snap = A.world.takeSnapshot(); out.snapshot = { bytes: snap.length, takeMs: +(performance.now() - t0).toFixed(1) };
const hash300 = hashState(A);
run(A, 300, STEPS, timesA, trace);
out.stepMs_fullCity_60Hz = stats(timesA);
out.hashA = hashState(A);
out.taxiTrace_t_x_y_z_speed_wheels = trace.filter((_, i) => i % 2 === 0);

// ---- sanity of results
const fin = (rb) => { const t = rb.translation(); return Number.isFinite(t.x + t.y + t.z); };
out.sanity = {
  allFinite: A.dyn.every(fin),
  taxiTopSpeedMps: Math.max(...trace.map(r => r[4])),
  taxiMinY: Math.min(...trace.map(r => r[2])), taxiMaxY: Math.max(...trace.map(r => r[2])),
  heliAltitude: +A.heli.translation().y.toFixed(1),
  ragdolls: A.rag.map(r => { const bs = A.dyn.slice(r.first, r.first + r.count); const ys = bs.map(b => b.translation().y); const sp = bs.map(b => { const v = b.linvel(); return Math.hypot(v.x, v.y, v.z); }); return { heightM: +(1.7 * r.scale).toFixed(3), minY: +Math.min(...ys).toFixed(4), maxY: +Math.max(...ys).toFixed(3), maxSpeedAtEnd: +Math.max(...sp).toFixed(3), finite: bs.every(fin) }; }),
  propsBelowGround: A.props.filter(p => p.translation().y < -0.05).length,
  propsMaxDistFromSpawn: +Math.max(...A.props.map(p => { const t = p.translation(); return Math.hypot(t.x - map.spawns[0][0], t.z - map.spawns[0][1]); })).toFixed(1),
};
// props that ended up inside a building footprint below roof height => tunnelled
const inPoly = (p, x, z) => { let c = false; const n = p.length / 2; for (let i = 0, j = n - 1; i < n; j = i++) { const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
out.sanity.propsStartedInsideBuildings = startInside.filter(Boolean).length;
out.sanity.propsTunnelledIntoBuildings = A.props.filter((p, i) => { if (startInside[i]) return false; const t = p.translation(); return map.buildings.some(b => t.y < b.h - 0.2 && inPoly(b.p, t.x, t.z)); }).length;

// ---- run B: fresh world, same script => determinism in one process
const B = build(); run(B, 0, STEPS); out.hashB = hashState(B); out.deterministicFreshWorlds = out.hashA === out.hashB;

// ---- rollback via full snapshot restore (vehicle controllers are NOT in the snapshot and must be rebuilt)
t0 = performance.now(); const W2 = RAPIER.World.restoreSnapshot(snap); out.snapshot.restoreMs = +(performance.now() - t0).toFixed(1);
const R = { world: W2, dyn: A.dyn.map(rb => W2.getRigidBody(rb.handle)), others: [] };
R.chassis = R.dyn[0]; R.vc = makeVehicle(W2, R.chassis); R.heli = R.dyn[4];
for (let i = 1; i < 4; i++) R.others.push({ chassis: R.dyn[i], vc: makeVehicle(W2, R.dyn[i]) });
out.snapshot.hashAtRestoreMatches = hashState(R) === hash300;
run(R, 300, STEPS); out.snapshot.hashAfterReplayMatchesA = hashState(R) === out.hashA;
{ const a = A.chassis.translation(), r = R.chassis.translation(); out.snapshot.taxiDivergenceAfter15sM = +Math.hypot(a.x - r.x, a.y - r.y, a.z - r.z).toFixed(4); }

// ---- cheap rollback: keep the world, overwrite only dynamic body state (what a predicting client would do), replay 8 ticks
{
  const C = build(); run(C, 0, 300);
  const save = C.dyn.map(rb => ({ t: rb.translation(), r: rb.rotation(), v: rb.linvel(), w: rb.angvel() }));
  run(C, 300, 308); const ref = hashState(C); const refPos = C.chassis.translation();
  const tt = [];
  for (let k = 0; k < 20; k++) {
    const t1 = performance.now();
    C.dyn.forEach((rb, i) => { const s = save[i]; rb.setTranslation(s.t, true); rb.setRotation(s.r, true); rb.setLinvel(s.v, true); rb.setAngvel(s.w, true); });
    run(C, 300, 308); tt.push(performance.now() - t1);
  }
  const p = C.chassis.translation();
  out.cheapRollback8Ticks = { ms: stats(tt), bitExactVsOriginal: hashState(C) === ref, taxiErrorM: +Math.hypot(p.x - refPos.x, p.y - refPos.y, p.z - refPos.z).toExponential(2) };
}

// ---- destruction: removing a building collider at runtime
{ const t1 = performance.now(); let n = 0; for (let i = 0; i < 200; i++) { const c = A.buildingColliders[i]; if (c) { A.world.removeCollider(c, true); n++; } } out.removeBuildingColliderMs = +((performance.now() - t1) / n).toFixed(3); }

// ---- baseline without the city (how much of the step is the static world?)
{ const E = build({ withCity: false }); const t = []; run(E, 0, 600, t); out.stepMs_noCity_60Hz = stats(t); }

console.log(JSON.stringify(out, null, 1));
