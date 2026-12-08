// Cover: (1) snap distance on engage, (2) can cover put/slide a player into a solid building, (3) are they trapped afterwards.
import { world, stepPlayer, MoveState, CONFIG, playerRadius, playerSpeed, DT, emptyInput, heightForKills } from './common.ts';
const w = world(); const none = new Set<number>();
const solidAt = (x: number, z: number, h: number) => { const b = w.buildingAt(x, z); return b && !w.isEnterable(b, h) ? b : null; };
for (const k of [0, 3, 5]) {
  const h = heightForKills(k), r = playerRadius(h); let tried = 0, engaged = 0, clipped = 0, slidDeep = 0, trapped = 0, maxSnap = 0; const ex: string[] = [];
  for (const A of w.buildings) {
    if (Math.hypot(A.cx, A.cz) > 700 || A.h < h * 0.75) continue;
    for (let v = 0; v < A.n; v++) for (let a = 0; a < 6; a++) {
      const x = A.pts[v * 2] + Math.cos(a * 1.047) * (r + 0.3), z = A.pts[v * 2 + 1] + Math.sin(a * 1.047) * (r + 0.3);
      if (w.buildingAt(x, z)) continue; const q = { x, z }; if (w.collideCircle(q, r, h, {})) continue; // must be a legal standing spot: nothing pushes it
      tried++;
      const p: MoveState = { x, z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
      const inp = emptyInput(1); inp.cover = true; stepPlayer(p, inp, DT, w, none);
      if (!p.cover) continue; engaged++; const snap = Math.hypot(p.x - x, p.z - z); if (snap > maxSnap) maxSnap = snap;
      let b0 = solidAt(p.x, p.z, h); const tmp = { e: 0, x: 0, z: 0, s: 0 }; let deep = b0 ? w.closestOnOutline(b0, p.x, p.z, tmp) : 0;
      // slide along the cover edge both ways
      let maxDeep = deep, where = b0; const start = { ...p, cover: { ...p.cover! } };
      for (const dir of [1, -1]) {
        Object.assign(p, start, { cover: { ...start.cover } }); const e = w.edge(w.buildings[p.cover!.b], p.cover!.e);
        for (let t = 0; t < 90 && p.cover; t++) { const i2 = emptyInput(t + 2); i2.cover = true; i2.yaw = Math.atan2(-e.tx * dir, -e.tz * dir); i2.my = 1; stepPlayer(p, i2, DT, w, none); const b = solidAt(p.x, p.z, h); if (b) { const d = w.closestOnOutline(b, p.x, p.z, tmp); if (d > maxDeep) { maxDeep = d; where = b; } } }
        if (maxDeep > Math.max(0.05, r * 0.5)) {
          // leave cover and try to walk out in 8 directions for 3 s each
          const inside = { ...p, cover: p.cover ? { ...p.cover } : null }; let escaped = false;
          if (solidAt(p.x, p.z, h)) { for (let d8 = 0; d8 < 8 && !escaped; d8++) { Object.assign(p, inside, { cover: null }); for (let t = 0; t < 90; t++) { const i3 = emptyInput(200 + t); i3.yaw = d8 * 0.785; i3.my = 1; stepPlayer(p, i3, DT, w, none); } if (!solidAt(p.x, p.z, h)) escaped = true; }
            if (!escaped) { trapped++; if (ex.length < 3) ex.push(`TRAPPED start=(${x.toFixed(2)},${z.toFixed(2)}) coverBld=${start.cover.b} edge=${start.cover.e} inside bld=${where!.id}(h=${where!.h},${where!.doorEdges ? 'enterable' : 'solid'}) depth=${maxDeep.toFixed(2)} dir=${dir}`); } }
          break;
        }
      }
      if (b0 && deep > 0.01) clipped++; if (maxDeep > Math.max(0.05, r * 0.5)) { slidDeep++; if (ex.length < 3 && !ex.some((s) => s.startsWith('DEEP'))) ex.push(`DEEP start=(${x.toFixed(2)},${z.toFixed(2)}) coverBld=${start.cover.b} edge=${start.cover.e} inside bld=${where!.id} depth=${maxDeep.toFixed(2)}`); }
    }
  }
  console.log(`h=${h.toFixed(3)} r=${r.toFixed(3)}: legal standing spots tried=${tried}, cover engaged=${engaged}, max snap on engage=${maxSnap.toFixed(2)} m (= ${(maxSnap / (playerSpeed(h) * DT)).toFixed(0)} ticks of running), centre inside a solid footprint right after engaging=${clipped}, slid >0.5r deep into a solid footprint while in cover=${slidDeep}, could not walk out afterwards=${trapped}`);
  for (const s of ex) console.log('   ', s);
}
