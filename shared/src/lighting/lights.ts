/**
 * Light sources of the shared lighting model (D7, Build 1). ONE model decides both what the client draws and who the
 * server lets see whom, so "it looked dark to me" and "the server says you were lit" can never disagree.
 *
 *   static lights   street lamps, door and interior lamps, venue signs. Derived from the map and the world seed by
 *                   generateStaticLights (same list on server and client), baked into the LightField (field.ts).
 *   dynamic lights  headlights, tactical flashlights, the always-on under-barrel bulb, muzzle flashes, cigarette
 *                   embers. Rebuilt every evaluation from actor and vehicle state by collectDynamicLights.
 *
 * Only the TACTICAL FLASHLIGHT (`flash`) carries the damage rule (CONFIG.flashlight: x2 dealt, x2 taken) and only its
 * beam exposes the player it hits; the under-barrel bulb is light and nothing else.
 * Rule for this folder: exact operations and dmath only (see physics/dmath.ts), no clock, no Math.random. Inside this
 * folder work is counted in rays; the CALLER (server light system, client lighting system) turns its millisecond
 * budget into a ray count.
 */
import { CONFIG, bulbRange, sizeScale } from '../config';
import { mulberry32, streamSeed } from '../math';
import { dcos, dsin } from '../physics/dmath';
import { VEHICLE_KINDS, VENUE_KINDS } from '../protocol';
import type { Venue } from '../venues';
import type { World } from '../world';
import { crosses } from './plan';

export type StaticLightKind = 'street' | 'door' | 'interior' | 'bar' | 'gas' | 'shop';
export interface StaticLight {
  id: number;                           // index in the generated list
  kind: StaticLightKind;
  x: number; y: number; z: number;      // m
  range: number;                        // m; no light beyond it
  cr: number; cg: number; cb: number;   // linear colour x power (may exceed 1)
  bid: number;                          // building it belongs to, -1 = none: it goes dark when that building is destroyed
  inside: boolean;                      // inside a building: lights the interior and spills out through the doors only
}
export type DynLightKind = 'head' | 'flash' | 'bulb' | 'muzzle' | 'ember';
export interface DynLight {
  kind: DynLightKind;
  owner: number;                        // player id; for 'head' the vehicle id
  x: number; y: number; z: number;      // m
  dx: number; dy: number; dz: number;   // unit axis of the cone; unused for an omni light
  cos: number;                          // cosine of the cone's half angle; -1 = omni
  range: number;                        // m
  power: number;                        // intensity at the source
  exposes: boolean;                     // true only for 'flash': being caught in it starts the exposure timer
}
export const newDynLight = (): DynLight => ({ kind: 'bulb', owner: -1, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: -1, cos: -1, range: 0, power: 0, exposes: false });

/** What collectDynamicLights needs to know about a character. */
export interface LightActor {
  id: number; x: number; z: number; h: number; yaw: number; pitch: number;
  y: number;                            // height of the feet above y = 0 (Player.y: 0 on the ground, the seat height for a rider)
  flash: boolean;                       // tactical flashlight on (F.flash)
  firearm: boolean;                     // holding a firearm: the under-barrel bulb is lit
  muzzleTick: number;                   // FIRST TICK THAT SIMULATES the last shot, -1 = never. fire() runs between ticks, so the server stamps tickN + 1 (never the tick already finished: with evalTicks 2 that loses every second flash)
  ember: boolean;                       // cigarette lit
  hidden: boolean;                      // dead, or riding inside a vehicle: emits nothing
}
/** ...and about a vehicle (pose of the body origin; q is body -> world). */
export interface LightVehicle { id: number; kind: number; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; lights: boolean }

/**
 * Smooth window falloff: (1 - d2 / range^2)^2 inside the range, 0 outside. `d2` is the SQUARED distance, so the
 * common case needs no square root; 1 at the source, zero value and zero slope at the range, exact arithmetic.
 * The client's shader uses the same expression, which is what keeps the picture and the visibility test in step.
 */
export function lightFalloff(d2: number, range: number): number {
  const r2 = range * range; if (!(d2 < r2)) return 0;
  const k = 1 - d2 / r2; return k * k;
}

const CELL = 40;
const cellKey = (x: number, z: number) => (Math.floor(x / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512;
const DRIVE = 1, LIT = 2;               // what a road is to the lamps: a carriageway, a lamp-lit road (a pedestrian street is only the second)
/** Key of a road vertex: roads that meet repeat the vertex in the map, so equal keys (to half a metre) are one junction. */
const vkey = (x: number, z: number) => (Math.round(x * 2) + 1048576) * 2097152 + Math.round(z * 2) + 1048576;

/**
 * The static lights of a map, ascending id, identical on every machine. `seed` is the PUBLIC world seed
 * (MatchInit.ws), never the match seed. Random choices use mulberry32(streamSeed(seed, 'lights')) (one draw per
 * lit road: the side of its first lamp) and per-building mulberry32((streamSeed(seed, 'lit') ^ buildingId) >>> 0)
 * (one draw: lit tonight or not).
 *  - street: every road whose class is in light.street.classes, in map order, block by block. A BLOCK runs between
 *    the road's ends and any vertex of it where three or more arms of lit roads meet (a road's end is one arm, a
 *    vertex it runs through two; on Boise the map already cuts every road at its junctions). The first and the last
 *    lamp of a block stand just clear of its ends: half the widest lit road meeting there plus `setback` along the
 *    block, which puts the lamps of a junction on its corners (a dead end counts the road itself); or half a step
 *    where exactly two road ends meet, the same street going on. Between them the lamps stand at an even pitch, as
 *    near the class step (`spacing` x spacingMult[class]) as the block allows: max(1, round(usable / step)) gaps
 *    over the usable length (block minus both clearances). A block with less than `minGap` usable gets one lamp in
 *    the middle of it, one shorter than its clearances none: the junctions at its ends light it.
 *    Lamps alternate sides along the road from a random first side, `setback` m outside the road edge, `height` up.
 *    On a bridge (MapRoad.b) they stand ON the deck edge: beside it is the river. A lamp never stands in a
 *    building, beyond the world radius, or closer than half a setback to a carriageway (any road of
 *    light.street.carriageway; a bridge lamp's own deck excepted): the other side is tried, then the lamp is left
 *    out. One within `minGap` of an earlier lamp is left out too (the corner two arms of a junction share, the two
 *    halves of a divided road).
 *  - then per enterable building, ascending id:
 *      door      one pool `out` m outside each door at light.door.height (half as far if that spot is in a building
 *                or a carriageway, else none);
 *      shopfront if the building is lit tonight (probability light.interior.litFrac[category]): the same fixture
 *                every light.door.every m along each door wall that is a FRONT, counted from the door, at
 *                light.door.front of the door pool's power. Kind 'door' as well. A door wall is a front unless,
 *                going straight out from the door in 1 m steps up to light.door.frontReach, a carriageway without
 *                lamps comes before a lamp-lit road: the map does not say which door is the back door, the service
 *                lane or car park behind it does, and those stay dark;
 *      interior  if lit: a lamp `drop` m under the ceiling above each interior spot (World.getInterior makes at
 *                most four), at most one per cell of a light.door.every m grid. Then the floor grid, at gridPower x
 *                the power, laid out in the frame of the front door (along its wall, and into the building): the
 *                outline's extent each way is cut into max(1, round(extent / light.interior.grid)) equal parts and
 *                a lamp hangs in the middle of every cell, so the pitch is as near `grid` as the building allows
 *                and the outer lamps are half a pitch from the walls. Then, for the wings, corners and back rooms
 *                that misses, one more at every point of a lattice of grid / 4 (from the same corner, rows then
 *                columns) that is still a whole `grid` or more from every lamp of the building it has no
 *                partition in the way of. Each of these lamps is first
 *                moved straight off any partition nearer than gridInset; it hangs only if the spot is in this
 *                building (World.buildingAt), at least gridInset from the outline and not inside furniture that
 *                reaches the lamp, and a cell's lamp only if none hangs within half a `grid` already.
 *                `inside` = true.
 *    All three carry bid = the building.
 *  - bar / gas / shop: one always-on sign light at each venue's door point (colour and reach from light.venue).
 * A destroyed building's lights are skipped by LightField, not removed from the list (ids never shift).
 */
export function generateStaticLights(world: World, venues: readonly Venue[], seed: number): StaticLight[] {
  const L = CONFIG.light, S = L.street, D = L.door, N = L.interior, I = CONFIG.interior; const out: StaticLight[] = [];
  const put = (kind: StaticLightKind, x: number, y: number, z: number, c: { range: number; power: number; color: number[] }, bid: number, inside: boolean, k = 1) => {
    const p = c.power * k; out.push({ id: out.length, kind, x, y, z, range: c.range, cr: c.color[0] * p, cg: c.color[1] * p, cb: c.color[2] * p, bid, inside });
  };

  // Segments of every carriageway and lamp-lit road on the world's 40 m grid, each in every cell its widened box
  // touches: [ax, az, bx, bz, half width, DRIVE | LIT, road index]. And per vertex of a lamp-lit road: [arms meeting there, widest of those roads].
  const seg: number[] = []; const roads = new Map<number, number[]>(); const arms = new Map<number, number[]>(); const pad = S.setback;
  world.map.roads.forEach((r, ri) => {
    const lit = S.classes.includes(r.c), what = (S.carriageway.includes(r.c) ? DRIVE : 0) | (lit ? LIT : 0), p = r.p; if (!what) return;
    if (lit) for (let i = 0; i + 1 < p.length; i += 2) {
      const k = vkey(p[i], p[i + 1]); let a = arms.get(k); if (!a) arms.set(k, a = [0, 0]);
      a[0] += i === 0 || i + 2 === p.length ? 1 : 2; if (r.w > a[1]) a[1] = r.w;
    }
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], hw = r.w / 2 + pad; const s = seg.length; seg.push(ax, az, bx, bz, r.w / 2, what, ri);
      for (let ix = Math.floor((Math.min(ax, bx) - hw) / CELL); ix <= Math.floor((Math.max(ax, bx) + hw) / CELL); ix++)
        for (let iz = Math.floor((Math.min(az, bz) - hw) / CELL); iz <= Math.floor((Math.max(az, bz) + hw) / CELL); iz++) {
          const k = (ix + 512) * 1024 + iz + 512; const c = roads.get(k); if (c) c.push(s); else roads.set(k, [s]);
        }
    }
  });
  const inStrip = (s: number, x: number, z: number, margin: number): boolean => {   // within `margin` of the surface of segment s
    const ax = seg[s], az = seg[s + 1], dx = seg[s + 2] - ax, dz = seg[s + 3] - az, w = seg[s + 4] + margin; const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - ax - dx * t, ez = z - az - dz * t; return ex * ex + ez * ez < w * w;
  };
  const onRoad = (x: number, z: number, margin: number, own: number): boolean => {   // in a carriageway; road `own` does not count
    const c = roads.get(cellKey(x, z)); if (!c) return false;
    for (const s of c) if (seg[s + 5] & DRIVE && seg[s + 6] !== own && inStrip(s, x, z, margin)) return true;
    return false;
  };
  const free = (x: number, z: number, margin: number, own = -1) => x * x + z * z < world.radius * world.radius && !world.buildingAt(x, z) && !onRoad(x, z, margin, own);

  // Street lamps.
  const lamps = new Map<number, number[]>(); const rng = mulberry32(streamSeed(seed, 'lights')); const gap2 = S.minGap * S.minGap;
  const crowded = (x: number, z: number): boolean => {
    for (let ox = -CELL; ox <= CELL; ox += CELL) for (let oz = -CELL; oz <= CELL; oz += CELL) {
      const c = lamps.get(cellKey(x + ox, z + oz)); if (!c) continue;
      for (const i of c) { const dx = out[i].x - x, dz = out[i].z - z; if (dx * dx + dz * dz < gap2) return true; }
    }
    return false;
  };
  const at: number[] = [];   // where one road's lamps go, as arc lengths from its start
  world.map.roads.forEach((r, ri) => {
    if (!S.classes.includes(r.c)) return;
    const p = r.p, step = S.spacing * (S.spacingMult[r.c] ?? 1), off = r.w / 2 + (r.b ? 0 : S.setback), own = r.b ? ri : -1; let side = rng() < 0.5 ? 1 : -1;
    at.length = 0; let run = 0, from = 0, c0 = 0;   // arc length so far; where the current block began and its clearance there
    for (let i = 0; i + 1 < p.length; i += 2) {
      if (i) { const dx = p[i] - p[i - 2], dz = p[i + 1] - p[i - 1]; run += Math.sqrt(dx * dx + dz * dz); }
      const a = arms.get(vkey(p[i], p[i + 1]))!, end = i === 0 || i + 2 === p.length; if (!end && a[0] < 3) continue;
      const c = end && a[0] === 2 ? step / 2 : a[1] / 2 + S.setback, usable = run - from - c0 - c;
      if (i && usable >= S.minGap) { const n = Math.max(1, Math.round(usable / step)); for (let k = 0; k <= n; k++) at.push(from + c0 + usable * k / n); }
      else if (i && usable >= 0) at.push(from + c0 + usable / 2);
      from = run; c0 = c;
    }
    for (let i = 0, q = 0, done = 0; i + 3 < p.length && q < at.length; i += 2) {
      const ax = p[i], az = p[i + 1], dx = p[i + 2] - ax, dz = p[i + 3] - az; const len = Math.sqrt(dx * dx + dz * dz); if (len < 1e-6) continue;
      const tx = dx / len, tz = dz / len;
      for (; q < at.length && at[q] <= done + len; q++, side = -side) {
        const px = ax + tx * (at[q] - done), pz = az + tz * (at[q] - done);
        let x = px + tz * off * side, z = pz - tx * off * side;
        if (!free(x, z, S.setback / 2, own)) { x = px - tz * off * side; z = pz + tx * off * side; if (!free(x, z, S.setback / 2, own)) continue; }
        if (crowded(x, z)) continue;
        const k = cellKey(x, z); const c = lamps.get(k); if (c) c.push(out.length); else lamps.set(k, [out.length]);
        put('street', x, S.height, z, S, -1, false);
      }
      done += len;
    }
  });

  // Doors, shopfronts and interior lamps.
  const litSeed = streamSeed(seed, 'lit'); const near = { e: 0, x: 0, z: 0, s: 0 };
  const fixture = (wx: number, wz: number, nx: number, nz: number, bid: number, k: number) => {
    for (let o = D.out; o > D.out / 3; o /= 2) { const x = wx + nx * o, z = wz + nz * o; if (free(x, z, 0)) { put('door', x, D.height, z, D, bid, false, k); return; } }
  };
  const front = (x: number, z: number, nx: number, nz: number): boolean => {   // what the wall of a door looks onto: false if a lane without lamps comes first
    for (let o = 1; o <= D.frontReach; o++) {
      const px = x + nx * o, pz = z + nz * o, c = roads.get(cellKey(px, pz)); if (!c) continue; let lane = false;
      for (const s of c) if (inStrip(s, px, pz, 0)) { if (seg[s + 5] & LIT) return true; lane = true; }
      if (lane) return false;
    }
    return true;
  };
  for (const b of world.buildings) {
    if (!b.doorEdges) continue;
    const it = world.getInterior(b); const lit = mulberry32((litSeed ^ b.id) >>> 0)() < (N.litFrac[b.cat] ?? 0);
    for (const d of it.doors) {
      fixture(d.x, d.z, d.nx, d.nz, b.id, 1);
      if (!lit || !front(d.x, d.z, d.nx, d.nz)) continue;
      const e = d.edge, n = b.n, ex = b.pts[((e + 1) % n) * 2] - b.pts[e * 2], ez = b.pts[((e + 1) % n) * 2 + 1] - b.pts[e * 2 + 1];
      const half = Math.sqrt(ex * ex + ez * ez) / 2;                    // the door sits in the middle of its wall
      for (let s = D.every; s <= half - D.every / 2; s += D.every) {
        fixture(d.x - d.nz * s, d.z + d.nx * s, d.nx, d.nz, b.id, D.front); fixture(d.x + d.nz * s, d.z - d.nx * s, d.nx, d.nz, b.id, D.front);
      }
    }
    if (!lit || !it.doors.length) continue;
    const taken: number[] = []; const y = Math.min(I.ceiling, b.h) - N.drop, first = out.length;
    for (const [x, z] of it.spots) {
      const k = Math.floor(x / D.every) * 4096 + Math.floor(z / D.every); if (taken.includes(k)) continue;
      taken.push(k); put('interior', x, y, z, N, b.id, true);
    }
    // The floor grid, in the frame of the front door: u along its wall, v into the building.
    const d0 = it.doors[0], ux = -d0.nz, uz = d0.nx, vx = -d0.nx, vz = -d0.nz, G = N.grid; let u0 = 0, u1 = 0, v0 = 0, v1 = 0, sx = 0, sz = 0;
    for (let i = 0; i < b.n; i++) {
      const rx = b.pts[i * 2] - d0.x, rz = b.pts[i * 2 + 1] - d0.z, pu = rx * ux + rz * uz, pv = rx * vx + rz * vz;
      if (pu < u0) u0 = pu; if (pu > u1) u1 = pu; if (pv < v0) v0 = pv; if (pv > v1) v1 = pv;   // a wing may reach out past the line of the door wall: v0 < 0
    }
    const seat = (u: number, v: number): boolean => {   // where a lamp for (u, v) hangs, into sx / sz: moved off the partitions; false if it cannot hang there
      let x = d0.x + ux * u + vx * v, z = d0.z + uz * u + vz * v;
      for (const w of it.partitions) {
        const ex = w.bx - w.ax, ez = w.bz - w.az, l2 = ex * ex + ez * ez; if (l2 < 1e-9) continue;
        let t = ((x - w.ax) * ex + (z - w.az) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = x - w.ax - ex * t, qz = z - w.az - ez * t, d = Math.sqrt(qx * qx + qz * qz); if (d >= N.gridInset) continue;
        if (d > 1e-6) { x += qx / d * (N.gridInset - d); z += qz / d * (N.gridInset - d); } else { const len = Math.sqrt(l2); x += ez / len * N.gridInset; z -= ex / len * N.gridInset; }
      }
      sx = x; sz = z; if (world.buildingAt(x, z) !== b || world.closestOnOutline(b, x, z, near) < N.gridInset) return false;
      for (const o of it.boxes) if (o.h >= y && Math.abs((x - o.x) * o.ux + (z - o.z) * o.uz) <= o.hu && Math.abs((z - o.z) * o.ux - (x - o.x) * o.uz) <= o.hv) return false;
      return true;
    };
    const lone = (d: number, room: boolean): boolean => {   // no lamp of this building hangs within d of (sx, sz); with `room`, lamps behind a partition do not count
      for (let i = first; i < out.length; i++) {
        const lx = out[i].x, lz = out[i].z, dx = lx - sx, dz = lz - sz; if (dx * dx + dz * dz >= d * d) continue;
        if (!room || !it.partitions.some((w) => crosses(sx, sz, lx, lz, w.ax, w.az, w.bx, w.bz))) return false;
      }
      return true;
    };
    const nu = Math.max(1, Math.round((u1 - u0) / G)), nv = Math.max(1, Math.round((v1 - v0) / G)), pu = (u1 - u0) / nu, pv = (v1 - v0) / nv;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) if (seat(u0 + (i + 0.5) * pu, v0 + (j + 0.5) * pv) && lone(G / 2, false)) put('interior', sx, y, sz, N, b.id, true, N.gridPower);
    for (let v = v0 + G / 8; v < v1; v += G / 4) for (let u = u0 + G / 8; u < u1; u += G / 4) if (seat(u, v) && lone(G, true)) put('interior', sx, y, sz, N, b.id, true, N.gridPower);   // wings, corners and back rooms the grid's lamps do not reach
  }

  // Venue signs.
  for (const v of venues) {
    const kind = VENUE_KINDS[v.kind]; if (!kind || world.buildingAt(v.dx, v.dz)) continue;
    put(kind, v.dx, D.height, v.dz, L.venue[kind], v.b, false);
  }
  return out;
}

const HEAD_INSET = 0.7;                  // headlamps sit this share of the half width from the centre line, at the nose, level with the body origin
function take(out: DynLight[], n: number, kind: DynLightKind, owner: number, x: number, y: number, z: number, range: number, power: number): DynLight {
  const l = out[n] ?? (out[n] = newDynLight());
  l.kind = kind; l.owner = owner; l.x = x; l.y = y; l.z = z; l.dx = 0; l.dy = 0; l.dz = -1; l.cos = -1; l.range = range; l.power = power; l.exposes = false;
  return l;
}
/**
 * Rebuilds the dynamic lights for this evaluation into `out` (objects are reused, the list grows as needed) and
 * returns how many there are. Both lists must come in ascending id: the order of the result is the order the
 * illumination sum is taken in. First the vehicles (two 'head' cones each when `lights`: at the nose, level with the
 * body origin, along the body's forward axis; light.head, not size-scaled; they expose only if
 * exposure.headlightsExpose), then the actors that are not `hidden`, for each:
 *   'flash'   if `flash`: cone along the look direction from muzzle height (y + h x player.muzzleHeight) on the body
 *             axis; half angle CONFIG.flashlight.angle at every size, range CONFIG.flashlight.range x sizeScale(h),
 *             power light.flash.power; the only light that exposes
 *   'bulb'    if `firearm`: omni at the same point, bulbRange(h), light.bulb.power. No flag, no damage rule
 *   'muzzle'  while 0 <= tick - muzzleTick < light.muzzle.ticks: omni, light.muzzle.range x sizeScale(h)
 *   'ember'   if `ember`: omni at 90 % of the height, light.ember.range x sizeScale(h)
 * Look directions come from dsin / dcos. A light starts on the body axis and never ahead of it, so it cannot begin
 * on the far side of a wall its owner leans against.
 */
export function collectDynamicLights(actors: readonly LightActor[], vehicles: readonly LightVehicle[], tick: number, out: DynLight[]): number {
  const L = CONFIG.light, P = CONFIG.player; let n = 0;
  for (const v of vehicles) {
    if (!v.lights) continue;
    const name = VEHICLE_KINDS[v.kind]; const half = name === 'heli' || name === undefined ? CONFIG.heli.half : CONFIG.vehicles[name].half;
    const { qx, qy, qz, qw } = v;
    // body forward (0, 0, -1) and right (1, 0, 0) turned into the world by q
    const fx = -2 * (qx * qz + qw * qy), fy = 2 * (qw * qx - qy * qz), fz = 2 * (qx * qx + qy * qy) - 1;
    const rx = 1 - 2 * (qy * qy + qz * qz), ry = 2 * (qx * qy + qw * qz), rz = 2 * (qx * qz - qw * qy);
    for (let s = -1; s <= 1; s += 2) {
      const a = half[0] * HEAD_INSET * s, l = take(out, n++, 'head', v.id, v.x + rx * a + fx * half[2], v.y + ry * a + fy * half[2], v.z + rz * a + fz * half[2], L.head.range, L.head.power);
      l.dx = fx; l.dy = fy; l.dz = fz; l.cos = dcos(L.head.angle); l.exposes = CONFIG.exposure.headlightsExpose;
    }
  }
  const cone = dcos(CONFIG.flashlight.angle);
  for (const a of actors) {
    if (a.hidden) continue;
    const s = sizeScale(a.h), my = a.y + a.h * P.muzzleHeight;
    if (a.flash) {
      const l = take(out, n++, 'flash', a.id, a.x, my, a.z, CONFIG.flashlight.range * s, L.flash.power); const cp = dcos(a.pitch);
      l.dx = -dsin(a.yaw) * cp; l.dy = dsin(a.pitch); l.dz = -dcos(a.yaw) * cp; l.cos = cone; l.exposes = true;
    }
    if (a.firearm) take(out, n++, 'bulb', a.id, a.x, my, a.z, bulbRange(a.h), L.bulb.power);
    if (a.muzzleTick >= 0 && tick >= a.muzzleTick && tick - a.muzzleTick < L.muzzle.ticks) take(out, n++, 'muzzle', a.id, a.x, my, a.z, L.muzzle.range * s, L.muzzle.power);
    if (a.ember) take(out, n++, 'ember', a.id, a.x, a.y + a.h * 0.9, a.z, L.ember.range * s, L.ember.power);
  }
  return n;
}
