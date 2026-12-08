// Probe: can an ACTIVE ragdoll (physics joints driven toward a target pose by motors) be built and run from JS on Jolt WASM?
// Two runs of the same 7-part clay figure hit by a car-like impulse: motors ON (drive to pose) vs motors OFF (limp).
import initJolt from 'jolt-physics/wasm-compat';
const Jolt = await initJolt();
const L_STATIC = 0, L_MOVING = 1, DT = 1 / 60;
function world() {
  const s = new Jolt.JoltSettings();
  const of = new Jolt.ObjectLayerPairFilterTable(2); of.EnableCollision(L_STATIC, L_MOVING); of.EnableCollision(L_MOVING, L_MOVING);
  const bpi = new Jolt.BroadPhaseLayerInterfaceTable(2, 2); bpi.MapObjectToBroadPhaseLayer(L_STATIC, new Jolt.BroadPhaseLayer(0)); bpi.MapObjectToBroadPhaseLayer(L_MOVING, new Jolt.BroadPhaseLayer(1));
  s.mObjectLayerPairFilter = of; s.mBroadPhaseLayerInterface = bpi; s.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bpi, 2, of, 2);
  const jolt = new Jolt.JoltInterface(s); const ps = jolt.GetPhysicsSystem(), bi = ps.GetBodyInterface();
  const g = bi.CreateBody(new Jolt.BodyCreationSettings(new Jolt.BoxShape(new Jolt.Vec3(2000, 0.5, 2000), 0.05, null), new Jolt.RVec3(0, -0.5, 0), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, L_STATIC));
  bi.AddBody(g.GetID(), Jolt.EActivation_DontActivate);
  return { jolt, ps, bi };
}
// name, parent, centre (x,y,z), capsule half-height, radius, mass, joint position (to parent)
const PARTS = [
  ['pelvis', -1, [0, 1.00, 0], 0.08, 0.14, 12, null], ['spine', 0, [0, 1.32, 0], 0.12, 0.15, 22, [0, 1.12, 0]], ['head', 1, [0, 1.68, 0], 0.03, 0.11, 5, [0, 1.56, 0]],
  ['thighL', 0, [-0.10, 0.66, 0], 0.16, 0.07, 8, [-0.10, 0.90, 0]], ['thighR', 0, [0.10, 0.66, 0], 0.16, 0.07, 8, [0.10, 0.90, 0]],
  ['shinL', 3, [-0.10, 0.22, 0], 0.15, 0.06, 4.5, [-0.10, 0.44, 0]], ['shinR', 4, [0.10, 0.22, 0], 0.15, 0.06, 4.5, [0.10, 0.44, 0]],
];
function makeRagdoll(W, scale) {
  const sk = new Jolt.Skeleton(); for (const p of PARTS) sk.AddJoint(new Jolt.JPHString(p[0], p[0].length), p[1]);
  const rs = new Jolt.RagdollSettings(); rs.mSkeleton = sk; rs.mParts.resize(PARTS.length);
  PARTS.forEach((p, i) => {
    const part = rs.mParts.at(i);
    part.SetShape(new Jolt.CapsuleShape(p[3] * scale, p[4] * scale, null));
    part.mPosition = new Jolt.RVec3(p[2][0] * scale, p[2][1] * scale, p[2][2] * scale); part.mRotation = new Jolt.Quat(0, 0, 0, 1);
    part.mMotionType = Jolt.EMotionType_Dynamic; part.mObjectLayer = L_MOVING;
    part.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia; part.mMassPropertiesOverride.mMass = p[5] * scale ** 3;
    if (p[6]) {
      const c = new Jolt.SwingTwistConstraintSettings(); c.mSpace = Jolt.EConstraintSpace_WorldSpace;
      const jp = new Jolt.RVec3(p[6][0] * scale, p[6][1] * scale, p[6][2] * scale); c.mPosition1 = jp; c.mPosition2 = jp;
      c.mTwistAxis1 = new Jolt.Vec3(0, -1, 0); c.mTwistAxis2 = new Jolt.Vec3(0, -1, 0); c.mPlaneAxis1 = new Jolt.Vec3(1, 0, 0); c.mPlaneAxis2 = new Jolt.Vec3(1, 0, 0);
      c.mNormalHalfConeAngle = 0.9; c.mPlaneHalfConeAngle = 0.9; c.mTwistMinAngle = -0.4; c.mTwistMaxAngle = 0.4;
      part.mToParent = c;
    }
  });
  const stab = rs.Stabilize(); rs.DisableParentChildCollisions(); rs.CalculateBodyIndexToConstraintIndex();
  const rag = rs.CreateRagdoll(0, 0, W.ps); rag.AddToPhysicsSystem(Jolt.EActivation_Activate);
  return { rag, sk, stab };
}
function trial(motors, scale) {
  const W = world(); const { rag, sk, stab } = makeRagdoll(W, scale);
  const target = new Jolt.SkeletonPose(); target.SetSkeleton(sk); rag.GetPose(target); target.CalculateJointStates(); // bind pose = animation target
  const tq = []; for (let i = 0; i < PARTS.length; i++) { const r = target.GetJoint(i).mRotation; tq.push([r.GetX(), r.GetY(), r.GetZ(), r.GetW()]); }
  const cur = new Jolt.SkeletonPose(); cur.SetSkeleton(sk);
  const poseError = () => { rag.GetPose(cur); cur.CalculateJointStates(); let e = 0; for (let i = 1; i < PARTS.length; i++) { const r = cur.GetJoint(i).mRotation; const d = Math.abs(r.GetX() * tq[i][0] + r.GetY() * tq[i][1] + r.GetZ() * tq[i][2] + r.GetW() * tq[i][3]); e += 2 * Math.acos(Math.min(1, d)); } return e / (PARTS.length - 1); };
  const pos = new Jolt.RVec3(0, 0, 0), rot = new Jolt.Quat(0, 0, 0, 1); const log = []; let finite = true, maxErr = 0;
  for (let s = 0; s < 480; s++) {
    if (motors) rag.DriveToPoseUsingMotors(target);
    if (s === 30) rag.AddLinearVelocity(new Jolt.Vec3(7 * Math.sqrt(scale), 2.5 * Math.sqrt(scale), 0)); // sideways shove, like a glancing car strike (speed scaled with sqrt(size))
    W.jolt.Step(DT, 1);
    const e = poseError(); if (s > 30) maxErr = Math.max(maxErr, e);
    if (s % 120 === 119) { rag.GetRootTransform(pos, rot); const y = pos.GetY(), x = pos.GetX(); if (!Number.isFinite(x + y + e)) finite = false; log.push({ t: +((s + 1) * DT).toFixed(1), rootX: +x.toFixed(3), rootY: +y.toFixed(3), meanJointErrRad: +e.toFixed(3) }); }
  }
  return { motors, scale, stabilizeOk: stab, bodies: rag.GetBodyCount(), constraints: rag.GetConstraintCount(), finite, peakJointErrRad: +maxErr.toFixed(3), log };
}
const out = [];
for (const scale of [1, 0.1524 / 1.7, 16]) for (const motors of [true, false]) { try { out.push(trial(motors, scale)); } catch (e) { out.push({ motors, scale, error: String(e).slice(0, 200) }); } }
for (const r of out) console.log(JSON.stringify(r));
