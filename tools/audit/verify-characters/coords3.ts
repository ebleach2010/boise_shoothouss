import { readFileSync, writeFileSync } from 'node:fs';
import { World, MapData, playerRadius, heightForKills, emptyInput, stepPlayer, MoveState, DT, InputCmd, mulberry32 } from '/home/user/boise_shoothouss/shared/src/index.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o });
const h = heightForKills(1), r = playerRadius(h); const out: Record<string, unknown> = {};
for (const kind of ['enterable', 'solid'] as const) {
  const rng = mulberry32(kind === 'solid' ? 5 : 6);
  const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450 && b.area > 60 && b.h >= 3 && (kind === 'enterable' ? !!b.doorEdges : !b.doorEdges));
  for (let t = 0; t < 8000 && !out[kind]; t++) {
    const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < 3) continue;
    const pe = w.edge(b, (ei + b.n - 1) % b.n); if (pe.tx * e.tx + pe.tz * e.tz > 0.3 || pe.tx * e.nx + pe.tz * e.nz < 0.5) continue;
    // generous open ground around the corner on the outside
    let open = true; for (let q = -6; q <= 6 && open; q++) for (const o of [0.4, 0.8, 1.2]) { const x = e.ax + e.tx * q * 0.2 + e.nx * o - e.tx * 0.0, z = e.az + e.tz * q * 0.2 + e.nz * o; const c = { x, z }; if (w.buildingAt(x, z) || w.collideCircle(c, 0.25, 1.0, {})) open = false; }
    for (const o of [0.3, 0.6, 1.0]) { const x = e.ax - e.tx * o + e.nx * 0.3, z = e.az - e.tz * o + e.nz * 0.3; const c = { x, z }; if (w.buildingAt(x, z) || w.collideCircle(c, 0.2, 1.0, {})) open = false; }
    if (!open) continue;
    const p: MoveState = { x: e.ax + e.tx * r * 3 + e.nx * (r + 0.35), z: e.az + e.tz * r * 3 + e.nz * (r + 0.35), yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 }; const start = { x: p.x, z: p.z };
    stepPlayer(p, inp({ cover: true }), DT, w, new Set()); if (!p.cover || p.cover.b !== b.id || p.cover.e !== ei) continue;
    const yaw = Math.atan2(e.tx, e.tz); let flag = false, minS = 1e9; for (let i = 0; i < 60; i++) { stepPlayer(p, inp({ cover: true, my: 1, yaw }), DT, w, new Set()); if (!p.cover) break; if (p.peek) flag = true; if (p.cover.e === ei) minS = Math.min(minS, (p.x - e.ax) * e.tx + (p.z - e.az) * e.tz); }
    const past = Math.max(0, -minS) / r; if (!flag || !p.cover) continue; if (kind === 'enterable' ? past > 0.1 : past < 1.5) continue;
    out[kind] = { b: b.id, e: ei, name: b.name ?? '', cat: b.cat, start, yaw, ax: e.ax, az: e.az, tx: e.tx, tz: e.tz, simPastRadii: +past.toFixed(2) };
  }
}
console.log(JSON.stringify(out)); const all = JSON.parse(readFileSync('/tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/coords.json', 'utf8')); all.peek = out; writeFileSync('/tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/coords.json', JSON.stringify(all));
