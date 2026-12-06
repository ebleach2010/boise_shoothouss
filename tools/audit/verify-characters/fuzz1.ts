// Skeptic fuzz for the character controller. Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/fuzz1.ts [section...]
import { readFileSync } from 'node:fs';
import {
  World, MapData, LobbyPlayer, GameEvent, emptyInput, CONFIG, stepPlayer, MoveState, DT, playerSpeed, playerRadius, heightForKills, InputCmd, mulberry32, Building,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const none = new Set<number>();
const ms = (h: number, x = 0, z = 0): MoveState => ({ x, z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 });
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o });
const log = (...a: unknown[]) => console.log(...a);
const f = (v: number, d = 3) => +v.toFixed(d);
const tmp = { e: 0, x: 0, z: 0, s: 0 };
const want = new Set(process.argv.slice(2)); const on = (s: string) => want.size === 0 || want.has(s);

// --- geometry helpers independent of the code under test
function segSeg(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const d1x = bx - ax, d1z = bz - az, d2x = dx - cx, d2z = dz - cz; const den = d1x * d2z - d1z * d2x; if (Math.abs(den) < 1e-12) return false;
  const t = ((cx - ax) * d2z - (cz - az) * d2x) / den, u = ((cx - ax) * d1z - (cz - az) * d1x) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}
const nearB = (x: number, z: number, reach: number) => w.buildings.filter((b) => !(x + reach < b.minX || x - reach > b.maxX || z + reach < b.minZ || z - reach > b.maxZ));
/** does the straight move a->b cross a wall that is solid for a player of height h? returns description or '' */
function crossesWall(ax: number, az: number, bx: number, bz: number, h: number, skip?: { b: number; e: number }): string {
  const reach = Math.hypot(bx - ax, bz - az) + 1;
  for (const b of nearB((ax + bx) / 2, (az + bz) / 2, reach)) {
    if (w.isEnterable(b, h)) {
      for (const wl of w.getInterior(b).walls) if (segSeg(ax, az, bx, bz, wl.ax, wl.az, wl.bx, wl.bz)) return `interior/exterior wall of enterable b#${b.id}`;
    } else {
      for (let e = 0; e < b.n; e++) { if (skip && skip.b === b.id && skip.e === e) continue; const ed = w.edge(b, e); if (segSeg(ax, az, bx, bz, ed.ax, ed.az, ed.bx, ed.bz)) return `outline of solid b#${b.id} (h=${b.h})`; }
    }
  }
  return '';
}
function insideSolid(x: number, z: number, h: number): Building | null { for (const b of nearB(x, z, 1)) if (!w.isEnterable(b, h) && w.pointInBuilding(b, x, z)) return b; return null; }
function streetPoints(rng: () => number, n: number, maxR: number): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = []; const roads = w.map.roads.filter((r) => r.c !== 'footway' && r.c !== 'path' && r.c !== 'steps');
  for (let k = 0; k < n * 50 && out.length < n; k++) {
    const r = roads[Math.floor(rng() * roads.length)]; const i = Math.floor(rng() * (r.p.length / 2)); const x = r.p[i * 2], z = r.p[i * 2 + 1];
    if (Math.hypot(x, z) > maxR || w.buildingAt(x, z)) continue; out.push({ x, z });
  }
  return out;
}

log(`world radius ${w.radius} buildings ${w.buildings.length} tallest ${w.tallest}`);

// ---------------------------------------------------------------- F1 random wall-hugging walks
if (on('F1')) {
  log('\n=== F1. adversarial wall-hugging random walks, rampage OFF. 400 walkers x 240 ticks per size. Heading re-rolled every 0.3-1.5 s, biased into the nearest wall.');
  for (const k of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const h = heightForKills(k), r = playerRadius(h), nominal = playerSpeed(h) * DT; const rng = mulberry32(100 + k);
    const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450 && b.area > 40);
    let walkers = 0, ticks = 0, shoveTicks = 0, teleTicks = 0, insideTicks = 0, crossTicks = 0, maxStep = 0, nonFinite = 0; const ex: string[] = [];
    for (let t = 0; t < 4000 && walkers < 400; t++) {
      const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < 1) continue;
      const s = e.len * rng(); const p = ms(h, e.ax + e.tx * s + e.nx * (r + 0.2 + rng() * r), e.az + e.tz * s + e.nz * (r + 0.2 + rng() * r));
      if (w.buildingAt(p.x, p.z)) continue; const chk = { x: p.x, z: p.z }; if (w.collideCircle(chk, r, h, {})) continue;
      walkers++; let yaw = 0, until = 0;
      for (let i = 0; i < 240; i++) {
        if (i >= until) {
          until = i + 9 + Math.floor(rng() * 36);
          // aim into the nearest solid outline most of the time
          let best = 1e9, tx = 0, tz = 0; for (const o of nearB(p.x, p.z, 30)) { const d = w.closestOnOutline(o, p.x, p.z, tmp); if (d < best) { best = d; tx = tmp.x; tz = tmp.z; } }
          yaw = rng() < 0.75 && best < 1e8 ? Math.atan2(-(tx - p.x), -(tz - p.z)) + (rng() - 0.5) * 2.4 : rng() * Math.PI * 2;
        }
        const px = p.x, pz = p.z; stepPlayer(p, inp({ my: 1, yaw }), DT, w, none); ticks++;
        if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) { nonFinite++; break; }
        const d = Math.hypot(p.x - px, p.z - pz); if (d > maxStep) maxStep = d;
        if (d > nominal * 1.05 + 1e-6) shoveTicks++;
        if (d > Math.max(2 * r, 3 * nominal)) { teleTicks++; if (ex.length < 4) ex.push(`TELEPORT ${f(d, 2)} m (nominal ${f(nominal, 3)}) from (${f(px, 2)},${f(pz, 2)}) to (${f(p.x, 2)},${f(p.z, 2)}) yaw=${f(yaw, 3)}`); }
        const ins = insideSolid(p.x, p.z, h); if (ins) insideTicks++;
        const c = crossesWall(px, pz, p.x, p.z, h); if (c) { crossTicks++; if (ex.length < 8) ex.push(`CROSS ${c}: (${f(px, 3)},${f(pz, 3)}) -> (${f(p.x, 3)},${f(p.z, 3)}) step ${f(d, 3)} m yaw=${f(yaw, 3)}`); }
      }
    }
    log(`kills=${k} h=${f(h, 2)} r=${f(r, 3)}: walkers=${walkers} ticks=${ticks} | step>nominal(shove) ticks=${shoveTicks} | teleport(>max(2r,3 steps)) ticks=${teleTicks} | centre-inside-solid ticks=${insideTicks} | wall-crossing ticks=${crossTicks} | max step ${f(maxStep, 3)} m = ${f(maxStep / nominal, 1)}x nominal | nonFinite=${nonFinite}`);
    for (const s of ex) log('    ', s);
  }
}

// ---------------------------------------------------------------- F2 growing indoors
if (on('F2')) {
  log('\n=== F2. the 4th kill indoors (1.22 m -> 2.44 m crosses interior.maxPlayerHeight 2.3): where does the player go? One trial per interior spot of every enterable building within 600 m.');
  const m = new Match(w, roster(2), { seed: 3 }); const a = [...m.players.values()][0]; m.action(a.id, 'exit'); a.protectedUntil = 0;
  let trials = 0, movedOut = 0, endInsideSolid = 0, stillOverlap = 0, crossed = 0, maxShove = 0, sumShove = 0, cantMove = 0; const ex: string[] = [];
  for (const b of w.buildings) {
    if (!b.doorEdges || Math.hypot(b.cx, b.cz) > 600) continue;
    for (const sp of w.getInterior(b).spots.slice(0, 2)) {
      m.debug(a.id, 'grow', 3, 0); a.x = sp[0]; a.z = sp[1]; a.cover = null;
      for (let i = 0; i < 5; i++) { m.queueInput(a.id, inp({ seq: ++a.lastSeq + 1 })); m.tick(); }
      if (!w.pointInBuilding(b, a.x, a.z)) continue;
      const sx = a.x, sz = a.z; trials++;
      m.debug(a.id, 'grow', 4, 0); let path = 0; let px = a.x, pz = a.z; let cr = '';
      for (let i = 0; i < 30; i++) { m.queueInput(a.id, inp({ seq: a.lastSeq + 1 })); m.tick(); const d = Math.hypot(a.x - px, a.z - pz); path += d; if (!cr && d > 0) cr = crossesWall(px, pz, a.x, a.z, 1.2192); px = a.x; pz = a.z; }
      const net = Math.hypot(a.x - sx, a.z - sz); if (net > 0.01) movedOut++; sumShove += net; if (net > maxShove) maxShove = net; if (cr) crossed++;
      const ins = insideSolid(a.x, a.z, a.h); if (ins) endInsideSolid++;
      const chk = { x: a.x, z: a.z }; w.collideCircle(chk, playerRadius(a.h), a.h, {}); if (Math.hypot(chk.x - a.x, chk.z - a.z) > 0.01) stillOverlap++;
      // can it walk afterwards? try 8 headings for 1 s each from the resting place
      let bestWalk = 0; for (let q = 0; q < 8; q++) { const t = ms(a.h, a.x, a.z); for (let i = 0; i < 30; i++) stepPlayer(t, inp({ my: 1, yaw: q * Math.PI / 4 }), DT, w, none); bestWalk = Math.max(bestWalk, Math.hypot(t.x - a.x, t.z - a.z)); }
      if (bestWalk < playerSpeed(a.h) * 0.25) cantMove++;
      if (ex.length < 5 && (ins || net > 8)) ex.push(`b#${b.id} ${b.cat} "${b.name ?? ''}" spot (${f(sx, 2)},${f(sz, 2)}) -> (${f(a.x, 2)},${f(a.z, 2)}) net ${f(net, 2)} m path ${f(path, 2)} m endInsideSolid=${ins ? '#' + ins.id : 'no'} bestWalk1s=${f(bestWalk, 2)} m`);
    }
  }
  log(`trials=${trials}: thrown out of the room through a wall in ${crossed} (moved at all: ${movedOut}); mean displacement ${f(sumShove / trials, 2)} m, max ${f(maxShove, 2)} m; ends with centre inside a solid building: ${endInsideSolid}; still overlapping something after 1 s: ${stillOverlap}; cannot walk >25% of 1 s nominal in any of 8 headings afterwards: ${cantMove}`);
  for (const s of ex) log('    ', s);
}

// ---------------------------------------------------------------- F3 cover snap
if (on('F3')) {
  log('\n=== F3. cover snap: one tick with the cover button, zero stick. Displacement in that single tick, and whether the straight line to the new spot passes through a solid wall / ends overlapping something.');
  for (const k of [0, 2, 3, 4, 5, 6, 7, 8]) {
    const h = heightForKills(k), r = playerRadius(h), nominal = playerSpeed(h) * DT; const rng = mulberry32(900 + k); const reach = Math.max(0.5, h * 1.6) + r;
    let tried = 0, took = 0, sum = 0, maxD = 0, crossed = 0, endOverlap = 0, endInside = 0, throughCarTree = 0; const ex: string[] = [];
    const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 450 && b.area > 40 && b.h >= h * 0.75);
    for (let t = 0; t < 6000 && tried < 1500; t++) {
      const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < 1) continue;
      const s = e.len * rng(); const off = r + rng() * (reach - r) * 0.98;
      const p = ms(h, e.ax + e.tx * s + e.nx * off, e.az + e.tz * s + e.nz * off);
      const chk = { x: p.x, z: p.z }; if (w.collideCircle(chk, r, h, {})) continue; if (insideSolid(p.x, p.z, h)) continue;
      tried++; const sx = p.x, sz = p.z; const startIn = w.buildingAt(p.x, p.z);
      stepPlayer(p, inp({ cover: true, yaw: rng() * 6.28 }), DT, w, none);
      if (!p.cover) continue; took++;
      const d = Math.hypot(p.x - sx, p.z - sz); sum += d; if (d > maxD) maxD = d;
      const c = crossesWall(sx, sz, p.x, p.z, h, { b: p.cover.b, e: p.cover.e });
      const end = { x: p.x, z: p.z }; const mv = w.collideCircle(end, r, h, {}) && Math.hypot(end.x - p.x, end.z - p.z) > Math.max(0.02, r * 0.2);
      const ins = insideSolid(p.x, p.z, h);
      if (c) { crossed++; if (ex.length < 4) ex.push(`THROUGH ${c}: from (${f(sx, 2)},${f(sz, 2)})${startIn ? ' [inside enterable b#' + startIn.id + ']' : ''} to (${f(p.x, 2)},${f(p.z, 2)}) = ${f(d, 2)} m in one tick; cover on b#${p.cover.b} edge ${p.cover.e}`); }
      if (mv) endOverlap++; if (ins) { endInside++; if (ex.length < 6) ex.push(`ENDS INSIDE solid b#${ins.id}: from (${f(sx, 2)},${f(sz, 2)}) to (${f(p.x, 2)},${f(p.z, 2)}) cover on b#${p.cover.b}`); }
    }
    log(`kills=${k} h=${f(h, 2)} reach=${f(reach, 2)} m (normal step ${f(nominal, 3)} m): tried=${tried} took cover=${took}; snap distance mean ${f(sum / Math.max(1, took), 2)} m max ${f(maxD, 2)} m = ${f(maxD / nominal, 0)} ticks of running; path through a solid wall: ${crossed}; ends overlapping a solid by >0.2r: ${endOverlap}; ends with centre inside a solid building: ${endInside}`);
    for (const s of ex) log('    ', s);
  }
}

// ---------------------------------------------------------------- F4 rampage ON next to taller buildings
if (on('F4')) {
  log('\n=== F4. rampage ON, giant shorter than some towers (39 m and 78 m): walk at the tallest buildings. Per-tick step vs nominal.');
  const tall = w.buildings.filter((b) => b.h > 80).sort((x, y) => y.h - x.h).slice(0, 6);
  for (const k of [8, 9]) {
    const h = heightForKills(k), r = playerRadius(h), nominal = playerSpeed(h) * DT;
    for (const b of tall) {
      let worst = 0, tele = 0, ins = 0, n = 0; const dset = new Set<number>();
      for (let q = 0; q < 12; q++) {
        const ang = q * Math.PI / 6; const p = ms(h, b.cx + Math.cos(ang) * (Math.sqrt(b.area) + r + 60), b.cz + Math.sin(ang) * (Math.sqrt(b.area) + r + 60));
        const yaw = Math.atan2(-(b.cx - p.x), -(b.cz - p.z)); const hits: number[] = [];
        for (let i = 0; i < 150; i++) { const px = p.x, pz = p.z; stepPlayer(p, inp({ my: 1, yaw: yaw + Math.sin(i / 20) * 0.5, rampage: true }), DT, w, dset, hits); for (const id of hits) dset.add(id); hits.length = 0; const d = Math.hypot(p.x - px, p.z - pz); n++; if (d > worst) worst = d; if (d > 3 * nominal) tele++; if (w.pointInBuilding(b, p.x, p.z)) ins++; }
      }
      log(`kills=${k} h=${f(h, 1)} vs b#${b.id} "${b.name ?? ''}" h=${b.h}: ticks=${n} worst step ${f(worst, 1)} m = ${f(worst / nominal, 1)}x nominal; ticks with step >3x nominal: ${tele}; ticks with centre inside the tower: ${ins}; destroyed ${dset.size}`);
    }
  }
}

// ---------------------------------------------------------------- F5 where does the growth shove start?
if (on('F5')) {
  log('\n=== F5. boundary of the giant growth shove. 150 random street points within 450 m; player stands still (zero stick, rampage off) and is grown one kill at a time through the real Match (debug grow), 45 ticks between kills.');
  const rng = mulberry32(77); const pts = streetPoints(rng, 150, 450);
  const stat = new Map<number, { n: number; moved: number; big: number; sum: number; max: number; inside: number; maxTick: number }>();
  for (const sp of pts) {
    const m = new Match(w, roster(2), { seed: 3 }); const a = [...m.players.values()][0]; m.action(a.id, 'exit'); a.protectedUntil = 0; m.debug(a.id, 'grow', 3, 0); m.debug(a.id, 'tp', sp.x, sp.z);
    for (let i = 0; i < 10; i++) { m.queueInput(a.id, inp({ seq: a.lastSeq + 1 })); m.tick(); }
    for (let k = 4; k <= 11; k++) {
      const sx = a.x, sz = a.z; m.debug(a.id, 'grow', k, 0); let path = 0, px = a.x, pz = a.z, maxTick = 0;
      for (let i = 0; i < 45; i++) { m.queueInput(a.id, inp({ seq: a.lastSeq + 1 })); m.tick(); const d = Math.hypot(a.x - px, a.z - pz); path += d; if (d > maxTick) maxTick = d; px = a.x; pz = a.z; }
      const r = playerRadius(a.h); const s = stat.get(k) ?? { n: 0, moved: 0, big: 0, sum: 0, max: 0, inside: 0, maxTick: 0 }; stat.set(k, s);
      s.n++; if (path > 0.01) s.moved++; if (path > 2 * r) s.big++; s.sum += path; if (path > s.max) s.max = path; if (maxTick > s.maxTick) s.maxTick = maxTick; if (insideSolid(a.x, a.z, a.h)) s.inside++;
    }
  }
  for (const [k, s] of stat) { const h = heightForKills(k); log(`grow to kills=${k} h=${f(h, 1)} r=${f(playerRadius(h), 1)}: moved with no input at ${s.moved}/${s.n} spots; path > one body diameter at ${s.big}/${s.n}; mean path ${f(s.sum / s.n, 1)} m, max ${f(s.max, 1)} m, biggest single tick ${f(s.maxTick, 1)} m (1 s of running = ${f(playerSpeed(h), 1)} m); resting with centre inside a solid building at ${s.inside}/${s.n}`); }

  log('\n--- F5b. walking, rampage off: 100 street points x random heading held for 3 s. Fraction of the nominal distance covered and worst single tick.');
  for (const k of [3, 5, 6, 7, 8, 9, 10, 11]) {
    const h = heightForKills(k), nominal = playerSpeed(h) * DT; const rg = mulberry32(500 + k); const sp = streetPoints(rg, 100, 450); let frac = 0, n = 0, stuck = 0, tele = 0, worst = 0;
    for (const s of sp) {
      const p = ms(h, s.x, s.z); for (let i = 0; i < 30; i++) stepPlayer(p, inp({}), DT, w, none); // settle
      const yaw = rg() * 6.28; const sx = p.x, sz = p.z; let path = 0;
      for (let i = 0; i < 90; i++) { const px = p.x, pz = p.z; stepPlayer(p, inp({ my: 1, yaw }), DT, w, none); const d = Math.hypot(p.x - px, p.z - pz); path += d; if (d > worst) worst = d; if (d > 3 * nominal) tele++; }
      const net = Math.hypot(p.x - sx, p.z - sz) / (nominal * 90); frac += net; n++; if (net < 0.1) stuck++;
    }
    log(`kills=${k} h=${f(h, 1)}: mean net progress ${f(100 * frac / n, 0)}% of open-ground distance; walks that got <10%: ${stuck}/${n}; ticks with step >3x nominal: ${tele}; worst tick ${f(worst, 1)} m = ${f(worst / nominal, 1)}x`);
  }
}
