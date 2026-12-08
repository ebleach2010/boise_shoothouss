// Rapier feasibility probe on the REAL Boise map.
// Usage: node rapier_bench.mjs <pkg: compat|det> <scenario: s1|s2> <mapFile> [--json out.json] [--rollback]
//  s1 = ground + 4,723 building trimeshes (static)            + 20 dynamic bodies kept in motion
//  s2 = s1 statics + 5,652 parked-car cuboids + 679 tree cylinders
//       + 4 raycast-suspension vehicles driving + 4 jointed 11-body ragdolls with motors + 20 loose props
import fs from 'node:fs';
import crypto from 'node:crypto';
import { ShapeUtils, Vector2 } from 'three';

const [pkgArg = 'compat', scenario = 's1', mapFile] = process.argv.slice(2);
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const doRollback = process.argv.includes('--rollback');
const staticMode = process.argv.includes('--chunks') ? 'chunks' : 'per-object';
const pkg = pkgArg === 'det' ? '@dimforge/rapier3d-deterministic-compat' : '@dimforge/rapier3d-compat';
const RAPIER = (await import(pkg)).default;
const tInit0 = performance.now();
await RAPIER.init();
const initMs = performance.now() - tInit0;

const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
const DT = 1 / 60;
const mulberry32 = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

function buildWorld() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const stats = { colliders: 0, tris: 0, buildings: 0, cars: 0, trees: 0 };
  world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0).setFriction(0.9)); stats.colliders++;
  const CH = 160; const chunks = new Map();
  const chunkOf = (x, z) => { const key = Math.floor(x / CH) + ',' + Math.floor(z / CH); let ch = chunks.get(key); if (!ch) chunks.set(key, ch = { V: [], I: [] }); return ch; };
  const prism = (ch, pts, y0, y1) => { // extruded polygon (walls + roof) appended to a chunk mesh
    const n = pts.length / 2, base = ch.V.length / 3;
    for (let i = 0; i < n; i++) ch.V.push(pts[i * 2], y0, pts[i * 2 + 1]); for (let i = 0; i < n; i++) ch.V.push(pts[i * 2], y1, pts[i * 2 + 1]);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; ch.I.push(base + i, base + j, base + n + j, base + i, base + n + j, base + n + i); }
    const contour = []; for (let i = 0; i < n; i++) contour.push(new Vector2(pts[i * 2], pts[i * 2 + 1]));
    for (const t of ShapeUtils.triangulateShape(contour, [])) ch.I.push(base + n + t[0], base + n + t[1], base + n + t[2]);
    if (y0 > 0) for (const t of ShapeUtils.triangulateShape(contour, [])) ch.I.push(base + t[0], base + t[2], base + t[1]);
  };
  for (const b of map.buildings) {
    const p = b.p, n = p.length / 2;
    if (staticMode === 'chunks') { let cx = 0, cz = 0; for (let i = 0; i < n; i++) { cx += p[i * 2]; cz += p[i * 2 + 1]; } prism(chunkOf(cx / n, cz / n), p, 0, b.h); stats.buildings++; continue; }
    const one = { V: [], I: [] }; prism(one, p, 0, b.h);
    world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(one.V), new Uint32Array(one.I)).setFriction(0.7));
    stats.colliders++; stats.buildings++; stats.tris += one.I.length / 3;
  }
  if (scenario === 's2') {
    for (const c of map.cars) {
      if (staticMode === 'chunks') { const ux = Math.cos(c[2]), uz = Math.sin(c[2]); const q = []; for (const [a, b2] of [[2.25, 0.92], [-2.25, 0.92], [-2.25, -0.92], [2.25, -0.92]]) q.push(c[0] + ux * a - uz * b2, c[1] + uz * a + ux * b2); prism(chunkOf(c[0], c[1]), q, 0.19, 1.45); stats.cars++; continue; }
      const half = c[2] / 2;
      world.createCollider(RAPIER.ColliderDesc.cuboid(2.25, 0.63, 0.92).setTranslation(c[0], 0.19 + 0.63, c[1]).setRotation({ x: 0, y: -Math.sin(half), z: 0, w: Math.cos(half) }));
      stats.colliders++; stats.cars++;
    }
    for (const t of map.trees) {
      if (staticMode === 'chunks') { const q = []; for (let k = 0; k < 8; k++) q.push(t[0] + Math.cos(-k * Math.PI / 4) * 0.3, t[1] + Math.sin(-k * Math.PI / 4) * 0.3); prism(chunkOf(t[0], t[1]), q, 0, t[2]); stats.trees++; continue; }
      world.createCollider(RAPIER.ColliderDesc.cylinder(t[2] / 2, 0.3).setTranslation(t[0], t[2] / 2, t[1])); stats.colliders++; stats.trees++;
    }
  }
  let worst = 0;
  for (const ch of chunks.values()) { const t0 = performance.now(); world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(ch.V), new Uint32Array(ch.I)).setFriction(0.7)); worst = Math.max(worst, performance.now() - t0); stats.colliders++; stats.tris += ch.I.length / 3; }
  if (chunks.size) stats.worstChunkBuildMs = +worst.toFixed(2);
  return { world, stats };
}

function populate(world) {
  const rnd = mulberry32(81863); const dyn = []; const vehicles = []; const motors = [];
  const spawns = map.spawns;
  if (scenario === 's1') {
    for (let i = 0; i < 20; i++) {
      const s = spawns[i % spawns.length];
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(s[0] + (rnd() - 0.5) * 6, 1 + rnd() * 3, s[1] + (rnd() - 0.5) * 6).setLinvel((rnd() - 0.5) * 20, 0, (rnd() - 0.5) * 20).setCanSleep(false));
      const kind = i % 3;
      const cd = kind === 0 ? RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5) : kind === 1 ? RAPIER.ColliderDesc.capsule(0.5, 0.3) : RAPIER.ColliderDesc.ball(0.4);
      world.createCollider(cd.setDensity(200).setRestitution(0.2), body); dyn.push(body);
    }
    return { dyn, vehicles, motors };
  }
  // ---- s2: 4 raycast vehicles
  for (let i = 0; i < 4; i++) {
    const s = spawns[i];
    const chassis = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(s[0], 1.2, s[1]).setCanSleep(false));
    world.createCollider(RAPIER.ColliderDesc.cuboid(2.2, 0.45, 0.9).setMass(1500).setFriction(0.3), chassis);
    const vc = world.createVehicleController(chassis);
    for (const [wx, wz] of [[1.4, 0.85], [1.4, -0.85], [-1.4, 0.85], [-1.4, -0.85]]) {
      vc.addWheel({ x: wx, y: -0.3, z: wz }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, 0.35, 0.33);
      const w = vc.numWheels() - 1; vc.setWheelSuspensionStiffness(w, 28); vc.setWheelMaxSuspensionTravel(w, 0.25); vc.setWheelFrictionSlip(w, 2.2); vc.setWheelSuspensionCompression(w, 2.6); vc.setWheelSuspensionRelaxation(w, 3.2);
    }
    vehicles.push(vc); dyn.push(chassis);
  }
  // ---- 4 ragdolls: pelvis, chest, head, 2x(upper arm, forearm), 2x(thigh, shin) = 11 bodies, 10 joints with position motors
  const mkPart = (x, y, z, hh, r, m) => { const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.05).setAngularDamping(0.4).setCanSleep(false)); world.createCollider(RAPIER.ColliderDesc.capsule(hh, r).setMass(m).setFriction(0.8), b); dyn.push(b); return b; };
  for (let i = 0; i < 4; i++) {
    const s = spawns[4 + i]; const X = s[0], Z = s[1], Y = 1.0;
    const pelvis = mkPart(X, Y, Z, 0.08, 0.13, 12), chest = mkPart(X, Y + 0.4, Z, 0.12, 0.15, 20), head = mkPart(X, Y + 0.78, Z, 0.02, 0.11, 5);
    const sph = (a, b, a1, a2) => { const j = world.createImpulseJoint(RAPIER.JointData.spherical(a1, a2), a, b, true); for (const ax of [RAPIER.JointAxis.AngX, RAPIER.JointAxis.AngY, RAPIER.JointAxis.AngZ]) j.configureMotorPosition?.(ax, 0, 60, 6); motors.push(j); return j; };
    const rev = (a, b, a1, a2) => { const j = world.createImpulseJoint(RAPIER.JointData.revolute(a1, a2, { x: 0, y: 0, z: 1 }), a, b, true); j.setLimits(-0.1, 2.2); j.configureMotorPosition(0, 40, 4); motors.push(j); return j; };
    sph(pelvis, chest, { x: 0, y: 0.2, z: 0 }, { x: 0, y: -0.2, z: 0 }); sph(chest, head, { x: 0, y: 0.26, z: 0 }, { x: 0, y: -0.12, z: 0 });
    for (const side of [-1, 1]) {
      const ua = mkPart(X, Y + 0.38, Z + side * 0.24, 0.12, 0.05, 2.5), fa = mkPart(X, Y + 0.1, Z + side * 0.24, 0.12, 0.045, 1.8);
      sph(chest, ua, { x: 0, y: 0.2, z: side * 0.22 }, { x: 0, y: 0.17, z: 0 }); rev(ua, fa, { x: 0, y: -0.17, z: 0 }, { x: 0, y: 0.17, z: 0 });
      const th = mkPart(X, Y - 0.32, Z + side * 0.1, 0.17, 0.07, 8), sh = mkPart(X, Y - 0.76, Z + side * 0.1, 0.17, 0.055, 4.5);
      sph(pelvis, th, { x: 0, y: -0.1, z: side * 0.1 }, { x: 0, y: 0.24, z: 0 }); rev(th, sh, { x: 0, y: -0.24, z: 0 }, { x: 0, y: 0.24, z: 0 });
    }
  }
  // ---- 20 loose props (dropped guns / cans / crates)
  for (let i = 0; i < 20; i++) {
    const s = spawns[(8 + i) % spawns.length];
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(s[0] + (rnd() - 0.5) * 8, 0.5 + rnd() * 2, s[1] + (rnd() - 0.5) * 8).setLinvel((rnd() - 0.5) * 10, 2, (rnd() - 0.5) * 10).setCcdEnabled(i % 4 === 0).setCanSleep(false));
    world.createCollider((i % 2 ? RAPIER.ColliderDesc.cylinder(0.06, 0.033) : RAPIER.ColliderDesc.cuboid(0.15, 0.04, 0.02)).setDensity(800).setRestitution(0.3), b); dyn.push(b);
  }
  return { dyn, vehicles, motors };
}

function drive(world, ents, step) {
  // deterministic "inputs": identical on every run
  if (scenario === 's1') {
    if (step % 45 === 0) ents.dyn.forEach((b, i) => b.applyImpulse({ x: Math.sin(step * 0.37 + i) * 300, y: 250, z: Math.cos(step * 0.11 + i * 2) * 300 }, true));
    return;
  }
  ents.vehicles.forEach((vc, i) => {
    const steer = Math.sin(step * 0.013 + i) * 0.45; const eng = 5500 * (0.6 + 0.4 * Math.sin(step * 0.007 + i * 1.3)); const brake = step % 400 > 360 ? 60 : 0;
    vc.setWheelSteering(0, steer); vc.setWheelSteering(1, steer);
    vc.setWheelEngineForce(2, eng); vc.setWheelEngineForce(3, eng);
    for (let w = 0; w < 4; w++) vc.setWheelBrake(w, brake);
    vc.updateVehicle(DT);
  });
  if (step % 90 === 30) ents.dyn.slice(4, 48).forEach((b, i) => { if (i % 11 === 1) b.applyImpulse({ x: Math.sin(step + i) * 120, y: 60, z: Math.cos(step + i) * 120 }, true); }); // shove each ragdoll's chest
  if (step % 120 === 0) ents.dyn.slice(48).forEach((b, i) => b.applyImpulse({ x: Math.sin(step * 0.3 + i) * 0.6, y: 0.8, z: Math.cos(step * 0.2 + i) * 0.6 }, true)); // re-throw the props
}

const f32 = new Float32Array(13);
function hashState(h, dyn) {
  for (const b of dyn) {
    const t = b.translation(), r = b.rotation(), v = b.linvel(), w = b.angvel();
    f32[0] = t.x; f32[1] = t.y; f32[2] = t.z; f32[3] = r.x; f32[4] = r.y; f32[5] = r.z; f32[6] = r.w; f32[7] = v.x; f32[8] = v.y; f32[9] = v.z; f32[10] = w.x; f32[11] = w.y; f32[12] = w.z;
    h.update(new Uint8Array(f32.buffer));
  }
}

const mem0 = process.memoryUsage();
const tb0 = performance.now();
const { world, stats } = buildWorld();
const buildMs = performance.now() - tb0;
let ents = populate(world);
const STEPS = 900; // 15 s of game time at 60 Hz
const times = new Float64Array(STEPS);
const chain = crypto.createHash('sha256'); const checkpoints = {};
let snapshot = null, snapMs = 0;
let w = world;
for (let s = 0; s < STEPS; s++) {
  drive(w, ents, s);
  const t0 = performance.now(); w.step(); times[s] = performance.now() - t0;
  hashState(chain, ents.dyn);
  if (s === 99 || s === 299 || s === 599 || s === 899) checkpoints[s + 1] = chain.copy().digest('hex').slice(0, 16);
  if (s === 299 && doRollback) { const t = performance.now(); snapshot = w.takeSnapshot(); snapMs = performance.now() - t; }
}
const sorted = Array.from(times).sort((a, b) => a - b);
const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const result = {
  pkg, scenario, staticMode, electron: process.versions.electron, node: process.version, v8: process.versions.v8, arch: process.arch, rapier: RAPIER.version(), initMs: +initMs.toFixed(1), buildMs: +buildMs.toFixed(1),
  stats, dynamicBodies: ents.dyn.length, joints: ents.motors.length, vehicles: ents.vehicles.length,
  stepMs: { mean: +mean(Array.from(times)).toFixed(4), p50: +q(0.5).toFixed(4), p95: +q(0.95).toFixed(4), p99: +q(0.99).toFixed(4), max: +sorted[sorted.length - 1].toFixed(4), meanFirst60: +mean(Array.from(times.slice(0, 60))).toFixed(4) },
  budget: { pctOf60HzFrame_mean: +((mean(Array.from(times)) / 16.667) * 100).toFixed(2), pctOf30HzTick_mean: +((mean(Array.from(times)) / 33.333) * 100).toFixed(2) },
  rssMB: +(process.memoryUsage().rss / 1048576).toFixed(0), rssDeltaMB: +((process.memoryUsage().rss - mem0.rss) / 1048576).toFixed(0),
  hash: chain.digest('hex'), checkpoints,
  sample: (() => { const t = ents.dyn[0].translation(); return [t.x, t.y, t.z]; })(),
  fellThrough: ents.dyn.filter((b) => b.translation().y < -2).length,
  maxSpeed: +Math.max(...ents.dyn.map((b) => { const v = b.linvel(); return Math.hypot(v.x, v.y, v.z); })).toFixed(2),
};
if (doRollback && snapshot) {
  // Rollback determinism: restore the step-300 snapshot into a NEW world, re-simulate 300..899, compare with the original chain.
  // (Vehicle controllers and JS-side handles are NOT part of the snapshot, so s2 has to rebuild them: measured for s1 only.)
  result.snapshot = { bytes: snapshot.length, MB: +(snapshot.length / 1048576).toFixed(2), takeMs: +snapMs.toFixed(1) };
  const t = performance.now(); const w2 = RAPIER.World.restoreSnapshot(snapshot); result.snapshot.restoreMs = +(performance.now() - t).toFixed(1);
  if (scenario === 's1') {
    const dyn2 = []; w2.forEachRigidBody((b) => { if (b.isDynamic()) dyn2.push(b); }); dyn2.sort((a, b) => a.handle - b.handle);
    const ref = crypto.createHash('sha256'), re = crypto.createHash('sha256');
    // reference: a fresh full run, hashing only steps 300..899
    const fresh = buildWorld().world; const e3 = populateInto(fresh);
    for (let s = 0; s < STEPS; s++) { driveOn(e3, s); fresh.step(); if (s >= 300) hashState(ref, e3.dyn); }
    const e2 = { dyn: dyn2, vehicles: [], motors: [] };
    for (let s = 300; s < STEPS; s++) { driveOn(e2, s); w2.step(); hashState(re, e2.dyn); }
    result.snapshot.rollbackBitExact = ref.digest('hex') === re.digest('hex');
  }
  // cheap alternative to a full snapshot: write pos/rot/vel of the dynamic bodies back by hand
  const t2 = performance.now(); for (let k = 0; k < 100; k++) for (const b of ents.dyn) { const p = b.translation(), r = b.rotation(), v = b.linvel(), a = b.angvel(); b.setTranslation(p, false); b.setRotation(r, false); b.setLinvel(v, false); b.setAngvel(a, false); }
  result.snapshot.manualStateRoundTripMs = +((performance.now() - t2) / 100).toFixed(4);
}
function populateInto(wd) { return populate(wd); }
function driveOn(e, s) { drive(null, e, s); }
console.log(JSON.stringify(result, null, 1));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(result, null, 1));
