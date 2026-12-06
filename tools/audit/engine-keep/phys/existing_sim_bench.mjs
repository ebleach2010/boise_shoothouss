// Cost of the EXISTING custom 2.5D sim (shared/src) for comparison: 4 taxis + 4 walkers, 30 Hz ticks.
import fs from 'node:fs';
import { World, stepPlayer, stepVehicle, emptyInput, DT, CONFIG } from './shared.bundle.mjs';
const map = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const t0 = performance.now(); const world = new World(map); const buildMs = performance.now() - t0;
const destroyed = new Set();
const veh = map.spawns.slice(0, 4).map((s) => ({ x: s[0], z: s[1], yaw: s[2] ?? 0, speed: 0, engine: true }));
const ply = map.spawns.slice(4, 8).map((s) => ({ x: s[0], z: s[1], yaw: 0, h: 1.7, cover: null, rampage: false, peek: 0, moving: 0 }));
const N = 30 * 60 * 5; const times = new Float64Array(N);
for (let s = 0; s < N; s++) {
  const t = performance.now();
  veh.forEach((v, i) => { const inp = emptyInput(s); inp.throttle = 0.6 + 0.4 * Math.sin(s * 0.014 + i); inp.steer = Math.sin(s * 0.026 + i) * 0.7; inp.brake = s % 200 > 180; stepVehicle(v, inp, DT, world, destroyed); });
  ply.forEach((p, i) => { const inp = emptyInput(s); inp.mx = Math.sin(s * 0.01 + i); inp.my = 1; inp.yaw = s * 0.004 + i; stepPlayer(p, inp, DT, world, destroyed); });
  times[s] = performance.now() - t;
}
const a = Array.from(times).sort((x, y) => x - y); const mean = a.reduce((x, y) => x + y, 0) / N;
console.log(JSON.stringify({ tickRate: CONFIG.tickRate, worldBuildMs: +buildMs.toFixed(1), ticks: N, perTickMs_4veh_4players: { mean: +mean.toFixed(5), p50: +a[N >> 1].toFixed(5), p99: +a[Math.floor(N * 0.99)].toFixed(5), max: +a[N - 1].toFixed(4) }, rssMB: Math.round(process.memoryUsage().rss / 1048576), veh0: veh[0] }));
