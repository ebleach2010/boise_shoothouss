// Extreme-scale + cover probes. Run: cd /home/user/boise_shoothouss && npx tsx <this file>
import { readFileSync } from 'node:fs';
import {
  World, MapData, LobbyPlayer, GameEvent, emptyInput, CONFIG, stepPlayer, MoveState, DT, playerSpeed, playerRadius, heightForKills, InputCmd, mulberry32, F, sizeScale, WEAPONS,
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
/** worst penetration of a circle into any SOLID (for this h) building; >0 means still overlapping */
function penetration(x: number, z: number, r: number, h: number) {
  let worst = 0; let n = 0;
  for (const b of w.buildings) {
    if (x + r < b.minX || x - r > b.maxX || z + r < b.minZ || z - r > b.maxZ) continue;
    if (w.isEnterable(b, h)) continue;
    const inside = w.pointInBuilding(b, x, z); const d = w.closestOnOutline(b, x, z, tmp);
    const pen = inside ? r + d : r - d; if (pen > 1e-3) { n++; if (pen > worst) worst = pen; }
  }
  return { worst, n };
}

log('=== E1. does collideCircle actually resolve overlap? random points within 600 m of the centre, 400 samples per size');
for (const k of [0, 3, 5, 6, 7, 8, 9, 10, 11]) {
  const h = heightForKills(k), r = playerRadius(h); const rng = mulberry32(99 + k); let bad = 0, worst = 0, maxJump = 0, sumJump = 0;
  for (let i = 0; i < 400; i++) {
    const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * 600; const p = { x: Math.cos(a) * d, z: Math.sin(a) * d }; const o = { ...p };
    w.collideCircle(p, r, h, {});
    const pen = penetration(p.x, p.z, r, h); if (pen.worst > 0.01) { bad++; worst = Math.max(worst, pen.worst); }
    const j = Math.hypot(p.x - o.x, p.z - o.z); maxJump = Math.max(maxJump, j); sumJump += j;
  }
  log(`kills=${k} h=${f(h, 2)} r=${f(r, 2)}: still overlapping a solid building after collideCircle in ${bad}/400 samples (worst residual penetration ${f(worst, 2)} m); mean push ${f(sumJump / 400, 2)} m, max push ${f(maxJump, 1)} m`);
}

log('\n=== E2. growing in place on a downtown street (no rampage, NO input): where does the player end up, and does it rest?');
{
  // a spot on a street close to the centre
  let sx = 0, sz = 0, best = 1e9;
  for (let x = -150; x <= 150; x += 3) for (let z = -150; z <= 150; z += 3) { const p = { x, z }; if (w.buildingAt(x, z)) continue; const q = { ...p }; if (w.collideCircle(q, 1.0, 1.7, {})) continue; const d = Math.hypot(x, z); if (d < best) { best = d; sx = x; sz = z; } }
  log('street spot', sx, sz);
  const m = new Match(w, roster(2), { seed: 3 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  const a = [...m.players.values()][0]; m.action(a.id, 'exit'); a.x = sx; a.z = sz; a.protectedUntil = 0;
  for (const k of [3, 5, 6, 7, 8, 9, 10, 11]) {
    m.debug(a.id, 'grow', k, 0); const x0 = a.x, z0 = a.z; let first = 0, total = 0, maxStep = 0, lastStep = 0; let px = a.x, pz = a.z;
    for (let i = 0; i < 90; i++) { m.queueInput(a.id, inp({ seq: m.time * 1000 + i + 1, yaw: 0 })); m.tick(); const s = Math.hypot(a.x - px, a.z - pz); if (i === 0) first = s; total += s; maxStep = Math.max(maxStep, s); lastStep = s; px = a.x; pz = a.z; }
    const pen = penetration(a.x, a.z, playerRadius(a.h), a.h);
    log(`grow to kills=${k} (h=${f(a.h, 1)} r=${f(playerRadius(a.h), 1)}): first-tick shove ${f(first, 2)} m, path length over 3 s with zero input ${f(total, 1)} m, biggest single-tick jump ${f(maxStep, 1)} m, still moving on last tick ${f(lastStep, 3)} m, net ${f(Math.hypot(a.x - x0, a.z - z0), 1)} m, residual overlap ${f(pen.worst, 1)} m with ${pen.n} buildings, destroyed=${m.destroyedSet.size}`);
  }
}

log('\n=== E3. giant walking through downtown WITHOUT rampage vs WITH rampage (expected distance = speed * 3 s)');
for (const k of [7, 9, 11]) for (const rampage of [false, true]) {
  const m = new Match(w, roster(2), { seed: 3 }); const a = [...m.players.values()][0]; m.action(a.id, 'exit'); a.protectedUntil = 0;
  m.debug(a.id, 'grow', k, 0); a.x = -700; a.z = 0; const pos = { x: a.x, z: a.z }; w.collideCircle(pos, playerRadius(a.h), a.h, {}); a.x = pos.x; a.z = pos.z;
  const x0 = a.x, z0 = a.z; let maxStep = 0, px = a.x, pz = a.z; const yaw = Math.atan2(-1, 0); let nonFinite = false; const t0 = performance.now();
  for (let i = 0; i < 90; i++) { m.queueInput(a.id, inp({ seq: i + 1, my: 1, yaw, rampage })); m.tick(); const s = Math.hypot(a.x - px, a.z - pz); maxStep = Math.max(maxStep, s); px = a.x; pz = a.z; if (!Number.isFinite(a.x + a.z)) nonFinite = true; }
  const ms3 = performance.now() - t0;
  log(`kills=${k} h=${f(a.h, 1)} rampage=${rampage}: travelled ${f(Math.hypot(a.x - x0, a.z - z0), 1)} m of ${f(playerSpeed(a.h) * 3, 1)} m possible; max single-tick step ${f(maxStep, 1)} m (nominal ${f(playerSpeed(a.h) * DT, 1)}); destroyed ${m.destroyedSet.size}; nonFinite=${nonFinite}; 90 ticks took ${f(ms3, 0)} ms (budget 3000 ms)`);
}

log('\n=== E4. tunnelling test for tiny players: 3000 random walks into walls of enterable + solid buildings (h=0.1524 and h=0.3048)');
for (const h of [0.1524, 0.3048]) {
  const rng = mulberry32(5); const r = playerRadius(h); let crossings = 0, trials = 0;
  const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 500 && b.area > 60);
  for (let t = 0; t < 3000; t++) {
    const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < 1.5) continue;
    const s = e.len * (0.1 + 0.8 * rng()); const enterable = w.isEnterable(b, h);
    if (enterable) { const it = w.getInterior(b); if (it.doors.some((d) => d.edge === ei && s > d.t0 - 0.3 && s < d.t1 + 0.3)) continue; }
    const p = ms(h, e.ax + e.tx * s + e.nx * (r + 0.3), e.az + e.tz * s + e.nz * (r + 0.3));
    if (w.buildingAt(p.x, p.z)) continue; const chk = { x: p.x, z: p.z }; if (w.collideCircle(chk, r, h, {})) continue;
    trials++; const ang = (rng() - 0.5) * 1.2; const yaw = Math.atan2(e.nx, e.nz) + ang;
    for (let i = 0; i < 45; i++) stepPlayer(p, inp({ my: 1, yaw }), DT, w, none);
    // crossed if the centre is now on the inner side of that wall line near s
    const side = (p.x - e.ax) * e.nx + (p.z - e.az) * e.nz; if (side < 0 && w.pointInBuilding(b, p.x, p.z)) crossings++;
  }
  log(`h=${h}: ${crossings} wall crossings in ${trials} trials`);
}

log('\n=== E5. substep count / per-tick travel relative to radius at each size (tunnel margin)');
for (const k of [0, 2, 4, 6, 8, 10, 12]) { const h = heightForKills(k), r = playerRadius(h), dist = playerSpeed(h) * DT; const steps = Math.max(1, Math.min(8, Math.ceil(dist / Math.max(0.03, r * 0.9)))); log(`kills=${k}: travel/tick ${f(dist, 4)} m, r ${f(r, 4)}, substeps ${steps}, step/r ${f(dist / steps / r, 2)}`); }

log('\n=== E6. weapon numbers at the extremes');
for (const k of [0, 11, 12]) { const h = heightForKills(k); log(`kills=${k} h=${f(h, 2)}: muzzleY=${f(h * CONFIG.player.muzzleHeight, 3)} sizeScale=${f(sizeScale(h), 1)} pistol range=${f(WEAPONS.pistol.range * sizeScale(h), 0)} m, pistol spread at 100 m = +-${f(100 * WEAPONS.pistol.spread, 2)} m, melee reach=${f(playerRadius(h) + h * 0.7, 2)} m, hitbox r=${f(playerRadius(h), 3)}`); }
{
  // can a 312 m giant hit a six-inch player standing 60 m from its feet with a pistol (perfect aim, 200 tries)?
  const m = new Match(w, roster(2), { seed: 11 }); for (const b of w.buildings) m.destroyedSet.add(b.id);
  const [a, b] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(b.id, 'exit'); a.protectedUntil = b.protectedUntil = 0; m.debug(a.id, 'grow', 11, 0);
  a.x = 0; a.z = 0; b.x = a.x + playerRadius(a.h) + 60; b.z = 0; b.hp = b.maxHp = 1e12; let hits = 0; const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  for (let i = 0; i < 200; i++) { a.ammo.pistol.mag = 8; a.reloadUntil = 0; a.nextFireAt = 0; const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); m.fire(a.id, [dx / d, dy / d, dz / d]); }
  hits = ev.filter((e) => e.k === 'shot' && e.hit === b.id).length;
  log(`312 m giant, perfect aim at a 0.15 m player 60 m from its side (range ${f(Math.hypot(b.x, a.h * 0.62), 0)} m): ${hits}/200 pistol hits`);
  // reverse: tiny shooting the giant
  ev.length = 0; a.hp = a.maxHp;
  for (let i = 0; i < 50; i++) { b.ammo.pistol.mag = 8; b.reloadUntil = 0; b.nextFireAt = 0; const dx = a.x - b.x, dy = a.h * 0.3 - b.h * 0.62, dz = a.z - b.z; const d = Math.hypot(dx, dy, dz); m.fire(b.id, [dx / d, dy / d, dz / d]); }
  log(`tiny shooting the giant: ${ev.filter((e) => e.k === 'shot' && e.hit === a.id).length}/50 hits, dmg per hit ${JSON.stringify([...new Set(ev.filter((e) => e.k === 'dmg').map((e) => (e as { a: number }).a))])} of maxHp ${a.maxHp}`);
}

log('\n=== F. cover / peek');
{
  const mk = () => { const m = new Match(w, roster(2), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const ps = [...m.players.values()]; ps.forEach((p) => { m.action(p.id, 'exit'); p.protectedUntil = 0; }); return { m, ps, ev }; };
  const b = w.buildings.find((x) => !x.doorEdges && x.h > 4 && x.n === 4 && w.edge(x, 0).len > 6 && Math.hypot(x.cx, x.cz) < 600 && !w.buildingAt(w.edge(x, 0).ax - w.edge(x, 0).tx * 0.5 + w.edge(x, 0).nx * 0.3, w.edge(x, 0).az - w.edge(x, 0).tz * 0.5 + w.edge(x, 0).nz * 0.3))!; const e = w.edge(b, 0);
  for (const h of [0.1524, 1.2192, 3.9]) {
    const { m, ps: [a, c] } = mk(); a.h = h; const r = playerRadius(h);
    a.x = e.ax + e.tx * Math.min(2, e.len / 2) + e.nx * (r + 0.2); a.z = e.az + e.tz * Math.min(2, e.len / 2) + e.nz * (r + 0.2); const yaw = Math.atan2(e.nx, e.nz);
    let seq = 1; const step = (mx: number, my: number, cover: boolean, n = 1, sneak = false) => { for (let i = 0; i < n; i++) { m.queueInput(a.id, inp({ seq: seq++, mx, my, yaw, cover, sneak })); m.tick(); } };
    step(0, 0, true); const inCover = !!a.cover; const snapF = m.snapshot().p.find((p) => p.i === a.id)!;
    const dir = Math.sign(Math.cos(yaw) * e.tx - Math.sin(yaw) * e.tz) || 1;
    const s0 = a.cover?.s ?? 0; step(-dir, 0, true, 30); const slideSpeed = Math.abs((a.cover?.s ?? 0) - s0); // 1 second
    step(-dir, 0, true, 400); const peek = a.peek; const sPeek = a.cover?.s ?? NaN; const snapPeek = m.snapshot().p.find((p) => p.i === a.id)!;
    // exposure while peeking: is the centre past the corner by more than r (i.e. whole body out)?
    const past = -sPeek;
    // shot from behind the building line (other side of the corner) at the peeking player
    c.h = h; c.x = a.x - e.tx * 6 - e.nx * (r * 1.0 + 4); c.z = a.z - e.tz * 6 - e.nz * (r + 4); c.ammo.pistol.mag = 8;
    const los = w.lineOfSight(c.x, c.h * 0.62, c.z, a.x, a.h * 0.5, a.z);
    step(0, -1, true, 3); const left = a.cover === null;
    log(`h=${h}: enterCover=${inCover} F.cover bit=${!!(snapF.f & F.cover)} cv in snapshot=${JSON.stringify(snapF.cv)}; slide speed=${f(slideSpeed, 3)} m/s (run ${f(playerSpeed(h), 3)} x coverSpeedFactor ${CONFIG.player.coverSpeedFactor}); peek=${peek} F.peek bit=${!!(snapPeek.f & F.peek)} centre is ${f(past, 3)} m past the corner = ${f(past / r, 2)} radii (whole cylinder past corner if >1); leaves on back-pedal=${left}`);
  }
  // cover against a parked car / inside a building / wall taller-than rule
  {
    const { m, ps: [a] } = mk(); let car = w.cars[0]; for (const c of w.cars) { const sx = c.x - c.uz * 2, sz = c.z + c.ux * 2; const q = { x: sx, z: sz }; if (!w.collideCircle(q, 0.5, 1.7, {}) && !w.buildingAt(sx, sz) && !w.nearestWall(sx, sz, 4, 1.2, undefined)) { car = c; break; } }
    a.h = 1.2192; a.x = car.x - car.uz * (car.hv + 0.45); a.z = car.z + car.ux * (car.hv + 0.45); m.queueInput(a.id, inp({ seq: 1, cover: true })); m.tick();
    log(`cover next to a parked car (no building within 4 m): cover=${JSON.stringify(a.cover)} -> cars are ${a.cover ? '' : 'NOT '}usable as cover`);
  }
  {
    const { m, ps: [a] } = mk(); const bb = w.buildings.find((x) => x.doorEdges && x.cat === 'restaurant')!; const it = w.getInterior(bb); const sp = it.spots[0];
    a.h = 0.1524; a.x = sp[0]; a.z = sp[1]; const near = w.closestOnOutline(bb, a.x, a.z, tmp);
    // walk to the nearest wall from inside
    const ed = w.edge(bb, tmp.e); a.x = tmp.x - ed.nx * 0.2; a.z = tmp.z - ed.nz * 0.2; m.queueInput(a.id, inp({ seq: 1, cover: true })); m.tick();
    log(`cover from INSIDE an enterable building, 0.2 m from its wall (was ${f(near, 2)} m): cover=${JSON.stringify(a.cover)} inside=${w.pointInBuilding(bb, a.x, a.z)}`);
    const box = it.boxes.find((q) => q.kind === 'counter'); if (box) { a.cover = null; a.x = box.x - box.uz * (box.hv + 0.1); a.z = box.z + box.ux * (box.hv + 0.1); m.queueInput(a.id, inp({ seq: 2, cover: true })); m.tick(); log(`cover at an interior counter: cover=${JSON.stringify(a.cover)}`); }
  }
  {
    // firing while in cover is allowed? and does cover reduce incoming damage by itself (no: only geometry)
    const { m, ps: [a, c], ev } = mk(); a.h = c.h = 1.2192; const r = playerRadius(a.h); a.x = e.ax + e.tx * 2 + e.nx * (r + 0.2); a.z = e.az + e.tz * 2 + e.nz * (r + 0.2);
    m.queueInput(a.id, inp({ seq: 1, cover: true })); m.tick();
    c.x = a.x + e.nx * 8; c.z = a.z + e.nz * 8; c.ammo.pistol.mag = 8; const hp0 = a.hp; const dx = a.x - c.x, dz = a.z - c.z; const d = Math.hypot(dx, dz);
    m.fire(c.id, [dx / d, 0, dz / d]); log(`player in cover shot from the open side: hp ${hp0} -> ${f(a.hp, 1)} (cover gives no damage reduction, only the wall behind you)`);
    ev.length = 0; m.fire(a.id, [e.nx, 0, e.nz]); log(`firing while in cover: events=${JSON.stringify(ev.map((x) => x.k))} still in cover=${!!a.cover}`);
  }
}

log('\n=== G. what the wire carries about a character (one PSnap) and the event kinds');
{
  const m = new Match(w, roster(2), { seed: 7 }); const s = m.snapshot(); log('PSnap keys:', Object.keys(s.p[0]).join(','), ' bytes/snapshot:', JSON.stringify(s).length);
}
