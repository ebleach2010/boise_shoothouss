// Judge probe: is there a defensible scale strategy for Jolt active ragdolls from 0.15 m to 390 m?
// Compare default settings vs Froude-scaled settings (motor frequency ~ 1/sqrt(s), tolerances ~ s, shove ~ sqrt(s)), plus sub-stepping.
import { createRequire } from 'node:module';
const require = createRequire('/tmp/claude-0/s/403591834359/scratchpad/audit/engine-keep/phys/');
const initJolt = require('jolt-physics/wasm-compat');
const Jolt = await (initJolt.default || initJolt)();
const L_STATIC = 0, L_MOVING = 1, DT = 1 / 60;
function world(tolScale) {
  const s = new Jolt.JoltSettings();
  const of = new Jolt.ObjectLayerPairFilterTable(2); of.EnableCollision(L_STATIC, L_MOVING); of.EnableCollision(L_MOVING, L_MOVING);
  const bpi = new Jolt.BroadPhaseLayerInterfaceTable(2, 2); bpi.MapObjectToBroadPhaseLayer(L_STATIC, new Jolt.BroadPhaseLayer(0)); bpi.MapObjectToBroadPhaseLayer(L_MOVING, new Jolt.BroadPhaseLayer(1));
  s.mObjectLayerPairFilter = of; s.mBroadPhaseLayerInterface = bpi; s.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bpi, 2, of, 2);
  const jolt = new Jolt.JoltInterface(s); const ps = jolt.GetPhysicsSystem(), bi = ps.GetBodyInterface();
  let applied = null;
  if (tolScale !== 1) { const st = ps.GetPhysicsSettings(); st.mPenetrationSlop = 0.02 * tolScale; st.mSpeculativeContactDistance = 0.02 * tolScale; if ('mLinearCastThreshold' in st) {} ps.SetPhysicsSettings(st); const b = ps.GetPhysicsSettings(); applied = { slop: +b.mPenetrationSlop.toFixed(5), spec: +b.mSpeculativeContactDistance.toFixed(5) }; }
  const g = bi.CreateBody(new Jolt.BodyCreationSettings(new Jolt.BoxShape(new Jolt.Vec3(4000, 0.5, 4000), 0.05, null), new Jolt.RVec3(0, -0.5, 0), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, L_STATIC));
  bi.AddBody(g.GetID(), Jolt.EActivation_DontActivate);
  return { jolt, ps, bi, applied };
}
const PARTS = [
  ['pelvis', -1, [0, 1.00, 0], 0.08, 0.14, 12, null], ['spine', 0, [0, 1.32, 0], 0.12, 0.15, 22, [0, 1.12, 0]], ['head', 1, [0, 1.68, 0], 0.03, 0.11, 5, [0, 1.56, 0]],
  ['thighL', 0, [-0.10, 0.66, 0], 0.16, 0.07, 8, [-0.10, 0.90, 0]], ['thighR', 0, [0.10, 0.66, 0], 0.16, 0.07, 8, [0.10, 0.90, 0]],
  ['shinL', 3, [-0.10, 0.22, 0], 0.15, 0.06, 4.5, [-0.10, 0.44, 0]], ['shinR', 4, [0.10, 0.22, 0], 0.15, 0.06, 4.5, [0.10, 0.44, 0]],
];
function makeRagdoll(W, scale, motorHz) {
  const sk = new Jolt.Skeleton(); for (const p of PARTS) sk.AddJoint(new Jolt.JPHString(p[0], p[0].length), p[1]);
  const rs = new Jolt.RagdollSettings(); rs.mSkeleton = sk; rs.mParts.resize(PARTS.length);
  let motorInfo = null;
  PARTS.forEach((p, i) => {
    const part = rs.mParts.at(i);
    const convex = Math.min(0.05, p[4] * scale * 0.5);
    part.SetShape(new Jolt.CapsuleShape(p[3] * scale, p[4] * scale, null));
    part.mPosition = new Jolt.RVec3(p[2][0] * scale, p[2][1] * scale, p[2][2] * scale); part.mRotation = new Jolt.Quat(0, 0, 0, 1);
    part.mMotionType = Jolt.EMotionType_Dynamic; part.mObjectLayer = L_MOVING;
    part.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia; part.mMassPropertiesOverride.mMass = p[5] * scale ** 3;
    if (p[6]) {
      const c = new Jolt.SwingTwistConstraintSettings(); c.mSpace = Jolt.EConstraintSpace_WorldSpace;
      const jp = new Jolt.RVec3(p[6][0] * scale, p[6][1] * scale, p[6][2] * scale); c.mPosition1 = jp; c.mPosition2 = jp;
      c.mTwistAxis1 = new Jolt.Vec3(0, -1, 0); c.mTwistAxis2 = new Jolt.Vec3(0, -1, 0); c.mPlaneAxis1 = new Jolt.Vec3(1, 0, 0); c.mPlaneAxis2 = new Jolt.Vec3(1, 0, 0);
      c.mNormalHalfConeAngle = 0.9; c.mPlaneHalfConeAngle = 0.9; c.mTwistMinAngle = -0.4; c.mTwistMaxAngle = 0.4;
      if (motorHz) { for (const ms of [c.mSwingMotorSettings, c.mTwistMotorSettings]) { ms.mSpringSettings.mFrequency = motorHz; ms.mSpringSettings.mDamping = 1.0; } }
      motorInfo = { hz: +c.mSwingMotorSettings.mSpringSettings.mFrequency.toFixed(2), damping: +c.mSwingMotorSettings.mSpringSettings.mDamping.toFixed(2) };
      part.mToParent = c;
    }
  });
  rs.Stabilize(); rs.DisableParentChildCollisions(); rs.CalculateBodyIndexToConstraintIndex();
  const rag = rs.CreateRagdoll(0, 0, W.ps); rag.AddToPhysicsSystem(Jolt.EActivation_Activate);
  return { rag, sk, motorInfo };
}
function trial({ scale, motors, froude, substeps = 1, label, tolOverride }) {
  const W = world(tolOverride ?? (froude ? scale : 1)); const baseHz = 2.0;
  const { rag, sk, motorInfo } = makeRagdoll(W, scale, froude ? baseHz / Math.sqrt(scale) : 0);
  const target = new Jolt.SkeletonPose(); target.SetSkeleton(sk); rag.GetPose(target); target.CalculateJointStates();
  const tq = []; for (let i = 0; i < PARTS.length; i++) { const r = target.GetJoint(i).mRotation; tq.push([r.GetX(), r.GetY(), r.GetZ(), r.GetW()]); }
  const cur = new Jolt.SkeletonPose(); cur.SetSkeleton(sk);
  const poseError = () => { rag.GetPose(cur); cur.CalculateJointStates(); let e = 0; for (let i = 1; i < PARTS.length; i++) { const r = cur.GetJoint(i).mRotation; const d = Math.abs(r.GetX() * tq[i][0] + r.GetY() * tq[i][1] + r.GetZ() * tq[i][2] + r.GetW() * tq[i][3]); e += 2 * Math.acos(Math.min(1, d)); } return e / (PARTS.length - 1); };
  const pos = new Jolt.RVec3(0, 0, 0), rot = new Jolt.Quat(0, 0, 0, 1); let finite = true, peak = 0, minY = Infinity, sumErr = 0, n = 0; const t0 = performance.now();
  // Froude similarity: a figure of size s has time scale sqrt(s). Run each trial for the same number of *similar* seconds so results are comparable.
  const simSeconds = 8 * Math.sqrt(scale), shoveAt = 0.5 * Math.sqrt(scale); const steps = Math.max(60, Math.round(simSeconds / DT)); const shoveStep = Math.max(2, Math.round(shoveAt / DT));
  for (let s = 0; s < steps; s++) {
    if (motors) rag.DriveToPoseUsingMotors(target);
    if (s === shoveStep) rag.AddLinearVelocity(new Jolt.Vec3(7 * Math.sqrt(scale), 2.5 * Math.sqrt(scale), 0));
    W.jolt.Step(DT, substeps);
    const e = poseError(); rag.GetRootTransform(pos, rot); const y = pos.GetY() / scale; if (!Number.isFinite(e + y)) { finite = false; break; }
    if (s > shoveStep) { peak = Math.max(peak, e); minY = Math.min(minY, y); if (s > steps * 0.6) { sumErr += e; n++; } }
  }
  const ms = (performance.now() - t0) / steps;
  rag.RemoveFromPhysicsSystem(); Jolt.destroy(W.jolt);
  return { label, scale: +scale.toFixed(4), heightM: +(1.79 * scale).toFixed(3), motors, froude, substeps, steps, motorHz: motorInfo?.hz, tol: W.applied, finite, peakJointErrRad: +peak.toFixed(3), settledMeanJointErrRad: n ? +(sumErr / n).toFixed(3) : null, minPelvisHeightNormalised: +minY.toFixed(3), msPerStep: +ms.toFixed(4) };
}
const S6 = 0.1524 / 1.7;
const cases = [];
for (const scale of [1, S6, 16, 218]) {
  cases.push({ scale, motors: false, froude: false, label: 'limp, defaults' });
  cases.push({ scale, motors: true, froude: false, label: 'motors, defaults' });
  cases.push({ scale, motors: true, froude: true, label: 'motors, Froude-scaled' });
  if (scale < 1) cases.push({ scale, motors: true, froude: true, substeps: 4, label: 'motors, Froude-scaled, 4 substeps' });
}
if (process.argv.includes('--shared-tol')) { cases.length = 0; for (const scale of [1, S6, 16, 218]) cases.push({ scale, motors: true, froude: true, tolOverride: S6, label: 'motors Froude, ONE world tolerance (six-inch)' }); }
for (const c of cases) { try { console.log(JSON.stringify(trial(c))); } catch (e) { console.log(JSON.stringify({ ...c, error: String(e && e.stack || e).slice(0, 300) })); } }
