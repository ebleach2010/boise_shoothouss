// R3b: does the BODY actually pass the corner when peeking? Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/fuzz3.ts
import { readFileSync } from 'node:fs';
import { World, MapData, LobbyPlayer, emptyInput, playerRadius, heightForKills, InputCmd, mulberry32, F } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o }); const f = (v: number, d = 3) => +v.toFixed(d);
const idle = (m: Match, p: Player, o: Partial<InputCmd> = {}) => m.queueInput(p.id, inp({ seq: p.lastSeq + 1, yaw: p.yaw, ...o }));
console.log('=== R3b. corner peek: how far past the wall end does the body centre get (in radii; design value 1.7)? 2 s of holding the stick toward the corner. Real Match path.');
for (const k of [0, 1, 2, 3]) {
  const h = heightForKills(k), r = playerRadius(h);
  for (const kind of ['solid', 'enterable'] as const) {
    const rng = mulberry32(31 + k); let cover = 0, flag = 0, past = 0, sumPast = 0, maxPast = 0, tried = 0;
    const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450 && b.area > 60 && b.h >= h && (kind === 'enterable' ? !!b.doorEdges : !b.doorEdges));
    const m = new Match(w, roster(2), { seed: 3 }); const [A] = [...m.players.values()]; m.action(A.id, 'exit'); m.debug(A.id, 'grow', k, 0); A.protectedUntil = 0;
    for (let t = 0; t < 6000 && cover < 200; t++) {
      const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < Math.max(1.5, r * 6)) continue;
      // need open ground beyond the start corner, and a real (non-collinear) corner
      const pe = w.edge(b, (ei + b.n - 1) % b.n); if (pe.tx * e.tx + pe.tz * e.tz > 0.5) continue; if (pe.tx * e.nx + pe.tz * e.nz < 0.2) continue; // previous edge must turn away (convex corner)
      let open = true; for (const q of [1, 2, 3]) { const bx = e.ax - e.tx * r * q + e.nx * (r + 0.02), bz = e.az - e.tz * r * q + e.nz * (r + 0.02); if (w.buildingAt(bx, bz)) open = false; const c = { x: bx, z: bz }; w.collideCircle(c, r, h, {}); if (Math.hypot(c.x - bx, c.z - bz) > 0.2) open = false; }
      // the test above pushes against this very wall for enterable buildings; only reject if ANOTHER obstacle is near: check a point 0.25 m further out too
      if (!open) { open = true; for (const q of [1, 2, 3]) { const bx = e.ax - e.tx * r * q + e.nx * (r + 0.3), bz = e.az - e.tz * r * q + e.nz * (r + 0.3); if (w.buildingAt(bx, bz)) open = false; const c = { x: bx, z: bz }; if (w.collideCircle(c, r, h, {})) open = false; } }
      if (!open) continue;
      const s0 = r * 3; A.x = e.ax + e.tx * s0 + e.nx * (r + 0.35); A.z = e.az + e.tz * s0 + e.nz * (r + 0.35); A.cover = null; A.peek = 0; tried++;
      if (w.buildingAt(A.x, A.z)) continue;
      idle(m, A, { cover: true }); m.tick(); if (!A.cover || A.cover.b !== b.id || A.cover.e !== ei) continue; cover++;
      const yaw = Math.atan2(e.tx, e.tz); let anyFlag = false, minS = 1e9;
      for (let i = 0; i < 60; i++) { idle(m, A, { cover: true, my: 1, yaw }); m.tick(); if (!A.cover) break; if (A.peek) anyFlag = true; const sAct = (A.x - e.ax) * e.tx + (A.z - e.az) * e.tz; if (A.cover.e === ei && sAct < minS) minS = sAct; }
      if (anyFlag) flag++; const over = Math.max(0, -minS) / r; if (over > 0.5) past++; sumPast += over; if (over > maxPast) maxPast = over;
    }
    console.log(`kills=${k} h=${f(h, 2)} ${kind}: in cover ${cover}; peek FLAG set ${flag}; body centre got more than half a radius past the corner in ${past} (${cover ? f(100 * past / cover, 0) : 0}%); mean overshoot ${f(sumPast / Math.max(1, cover), 2)} radii, max ${f(maxPast, 2)} radii`);
  }
}
