// Jolt (WASM) feasibility probe on the REAL Boise map: static buildings + 20 dynamic bodies kept in motion.
// Usage: node jolt_bench.mjs <mapFile> [--chunks] [--rollback] [--json out.json]
import fs from 'node:fs';
import crypto from 'node:crypto';
import { ShapeUtils, Vector2 } from 'three';
import initJolt from 'jolt-physics/wasm-compat';

const mapFile = process.argv[2];
const chunksMode = process.argv.includes('--chunks');
const doRollback = process.argv.includes('--rollback');
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const t0i = performance.now();
const Jolt = await initJolt();
const initMs = performance.now() - t0i;
const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
const DT = 1 / 60, L_STATIC = 0, L_MOVING = 1;
const mulberry32 = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

function setup() {
  const settings = new Jolt.JoltSettings();
  settings.mMaxBodies = 20000; settings.mMaxBodyPairs = 65536; settings.mMaxContactConstraints = 20000;
  const objFilter = new Jolt.ObjectLayerPairFilterTable(2); objFilter.EnableCollision(L_STATIC, L_MOVING); objFilter.EnableCollision(L_MOVING, L_MOVING);
  const bpI = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpI.MapObjectToBroadPhaseLayer(L_STATIC, new Jolt.BroadPhaseLayer(0)); bpI.MapObjectToBroadPhaseLayer(L_MOVING, new Jolt.BroadPhaseLayer(1));
  settings.mObjectLayerPairFilter = objFilter; settings.mBroadPhaseLayerInterface = bpI;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2);
  const jolt = new Jolt.JoltInterface(settings); Jolt.destroy(settings);
  const sys = jolt.GetPhysicsSystem(); const bi = sys.GetBodyInterface();
  const stats = { staticBodies: 0, tris: 0 };
  const addStatic = (shape, x, y, z) => { const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(x, y, z), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, L_STATIC); const b = bi.CreateBody(cs); bi.AddBody(b.GetID(), Jolt.EActivation_DontActivate); Jolt.destroy(cs); stats.staticBodies++; };
  addStatic(new Jolt.BoxShape(new Jolt.Vec3(2000, 0.5, 2000), 0.05, null), 0, -0.5, 0);
  const meshFrom = (V, I) => {
    const verts = new Jolt.VertexList(); const tris = new Jolt.IndexedTriangleList();
    verts.resize(V.length / 3); tris.resize(I.length / 3);
    for (let i = 0; i < V.length / 3; i++) { const v = verts.at(i); v.x = V[i * 3]; v.y = V[i * 3 + 1]; v.z = V[i * 3 + 2]; }
    for (let i = 0; i < I.length / 3; i++) { const t = tris.at(i); t.set_mIdx(0, I[i * 3]); t.set_mIdx(1, I[i * 3 + 1]); t.set_mIdx(2, I[i * 3 + 2]); t.mMaterialIndex = 0; }
    const ms = new Jolt.MeshShapeSettings(verts, tris, new Jolt.PhysicsMaterialList());
    const res = ms.Create(); if (res.HasError()) throw new Error('mesh: ' + res.GetError().c_str());
    const shape = res.Get(); Jolt.destroy(verts); Jolt.destroy(tris); stats.tris += I.length / 3; return shape;
  };
  const prism = (ch, pts, y0, y1) => { const n = pts.length / 2, base = ch.V.length / 3;
    for (let i = 0; i < n; i++) ch.V.push(pts[i * 2], y0, pts[i * 2 + 1]); for (let i = 0; i < n; i++) ch.V.push(pts[i * 2], y1, pts[i * 2 + 1]);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; ch.I.push(base + i, base + j, base + n + j, base + i, base + n + j, base + n + i); }
    const c = []; for (let i = 0; i < n; i++) c.push(new Vector2(pts[i * 2], pts[i * 2 + 1]));
    for (const t of ShapeUtils.triangulateShape(c, [])) ch.I.push(base + n + t[0], base + n + t[1], base + n + t[2]); };
  const CH = 160; const chunks = new Map(); let skipped = 0;
  for (const b of map.buildings) { const p = b.p, n = p.length / 2;
    if (chunksMode) { let cx = 0, cz = 0; for (let i = 0; i < n; i++) { cx += p[i * 2]; cz += p[i * 2 + 1]; } const key = Math.floor(cx / n / CH) + ',' + Math.floor(cz / n / CH); let ch = chunks.get(key); if (!ch) chunks.set(key, ch = { V: [], I: [] }); prism(ch, p, 0, b.h); }
    else { const one = { V: [], I: [] }; prism(one, p, 0, b.h); try { addStatic(meshFrom(one.V, one.I), 0, 0, 0); } catch { skipped++; } } }
  let worst = 0; for (const ch of chunks.values()) { const t = performance.now(); addStatic(meshFrom(ch.V, ch.I), 0, 0, 0); worst = Math.max(worst, performance.now() - t); }
  if (chunks.size) stats.worstChunkBuildMs = +worst.toFixed(2); stats.skippedMeshes = skipped;
  sys.OptimizeBroadPhase();
  // 20 dynamic bodies, same recipe as the Rapier s1 run
  const rnd = mulberry32(81863); const dyn = [];
  for (let i = 0; i < 20; i++) { const s = map.spawns[i % map.spawns.length];
    const x = s[0] + (rnd() - 0.5) * 6, y = 1 + rnd() * 3, z = s[1] + (rnd() - 0.5) * 6, vx = (rnd() - 0.5) * 20, vz = (rnd() - 0.5) * 20; const kind = i % 3;
    const shape = kind === 0 ? new Jolt.BoxShape(new Jolt.Vec3(0.5, 0.5, 0.5), 0.05, null) : kind === 1 ? new Jolt.CapsuleShape(0.5, 0.3, null) : new Jolt.SphereShape(0.4, null);
    const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(x, y, z), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Dynamic, L_MOVING);
    cs.mAllowSleeping = false; cs.mRestitution = 0.2; cs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia; cs.mMassPropertiesOverride.mMass = 200;
    const b = bi.CreateBody(cs); bi.AddBody(b.GetID(), Jolt.EActivation_Activate); bi.SetLinearVelocity(b.GetID(), new Jolt.Vec3(vx, 0, vz)); Jolt.destroy(cs); dyn.push(b); }
  return { jolt, sys, bi, dyn, stats };
}
const f32 = new Float32Array(13);
const hashState = (h, dyn) => { for (const b of dyn) { const p = b.GetPosition(), r = b.GetRotation(), v = b.GetLinearVelocity(), w = b.GetAngularVelocity();
  f32[0] = p.GetX(); f32[1] = p.GetY(); f32[2] = p.GetZ(); f32[3] = r.GetX(); f32[4] = r.GetY(); f32[5] = r.GetZ(); f32[6] = r.GetW(); f32[7] = v.GetX(); f32[8] = v.GetY(); f32[9] = v.GetZ(); f32[10] = w.GetX(); f32[11] = w.GetY(); f32[12] = w.GetZ(); h.update(new Uint8Array(f32.buffer)); } };
const imp = new Jolt.Vec3(0, 0, 0);
const drive = (W, s) => { if (s % 45 === 0) W.dyn.forEach((b, i) => { imp.Set(Math.sin(s * 0.37 + i) * 300, 250, Math.cos(s * 0.11 + i * 2) * 300); W.bi.AddImpulse(b.GetID(), imp); }); };

const tb = performance.now(); const W = setup(); const buildMs = performance.now() - tb;
const STEPS = 900; const times = new Float64Array(STEPS); const chain = crypto.createHash('sha256'); const tail = crypto.createHash('sha256');
let rec = null, saveMs = 0, saveBytes = 0;
for (let s = 0; s < STEPS; s++) {
  if (s === 300 && doRollback) { const t = performance.now(); rec = new Jolt.StateRecorderImpl(); W.sys.SaveState(rec); saveMs = performance.now() - t; }
  drive(W, s); const t0 = performance.now(); W.jolt.Step(DT, 1); times[s] = performance.now() - t0; hashState(chain, W.dyn); if (s >= 300) hashState(tail, W.dyn);
}
const sorted = Array.from(times).sort((a, b) => a - b); const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]; const mean = Array.from(times).reduce((a, b) => a + b, 0) / STEPS;
const result = { engine: 'jolt-physics 1.1.2 (wasm-compat, single thread)', mode: chunksMode ? 'chunks' : 'per-building', node: process.version, electron: process.versions.electron, initMs: +initMs.toFixed(1), buildMs: +buildMs.toFixed(1), stats: W.stats, dynamicBodies: W.dyn.length,
  stepMs: { mean: +mean.toFixed(4), p50: +q(0.5).toFixed(4), p95: +q(0.95).toFixed(4), p99: +q(0.99).toFixed(4), max: +sorted[sorted.length - 1].toFixed(4) }, rssMB: Math.round(process.memoryUsage().rss / 1048576),
  hash: chain.digest('hex'), fellThrough: W.dyn.filter((b) => b.GetPosition().GetY() < -2).length };
if (rec) {
  // Rollback: rewind the SAME world to the step-300 state and re-simulate 300..899; must reproduce the original tail bit for bit.
  const t = performance.now(); rec.Rewind?.(); const ok = W.sys.RestoreState(rec); const restoreMs = performance.now() - t;
  const re = crypto.createHash('sha256'); for (let s = 300; s < STEPS; s++) { drive(W, s); W.jolt.Step(DT, 1); hashState(re, W.dyn); }
  result.rollback = { saveMs: +saveMs.toFixed(3), restoreMs: +restoreMs.toFixed(3), restoreOk: ok, bitExact: re.digest('hex') === tail.digest('hex') };
}
console.log(JSON.stringify(result, null, 1)); if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(result, null, 1));
