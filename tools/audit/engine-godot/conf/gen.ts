// Golden vectors from the REAL shared TypeScript sim, for comparison against a GDScript port / Godot-generated collision.
import { readFileSync, writeFileSync } from 'node:fs';
import { World, mulberry32, stepVehicle, emptyInput, DT, CONFIG, playerSpeed, heightForKills, audibleRadiusForSpeed } from '/home/user/boise_shoothouss/shared/src/index';
const out = process.argv[2];
const map = JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8'));

// 1. PRNG stream
const r = mulberry32(81863); const rng: number[] = []; for (let i = 0; i < 2000; i++) rng.push(r());

// 2. vehicle trace on an EMPTY world (no buildings/cars/trees) so only the float math is compared
const empty = new World({ ...map, buildings: [], cars: [], trees: [] });
const v = { x: 0, z: 0, yaw: 0.3, speed: 0, engine: true }; const none = new Set<number>(); const ri = mulberry32(7);
const inputs: number[][] = []; const veh: number[][] = [];
let thr = 0, st = 0, br = false;
for (let i = 0; i < 3000; i++) {
  if (i % 20 === 0) { thr = ri() * 2 - 1; st = ri() * 2 - 1; br = ri() < 0.1; }
  const inp = emptyInput(i); inp.throttle = thr; inp.steer = st; inp.brake = br;
  stepVehicle(v, inp, DT, empty, none);
  inputs.push([thr, st, br ? 1 : 0]); veh.push([v.x, v.z, v.yaw, v.speed]);
}
// 3. scalar helpers that use pow/log
const helpers: number[][] = []; for (let k = 0; k <= 12; k++) { const h = heightForKills(k); helpers.push([k, h, playerSpeed(h), audibleRadiusForSpeed(k * 4.3)]); }

// 4. rays against the real map, cars/trees removed (the Godot probe only builds building prisms + ground)
const w = new World({ ...map, cars: [], trees: [] }); const rr = mulberry32(99); const rays: number[][] = [];
for (let i = 0; i < 4000; i++) {
  const ox = (rr() * 2 - 1) * 900, oz = (rr() * 2 - 1) * 900;
  let oy: number, dx: number, dy: number, dz: number;
  if (i % 2 === 0) { oy = 4 + rr() * 60; const a = rr() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); dy = 0; }       // level rays above door/ceiling height
  else { oy = 150; const a = rr() * Math.PI * 2; const dn = 0.7 + rr() * 0.29; const hl = Math.sqrt(1 - dn * dn); dx = Math.cos(a) * hl; dz = Math.sin(a) * hl; dy = -dn; } // steep rays onto roofs / streets
  if (w.buildingAt(ox, oz) && oy < w.buildingAt(ox, oz)!.h) { continue; } // origin inside a solid: skip
  const hit = w.raycast(ox, oy, oz, dx, dy, dz, 400);
  rays.push([ox, oy, oz, dx, dy, dz, hit.t, hit.kind === 'none' ? 0 : hit.kind === 'ground' ? 1 : hit.kind === 'building' ? 2 : 3, hit.id]);
}
const hx = (x: number) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b.toString('hex'); };
const cfgHex: Record<string, string> = {}; for (const [k, val] of Object.entries(CONFIG.vehicle)) if (typeof val === 'number') cfgHex[k] = hx(val);
writeFileSync(out, JSON.stringify({ dt: DT, dtHex: hx(DT), cfg: CONFIG.vehicle, cfgHex, rng, rngU32: rng.map((x) => Math.round(x * 4294967296)), rngHex: rng.map(hx), inputs, inputsHex: inputs.map((r) => [hx(r[0]), hx(r[1])]), veh, vehHex: veh.map((r) => r.map(hx).join('')), helpers, helpersHex: helpers.map((r) => [hx(r[1]), hx(r[2])]), rays }));
console.log('wrote', out, 'rays', rays.length, 'kinds', [0, 1, 2, 3].map((k) => rays.filter((x) => x[7] === k).length).join('/'), 'veh final', veh[veh.length - 1]);
