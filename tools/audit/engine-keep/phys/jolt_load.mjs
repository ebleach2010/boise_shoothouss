// Jolt (WASM) "directive load" probe on the full real map, per-object statics (no merging):
// 4,723 building meshes + 5,652 parked-car boxes + 679 tree cylinders (static)
// + 4 WheeledVehicle constraints (engine/gearbox/differential/suspension) + 4 x 11-body SwingTwist ragdoll chains + 20 props.
// Usage: node jolt_load.mjs <mapFile> [--json out.json]
import fs from 'node:fs';
import crypto from 'node:crypto';
import { ShapeUtils, Vector2 } from 'three';
import initJolt from 'jolt-physics/wasm-compat';
const mapFile = process.argv[2]; const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const Jolt = await initJolt();
const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
const DT = 1 / 60, L_STATIC = 0, L_MOVING = 1;
const mulberry32 = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

const settings = new Jolt.JoltSettings(); settings.mMaxBodies = 20000; settings.mMaxBodyPairs = 65536; settings.mMaxContactConstraints = 20000;
const objFilter = new Jolt.ObjectLayerPairFilterTable(2); objFilter.EnableCollision(L_STATIC, L_MOVING); objFilter.EnableCollision(L_MOVING, L_MOVING);
const bpI = new Jolt.BroadPhaseLayerInterfaceTable(2, 2); bpI.MapObjectToBroadPhaseLayer(L_STATIC, new Jolt.BroadPhaseLayer(0)); bpI.MapObjectToBroadPhaseLayer(L_MOVING, new Jolt.BroadPhaseLayer(1));
settings.mObjectLayerPairFilter = objFilter; settings.mBroadPhaseLayerInterface = bpI;
settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2);
const jolt = new Jolt.JoltInterface(settings); const sys = jolt.GetPhysicsSystem(); const bi = sys.GetBodyInterface();
const stats = { staticBodies: 0, tris: 0 };
const tb = performance.now();
const quatY = (yaw) => new Jolt.Quat(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
const addStatic = (shape, x, y, z, q) => { const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(x, y, z), q ?? new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, L_STATIC); const b = bi.CreateBody(cs); bi.AddBody(b.GetID(), Jolt.EActivation_DontActivate); Jolt.destroy(cs); stats.staticBodies++; return b; };
addStatic(new Jolt.BoxShape(new Jolt.Vec3(2000, 0.5, 2000), 0.05, null), 0, -0.5, 0);
for (const b of map.buildings) { const p = b.p, n = p.length / 2; const verts = new Jolt.VertexList(); const tris = new Jolt.IndexedTriangleList(); const I = [];
  verts.resize(n * 2); for (let i = 0; i < n; i++) { let v = verts.at(i); v.x = p[i * 2]; v.y = 0; v.z = p[i * 2 + 1]; v = verts.at(n + i); v.x = p[i * 2]; v.y = b.h; v.z = p[i * 2 + 1]; const j = (i + 1) % n; I.push(i, j, n + j, i, n + j, n + i); }
  const c = []; for (let i = 0; i < n; i++) c.push(new Vector2(p[i * 2], p[i * 2 + 1])); for (const t of ShapeUtils.triangulateShape(c, [])) I.push(n + t[0], n + t[1], n + t[2]);
  tris.resize(I.length / 3); for (let i = 0; i < I.length / 3; i++) { const t = tris.at(i); t.set_mIdx(0, I[i * 3]); t.set_mIdx(1, I[i * 3 + 1]); t.set_mIdx(2, I[i * 3 + 2]); t.mMaterialIndex = 0; }
  const res = new Jolt.MeshShapeSettings(verts, tris, new Jolt.PhysicsMaterialList()).Create(); if (res.HasError()) continue; addStatic(res.Get(), 0, 0, 0); stats.tris += I.length / 3; Jolt.destroy(verts); Jolt.destroy(tris); }
const carShape = new Jolt.BoxShape(new Jolt.Vec3(2.25, 0.63, 0.92), 0.05, null); carShape.AddRef();
for (const c of map.cars) addStatic(carShape, c[0], 0.19 + 0.63, c[1], quatY(-c[2]));
for (const t of map.trees) addStatic(new Jolt.CylinderShape(t[2] / 2, 0.3, 0.05, null), t[0], t[2] / 2, t[1]);
sys.OptimizeBroadPhase();
const buildMs = performance.now() - tb;

const dyn = []; const rnd = mulberry32(81863);
const addDyn = (shape, x, y, z, mass, opts = {}) => { const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(x, y, z), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Dynamic, L_MOVING); cs.mAllowSleeping = false; cs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia; cs.mMassPropertiesOverride.mMass = mass; if (opts.ccd) cs.mMotionQuality = Jolt.EMotionQuality_LinearCast; if (opts.angDamp) cs.mAngularDamping = opts.angDamp; const b = bi.CreateBody(cs); bi.AddBody(b.GetID(), Jolt.EActivation_Activate); Jolt.destroy(cs); dyn.push(b); return b; };

// ---- 4 wheeled vehicles (rear-wheel drive, engine + gearbox + differential)
const vehicles = [];
for (let i = 0; i < 4; i++) { const s = map.spawns[i];
  const car = addDyn(new Jolt.BoxShape(new Jolt.Vec3(2.2, 0.45, 0.9), 0.05, null), s[0], 1.2, s[1], 1500);
  const vs = new Jolt.VehicleConstraintSettings(); vs.mMaxPitchRollAngle = 1.05; vs.mWheels.clear();
  for (const [wx, wz, front] of [[1.4, 0.85, true], [1.4, -0.85, true], [-1.4, 0.85, false], [-1.4, -0.85, false]]) { const w = new Jolt.WheelSettingsWV(); w.mPosition = new Jolt.Vec3(wx, -0.3, wz); w.mMaxSteerAngle = front ? 0.6 : 0; w.mMaxHandBrakeTorque = front ? 0 : 4000; w.mRadius = 0.33; w.mWidth = 0.22; w.mSuspensionMinLength = 0.2; w.mSuspensionMaxLength = 0.45; vs.mWheels.push_back(w); }
  vs.mForward = new Jolt.Vec3(1, 0, 0); // chassis long axis is +X in this probe
  const cs = new Jolt.WheeledVehicleControllerSettings(); cs.mEngine.mMaxTorque = 500; cs.mTransmission.mClutchStrength = 10;
  cs.mDifferentials.clear(); const d = new Jolt.VehicleDifferentialSettings(); d.mLeftWheel = 2; d.mRightWheel = 3; d.mLimitedSlipRatio = 1.4; d.mEngineTorqueRatio = 1; cs.mDifferentials.push_back(d);
  vs.mController = cs;
  const vc = new Jolt.VehicleConstraint(car, vs); vc.SetVehicleCollisionTester(new Jolt.VehicleCollisionTesterCastCylinder(L_MOVING, 0.05)); sys.AddConstraint(vc);
  sys.AddStepListener(new Jolt.VehicleConstraintStepListener(vc));
  vehicles.push({ car, vc, ctl: Jolt.castObject(vc.GetController(), Jolt.WheeledVehicleController) });
}
// ---- 4 ragdoll-like chains: 11 capsules, 10 SwingTwist constraints each
let joints = 0;
const link = (a, b, x, y, z) => { const st = new Jolt.SwingTwistConstraintSettings(); const P = new Jolt.RVec3(x, y, z); st.mPosition1 = st.mPosition2 = P; st.mTwistAxis1 = st.mTwistAxis2 = new Jolt.Vec3(0, -1, 0); st.mPlaneAxis1 = st.mPlaneAxis2 = new Jolt.Vec3(1, 0, 0); st.mNormalHalfConeAngle = 0.7; st.mPlaneHalfConeAngle = 0.7; st.mTwistMinAngle = -0.4; st.mTwistMaxAngle = 0.4; sys.AddConstraint(st.Create(a, b)); joints++; };
for (let i = 0; i < 4; i++) { const s = map.spawns[4 + i]; const X = s[0], Z = s[1], Y = 1.0; const cap = (x, y, z, hh, r, m) => addDyn(new Jolt.CapsuleShape(hh, r, null), x, y, z, m, { angDamp: 0.4 });
  const pelvis = cap(X, Y, Z, 0.08, 0.13, 12), chest = cap(X, Y + 0.4, Z, 0.12, 0.15, 20), head = cap(X, Y + 0.78, Z, 0.02, 0.11, 5);
  link(pelvis, chest, X, Y + 0.2, Z); link(chest, head, X, Y + 0.66, Z);
  for (const side of [-1, 1]) { const ua = cap(X, Y + 0.38, Z + side * 0.24, 0.12, 0.05, 2.5), fa = cap(X, Y + 0.1, Z + side * 0.24, 0.12, 0.045, 1.8); link(chest, ua, X, Y + 0.55, Z + side * 0.24); link(ua, fa, X, Y + 0.24, Z + side * 0.24);
    const th = cap(X, Y - 0.32, Z + side * 0.1, 0.17, 0.07, 8), sh = cap(X, Y - 0.76, Z + side * 0.1, 0.17, 0.055, 4.5); link(pelvis, th, X, Y - 0.1, Z + side * 0.1); link(th, sh, X, Y - 0.54, Z + side * 0.1); } }
// ---- 20 props
for (let i = 0; i < 20; i++) { const s = map.spawns[(8 + i) % map.spawns.length]; const b = addDyn(i % 2 ? new Jolt.CylinderShape(0.06, 0.033, 0.005, null) : new Jolt.BoxShape(new Jolt.Vec3(0.15, 0.04, 0.02), 0.005, null), s[0] + (rnd() - 0.5) * 8, 0.5 + rnd() * 2, s[1] + (rnd() - 0.5) * 8, 0.4 + (i % 2) * 2.6, { ccd: i % 4 === 0 }); bi.SetLinearVelocity(b.GetID(), new Jolt.Vec3((rnd() - 0.5) * 10, 2, (rnd() - 0.5) * 10)); }

const f32 = new Float32Array(13); const imp = new Jolt.Vec3(0, 0, 0);
const hashState = (h) => { for (const b of dyn) { const p = b.GetPosition(), r = b.GetRotation(), v = b.GetLinearVelocity(), w = b.GetAngularVelocity(); f32[0] = p.GetX(); f32[1] = p.GetY(); f32[2] = p.GetZ(); f32[3] = r.GetX(); f32[4] = r.GetY(); f32[5] = r.GetZ(); f32[6] = r.GetW(); f32[7] = v.GetX(); f32[8] = v.GetY(); f32[9] = v.GetZ(); f32[10] = w.GetX(); f32[11] = w.GetY(); f32[12] = w.GetZ(); h.update(new Uint8Array(f32.buffer)); } };
const STEPS = 900; const times = new Float64Array(STEPS); const chain = crypto.createHash('sha256'); let vMax = 0;
for (let s = 0; s < STEPS; s++) {
  vehicles.forEach((v, i) => { v.ctl.SetDriverInput(0.6 + 0.4 * Math.sin(s * 0.007 + i * 1.3), Math.sin(s * 0.013 + i) * 0.6, s % 400 > 360 ? 1 : 0, 0); bi.ActivateBody(v.car.GetID()); const lv = v.car.GetLinearVelocity(); vMax = Math.max(vMax, Math.hypot(lv.GetX(), lv.GetZ())); });
  if (s % 90 === 30) dyn.slice(4, 48).forEach((b, i) => { if (i % 11 === 1) { imp.Set(Math.sin(s + i) * 120, 60, Math.cos(s + i) * 120); bi.AddImpulse(b.GetID(), imp); } });
  if (s % 120 === 0) dyn.slice(48).forEach((b, i) => { imp.Set(Math.sin(s * 0.3 + i) * 0.6, 0.8, Math.cos(s * 0.2 + i) * 0.6); bi.AddImpulse(b.GetID(), imp); });
  const t0 = performance.now(); jolt.Step(DT, 1); times[s] = performance.now() - t0; hashState(chain);
  if (s === 300 && process.argv.includes('--reconcile')) {
    // Client-reconciliation cost: save only moving bodies + constraints + contacts, run 6 ticks ahead, rewind, replay the 6 ticks.
    const filter = new Jolt.StateRecorderFilterJS();
    filter.ShouldSaveBody = (ptr) => !Jolt.wrapPointer(ptr, Jolt.Body).IsStatic(); filter.ShouldSaveConstraint = () => true; filter.ShouldSaveContact = () => true; filter.ShouldRestoreContact = () => true;
    const rec = new Jolt.StateRecorderImpl(); let t = performance.now(); sys.SaveState(rec, Jolt.EStateRecorderState_All, filter); const saveMs = performance.now() - t;
    const inputs = (k) => vehicles.forEach((v, i) => { v.ctl.SetDriverInput(0.6 + 0.4 * Math.sin(k * 0.007 + i * 1.3), Math.sin(k * 0.013 + i) * 0.6, k % 400 > 360 ? 1 : 0, 0); bi.ActivateBody(v.car.GetID()); });
    const h1 = crypto.createHash('sha256'); for (let k = 1; k <= 6; k++) { inputs(s + k); jolt.Step(DT, 1); hashState(h1); }
    t = performance.now(); rec.Rewind(); const ok = sys.RestoreState(rec, filter); const restoreMs = performance.now() - t;
    t = performance.now(); const h2 = crypto.createHash('sha256'); for (let k = 1; k <= 6; k++) { inputs(s + k); jolt.Step(DT, 1); hashState(h2); } const replayMs = performance.now() - t;
    rec.Rewind(); sys.RestoreState(rec, filter); // put the world back so the main loop is undisturbed
    globalThis.reconcile = { filteredSaveMs: +saveMs.toFixed(3), filteredRestoreMs: +restoreMs.toFixed(3), replay6TicksMs: +replayMs.toFixed(3), restoreOk: ok, replayBitExact: h1.digest('hex') === h2.digest('hex') };
  }
}
const sorted = Array.from(times).sort((a, b) => a - b); const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]; const mean = Array.from(times).reduce((a, b) => a + b, 0) / STEPS;
const result = { engine: 'jolt-physics 1.1.2 wasm-compat single-thread', node: process.version, electron: process.versions.electron, buildMs: +buildMs.toFixed(1), stats, dynamicBodies: dyn.length, vehicles: vehicles.length, joints,
  stepMs: { mean: +mean.toFixed(4), p50: +q(0.5).toFixed(4), p95: +q(0.95).toFixed(4), p99: +q(0.99).toFixed(4), max: +sorted[sorted.length - 1].toFixed(4) }, rssMB: Math.round(process.memoryUsage().rss / 1048576),
  vehicleMaxSpeedMps: +vMax.toFixed(1), reconcile: globalThis.reconcile, fellThrough: dyn.filter((b) => b.GetPosition().GetY() < -2).length, hash: chain.digest('hex') };
console.log(JSON.stringify(result, null, 1)); if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(result, null, 1));
