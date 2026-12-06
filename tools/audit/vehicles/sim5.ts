import { readFileSync } from 'node:fs';
import { World, MapData, stepVehicle, emptyInput, DT, VehState, fwdX, fwdZ } from '/home/user/boise_shoothouss/shared/src/index.ts';
const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData;
const world = new World(map); const none = new Set<number>();
{
  const b = world.buildings.find((x) => x.area > 600 && !x.doorEdges)!; const e = world.edge(b, 0);
  const x = e.ax + (e.tx * e.len) / 2 + e.nx * 8, z = e.az + (e.tz * e.len) / 2 + e.nz * 8;
  console.log(`unit-test start point radius from origin ${Math.hypot(x, z).toFixed(1)} m vs world.radius ${world.radius} m ; building 0 centroid radius ${Math.hypot(b.cx, b.cz).toFixed(1)} m`);
}
// world boundary: drive outward along +x on a lane that is clear
{
  let lane: { ang: number } | null = null;
  for (let a = 0; a < 6.283 && !lane; a += 0.01) { let ok = true; for (let d = world.radius - 60; d < world.radius - 1; d += 1.5) { const p = { x: Math.cos(a) * d, z: Math.sin(a) * d }; const q = { ...p }; if (world.buildingAt(p.x, p.z) || world.collideCircle(q, 1.6, 1.5, { vehicle: true })) { ok = false; break; } } if (ok) lane = { ang: a }; }
  if (!lane) { console.log('no clear radial lane'); }
  else {
    const a = lane.ang; const ux = Math.cos(a), uz = Math.sin(a);
    const v: VehState = { x: ux * (world.radius - 50), z: uz * (world.radius - 50), yaw: Math.atan2(-ux, -uz), speed: 20, engine: true };
    const th = Math.pow(20 / 53.64, 1 / 1.6); let worstBack = 0; const rs: string[] = [];
    for (let i = 0; i < 120; i++) { const r0 = Math.hypot(v.x, v.z); stepVehicle(v, { ...emptyInput(i + 1), throttle: th }, DT, world, none); const r1 = Math.hypot(v.x, v.z); worstBack = Math.min(worstBack, r1 - r0); if (i > 60 && i < 76) rs.push((world.radius - r1).toFixed(2)); }
    console.log(`world edge at 20 m/s: largest single-tick backward jump ${(-worstBack).toFixed(2)} m; centre distance inside the boundary over ticks 61-75: ${rs.join(' ')}; final speed ${v.speed.toFixed(2)}`);
  }
}
// shallow scrape along a long wall
{
  const clear = (ax: number, az: number, nx: number, nz: number, L: number) => { for (let d = 3; d <= L; d += 1.5) { const p = { x: ax + nx * d, z: az + nz * d }; const q = { ...p }; if (world.buildingAt(p.x, p.z) || world.collideCircle(q, 1.6, 1.5, { vehicle: true })) return false; } return true; };
  let found: any = null;
  for (const b of world.buildings) { if (b.area < 400) continue; for (let i = 0; i < b.n && !found; i++) { const e = world.edge(b, i); if (e.len < 40) continue; const mx = e.ax + (e.tx * e.len) / 2, mz = e.az + (e.tz * e.len) / 2; let ok = true; for (let s = -18; s <= 18 && ok; s += 3) ok = clear(mx + e.tx * s, mz + e.tz * s, e.nx, e.nz, 8); if (ok) found = { b, e, mx, mz }; } if (found) break; }
  const { e, mx, mz, b } = found;
  for (const deg of [80, 70, 60]) {
    const off = (deg * Math.PI) / 180; const base = Math.atan2(e.nx, e.nz);
    // choose rotation sign so that the car travels toward +t and start at -15 m along
    let yaw = base + off; if (fwdX(yaw) * e.tx + fwdZ(yaw) * e.tz < 0) yaw = base - off;
    const v: VehState = { x: mx - e.tx * 15 + e.nx * 3.2, z: mz - e.tz * 15 + e.nz * 3.2, yaw, speed: 20, engine: true };
    const th = Math.pow(20 / 53.64, 1 / 1.6); const s: string[] = []; let minD = 1e9; const y0 = v.yaw; let lat: string[] = [];
    for (let i = 0; i < 45; i++) { stepVehicle(v, { ...emptyInput(i + 1), throttle: th }, DT, world, none); const d = (v.x - e.ax) * e.nx + (v.z - e.az) * e.nz; minD = Math.min(minD, d); if (i % 5 === 0) { s.push(v.speed.toFixed(1)); lat.push(d.toFixed(2)); } }
    console.log(`building ${b.id} wall, ${deg} deg off normal (grazing) at 20 m/s: speed ${s.join(',')}; centre distance from wall ${lat.join(',')}; min ${minD.toFixed(2)}; yaw change ${(v.yaw - y0).toFixed(4)}`);
  }
}
