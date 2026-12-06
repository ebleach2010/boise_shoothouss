// Environment-neutral physics scenario (no Node or DOM APIs) so the SAME code can be run in Node (server role)
// and in Chromium (client role) and the resulting world-state hashes compared bit for bit.
export function runScenario(RAPIER, map, triangulate, opts = {}) {
  const HZ = opts.hz ?? 60, DT = 1 / HZ, STEPS = opts.steps ?? 600, R = opts.radius ?? Infinity;
  const now = () => performance.now();
  const yawQuat = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
  const sp = map.spawns[0];
  const near = (x, z) => Math.hypot(x - sp[0], z - sp[1]) <= R;
  const t0 = now();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }); world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(2500, 0.5, 2500).setTranslation(0, -0.5, 0).setFriction(1.0));
  let statics = 1, tris = 0;
  for (const b of map.buildings) {
    const p = b.p, n = p.length / 2;
    if (!near(p[0], p[1])) continue;
    const verts = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) { verts[i * 3] = p[i * 2]; verts[i * 3 + 1] = -0.5; verts[i * 3 + 2] = p[i * 2 + 1]; verts[(n + i) * 3] = p[i * 2]; verts[(n + i) * 3 + 1] = b.h; verts[(n + i) * 3 + 2] = p[i * 2 + 1]; }
    const idx = []; for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(i, j, n + j, i, n + j, n + i); }
    for (const t of triangulate(p)) idx.push(n + t[0], n + t[1], n + t[2]);
    world.createCollider(RAPIER.ColliderDesc.trimesh(verts, new Uint32Array(idx))); statics++; tris += idx.length / 3;
  }
  for (const c of map.cars) if (near(c[0], c[1])) { world.createCollider(RAPIER.ColliderDesc.cuboid(2.25, 0.63, 0.92).setTranslation(c[0], 0.82, c[1]).setRotation(yawQuat(-c[2]))); statics++; }
  for (const t of map.trees) if (near(t[0], t[1])) { world.createCollider(RAPIER.ColliderDesc.cylinder(t[2] / 2, 0.25).setTranslation(t[0], t[2] / 2, t[1])); statics++; }
  const dyn = [];
  const WHEELS = [[-0.85, -0.35, -1.35], [0.85, -0.35, -1.35], [-0.85, -0.35, 1.35], [0.85, -0.35, 1.35]];
  const taxis = [];
  for (let k = 0; k < 4; k++) {
    const a = k * 1.5708, x = sp[0] + Math.cos(a) * k * 9, z = sp[1] + Math.sin(a) * k * 9;
    const ch = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, 0.95, z).setRotation(yawQuat(sp[2] + k)).setCanSleep(false).setCcdEnabled(true));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.95, 0.38, 2.3).setMass(1450).setFriction(0.4), ch);
    const vc = world.createVehicleController(ch); vc.indexUpAxis = 1; vc.setIndexForwardAxis = 2;
    for (let i = 0; i < 4; i++) { const w = WHEELS[i]; vc.addWheel({ x: w[0], y: w[1], z: w[2] }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.32, 0.33); vc.setWheelSuspensionStiffness(i, 28); vc.setWheelMaxSuspensionTravel(i, 0.25); vc.setWheelSuspensionCompression(i, 2.8); vc.setWheelSuspensionRelaxation(i, 3.6); vc.setWheelFrictionSlip(i, 2.2); }
    dyn.push(ch); taxis.push({ ch, vc });
  }
  const fx = -Math.sin(sp[2]), fz = -Math.cos(sp[2]);
  (opts.scales ?? [0.1524 / 1.7, 1, 1, 1]).forEach((s, i) => {
    const x = sp[0] + fx * (6 + i * 5) + i * 0.7, z = sp[1] + fz * (6 + i * 5), parts = {};
    const part = (name, hx, hy, hz, px, py, pz, mass) => { const rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x + px * s, py * s + 0.02 * s, z + pz * s).setCcdEnabled(s < 0.5)); world.createCollider(RAPIER.ColliderDesc.cuboid(hx * s, hy * s, hz * s).setMass(mass * s * s * s).setFriction(0.9), rb); parts[name] = { rb, p: [px, py, pz] }; dyn.push(rb); };
    part('pelvis', 0.16, 0.10, 0.10, 0, 0.95, 0, 12); part('torso', 0.18, 0.22, 0.11, 0, 1.28, 0, 24); part('head', 0.10, 0.11, 0.10, 0, 1.62, 0, 5);
    for (const sd of [-1, 1]) { part('uarm' + sd, 0.05, 0.14, 0.05, sd * 0.25, 1.32, 0, 2.2); part('larm' + sd, 0.045, 0.14, 0.045, sd * 0.25, 1.03, 0, 1.6); part('thigh' + sd, 0.07, 0.21, 0.07, sd * 0.09, 0.63, 0, 8); part('shin' + sd, 0.06, 0.21, 0.06, sd * 0.09, 0.21, 0, 4.5); }
    const link = (a, b, ax, ay, az) => { const A = parts[a], B = parts[b]; const j = world.createImpulseJoint(RAPIER.JointData.spherical({ x: (ax - A.p[0]) * s, y: (ay - A.p[1]) * s, z: (az - A.p[2]) * s }, { x: (ax - B.p[0]) * s, y: (ay - B.p[1]) * s, z: (az - B.p[2]) * s }), A.rb, B.rb, true); const k = 60 * s ** 5, d = 6 * s ** 5; for (const axis of [3, 4, 5]) j.rawSet.jointConfigureMotorPosition(j.handle, axis, 0, k, d); };
    link('pelvis', 'torso', 0, 1.06, 0); link('torso', 'head', 0, 1.51, 0);
    for (const sd of [-1, 1]) { link('torso', 'uarm' + sd, sd * 0.25, 1.46, 0); link('uarm' + sd, 'larm' + sd, sd * 0.25, 1.175, 0); link('pelvis', 'thigh' + sd, sd * 0.09, 0.85, 0); link('thigh' + sd, 'shin' + sd, sd * 0.09, 0.42, 0); }
  });
  for (let i = 0; i < 60; i++) {
    const a = i * 2.399963, r = 3 + (i % 10);
    const rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(sp[0] + Math.cos(a) * r, 0.6 + (i % 5) * 0.3, sp[1] + Math.sin(a) * r).setCcdEnabled(true).setLinvel(Math.cos(a) * (i % 3 === 0 ? 40 : 2), 3, Math.sin(a) * (i % 3 === 0 ? 40 : 2)));
    world.createCollider(i % 2 ? RAPIER.ColliderDesc.cylinder(0.06, 0.033).setMass(0.02).setFriction(0.6).setRestitution(0.3) : RAPIER.ColliderDesc.cuboid(0.02, 0.07, 0.11).setMass(0.9).setFriction(0.7), rb);
    dyn.push(rb);
  }
  const buildMs = now() - t0;
  const times = [];
  for (let s = 0; s < STEPS; s++) {
    const t = s * DT, t1 = now();
    taxis.forEach((tx, k) => { const thr = t > 1 ? 1 : 0, steer = Math.sin(t * 0.7 + k) * 0.3; tx.vc.setWheelEngineForce(2, -thr * 4200); tx.vc.setWheelEngineForce(3, -thr * 4200); tx.vc.setWheelSteering(0, steer); tx.vc.setWheelSteering(1, steer); tx.vc.updateVehicle(DT); });
    world.step(); times.push(now() - t1);
  }
  // FNV-1a over the raw bytes of every dynamic body's pose + velocities (two 32-bit lanes)
  const f = new Float64Array(dyn.length * 13); let o = 0;
  for (const rb of dyn) { const p = rb.translation(), r = rb.rotation(), v = rb.linvel(), w = rb.angvel(); f[o++] = p.x; f[o++] = p.y; f[o++] = p.z; f[o++] = r.x; f[o++] = r.y; f[o++] = r.z; f[o++] = r.w; f[o++] = v.x; f[o++] = v.y; f[o++] = v.z; f[o++] = w.x; f[o++] = w.y; f[o++] = w.z; }
  const bytes = new Uint8Array(f.buffer); let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) { h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0; h2 = Math.imul(h2 ^ bytes[bytes.length - 1 - i], 0x85ebca6b) >>> 0; }
  const sorted = [...times].sort((a, b) => a - b), mean = times.reduce((a, b) => a + b, 0) / times.length;
  const p0 = taxis[0].ch.translation();
  return { hash: h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'), steps: STEPS, hz: HZ, statics, tris, dynamicBodies: dyn.length, buildMs: +buildMs.toFixed(0),
    stepMs: { mean: +mean.toFixed(3), p50: +sorted[sorted.length >> 1].toFixed(3), p99: +sorted[Math.floor(sorted.length * 0.99)].toFixed(3), max: +sorted[sorted.length - 1].toFixed(2) },
    taxi0: [+p0.x.toFixed(4), +p0.y.toFixed(4), +p0.z.toFixed(4)], allFinite: Number.isFinite(f.reduce((a, b) => a + b, 0)) };
}
