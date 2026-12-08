import { readFileSync } from 'node:fs';
import { World, MapData, emptyInput, heightForKills, maxHealthForKills } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const world = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const clear = (ax: number, az: number, nx: number, nz: number, L: number) => { for (let d = 3; d <= L; d += 1.5) { const p = { x: ax + nx * d, z: az + nz * d }; const q = { ...p }; if (world.buildingAt(p.x, p.z) || world.collideCircle(q, 1.6, 1.5, { vehicle: true })) return false; } return true; };
let wall: any = null;
for (const b of world.buildings) { if (b.area < 400) continue; for (let i = 0; i < b.n && !wall; i++) { const e = world.edge(b, i); if (e.len < 14) continue; const mx = e.ax + (e.tx * e.len) / 2, mz = e.az + (e.tz * e.len) / 2; if (clear(mx, mz, e.nx, e.nz, 45)) wall = { e, mx, mz }; } if (wall) break; }
const run = (kills: number, flash: boolean, sp: number, side = false) => {
  const m = new Match(world, roster(2), { seed: 7 }); const ev: any[] = []; m.onEvent = (e) => ev.push(e); const car = m.vehicles[0]; const ped = m.players.get(1)!;
  m.action(1, 'exit'); ped.kills = kills; ped.h = heightForKills(kills); ped.maxHp = maxHealthForKills(kills); ped.hp = ped.maxHp; ped.protectedUntil = 0; ped.flash = flash;
  const { e, mx, mz } = wall; car.x = mx + e.nx * 30; car.z = mz + e.nz * 30; car.yaw = Math.atan2(e.nx, e.nz); car.speed = sp; ped.x = mx + e.nx * 24 + (side ? e.tx * 0.9 : 0); ped.z = mz + e.nz * 24 + (side ? e.tz * 0.9 : 0);
  const th = Math.pow(sp / 53.64, 1 / 1.6); let seq = 1; for (let i = 0; i < 12; i++) { m.queueInput(0, { ...emptyInput(seq++), throttle: th }); m.tick(); if (ev.some((x) => x.k === 'dmg')) break; }
  const d = ev.find((x) => x.k === 'dmg'); return `victim h=${ped.h.toFixed(3)} m maxHp=${ped.maxHp} flashlight=${flash} car=${sp} m/s ${side ? 'glancing (0.9 m off centre-line)' : 'dead centre'} -> damage ${d ? d.a : 0} (base speed*6=${sp * 6})`;
};
console.log(run(0, false, 10)); console.log(run(0, false, 10, true)); console.log(run(0, true, 10)); console.log(run(2, false, 10)); console.log(run(4, false, 10)); console.log(run(4, false, 53.64));
