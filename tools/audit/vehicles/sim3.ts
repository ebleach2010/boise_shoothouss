import { readFileSync } from 'node:fs';
import { World, MapData, stepVehicle, emptyInput, DT, VehState, fwdX, fwdZ } from '/home/user/boise_shoothouss/shared/src/index.ts';

const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map);
const none = new Set<number>();

// the existing unit test's start position: is it actually clear?
{
  const b = world.buildings.find((x) => x.area > 600 && !x.doorEdges)!; const e = world.edge(b, 0);
  const x = e.ax + (e.tx * e.len) / 2 + e.nx * 8, z = e.az + (e.tz * e.len) / 2 + e.nz * 8;
  const other = world.buildingAt(x, z);
  console.log(`unit test "taxis collide with buildings": building id ${b.id} edge0 len ${e.len.toFixed(1)} m; start point 8 m out is inside another building: ${other ? 'YES id ' + (other as any).id : 'no'}; pointInBuilding(self): ${world.pointInBuilding(b, x, z)}`);
}

// find a wall with a clear 40 m approach lane
function clearLane(ax: number, az: number, nx: number, nz: number, L: number) {
  for (let d = 3; d <= L; d += 1.5) { const p = { x: ax + nx * d, z: az + nz * d }; const q = { ...p }; if (world.buildingAt(p.x, p.z) || world.collideCircle(q, 1.6, 1.5, { vehicle: true })) return false; }
  return true;
}
let found: { b: any; e: any; mx: number; mz: number } | null = null;
for (const b of world.buildings) {
  if (b.area < 400) continue;
  for (let i = 0; i < b.n && !found; i++) { const e = world.edge(b, i); if (e.len < 14) continue; const mx = e.ax + (e.tx * e.len) / 2, mz = e.az + (e.tz * e.len) / 2; if (clearLane(mx, mz, e.nx, e.nz, 45)) found = { b, e, mx, mz }; }
  if (found) break;
}
if (!found) throw new Error('no wall with clear lane');
const { b, e, mx, mz } = found;
console.log(`test wall: building ${b.id} (${b.name ?? b.cat}, h=${b.h} m, enterable=${!!b.doorEdges}), edge len ${e.len.toFixed(1)} m, 45 m clear approach`);
for (const sp of [5, 20, 53.64]) {
  const v: VehState = { x: mx + e.nx * 40, z: mz + e.nz * 40, yaw: Math.atan2(e.nx, e.nz), speed: sp, engine: true };
  const th = Math.pow(sp / 53.64, 1 / 1.6); const log: string[] = []; let maxPen = 0; let hitTick = -1; let centreIn = false;
  for (let i = 0; i < 30 * 12; i++) {
    const s0 = v.speed, y0 = v.yaw; stepVehicle(v, { ...emptyInput(i + 1), throttle: th }, DT, world, none);
    if (v.speed < s0 - 0.5) { log.push(`t${i}:${s0.toFixed(1)}->${v.speed.toFixed(1)}`); if (hitTick < 0) hitTick = i; }
    const nxp = v.x + fwdX(v.yaw) * 2.3, nzp = v.z + fwdZ(v.yaw) * 2.3; const sd = (nxp - e.ax) * e.nx + (nzp - e.az) * e.nz; maxPen = Math.min(maxPen, sd);
    if (world.pointInBuilding(b, v.x, v.z)) centreIn = true;
    if (y0 !== v.yaw) log.push('YAW');
    if (hitTick >= 0 && i > hitTick + 45) break;
  }
  const cd = (v.x - e.ax) * e.nx + (v.z - e.az) * e.nz;
  console.log(`head-on at ${sp} m/s: first contact tick ${hitTick}; speed steps: ${log.slice(0, 5).join(' ')}; speed 1.5 s later ${v.speed.toFixed(2)} m/s; nose (2.3 m ahead of centre) deepest past wall plane ${(-maxPen).toFixed(2)} m; centre rests ${cd.toFixed(2)} m outside wall; centre ever inside ${centreIn}; yaw never changed: ${!log.includes('YAW')}`);
}
// 45 degree approach: does the car rotate to align / bounce?
{
  const a = Math.atan2(e.nx, e.nz) + Math.PI / 4;
  const v: VehState = { x: mx + e.nx * 12 + e.tx * -8, z: mz + e.nz * 12 + e.tz * -8, yaw: a, speed: 20, engine: true };
  const y0 = v.yaw; const s: string[] = []; const th = Math.pow(20 / 53.64, 1 / 1.6);
  for (let i = 0; i < 60; i++) { stepVehicle(v, { ...emptyInput(i + 1), throttle: th }, DT, world, none); if (i % 6 === 0) s.push(v.speed.toFixed(1)); }
  console.log(`45 deg approach at 20 m/s: speed samples ${s.join(',')}; yaw change ${(v.yaw - y0).toFixed(4)} rad; lateral velocity state: none (VehState has no vx/vz)`);
}
