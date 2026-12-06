import { readFileSync } from 'node:fs';
import { World, MapData, stepVehicle, emptyInput, DT, VehState, fwdX, fwdZ } from '/home/user/boise_shoothouss/shared/src/index.ts';
const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map); const none = new Set<number>();

// 1. replicate the existing unit test and log the per-tick jump
{
  const b = world.buildings.find((x) => x.area > 600 && !x.doorEdges)!; const e = world.edge(b, 0);
  const v: VehState = { x: e.ax + (e.tx * e.len) / 2 + e.nx * 8, z: e.az + (e.tz * e.len) / 2 + e.nz * 8, yaw: Math.atan2(e.nx, e.nz), speed: 20, engine: true };
  console.log('edge normal', e.nx.toFixed(2), e.nz.toFixed(2), 'fwd', fwdX(v.yaw).toFixed(2), fwdZ(v.yaw).toFixed(2), 'dot(fwd,normal)=', (fwdX(v.yaw) * e.nx + fwdZ(v.yaw) * e.nz).toFixed(2));
  for (const o of [-1.45, 0, 1.45]) { const px = v.x + fwdX(v.yaw) * o, pz = v.z + fwdZ(v.yaw) * o; const q = { x: px, z: pz }; const moved = world.collideCircle(q, 0.95, 1.5, { vehicle: true }); console.log(` bumper ${o}: inBuilding=${!!world.buildingAt(px, pz)} collide moved=${moved} by ${Math.hypot(q.x - px, q.z - pz).toFixed(2)} m`); }
  let maxJump = 0, jumpTick = -1;
  for (let i = 0; i < 60; i++) { const x0 = v.x, z0 = v.z; stepVehicle(v, { ...emptyInput(i + 1), throttle: 1 }, DT, world, none); const j = Math.hypot(v.x - x0, v.z - z0); if (j > maxJump) { maxJump = j; jumpTick = i; } }
  console.log(`existing unit-test scenario: largest single-tick displacement ${maxJump.toFixed(2)} m at tick ${jumpTick} (free travel at 20 m/s would be 0.67 m/tick); final distance from wall plane ${((v.x - e.ax) * e.nx + (v.z - e.az) * e.nz).toFixed(2)} m; final speed ${v.speed.toFixed(2)}`);
}

// 2. scan: how often does a single vehicle step displace the car by more than it could have driven? (teleport on contact)
{
  let worst = 0, worstAt = '', n = 0, big = 0;
  const rng = (() => { let s = 12345; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  for (let k = 0; k < 400; k++) {
    const s = map.spawns[k % map.spawns.length]; const v: VehState = { x: s[0], z: s[1], yaw: rng() * 6.283, speed: 0, engine: true };
    for (let i = 0; i < 30 * 20; i++) {
      const x0 = v.x, z0 = v.z, s0 = Math.abs(v.speed);
      stepVehicle(v, { ...emptyInput(i + 1), throttle: 1, steer: Math.sin(i * 0.05 + k) * 0.6 }, DT, world, none); n++;
      const j = Math.hypot(v.x - x0, v.z - z0); const lim = Math.max(s0, Math.abs(v.speed)) * DT + 0.35; // 0.35 m allowance for accel within the tick + push-out
      if (j > lim + 1.0) { big++; if (j > worst) { worst = j; worstAt = `(${x0.toFixed(1)},${z0.toFixed(1)}) -> (${v.x.toFixed(1)},${v.z.toFixed(1)}) speed ${s0.toFixed(1)}`; } }
    }
  }
  console.log(`random driving scan: ${n} ticks, ${big} ticks where the car was displaced >1 m more than it could have driven; worst ${worst.toFixed(2)} m ${worstAt}`);
}

// 3. corner test both ways with a guaranteed wall hit
{
  let found: any = null;
  const clear = (ax: number, az: number, nx: number, nz: number, L: number) => { for (let d = 3; d <= L; d += 1.5) { const p = { x: ax + nx * d, z: az + nz * d }; const q = { ...p }; if (world.buildingAt(p.x, p.z) || world.collideCircle(q, 1.6, 1.5, { vehicle: true })) return false; } return true; };
  for (const b of world.buildings) { if (b.area < 400) continue; for (let i = 0; i < b.n && !found; i++) { const e = world.edge(b, i); if (e.len < 40) continue; const mx = e.ax + (e.tx * e.len) / 2, mz = e.az + (e.tz * e.len) / 2; if (clear(mx, mz, e.nx, e.nz, 20) && clear(mx + e.tx * 8, mz + e.tz * 8, e.nx, e.nz, 20) && clear(mx - e.tx * 8, mz - e.tz * 8, e.nx, e.nz, 20)) found = { b, e, mx, mz }; } if (found) break; }
  const { e, mx, mz, b } = found; console.log(`long wall: building ${b.id}, edge ${e.len.toFixed(1)} m`);
  for (const off of [Math.PI / 4, -Math.PI / 4, Math.PI / 2.4]) {
    const v: VehState = { x: mx + e.nx * 8, z: mz + e.nz * 8, yaw: Math.atan2(e.nx, e.nz) + off, speed: 20, engine: true };
    const y0 = v.yaw; const s: string[] = []; const th = Math.pow(20 / 53.64, 1 / 1.6); let minD = 1e9; let along0 = 0, along1 = 0;
    for (let i = 0; i < 75; i++) { stepVehicle(v, { ...emptyInput(i + 1), throttle: th }, DT, world, none); const d = (v.x - e.ax) * e.nx + (v.z - e.az) * e.nz; minD = Math.min(minD, d); if (i % 8 === 0) s.push(v.speed.toFixed(1)); if (i === 30) along0 = (v.x - mx) * e.tx + (v.z - mz) * e.tz; if (i === 74) along1 = (v.x - mx) * e.tx + (v.z - mz) * e.tz; }
    console.log(`approach ${(off * 57.3).toFixed(0)} deg off normal at 20 m/s: speed samples ${s.join(',')}; closest centre distance to wall ${minD.toFixed(2)} m; slid along wall ${(along1 - along0).toFixed(1)} m in the last 1.5 s; yaw change ${(v.yaw - y0).toFixed(4)} rad`);
  }
}
