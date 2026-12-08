import { readFileSync } from 'node:fs';
import { World, MapData, LobbyPlayer, emptyInput, playerRadius, heightForKills, InputCmd, mulberry32, stepPlayer, MoveState, DT } from '/home/user/boise_shoothouss/shared/src/index.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o }); const f = (v: number, d = 4) => +v.toFixed(d);
for (const k of [0, 1]) {
  const h = heightForKills(k), r = playerRadius(h); const rng = mulberry32(31 + k); let shown = 0;
  const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450 && b.area > 60 && b.h >= h && !!b.doorEdges);
  for (let t = 0; t < 6000 && shown < 3; t++) {
    const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < Math.max(1.5, r * 6)) continue;
    const pe = w.edge(b, (ei + b.n - 1) % b.n); if (pe.tx * e.tx + pe.tz * e.tz > 0.5) continue; if (pe.tx * e.nx + pe.tz * e.nz < 0.2) continue;
    const p: MoveState = { x: e.ax + e.tx * r * 3 + e.nx * (r + 0.35), z: e.az + e.tz * r * 3 + e.nz * (r + 0.35), yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
    if (w.buildingAt(p.x, p.z)) continue;
    stepPlayer(p, inp({ cover: true }), DT, w, new Set()); if (!p.cover || p.cover.b !== b.id || p.cover.e !== ei) continue; shown++;
    const yaw = Math.atan2(e.tx, e.tz); const it = w.getInterior(b);
    console.log(`\nk=${k} r=${f(r)} b#${b.id} edge ${ei} len ${f(e.len, 2)} doorEdges=${JSON.stringify(b.doorEdges)} doors on this edge: ${it.doors.filter((d) => d.edge === ei).map((d) => `[${f(d.t0, 2)},${f(d.t1, 2)}]`).join(' ') || 'none'}; prev edge dot t=${f(pe.tx * e.tx + pe.tz * e.tz, 2)}`);
    const rows: string[] = [];
    for (let i = 0; i < 40; i++) { stepPlayer(p, inp({ cover: true, my: 1, yaw }), DT, w, new Set()); if (!p.cover) { rows.push('left cover'); break; } const sAct = (p.x - e.ax) * e.tx + (p.z - e.az) * e.tz, nAct = (p.x - e.ax) * e.nx + (p.z - e.az) * e.nz; if (i % 3 === 0 || p.cover.e !== ei) rows.push(`t${i}: cover.e=${p.cover.e} cover.s=${f(p.cover.s)} peek=${p.peek} body s=${f(sAct)} (${f(sAct / r, 2)} r) off-wall=${f(nAct)}`); }
    console.log(rows.join('\n'));
  }
}
