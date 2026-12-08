import RAPIER from '@dimforge/rapier3d-compat';
await RAPIER.init();
const w = new RAPIER.World({x:0,y:0,z:0});
const a = w.createRigidBody(RAPIER.RigidBodyDesc.fixed()), b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0,1,0).setRotation({x:Math.sin(0.5),y:0,z:0,w:Math.cos(0.5)}));
w.createCollider(RAPIER.ColliderDesc.cuboid(0.1,0.5,0.1).setMass(5), b);
const j = w.createImpulseJoint(RAPIER.JointData.spherical({x:0,y:0.5,z:0},{x:0,y:-0.5,z:0}), a, b, true);
console.log('type() =', j.type(), RAPIER.JointType[j.type()], '| has rawSet.jointConfigureMotorPosition:', typeof j.rawSet?.jointConfigureMotorPosition);
const raw = Object.keys(RAPIER).filter(k=>/RawJointAxis/.test(k)); console.log('RawJointAxis export:', raw);
let ok = false;
try { for (const ax of [3,4,5]) j.rawSet.jointConfigureMotorPosition(j.handle, ax, 0, 400, 40); ok = true; } catch (e) { console.log('raw motor call failed:', e.message); }
const ang = () => { const r = b.rotation(); return 2*Math.acos(Math.min(1,Math.abs(r.w))); };
console.log('initial angle rad', ang().toFixed(3));
for (let i=0;i<240;i++) w.step();
console.log('raw motor workaround ok:', ok, '| angle after 4 s (should approach 0 if motor works):', ang().toFixed(4));
