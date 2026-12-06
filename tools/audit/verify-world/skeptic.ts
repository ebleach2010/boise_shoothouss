// Skeptic probe (read-only against the repo).
// Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/skeptic.ts
import { readFileSync } from 'node:fs';
import {
  World, MapData, CONFIG, LobbyPlayer, GameEvent, emptyInput, stepPlayer, playerRadius, playerSpeed, heightForKills, maxHealthForKills, mulberry32, Building,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const MAP = '/home/user/boise_shoothouss/assets/maps/boise.json';
const load = () => new World(JSON.parse(readFileSync(MAP, 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const out = (k: string, v: unknown) => console.log(k.padEnd(64), typeof v === 'string' ? v : JSON.stringify(v));
const hdr = (s: string) => console.log('\n===== ' + s);
const SEC = process.argv[2] ?? 'all';
const want = (s: string) => SEC === 'all' || SEC.includes(s);

const w = load();
const ent = w.buildings.filter((b) => b.doorEdges);
const none = new Set<number>();
const tmp = { e: 0, x: 0, z: 0, s: 0 };

/** distance by which a circle penetrates the solid part of building b for a player of height h (0 = clear) */
function solidOverlap(b: Building, x: number, z: number, r: number): number {
  if (w.pointInBuilding(b, x, z)) return r + w.closestOnOutline(b, x, z, tmp);
  const d = w.closestOnOutline(b, x, z, tmp); return d < r ? r - d : 0;
}
function nearBuildings(x: number, z: number, r: number): Building[] {
  const res: Building[] = [];
  for (const b of w.buildings) if (!(x + r < b.minX || x - r > b.maxX || z + r < b.minZ || z - r > b.maxZ)) res.push(b);
  return res;
}

// ------------------------------------------------------------------ A. interiors
if (want('A')) {
  hdr('A1. BOTH doors of every enterable building, walk IN and back OUT, every enterable growth step');
  for (const k of [0, 1, 2, 3]) {
    const h = heightForKills(k); const r = playerRadius(h);
    const res = [0, 1].map(() => ({ in: 0, out: 0, failIn: [] as number[], failOut: [] as number[] }));
    for (const b of ent) {
      const it = w.getInterior(b);
      it.doors.forEach((d, di) => {
        const p = { x: d.x + d.nx * (1.2 + r), z: d.z + d.nz * (1.2 + r), yaw: Math.atan2(d.nx, d.nz), h, cover: null, rampage: false, peek: 0, moving: 0 };
        const s = { x: p.x, z: p.z }; w.collideCircle(s, r, h); p.x = s.x; p.z = s.z;
        let inside = false; const need = 0.4 + r;
        for (let i = 0; i < 30 * 8 && !inside; i++) {
          // steer at a point 'need+0.3' inside the door, so a start that was nudged sideways still finds the opening
          const tx = d.x - d.nx * (need + 0.3), tz = d.z - d.nz * (need + 0.3); const yaw = Math.atan2(-(tx - p.x), -(tz - p.z));
          stepPlayer(p, { ...emptyInput(i + 1), my: 1, yaw }, 1 / 30, w, none);
          inside = w.pointInBuilding(b, p.x, p.z) && (p.x - d.x) * -d.nx + (p.z - d.z) * -d.nz > need;
        }
        if (inside) res[di].in++; else res[di].failIn.push(b.id);
        if (!inside) return;
        let outside = false;
        for (let i = 0; i < 30 * 8 && !outside; i++) {
          const tx = d.x + d.nx * (need + 0.6), tz = d.z + d.nz * (need + 0.6); const yaw = Math.atan2(-(tx - p.x), -(tz - p.z));
          stepPlayer(p, { ...emptyInput(i + 1), my: 1, yaw }, 1 / 30, w, none);
          outside = !w.pointInBuilding(b, p.x, p.z) && (p.x - d.x) * d.nx + (p.z - d.z) * d.nz > need;
        }
        if (outside) res[di].out++; else res[di].failOut.push(b.id);
      });
    }
    out(`h=${h.toFixed(4)} (${k} kills) door0 in/out, door1 in/out of ${ent.length}`, [res[0].in, res[0].out, res[1].in, res[1].out]);
    for (const di of [0, 1]) if (res[di].failIn.length || res[di].failOut.length) out(`   door${di} fail-in sample / fail-out sample`, [res[di].failIn.slice(0, 8), res[di].failOut.slice(0, 8)]);
  }

  hdr('A2. random walk INSIDE every interior: does a tiny/normal player ever cross the outline anywhere but a door gap?');
  for (const k of [0, 3]) {
    const h = heightForKills(k); const r = playerRadius(h); const rng = mulberry32(99 + k);
    let leaks = 0, steps = 0, exits = 0, stuckInWall = 0; const leakIds: number[] = [];
    for (const b of ent) {
      const it = w.getInterior(b); if (!it.spots.length) continue;
      const p = { x: it.spots[0][0], z: it.spots[0][1], yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
      let yaw = rng() * 6.28;
      for (let i = 0; i < 400; i++) {
        if (i % 25 === 0) yaw = rng() * 6.28;
        const ox = p.x, oz = p.z; const wasIn = w.pointInBuilding(b, ox, oz);
        stepPlayer(p, { ...emptyInput(i + 1), my: 1, yaw }, 1 / 30, w, none); steps++;
        const isIn = w.pointInBuilding(b, p.x, p.z);
        if (wasIn !== isIn) {
          // crossing: must be within a door interval on a door edge
          w.closestOnOutline(b, (ox + p.x) / 2, (oz + p.z) / 2, tmp);
          const door = it.doors.find((d) => d.edge === tmp.e && tmp.s > d.t0 - 0.02 && tmp.s < d.t1 + 0.02);
          if (door) exits++; else { leaks++; if (leakIds.length < 8) leakIds.push(b.id); }
          if (!isIn) break;
        }
      }
      // end state must not sit inside a wall's thickness
      for (const wl of it.walls) { const dx = wl.bx - wl.ax, dz = wl.bz - wl.az; const l2 = dx * dx + dz * dz || 1e-9; let t = ((p.x - wl.ax) * dx + (p.z - wl.az) * dz) / l2; t = Math.max(0, Math.min(1, t)); if (Math.hypot(p.x - wl.ax - dx * t, p.z - wl.az - dz * t) < r + CONFIG.interior.wall / 2 - 0.02) { stuckInWall++; break; } }
    }
    out(`h=${h.toFixed(3)}: steps / legit door crossings / WALL LEAKS / end overlapping a wall`, [steps, exits, leaks, stuckInWall]);
    if (leaks) out('   leak building ids', leakIds);
  }

  hdr('A3. growing while INSIDE (3 -> 4 kills = 2.44 m > interior.maxPlayerHeight 2.3): where does the server put the player?');
  {
    const h = heightForKills(4), r = playerRadius(h); let total = 0, clean = 0, stillInsideSome = 0, overlapping = 0, movedFar = 0; let worst = 0; const bad: { id: number; ov: number; into: number }[] = []; const dists: number[] = [];
    for (const b of ent) {
      const it = w.getInterior(b);
      for (const s of it.spots) {
        total++; const pos = { x: s[0], z: s[1] };
        // what the next server step does: stepPlayer with no stick input = one collideCircle call
        const p = { x: pos.x, z: pos.z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
        for (let i = 0; i < 30; i++) stepPlayer(p, emptyInput(i + 1), 1 / 30, w, none); // a full second of standing still
        const d = Math.hypot(p.x - s[0], p.z - s[1]); dists.push(d); if (d > 10) movedFar++;
        let ov = 0, into = -1;
        for (const nb of nearBuildings(p.x, p.z, r)) { const o = solidOverlap(nb, p.x, p.z, r); if (o > ov) { ov = o; into = nb.id; } }
        if (w.buildingAt(p.x, p.z)) stillInsideSome++;
        if (ov > 0.05) { overlapping++; if (bad.length < 6) bad.push({ id: b.id, ov: +ov.toFixed(2), into }); } else clean++;
        if (ov > worst) worst = ov;
      }
    }
    dists.sort((a, c) => a - c);
    out('interior spots tested / end clear of all solids / centre still inside a footprint / overlapping a solid >5 cm', [total, clean, stillInsideSome, overlapping]);
    out('teleport distance median / p95 / max (m); moved > 10 m', [dists[dists.length >> 1].toFixed(2), dists[Math.floor(dists.length * 0.95)].toFixed(2), dists[dists.length - 1].toFixed(2), movedFar]);
    out('worst remaining overlap (m) / samples', [worst.toFixed(2), bad]);
  }

  hdr('A4. same thing through the real Match (kill while indoors)');
  {
    const m = new Match(w, roster(2), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
    const [a, v] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(v.id, 'exit');
    const b = ent.find((x) => x.name === 'Union Block') ?? ent[0]; const it = w.getInterior(b);
    a.kills = 3; a.h = heightForKills(3); a.maxHp = a.hp = maxHealthForKills(3); a.x = it.spots[0][0]; a.z = it.spots[0][1]; a.protectedUntil = 0;
    v.x = it.spots[1][0]; v.z = it.spots[1][1]; v.protectedUntil = 0; v.hp = 1;
    const before = { x: a.x, z: a.z, inside: w.pointInBuilding(b, a.x, a.z) };
    const dx = v.x - a.x, dy = v.h * 0.5 - a.h * 0.62, dz = v.z - a.z; const d = Math.hypot(dx, dy, dz);
    m.fire(a.id, [dx / d, dy / d, dz / d]);
    out('building / killer h before', [b.id, b.name ?? '', b.cat, heightForKills(3)]);
    out('kill event', ev.find((e) => e.k === 'kill') ?? 'NO KILL (shot blocked by furniture?)');
    for (let i = 0; i < 3; i++) { m.queueInput(a.id, emptyInput(i + 1)); m.tick(); }
    out('killer h after / was inside / now inside footprint / jumped (m)', [a.h, before.inside, w.pointInBuilding(b, a.x, a.z), +Math.hypot(a.x - before.x, a.z - before.z).toFixed(2)]);
    out('can the 2.44 m player get back in? isEnterable', w.isEnterable(b, a.h));
  }

  hdr('A5. shots vs interior shell: wall blocks, door gap passes, ceiling blocks a giant shooting down');
  {
    const b = ent[0]; const it = w.getInterior(b); const d = it.doors[0];
    const o = { x: d.x + d.nx * 3, z: d.z + d.nz * 3 };
    out('ray through door gap at y=1.0 (expect none/far)', w.raycast(o.x, 1.0, o.z, -d.nx, 0, -d.nz, 3.5).kind);
    out('ray through door edge above door height y=2.6 (expect building)', w.raycast(o.x, 2.6, o.z, -d.nx, 0, -d.nz, 3.5).kind);
    const e = w.edge(b, d.edge); const off = d.t1 + 0.5 < e.len ? d.t1 + 0.4 : d.t0 - 0.4; const wx = e.ax + e.tx * off, wz = e.az + e.tz * off;
    out('ray at the wall beside the door y=1.0 (expect building)', w.raycast(wx + d.nx * 3, 1.0, wz + d.nz * 3, -d.nx, 0, -d.nz, 3.5).kind);
    const s = it.spots[0]; out('giant shooting straight down at an interior spot from 50 m (expect building = roof)', w.raycast(s[0], Math.max(50, b.h + 10), s[1], 0, -1, 0, 200).kind);
  }
}

// ------------------------------------------------------------------ B. rampage fuzz at every scale
if (want('B')) {
  hdr('B1. rampage fuzz: random walk through downtown at every growth step, rampage ON; invariants checked every tick');
  for (const k of [4, 5, 6, 7, 8, 10, 12]) {
    const m = new Match(w, roster(2), { seed: 100 + k, winHeight: 1e9 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
    const [a, o] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(o.id, 'exit'); o.x = 1500; o.z = 0;
    a.kills = k; a.h = heightForKills(k); a.maxHp = a.hp = maxHealthForKills(k); a.x = -30; a.z = 40; a.protectedUntil = 0;
    { const s = { x: a.x, z: a.z }; w.collideCircle(s, playerRadius(a.h), a.h); a.x = s.x; a.z = s.z; }
    const rng = mulberry32(k * 31 + 5); let yaw = 0, seq = 1, wrong = 0, insideTaller = 0, maxPen = 0, maxTick = 0; const r = playerRadius(a.h);
    const t0 = performance.now(); const N = 30 * 40;
    for (let i = 0; i < N; i++) {
      if (i % 45 === 0) yaw = rng() * 6.28;
      m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw, rampage: true });
      const t1 = performance.now(); m.tick(); maxTick = Math.max(maxTick, performance.now() - t1);
      if (i % 5 === 0) for (const nb of nearBuildings(a.x, a.z, r)) {
        if (m.destroyedSet.has(nb.id)) continue;
        if (nb.h < a.h) continue; // would be destroyed on contact
        if (w.pointInBuilding(nb, a.x, a.z)) insideTaller++;
        const pen = solidOverlap(nb, a.x, a.z, r); if (pen > maxPen) maxPen = pen;
      }
    }
    for (const e of ev) if (e.k === 'destroy' && !(w.buildings[e.b].h < a.h)) wrong++;
    const destroyed = ev.filter((e) => e.k === 'destroy').length;
    // any shorter building the giant is touching right now that is NOT destroyed?
    let missed = 0; for (const nb of nearBuildings(a.x, a.z, r)) if (!m.destroyedSet.has(nb.id) && nb.h < a.h && solidOverlap(nb, a.x, a.z, r) > 0.01) missed++;
    out(`${k} kills h=${a.h.toFixed(2)} r=${r.toFixed(2)} v=${playerSpeed(a.h).toFixed(1)}m/s`, { destroyed, destroyedNotShorter: wrong, ticksCentreInsideTallerBuilding: insideTaller, maxPenetrationIntoTaller_m: +maxPen.toFixed(2), touchingShorterButIntact: missed, msPerTickAvg: +((performance.now() - t0) / N).toFixed(3), msTickMax: +maxTick.toFixed(1) });
  }

  hdr('B2. same walk with rampage OFF (nothing may be destroyed; giant must stay out of every solid)');
  for (const k of [4, 5, 7, 9]) {
    const m = new Match(w, roster(2), { seed: 200 + k, winHeight: 1e9 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
    const [a, o] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(o.id, 'exit'); o.x = 1500; o.z = 0;
    a.kills = k; a.h = heightForKills(k); a.maxHp = a.hp = maxHealthForKills(k); a.x = -30; a.z = 40; a.protectedUntil = 0;
    { const s = { x: a.x, z: a.z }; w.collideCircle(s, playerRadius(a.h), a.h); a.x = s.x; a.z = s.z; }
    const rng = mulberry32(k * 17 + 3); let yaw = 0, seq = 1, inside = 0, maxPen = 0, pen25 = 0, samples = 0; const r = playerRadius(a.h); let jumpMax = 0;
    for (let i = 0; i < 30 * 40; i++) {
      if (i % 45 === 0) yaw = rng() * 6.28;
      const ox = a.x, oz = a.z;
      m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw, rampage: false }); m.tick();
      jumpMax = Math.max(jumpMax, Math.hypot(a.x - ox, a.z - oz));
      samples++; let worst = 0;
      for (const nb of nearBuildings(a.x, a.z, r)) { if (w.pointInBuilding(nb, a.x, a.z)) inside++; const pen = solidOverlap(nb, a.x, a.z, r); if (pen > worst) worst = pen; }
      if (worst > maxPen) maxPen = worst; if (worst > r * 0.25) pen25++;
    }
    out(`${k} kills h=${a.h.toFixed(2)} r=${r.toFixed(2)} step=${(playerSpeed(a.h) / 30).toFixed(2)}m`, { destroyed: ev.filter((e) => e.k === 'destroy').length, ticksCentreInsideBuilding: inside, maxPenetration_m: +maxPen.toFixed(2), ticksPenetratingMoreThanQuarterRadius: `${pen25}/${samples}`, biggestSingleTickJump_m: +jumpMax.toFixed(2) });
  }

  hdr('B3. can a giant be squeezed THROUGH a taller building? walk straight at the tallest tower from 4 sides, rampage on');
  {
    const tb = w.buildings[w.map.meta.tallest.i];
    for (const k of [5, 7, 9]) {
      const h = heightForKills(k), r = playerRadius(h); let crossed = 0;
      for (let ang = 0; ang < 8; ang++) {
        const a0 = ang * Math.PI / 4; const R = Math.sqrt(tb.area) * 1.2 + r + 15;
        const p = { x: tb.cx + Math.cos(a0) * R, z: tb.cz + Math.sin(a0) * R, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
        const des = new Set<number>(); const hits: number[] = [];
        const yaw = Math.atan2(-(tb.cx - p.x), -(tb.cz - p.z)); let wasInside = false;
        for (let i = 0; i < 30 * 30; i++) { hits.length = 0; stepPlayer(p, { ...emptyInput(i + 1), my: 1, yaw, rampage: true }, 1 / 30, w, des, hits); for (const id of hits) if (w.buildings[id].h < h) des.add(id); if (w.pointInBuilding(tb, p.x, p.z)) wasInside = true; }
        // crossed = ended on the far side of the tower centre along the walking direction
        const far = (p.x - tb.cx) * Math.cos(a0) + (p.z - tb.cz) * Math.sin(a0) < -Math.sqrt(tb.area) * 0.5;
        if (wasInside || (far && Math.abs((p.x - tb.cx) * -Math.sin(a0) + (p.z - tb.cz) * Math.cos(a0)) < 3)) crossed++;
      }
      out(`h=${h.toFixed(2)} vs ${tb.name} ${tb.h} m: approaches where the giant got inside / straight through`, `${crossed}/8`);
    }
  }

  hdr('B4. whole-city rampage by the final-size giant: event volume and late-join payload');
  {
    const m = new Match(w, roster(2), { seed: 5, winHeight: 1e9 }); let n = 0; m.onEvent = (e) => { if (e.k === 'destroy') n++; };
    const [a, o] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(o.id, 'exit'); o.x = 1500; o.z = 0;
    a.kills = 12; a.h = heightForKills(12); a.maxHp = a.hp = maxHealthForKills(12); a.x = 0; a.z = 0; a.protectedUntil = 0;
    let seq = 1, maxPerTick = 0, maxMs = 0; const t0 = performance.now();
    for (let i = 0; i < 30 * 60; i++) { const before = n; const yaw = (i / (30 * 60)) * Math.PI * 12; m.queueInput(a.id, { ...emptyInput(seq++), my: 1, yaw, rampage: true }); const t1 = performance.now(); m.tick(); maxMs = Math.max(maxMs, performance.now() - t1); maxPerTick = Math.max(maxPerTick, n - before); }
    const init = JSON.stringify(m.init(0, roster(2)));
    out('h / destroyed after 60 s spiral / max destroy events in one tick / worst tick ms / total ms', [a.h, n, maxPerTick, +maxMs.toFixed(1), Math.round(performance.now() - t0)]);
    out('MatchInit size for a late joiner (bytes) / destroyed entries', [init.length, m.destroyed.size]);
  }
}

// ------------------------------------------------------------------ C. world boundary + scale extremes of static obstacles
if (want('C')) {
  hdr('C. one-mile boundary and parked-car / tree rules by size');
  for (const k of [0, 3, 6, 12]) {
    const h = heightForKills(k); const r = playerRadius(h);
    const p = { x: w.radius - r - 5, z: 0, yaw: -Math.PI / 2, h, cover: null, rampage: false, peek: 0, moving: 0 }; const des = new Set<number>(w.buildings.map((b) => b.id));
    for (let i = 0; i < 30 * 60; i++) stepPlayer(p, { ...emptyInput(i + 1), my: 1, yaw: p.yaw }, 1 / 30, w, des);
    out(`h=${h.toFixed(2)} walking east for 60 s: final centre radius / limit (radius - r)`, [+(Math.hypot(p.x, p.z)).toFixed(2), +(w.radius - r).toFixed(2)]);
  }
  const car = w.cars[0];
  for (const h of [0.1524, 0.3048, 1.2192, 4.8768, 9.7536]) { const pos = { x: car.x, z: car.z }; const moved = w.collideCircle(pos, playerRadius(h), h, { destroyed: new Set(w.buildings.map((b) => b.id)) }); out(`standing on parked car #0 at h=${h}: pushed out?`, moved); }
  const tr = w.trees[0];
  for (const h of [0.1524, 4.8768, 9.7536]) { const pos = { x: tr.x + 0.01, z: tr.z }; const moved = w.collideCircle(pos, playerRadius(h), h, { destroyed: new Set(w.buildings.map((b) => b.id)) }); out(`standing on tree #0 at h=${h}: pushed out?`, moved); }
  out('buildings whose footprint reaches past the boundary circle', w.buildings.filter((b) => { for (let i = 0; i < b.n; i++) if (Math.hypot(b.pts[i * 2], b.pts[i * 2 + 1]) > w.radius) return true; return false; }).length);
}

// ------------------------------------------------------------------ D. pickups vs interiors and size
if (want('D')) {
  hdr('D. pickups: where they are and who can reach them');
  const m = new Match(w, roster(2), { seed: 7 });
  const inB = m.pickups.filter((p) => w.buildingAt(p.x, p.z));
  out('pickups / inside an enterable footprint', [m.pickups.length, inB.length]);
  // a 4-kill player (2.44 m) cannot enter: how many indoor pickups are still within reach from outside the walls?
  for (const k of [4, 5, 7]) {
    const h = heightForKills(k), reach = Math.max(CONFIG.player.pickupReachMin, h * CONFIG.player.pickupReachPerHeight), r = playerRadius(h);
    let ok = 0; for (const p of inB) { const b = w.buildingAt(p.x, p.z)!; if (w.closestOnOutline(b, p.x, p.z, tmp) + r < reach) ok++; }
    out(`h=${h.toFixed(2)} reach=${reach.toFixed(2)}: indoor pickups collectable THROUGH the wall from outside`, `${ok}/${inB.length}`);
  }
  // server grabs through walls: put a 4-kill player right outside the wall nearest an indoor health pack
  const hp = inB.find((p) => p.kind === 'health' || p.kind === 'ammo');
  if (hp) {
    const [a] = [...m.players.values()]; m.action(a.id, 'exit'); a.kills = 5; a.h = heightForKills(5); const b = w.buildingAt(hp.x, hp.z)!; w.closestOnOutline(b, hp.x, hp.z, tmp); const e = w.edge(b, tmp.e);
    a.x = tmp.x + e.nx * (playerRadius(a.h) + 0.05); a.z = tmp.z + e.nz * (playerRadius(a.h) + 0.05); a.ammo.pistol.reserve = 0; const hk0 = a.healthPacks;
    m.tick(); out(`4.88 m player outside the wall, ${hp.kind} pack ${Math.hypot(a.x - hp.x, a.z - hp.z).toFixed(2)} m away indoors -> taken through the wall?`, [!hp.avail, a.healthPacks - hk0]);
  }
}
