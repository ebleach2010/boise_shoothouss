// A player standing OUTDOORS right next to a building corner gets a kill and doubles in size. Where does collision put them?
import { world, stepPlayer, MoveState, playerRadius, playerSpeed, DT, emptyInput, heightForKills } from './common.ts';
const w = world(); const none = new Set<number>();
const solidFor = (x: number, z: number, h: number) => { const b = w.buildingAt(x, z); return b && !w.isEnterable(b, h) ? b : null; };
console.log('grow k->k+1 | spots | pushed >2r in one tick | max push (m) | centre inside a solid footprint after 1 tick | still inside after 1 s of idle input | cannot walk 3r away in any of 8 directions (3 s each)');
for (let k = 0; k <= 9; k++) {
  const h0 = heightForKills(k), h1 = heightForKills(k + 1), r0 = playerRadius(h0), r1 = playerRadius(h1); let n = 0, far = 0, maxPush = 0, inside1 = 0, inside30 = 0, stuck = 0; const ex: string[] = [];
  for (const A of w.buildings) { if (Math.hypot(A.cx, A.cz) > 600) continue;
    for (let v = 0; v < A.n; v += 2) { const a = (A.id * 7 + v) % 6; const x = A.pts[v * 2] + Math.cos(a * 1.047) * (r0 + 0.05), z = A.pts[v * 2 + 1] + Math.sin(a * 1.047) * (r0 + 0.05);
      if (w.buildingAt(x, z)) continue; if (w.collideCircle({ x, z }, r0, h0, {})) continue; n++;
      const p: MoveState = { x, z, yaw: 0, h: h1, cover: null, rampage: false, peek: 0, moving: 0 };
      stepPlayer(p, emptyInput(1), DT, w, none); const push = Math.hypot(p.x - x, p.z - z); if (push > 2 * r1) far++; if (push > maxPush) maxPush = push; if (solidFor(p.x, p.z, h1)) inside1++;
      for (let t = 0; t < 30; t++) stepPlayer(p, emptyInput(2 + t), DT, w, none); const in30 = !!solidFor(p.x, p.z, h1); if (in30) inside30++;
      if (in30) { const base = { ...p }; let free = false; for (let d = 0; d < 8 && !free; d++) { Object.assign(p, base); for (let t = 0; t < 90; t++) { const i2 = emptyInput(40 + t); i2.yaw = d * 0.785; i2.my = 1; stepPlayer(p, i2, DT, w, none); } if (!solidFor(p.x, p.z, h1) && Math.hypot(p.x - base.x, p.z - base.z) > 3 * r1) free = true; }
        if (!free) { stuck++; if (ex.length < 2) ex.push(`start (${x.toFixed(2)},${z.toFixed(2)}) beside building ${A.id} -> after growth at (${base.x.toFixed(2)},${base.z.toFixed(2)}) inside building ${solidFor(base.x, base.z, h1)!.id}`); } } } }
  console.log(`${String(k).padStart(2)} -> ${String(k + 1).padEnd(2)} (${h0.toFixed(2)} -> ${h1.toFixed(2)} m) | ${n} | ${far} | ${maxPush.toFixed(1)} | ${inside1} | ${inside30} | ${stuck}`);
  for (const s of ex) console.log('      ', s);
}
