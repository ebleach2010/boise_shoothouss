// Environment-neutral Jolt scenario: identical code for Node (server role) and Chromium (client role).
export function runJolt(Jolt, map, ShapeUtils, Vector2, steps = 600) {
  const HZ = 60, DT = 1 / HZ, L_STATIC = 0, L_MOVING = 1;
  const process = { argv: [] };
  function setup() {
    const settings = new Jolt.JoltSettings();
    // default capacity is 10240 bodies; the Boise map alone needs 11,055 static bodies
    if (!process.argv.includes('--default-capacity')) { settings.mMaxBodies = 20000; settings.mMaxBodyPairs = 65536; settings.mMaxContactConstraints = 20480; }
    const of = new Jolt.ObjectLayerPairFilterTable(2); of.EnableCollision(L_STATIC, L_MOVING); of.EnableCollision(L_MOVING, L_MOVING);
    const bpi = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
    bpi.MapObjectToBroadPhaseLayer(L_STATIC, new Jolt.BroadPhaseLayer(0)); bpi.MapObjectToBroadPhaseLayer(L_MOVING, new Jolt.BroadPhaseLayer(1));
    settings.mObjectLayerPairFilter = of; settings.mBroadPhaseLayerInterface = bpi;
    settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bpi, 2, of, 2);
    const jolt = new Jolt.JoltInterface(settings); Jolt.destroy(settings);
    return jolt;
  }
  function build() {
    const t0 = performance.now();
    const jolt = setup(); const ps = jolt.GetPhysicsSystem(); const bi = ps.GetBodyInterface();
    const add = (shape, x, y, z, q, motion, layer) => {
      const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(x, y, z), q ?? new Jolt.Quat(0, 0, 0, 1), motion, layer);
      const body = bi.CreateBody(cs); Jolt.destroy(cs); return body;
    };
    // ground
    let b = add(new Jolt.BoxShape(new Jolt.Vec3(2500, 0.5, 2500), 0.05, null), 0, -0.5, 0, null, Jolt.EMotionType_Static, L_STATIC); bi.AddBody(b.GetID(), Jolt.EActivation_DontActivate);
    // buildings: one mesh shape each (walls + triangulated roof)
    let statics = 1, tris = 0, failed = 0; const buildingIds = [];
    for (const mb of map.buildings) {
      const p = mb.p, n = p.length / 2;
      const verts = new Jolt.VertexList(); verts.resize(n * 2);
      for (let i = 0; i < n; i++) { let v = verts.at(i); v.x = p[i * 2]; v.y = -0.5; v.z = p[i * 2 + 1]; v = verts.at(n + i); v.x = p[i * 2]; v.y = mb.h; v.z = p[i * 2 + 1]; }
      const c = []; for (let i = 0; i < n; i++) c.push(new Vector2(p[i * 2], p[i * 2 + 1]));
      const roof = ShapeUtils.triangulateShape(c, []);
      const idx = new Jolt.IndexedTriangleList(); idx.resize(n * 2 + roof.length); let k = 0;
      const tri = (a, b2, c2) => { const t = idx.at(k++); t.set_mIdx(0, a); t.set_mIdx(1, b2); t.set_mIdx(2, c2); t.set_mMaterialIndex(0); };
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri(i, j, n + j); tri(i, n + j, n + i); }
      for (const t of roof) tri(n + t[0], n + t[1], n + t[2]);
      const ms = new Jolt.MeshShapeSettings(verts, idx, new Jolt.PhysicsMaterialList());
      const res = ms.Create();
      if (res.HasError()) { failed++; buildingIds.push(null); continue; }
      const body = add(res.Get(), 0, 0, 0, null, Jolt.EMotionType_Static, L_STATIC); bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
      buildingIds.push(body.GetID()); statics++; tris += n * 2 + roof.length;
      Jolt.destroy(verts); Jolt.destroy(idx);
    }
    const carBox = new Jolt.BoxShape(new Jolt.Vec3(2.25, 0.63, 0.92), 0.05, null);
    for (const c of map.cars) { const body = add(carBox, c[0], 0.82, c[1], Jolt.Quat.prototype.sRotation(new Jolt.Vec3(0, 1, 0), -c[2]), Jolt.EMotionType_Static, L_STATIC); bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate); statics++; }
    for (const t of map.trees) { const body = add(new Jolt.CylinderShape(t[2] / 2, 0.25, 0.05, null), t[0], t[2] / 2, t[1], null, Jolt.EMotionType_Static, L_STATIC); bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate); statics++; }
    ps.OptimizeBroadPhase();
  
    // taxi: wheeled vehicle constraint with engine, gearbox, differential, suspension
    const sp = map.spawns[0]; const hw = 0.95, hh = 0.38, hl = 2.3, wr = 0.33, ww = 0.22;
    const carShape = new Jolt.OffsetCenterOfMassShapeSettings(new Jolt.Vec3(0, -hh, 0), new Jolt.BoxShapeSettings(new Jolt.Vec3(hw, hh, hl))).Create().Get();
    const ccs = new Jolt.BodyCreationSettings(carShape, new Jolt.RVec3(sp[0], 1.0, sp[1]), Jolt.Quat.prototype.sRotation(new Jolt.Vec3(0, 1, 0), sp[2] + Math.PI), Jolt.EMotionType_Dynamic, L_MOVING);
    ccs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia; ccs.mMassPropertiesOverride.mMass = 1450;
    const car = bi.CreateBody(ccs); bi.AddBody(car.GetID(), Jolt.EActivation_Activate);
    const vs = new Jolt.VehicleConstraintSettings(); vs.mMaxPitchRollAngle = 1.05; vs.mWheels.clear();
    const wheels = [];
    for (const [sx, sz, steer] of [[1, 1, 0.6], [-1, 1, 0.6], [1, -1, 0], [-1, -1, 0]]) {
      const w = new Jolt.WheelSettingsWV(); w.mPosition = new Jolt.Vec3(sx * 0.85, -0.9 * hh, sz * 1.35); w.mMaxSteerAngle = steer; w.mMaxHandBrakeTorque = steer ? 0 : 4000;
      w.mRadius = wr; w.mWidth = ww; w.mSuspensionMinLength = 0.2; w.mSuspensionMaxLength = 0.45; vs.mWheels.push_back(w); wheels.push(w);
    }
    const cset = new Jolt.WheeledVehicleControllerSettings(); cset.mEngine.mMaxTorque = 520; cset.mTransmission.mClutchStrength = 10;
    cset.mDifferentials.clear(); const diff = new Jolt.VehicleDifferentialSettings(); diff.mLeftWheel = 2; diff.mRightWheel = 3; cset.mDifferentials.push_back(diff);
    vs.mController = cset;
    const vc = new Jolt.VehicleConstraint(car, vs); vc.SetVehicleCollisionTester(new Jolt.VehicleCollisionTesterCastCylinder(L_MOVING, 0.05));
    ps.AddConstraint(vc); ps.AddStepListener(new Jolt.VehicleConstraintStepListener(vc));
    const ctrl = Jolt.castObject(vc.GetController(), Jolt.WheeledVehicleController);
  
    // props (guns/cans), some thrown at 40 m/s with LinearCast motion quality (Jolt's CCD)
    const dyn = [car];
    for (let i = 0; i < 100; i++) {
      const a = i * 2.399963, r = 3 + (i % 10);
      const shape = i % 2 ? new Jolt.CylinderShape(0.06, 0.033, 0.01, null) : new Jolt.BoxShape(new Jolt.Vec3(0.02, 0.07, 0.11), 0.01, null);
      const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(sp[0] + Math.cos(a) * r, 0.6 + (i % 5) * 0.3, sp[1] + Math.sin(a) * r), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Dynamic, L_MOVING);
      cs.mMotionQuality = Jolt.EMotionQuality_LinearCast; cs.mLinearVelocity = new Jolt.Vec3(Math.cos(a) * (i % 3 === 0 ? 40 : 2), 3, Math.sin(a) * (i % 3 === 0 ? 40 : 2));
      const body = bi.CreateBody(cs); bi.AddBody(body.GetID(), Jolt.EActivation_Activate); dyn.push(body); Jolt.destroy(cs);
    }
    return { jolt, ps, bi, car, vc, ctrl, dyn, statics, tris, failed, buildingIds, buildMs: performance.now() - t0 };
  }
  function controls(step) { const t = step * DT; if (t < 1) return [0, 0, 0, 0]; if (t < 5) return [1, 0, 0, 0]; if (t < 6.5) return [0.6, 0.35, 0, 0]; if (t < 8) return [0, 0, 1, 0]; if (t < 12) return [1, -0.2, 0, 0]; return [1, Math.sin(t) * 0.3, 0, 0]; }function run(S, from, to, times, trace) {
    for (let s = from; s < to; s++) {
      const t0 = performance.now(); const c = controls(s);
      S.ctrl.SetDriverInput(c[0], c[1], c[2], c[3]); S.bi.ActivateBody(S.car.GetID());
      S.jolt.Step(DT, 1);
      if (times) times.push(performance.now() - t0);
      if (trace && s % 60 === 0) { const p = S.car.GetPosition(), v = S.car.GetLinearVelocity(); trace.push([+(s * DT).toFixed(1), +p.GetX().toFixed(2), +p.GetY().toFixed(3), +p.GetZ().toFixed(2), +Math.hypot(v.GetX(), v.GetZ()).toFixed(2)]); }
    }
  }function saveState(S) { // full simulation state as bytes (bodies, contacts, constraints) through a JS-side recorder
    const rec = new Jolt.StateRecorderJS(); const chunks = []; let n = 0;
    rec.WriteBytes = (ptr, len) => { chunks.push(Jolt.HEAPU8.slice(ptr, ptr + len)); n += len; };
    rec.ReadBytes = () => { }; rec.IsEOF = () => false; rec.IsFailed = () => false;
    S.ps.SaveState(rec); Jolt.destroy(rec);
    const buf = new Uint8Array(n); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; } return buf;
  }
  const S = build(); const times = []; run(S, 0, steps, times);
  const bytes = saveState(S); let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) { h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0; h2 = Math.imul(h2 ^ bytes[bytes.length - 1 - i], 0x85ebca6b) >>> 0; }
  const sorted = [...times].sort((a, b) => a - b); const p = S.car.GetPosition();
  return { fullStateHash: h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'), stateBytes: bytes.length, steps, statics: S.statics, dynamicBodies: S.dyn.length, buildMs: +S.buildMs.toFixed(0),
    stepMs: { mean: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(3), p50: +sorted[sorted.length >> 1].toFixed(3), p99: +sorted[Math.floor(sorted.length * 0.99)].toFixed(3) }, taxi: [+p.GetX().toFixed(4), +p.GetY().toFixed(4), +p.GetZ().toFixed(4)] };
}
