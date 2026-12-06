// Emulates the GPU's float32 vertex pipeline for the city's world-space vertex buffers (CityRenderer bakes absolute coordinates,
// mesh matrix = identity) and compares against exact float64 projection. Camera = six-inch player's third-person camera.
import * as THREE from '/home/user/boise_shoothouss/node_modules/three/build/three.module.js';
const fr = Math.fround;
const W = 1280, H = 720;
function pxErr(cx, cz, yaw, vx, vy, vz) {
  const cam = new THREE.PerspectiveCamera(62, W / H, 0.006, 400);
  cam.position.set(cx, 0.205, cz); cam.rotation.set(-0.12, yaw, 0, 'YXZ'); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
  const mv = cam.matrixWorldInverse.clone(); // model matrix is identity for chunk meshes
  const exact = new THREE.Vector4(vx, vy, vz, 1).applyMatrix4(mv).applyMatrix4(cam.projectionMatrix);
  const ex = [(exact.x / exact.w * 0.5 + 0.5) * W, (exact.y / exact.w * 0.5 + 0.5) * H];
  // float32 path
  const m = Array.from(mv.elements, fr), p = Array.from(cam.projectionMatrix.elements, fr); const v = [fr(vx), fr(vy), fr(vz), 1];
  const mul = (e, q) => [0, 1, 2, 3].map((r) => fr(fr(fr(fr(e[r] * q[0]) + fr(e[4 + r] * q[1])) + fr(e[8 + r] * q[2])) + fr(e[12 + r] * q[3])));
  const c = mul(p, mul(m, v)); const gx = [(c[0] / c[3] * 0.5 + 0.5) * W, (c[1] / c[3] * 0.5 + 0.5) * H];
  return Math.hypot(gx[0] - ex[0], gx[1] - ex[1]);
}
for (const X of [0, 100, 400, 800, 1200, 1500]) {
  for (const dist of [0.3, 1, 5]) {
    let max = 0, sum = 0, n = 0;
    for (let i = 0; i < 4000; i++) {
      const yaw = (i * 0.6180339887) % (Math.PI * 2); const cx = X + (i % 97) * 0.0171, cz = X * 0.5 + (i % 89) * 0.0113; // walking at ~1 m/s, 60 fps steps
      const vx = cx - Math.sin(yaw) * dist + 0.05, vz = cz - Math.cos(yaw) * dist + 0.03; const e = pxErr(cx, cz, yaw, vx, 0.0, vz); if (e > max) max = e; sum += e; n++;
    }
    console.log(`camera ~${X} m from the map origin, vertex ${dist} m ahead on the ground: screen error from float32 world-space vertices mean ${(sum / n).toFixed(3)} px, max ${max.toFixed(3)} px at 1280x720 (x${(2).toFixed(0)} on a 1440p-class retina buffer)`);
  }
}
