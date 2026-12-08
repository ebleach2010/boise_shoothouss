// Where does the Rapier step time go? Variants of static geometry with the same 20 active bodies.
import fs from 'node:fs';
import { ShapeUtils, Vector2 } from 'three';
import R from '@dimforge/rapier3d-compat';
await R.init();
const map = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const variant = process.argv[3];
const world = new R.World({ x: 0, y: -9.81, z: 0 }); world.timestep = 1 / 60;
world.createCollider(R.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0));
let n = 1; const tb = performance.now();
if (variant === 'trimesh' || variant === 'trimesh-fixflags') for (const b of map.buildings) {
  const p = b.p, k = p.length / 2; const v = new Float32Array(k * 6); const idx = [];
  for (let i = 0; i < k; i++) { v.set([p[i * 2], 0, p[i * 2 + 1]], i * 3); v.set([p[i * 2], b.h, p[i * 2 + 1]], (k + i) * 3); const j = (i + 1) % k; idx.push(i, j, k + j, i, k + j, k + i); }
  const c = []; for (let i = 0; i < k; i++) c.push(new Vector2(p[i * 2], p[i * 2 + 1]));
  for (const t of ShapeUtils.triangulateShape(c, [])) idx.push(k + t[0], k + t[1], k + t[2]);
  world.createCollider(variant === 'trimesh-fixflags' ? R.ColliderDesc.trimesh(v, new Uint32Array(idx), R.TriMeshFlags.FIX_INTERNAL_EDGES) : R.ColliderDesc.trimesh(v, new Uint32Array(idx))); n++;
}
if (variant === 'one-trimesh') { // the whole city as ONE trimesh collider
  const V = [], I = []; let base = 0;
  for (const b of map.buildings) { const p = b.p, k = p.length / 2;
    for (let i = 0; i < k; i++) V.push(p[i * 2], 0, p[i * 2 + 1]); for (let i = 0; i < k; i++) V.push(p[i * 2], b.h, p[i * 2 + 1]);
    for (let i = 0; i < k; i++) { const j = (i + 1) % k; I.push(base + i, base + j, base + k + j, base + i, base + k + j, base + k + i); }
    const c = []; for (let i = 0; i < k; i++) c.push(new Vector2(p[i * 2], p[i * 2 + 1]));
    for (const t of ShapeUtils.triangulateShape(c, [])) I.push(base + k + t[0], base + k + t[1], base + k + t[2]); base += k * 2; }
  world.createCollider(R.ColliderDesc.trimesh(new Float32Array(V), new Uint32Array(I))); n++;
}
if (variant === 'wall-cuboids') for (const b of map.buildings) { // one thin box per footprint edge (no roofs)
  const p = b.p, k = p.length / 2;
  for (let i = 0; i < k; i++) { const j = (i + 1) % k; const ax = p[i * 2], az = p[i * 2 + 1], bx = p[j * 2], bz = p[j * 2 + 1]; const len = Math.hypot(bx - ax, bz - az); if (len < 0.05) continue; const yaw = Math.atan2(bz - az, bx - ax);
    world.createCollider(R.ColliderDesc.cuboid(len / 2, b.h / 2, 0.15).setTranslation((ax + bx) / 2, b.h / 2, (az + bz) / 2).setRotation({ x: 0, y: -Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })); n++; } }
if (variant === 'hulls') for (const b of map.buildings) { // convex hull of each prism (wrong for concave footprints, cheap)
  const p = b.p, k = p.length / 2; const v = new Float32Array(k * 6);
  for (let i = 0; i < k; i++) { v.set([p[i * 2], 0, p[i * 2 + 1]], i * 3); v.set([p[i * 2], b.h, p[i * 2 + 1]], (k + i) * 3); }
  const d = R.ColliderDesc.convexHull(v); if (d) { world.createCollider(d); n++; } }

if (variant === 'trimesh-one-fixed-body') { const fb = world.createRigidBody(R.RigidBodyDesc.fixed()); for (const b of map.buildings) {
  const p = b.p, k = p.length / 2; const v = new Float32Array(k * 6); const idx = [];
  for (let i = 0; i < k; i++) { v.set([p[i * 2], 0, p[i * 2 + 1]], i * 3); v.set([p[i * 2], b.h, p[i * 2 + 1]], (k + i) * 3); const j = (i + 1) % k; idx.push(i, j, k + j, i, k + j, k + i); }
  const c = []; for (let i = 0; i < k; i++) c.push(new Vector2(p[i * 2], p[i * 2 + 1]));
  for (const t of ShapeUtils.triangulateShape(c, [])) idx.push(k + t[0], k + t[1], k + t[2]);
  world.createCollider(R.ColliderDesc.trimesh(v, new Uint32Array(idx)), fb); n++; } }
if (variant.startsWith('chunks')) { // one trimesh per CH-metre chunk (by building centroid), like the renderer's 160 m chunks
  const CH = Number(variant.split('-')[1] || 160); const chunks = new Map();
  for (const b of map.buildings) { const p = b.p, k = p.length / 2; let cx = 0, cz = 0; for (let i = 0; i < k; i++) { cx += p[i * 2]; cz += p[i * 2 + 1]; } cx /= k; cz /= k;
    const key = Math.floor(cx / CH) + ',' + Math.floor(cz / CH); let ch = chunks.get(key); if (!ch) chunks.set(key, ch = { V: [], I: [], base: 0 });
    for (let i = 0; i < k; i++) ch.V.push(p[i * 2], 0, p[i * 2 + 1]); for (let i = 0; i < k; i++) ch.V.push(p[i * 2], b.h, p[i * 2 + 1]);
    for (let i = 0; i < k; i++) { const j = (i + 1) % k; ch.I.push(ch.base + i, ch.base + j, ch.base + k + j, ch.base + i, ch.base + k + j, ch.base + k + i); }
    const c = []; for (let i = 0; i < k; i++) c.push(new Vector2(p[i * 2], p[i * 2 + 1]));
    for (const t of ShapeUtils.triangulateShape(c, [])) ch.I.push(ch.base + k + t[0], ch.base + k + t[1], ch.base + k + t[2]); ch.base += k * 2; }
  let worst = 0; for (const ch of chunks.values()) { const t0 = performance.now(); world.createCollider(R.ColliderDesc.trimesh(new Float32Array(ch.V), new Uint32Array(ch.I))); worst = Math.max(worst, performance.now() - t0); n++; }
  globalThis.worstChunkBuildMs = worst; }
const buildMs = performance.now() - tb;
const dyn = [];
for (let i = 0; i < 20; i++) { const s = map.spawns[i % map.spawns.length];
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(s[0] + (i % 5) * 1.5, 1 + (i % 3), s[1] + Math.floor(i / 5) * 1.5).setLinvel(Math.sin(i) * 8, 0, Math.cos(i) * 8).setCanSleep(false));
  world.createCollider((i % 3 === 0 ? R.ColliderDesc.cuboid(0.5, 0.5, 0.5) : i % 3 === 1 ? R.ColliderDesc.capsule(0.5, 0.3) : R.ColliderDesc.ball(0.4)).setDensity(200), body); dyn.push(body); }
const N = 600; const t = new Float64Array(N);
for (let s = 0; s < N; s++) { if (s % 45 === 0) dyn.forEach((b, i) => b.applyImpulse({ x: Math.sin(s * 0.37 + i) * 300, y: 250, z: Math.cos(s * 0.11 + i * 2) * 300 }, true)); const t0 = performance.now(); world.step(); t[s] = performance.now() - t0; }
const a = Array.from(t).slice(1); a.sort((x, y) => x - y); const mean = a.reduce((x, y) => x + y, 0) / a.length;
console.log(JSON.stringify({ variant, colliders: n, buildMs: +buildMs.toFixed(0), firstStepMs: +t[0].toFixed(1), meanMs: +mean.toFixed(3), p50: +a[a.length >> 1].toFixed(3), p95: +a[Math.floor(a.length * 0.95)].toFixed(3), p99: +a[Math.floor(a.length * 0.99)].toFixed(3), max: +a[a.length - 1].toFixed(3), rssMB: Math.round(process.memoryUsage().rss / 1048576), worstChunkBuildMs: globalThis.worstChunkBuildMs && +globalThis.worstChunkBuildMs.toFixed(2) }));
