// Exit-through-wall reached by driving: approach an enterable building at a shallow angle until the front bumper touches, brake, press exit.
import { readFileSync } from 'node:fs';
import { World, MapData, emptyInput, fwdX, fwdZ } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData; const world = new World(map);
const roster = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const BUMP = [-1.45, 0, 1.45]; const tmp = { e: 0, x: 0, z: 0, s: 0 };
const taxiCollides = (x: number, z: number, yaw: number) => { for (const o of BUMP) { const p = { x: x + fwdX(yaw) * o, z: z + fwdZ(yaw) * o }; if (world.collideCircle(p, 0.95, 1.5, { vehicle: true })) return true; } return false; };
for (const deg of [5, 8, 12, 20, 35]) {
  let tried = 0, clipped = 0, touched = 0; const ex: string[] = [];
  for (const b of world.buildings) {
    if (!b.doorEdges || Math.hypot(b.cx, b.cz) > 1000) continue;
    for (let e = 0; e < b.n && tried < 150; e++) {
      if (b.doorEdges.includes(e)) continue; const ed = world.edge(b, e); if (ed.len < 24) continue;
      for (const dir of [1, -1]) {
        const tx = ed.tx * dir, tz = ed.tz * dir; const yawPar = Math.atan2(-tx, -tz);
        const lx = -Math.cos(yawPar), lz = Math.sin(yawPar); if (lx * ed.nx + lz * ed.nz > -0.9) continue; // wall on the driver's side
        const yaw0 = yawPar + (deg * Math.PI) / 180; // positive yaw = turned left = towards the wall
        const s0 = dir > 0 ? 4 : ed.len - 4; const x0 = ed.ax + ed.tx * s0 + ed.nx * 2.6, z0 = ed.az + ed.tz * s0 + ed.nz * 2.6;
        if (taxiCollides(x0, z0, yaw0)) continue;
        tried++;
        const m = new Match(world, roster(2), { seed: 7 }); const p = m.players.get(0)!; const v = m.vehicles[p.vehicle];
        v.x = x0; v.z = z0; v.yaw = yaw0; v.speed = 0; p.x = x0; p.z = z0; let seq = 1; let hit = false;
        for (let i = 0; i < 150 && !hit; i++) { const sp = v.speed; m.queueInput(0, { ...emptyInput(seq++), throttle: 0.12 }); m.tick(); if (i > 5 && v.speed < sp * 0.97) hit = true; }
        for (let i = 0; i < 20; i++) { m.queueInput(0, { ...emptyInput(seq++), brake: true }); m.tick(); }
        if (!hit) continue; const dWall = world.closestOnOutline(b, v.x, v.z, tmp); if (tmp.e !== e) continue; touched++;
        const carOutside = !world.buildingAt(v.x, v.z); m.action(0, 'exit');
        const inside = world.pointInBuilding(b, p.x, p.z); const depth = world.closestOnOutline(b, p.x, p.z, tmp);
        if (inside) { clipped++; if (ex.length < 1) ex.push(`e.g. building #${b.id} '${b.name ?? b.cat}': taxi stopped touching the wall at (${v.x.toFixed(2)},${v.z.toFixed(2)}) speed ${v.speed.toFixed(2)}, taxi outside=${carOutside}, centre ${dWall.toFixed(2)} m from wall; after exit player at (${p.x.toFixed(2)},${p.z.toFixed(2)}), ${depth.toFixed(2)} m inside the building`); }
      }
    }
  }
  console.log(`approach angle ${deg} deg: approaches=${tried}, reached that wall=${touched}, exit landed INSIDE the building=${clipped}`); ex.forEach((x) => console.log('  ' + x));
}
