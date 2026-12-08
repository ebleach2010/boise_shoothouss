/**
 * Staffed venues: bars, shops and gas stations where money is spent (Build 6). The map has NO business data, so the
 * list is GENERATED from the map's geometry and the public world seed by the same function on server and client:
 * nothing but MatchInit.ws travels, and no venue is a real business. Every label is generic ("BAR", "CORNER SHOP",
 * "GAS"); a real name or brand never appears (venues.useMapNames stays false).
 * Bars and shops are inside enterable buildings, at the counter World.getInterior already furnishes, so the counter
 * the player walks up to is the one the collision and the renderer know. Gas stations stand outdoors on open ground
 * beside an arterial road: a forecourt with a kiosk counter (the client draws canopy and pumps from Venue.r).
 */
import { CONFIG } from './config';
import { reachFor } from './interact';
import { mulberry32, streamSeed } from './math';
import { OFFER_KINDS, VENUE_KINDS } from './protocol';
import type { Building, Interior, World } from './world';

export interface Venue {
  id: number;             // index in the generated list: stable for a given map and world seed
  kind: number;           // VENUE_KINDS index
  b: number;              // building it occupies, -1 for a gas station (outdoors: it never closes); the venue closes when that building is destroyed
  name: string;           // sign and HUD label, generic ("BAR", "CORNER SHOP", "GAS"): generated, never a real business
  x: number; z: number;   // where a buyer stands: venues.standOff in front of the counter's customer face
  cx: number; cz: number; // counter centre (the interior's 'counter' box; for gas the kiosk counter)
  fx: number; fz: number; // unit normal of the counter's CUSTOMER face: points from the counter into the room / forecourt
  hu: number; hv: number; ch: number; // counter half length along its face, half depth, height (m)
  sx: number; sz: number; // where the staff stands: venues.staffOff behind the counter's back face
  dx: number; dz: number; // door centre, venues.doorOut outside it (sign, light pool, map marker); for gas the forecourt centre
  nx: number; nz: number; // outward unit normal of the door wall; for gas the direction from the forecourt to its road
  r: number;              // forecourt radius for gas (open ground, free of buildings, trees and parked cars), 0 indoors
  offers: number[];       // OFFER_KINDS indices it sells, ascending (offersAt(kind))
}
/** What a generateVenues call achieved against what CONFIG.venues asks for: the small proving ground cannot hold them all. */
export interface VenueReport { bars: number; shops: number; gas: number; wantBars: number; wantShops: number; wantGas: number; floods: number; sites: number }

const BAR_NAMES = ['BAR', 'PUB', 'TAVERN', 'LOUNGE'];
const SHOP_NAMES = ['CORNER SHOP', 'LIQUOR', '24 HR', 'EATS', 'MARKET'];
const GAS_NAMES = ['GAS', 'FUEL', 'GAS & GO'];
const BAR = 0, SHOP = 1, GAS = 2;   // VENUE_KINDS indices (shared/test/venues.test.ts checks them against the table)

/**
 * Same draw as generateStaticLights (lighting/lights.ts): is building b lit tonight? A venue must be, or its sign
 * would hang on a dark shop. Kept in step by shared/test/venues.test.ts, which compares against the lights themselves.
 */
export const litTonight = (b: Building, seed: number): boolean => mulberry32((streamSeed(seed, 'lit') ^ b.id) >>> 0)() < (CONFIG.light.interior.litFrac[b.cat] ?? 0);

/**
 * Deterministic venue list for a map, generated (never real). `seed` is the PUBLIC world seed (MatchInit.ws), never
 * the match seed. Random choices use mulberry32(streamSeed(seed, 'venues')) only: first one draw per candidate
 * building (every building with door edges whose category is 'restaurant' or 'retail', ascending id), then one draw
 * per forecourt site (in site order), then one name draw per venue in final order.
 *
 *  - A building is USABLE when it is lit tonight (litTonight), its interior has a 'counter' box, and a flood fill on a
 *    venues.grid lattice with a venues.body body (clear of the interior walls by body + interior.wall / 2, of every
 *    furniture box by body, inside this building's footprint) starting just inside a door reaches the buyer's spot.
 *    Only doors whose sign point (doorOut outside) is in no building count. The customer side of the counter is the
 *    side with more reachable floor (the room; a shop's till faces the shelves, a bar faces its tables); the buyer
 *    stands standOff in front of that face, the staff staffOff behind the other, and the staff's spot must be clear
 *    of walls and furniture as well. The reported door is the one the flood reached the buyer's spot from.
 *  - Bars come from restaurants, shops from retail, one venue per building. A candidate's key is its draw divided by
 *    1 + (distance from the map centre) / biasDist. Each kind is picked in two passes, both visiting candidates by
 *    descending key (ties: lower id) and keeping barSpacing / shopSpacing between two venues of the kind:
 *    COVERAGE, at most one per cell of a coverCell grid that has none yet (cells in ascending x then z), so the
 *    outskirts get one too;
 *    then FILL, downtown first because of the bias, until barCount bars / shopCount shops. Then a corner-bar pass: in
 *    every coverCell cell still without a bar, the best retail building no shop took becomes one (at most barCover
 *    more, so the outskirts, where the map has few restaurants, are not far from a drink). If fewer than minBars bars
 *    result, the remaining retail buildings are tried as bars (same spacing, no cell rule).
 *  - Gas stations: sites every gasStep m along each road of a gasRoads class (map order), both sides, the forecourt
 *    centre w / 2 + gasRadius off the centre line, so the circle of gasRadius touches the road. A site is valid when
 *    the circle is inside the world, touches no building footprint, holds no tree or parked car, touches no map area
 *    of a gasAvoid type nor any waterway, and the kiosk (half way to the back of the forecourt, its face to the road)
 *    and the buyer's spot are off every carriageway (light.street.carriageway). Sites are visited by descending draw,
 *    keeping gasSpacing between stations, until minGas.
 *  - Where the map cannot hold what CONFIG asks (the proving ground), the list holds what fits; `report` says how many
 *    of each were wanted and made. maxFloods and maxSites cap the work, so the call always ends and never throws.
 *  - Order: bars, then shops, by building id; then gas stations in site order. id = index.
 */
export function generateVenues(world: World, seed: number, report?: VenueReport): Venue[] {
  const V = CONFIG.venues, rng = mulberry32(streamSeed(seed, 'venues'));
  const work = { floods: 0, sites: 0 };
  const key = new Map<number, number>(); const bars0: Building[] = [], retail: Building[] = [];
  for (const b of world.buildings) {
    if (!b.doorEdges || (b.cat !== 'restaurant' && b.cat !== 'retail')) continue;
    const d = Math.sqrt(b.cx * b.cx + b.cz * b.cz); key.set(b.id, rng() / (1 + d / V.biasDist));
    (b.cat === 'restaurant' ? bars0 : retail).push(b);
  }
  const layouts = new Map<number, Layout | null>();
  const layoutOf = (b: Building): Layout | null => {
    if (layouts.has(b.id)) return layouts.get(b.id)!;
    if (work.floods >= V.maxFloods) return null;   // over the cap: not cached, nothing more is flood-filled this call
    work.floods++; const l = litTonight(b, seed) ? indoorLayout(world, b) : null; layouts.set(b.id, l); return l;
  };
  const taken = new Set<number>();
  const cellOf = (b: Building) => (Math.floor(b.cx / V.coverCell) + 64) * 128 + Math.floor(b.cz / V.coverCell) + 64;
  const pick = (cands: Building[], count: number, spacing: number, into: Building[], coverOnly = false) => {
    const order = cands.slice().sort((a, c) => key.get(c.id)! - key.get(a.id)! || a.id - c.id);
    const ok = (b: Building): boolean => {
      if (taken.has(b.id)) return false;
      for (const o of into) { const dx = o.cx - b.cx, dz = o.cz - b.cz; if (dx * dx + dz * dz < spacing * spacing) return false; }
      return !!layoutOf(b);
    };
    const cells = new Map<number, Building[]>();
    for (const b of order) { const k = cellOf(b), c = cells.get(k); if (c) c.push(b); else cells.set(k, [b]); }
    const has = new Set(into.map(cellOf));
    for (const k of [...cells.keys()].sort((a, c) => a - c)) {
      if (into.length >= count) break;
      if (has.has(k)) continue;
      for (const b of cells.get(k)!) if (ok(b)) { into.push(b); taken.add(b.id); break; }
    }
    if (!coverOnly) for (const b of order) { if (into.length >= count) break; if (ok(b)) { into.push(b); taken.add(b.id); } }
  };
  const bars: Building[] = [], shops: Building[] = [];
  pick(bars0, Math.max(V.barCount, V.minBars), V.barSpacing, bars);
  pick(retail, V.shopCount, V.shopSpacing, shops);
  pick(retail, bars.length + V.barCover, V.barSpacing, bars, true);   // corner bars where town has no restaurant
  if (bars.length < V.minBars) pick(retail, V.minBars, V.barSpacing, bars);
  const gas = gasSites(world, rng, work);

  const out: Venue[] = [];
  const indoor = (kind: number, list: Building[], names: string[]) => {
    for (const b of list.slice().sort((a, c) => a.id - c.id)) {
      const l = layouts.get(b.id)!;
      out.push({ id: out.length, kind, b: b.id, name: names[Math.floor(rng() * names.length)], x: l.x, z: l.z, cx: l.cx, cz: l.cz, fx: l.fx, fz: l.fz, hu: l.hu, hv: l.hv, ch: l.ch,
        sx: l.sx, sz: l.sz, dx: l.dx, dz: l.dz, nx: l.nx, nz: l.nz, r: 0, offers: offersAt(kind) });
    }
  };
  indoor(BAR, bars, BAR_NAMES); indoor(SHOP, shops, SHOP_NAMES);
  for (const g of gas) { g.id = out.length; g.name = GAS_NAMES[Math.floor(rng() * GAS_NAMES.length)]; out.push(g); }
  if (report) {
    report.bars = bars.length; report.shops = shops.length; report.gas = gas.length; report.floods = work.floods; report.sites = work.sites;
    report.wantBars = Math.max(V.barCount, V.minBars); report.wantShops = V.shopCount; report.wantGas = V.minGas;
  }
  return out;
}

interface Layout { x: number; z: number; cx: number; cz: number; fx: number; fz: number; hu: number; hv: number; ch: number; sx: number; sz: number; dx: number; dz: number; nx: number; nz: number }

/** Squared distance from (x, z) to segment a-b. */
function seg2(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = x - ax - dx * t, ez = z - az - dz * t; return ex * ex + ez * ez;
}
/** Is a body of radius r at (x, z) clear of building b's interior walls and furniture, and inside b? */
function clearAt(world: World, b: Building, it: Interior, x: number, z: number, r: number): boolean {
  if (world.buildingAt(x, z) !== b) return false;
  const rw = r + CONFIG.interior.wall / 2;
  for (const w of it.walls) if (seg2(x, z, w.ax, w.az, w.bx, w.bz) < rw * rw) return false;
  for (const o of it.boxes) {
    const px = x - o.x, pz = z - o.z, lu = px * o.ux + pz * o.uz, lv = -px * o.uz + pz * o.ux;
    const eu = lu < -o.hu ? -o.hu - lu : lu > o.hu ? lu - o.hu : 0, ev = lv < -o.hv ? -o.hv - lv : lv > o.hv ? lv - o.hv : 0;
    if (eu * eu + ev * ev < r * r) return false;
  }
  return true;
}

/** Counter, buyer, staff and door of a bar or shop building, or null if it cannot be one (see generateVenues). */
function indoorLayout(world: World, b: Building): Layout | null {
  const V = CONFIG.venues, G = V.grid, R = V.body, it = world.getInterior(b);
  const c = it.boxes.find((o) => o.kind === 'counter'); if (!c) return null;
  const doors = it.doors.filter((d) => !world.buildingAt(d.x + d.nx * V.doorOut, d.z + d.nz * V.doorOut)); if (!doors.length) return null;
  const x0 = b.minX - G, z0 = b.minZ - G, nx = Math.ceil((b.maxX - b.minX) / G) + 2, nz = Math.ceil((b.maxZ - b.minZ) / G) + 2;
  if (nx * nz > V.maxCells) return null;
  // Rasterise: a cell is walkable if a body at its centre is inside this building and clear of walls and furniture.
  const free = new Uint8Array(nx * nz), rw = R + CONFIG.interior.wall / 2;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (world.buildingAt(x0 + (i + 0.5) * G, z0 + (j + 0.5) * G) === b) free[j * nx + i] = 1;
  const clearRect = (ax: number, az: number, bx: number, bz: number, hit: (x: number, z: number) => boolean) => {
    const i0 = Math.max(0, Math.floor((ax - x0) / G)), i1 = Math.min(nx - 1, Math.floor((bx - x0) / G)), j0 = Math.max(0, Math.floor((az - z0) / G)), j1 = Math.min(nz - 1, Math.floor((bz - z0) / G));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (free[j * nx + i] && hit(x0 + (i + 0.5) * G, z0 + (j + 0.5) * G)) free[j * nx + i] = 0;
  };
  for (const w of it.walls) clearRect(Math.min(w.ax, w.bx) - rw, Math.min(w.az, w.bz) - rw, Math.max(w.ax, w.bx) + rw, Math.max(w.az, w.bz) + rw, (x, z) => seg2(x, z, w.ax, w.az, w.bx, w.bz) < rw * rw);
  for (const o of it.boxes) {
    const ex = Math.abs(o.ux) * o.hu + Math.abs(o.uz) * o.hv + R, ez = Math.abs(o.uz) * o.hu + Math.abs(o.ux) * o.hv + R;
    clearRect(o.x - ex, o.z - ez, o.x + ex, o.z + ez, (x, z) => {
      const px = x - o.x, pz = z - o.z, lu = px * o.ux + pz * o.uz, lv = -px * o.uz + pz * o.ux;
      const eu = lu < -o.hu ? -o.hu - lu : lu > o.hu ? lu - o.hu : 0, ev = lv < -o.hv ? -o.hv - lv : lv > o.hv ? lv - o.hv : 0;
      return eu * eu + ev * ev < R * R;
    });
  }
  // Multi-source flood fill (4-neighbour) from the cell just inside each usable door; `from` = door index + 1.
  const from = new Int16Array(nx * nz), queue = new Int32Array(nx * nz); let head = 0, tail = 0;
  const cell = (x: number, z: number) => { const i = Math.floor((x - x0) / G), j = Math.floor((z - z0) / G); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i; };
  doors.forEach((d, k) => { const s = cell(d.x - d.nx * (rw + G), d.z - d.nz * (rw + G)); if (s >= 0 && free[s] && !from[s]) { from[s] = k + 1; queue[tail++] = s; } });
  while (head < tail) {
    const s = queue[head++], i = s % nx;
    for (const n of [i > 0 ? s - 1 : -1, i < nx - 1 ? s + 1 : -1, s - nx, s + nx]) if (n >= 0 && n < nx * nz && free[n] && !from[n]) { from[n] = from[s]; queue[tail++] = n; }
  }
  // The customer side is the one with more reachable floor in front of it.
  const vx = -c.uz, vz = c.ux; let ahead = 0;
  for (let q = 0; q < tail; q++) { const s = queue[q], px = x0 + (s % nx + 0.5) * G - c.x, pz = z0 + (Math.floor(s / nx) + 0.5) * G - c.z, v = px * vx + pz * vz; if (v > c.hv) ahead++; else if (v < -c.hv) ahead--; }
  for (const side of ahead >= 0 ? [1, -1] : [-1, 1]) {
    const fx = vx * side, fz = vz * side, x = c.x + fx * (c.hv + V.standOff), z = c.z + fz * (c.hv + V.standOff), sx = c.x - fx * (c.hv + V.staffOff), sz = c.z - fz * (c.hv + V.staffOff);
    const s = cell(x, z); if (s < 0 || !from[s] || !clearAt(world, b, it, x, z, R) || !clearAt(world, b, it, sx, sz, R)) continue;
    const d = doors[from[s] - 1];
    return { x, z, cx: c.x, cz: c.z, fx, fz, hu: c.hu, hv: c.hv, ch: c.h, sx, sz, dx: d.x + d.nx * V.doorOut, dz: d.z + d.nz * V.doorOut, nx: d.nx, nz: d.nz };
  }
  return null;
}

/** Gas stations: see generateVenues. Returns them in site order, ids and names unset. */
function gasSites(world: World, rng: () => number, work: { sites: number }): Venue[] {
  const V = CONFIG.venues, R = V.gasRadius, [khu, khv, kh] = V.gasKiosk, map = world.map;
  const avoid = map.areas.filter((a) => V.gasAvoid.includes(a.t));
  const drive = map.roads.filter((r) => CONFIG.light.street.carriageway.includes(r.c));
  const onRoad = (x: number, z: number) => drive.some((r) => { const p = r.p, hw = r.w / 2 + 1; for (let i = 0; i + 3 < p.length; i += 2) if (seg2(x, z, p[i], p[i + 1], p[i + 2], p[i + 3]) < hw * hw) return true; return false; });
  const sites: { x: number; z: number; nx: number; nz: number; k: number }[] = [];
  for (const r of map.roads) {
    if (!V.gasRoads.includes(r.c)) continue;
    const p = r.p, off = r.w / 2 + R;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], len = Math.sqrt(dx * dx + dz * dz); if (len < 1e-6) continue;
      const tx = dx / len, tz = dz / len;
      for (let s = V.gasStep / 2; s < len; s += V.gasStep) for (let side = 1; side >= -1; side -= 2) {
        const nx = tz * side, nz = -tx * side;   // from the road into the forecourt
        sites.push({ x: p[i] + tx * s + nx * off, z: p[i + 1] + tz * s + nz * off, nx, nz, k: rng() });
      }
    }
  }
  const near = { b: [] as number[], c: [] as number[], t: [] as number[] }, tmp = { e: 0, x: 0, z: 0, s: 0 };
  const valid = (x: number, z: number, nx: number, nz: number): boolean => {
    if (Math.sqrt(x * x + z * z) + R > world.radius) return false;
    world.gather(x - R - 3, z - R - 3, x + R + 3, z + R + 3, near);
    for (const id of near.b) { const b = world.buildings[id]; if (world.pointInBuilding(b, x, z) || world.closestOnOutline(b, x, z, tmp) < R) return false; }
    for (const id of near.c) { const c = world.cars[id], ex = c.x - x, ez = c.z - z, rr = R + c.hu + c.hv; if (ex * ex + ez * ez < rr * rr) return false; }
    for (const id of near.t) { const t = world.trees[id], ex = t.x - x, ez = t.z - z, rr = R + 0.3; if (ex * ex + ez * ez < rr * rr) return false; }
    for (const a of avoid) {
      const p = a.p, n = p.length / 2; let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        if (seg2(x, z, p[j * 2], p[j * 2 + 1], p[i * 2], p[i * 2 + 1]) < R * R) return false;
        if (p[i * 2 + 1] > z !== p[j * 2 + 1] > z && x < ((p[j * 2] - p[i * 2]) * (z - p[i * 2 + 1])) / (p[j * 2 + 1] - p[i * 2 + 1]) + p[i * 2]) inside = !inside;
      }
      if (inside) return false;
    }
    for (const w of map.waterways) { const p = w.p, rr = R + w.w / 2; for (let i = 0; i + 3 < p.length; i += 2) if (seg2(x, z, p[i], p[i + 1], p[i + 2], p[i + 3]) < rr * rr) return false; }
    const kx = x + nx * R / 2, kz = z + nz * R / 2;
    return !onRoad(kx, kz) && !onRoad(kx - nx * (khv + V.standOff), kz - nz * (khv + V.standOff));
  };
  const order = sites.map((_, i) => i).sort((a, c) => sites[c].k - sites[a].k || a - c);
  const chosen: number[] = [];
  for (const i of order) {
    if (chosen.length >= V.minGas || work.sites >= V.maxSites) break;
    const s = sites[i]; let far = true;
    for (const j of chosen) { const dx = sites[j].x - s.x, dz = sites[j].z - s.z; if (dx * dx + dz * dz < V.gasSpacing * V.gasSpacing) { far = false; break; } }
    if (!far) continue;
    work.sites++; if (valid(s.x, s.z, s.nx, s.nz)) chosen.push(i);
  }
  return chosen.sort((a, c) => a - c).map((i) => {
    const s = sites[i], fx = -s.nx, fz = -s.nz, cx = s.x + s.nx * R / 2, cz = s.z + s.nz * R / 2;   // kiosk half way to the back, its customer face to the road
    return { id: 0, kind: GAS, b: -1, name: '', x: cx + fx * (khv + V.standOff), z: cz + fz * (khv + V.standOff), cx, cz, fx, fz, hu: khu, hv: khv, ch: kh,
      sx: cx - fx * (khv + V.staffOff), sz: cz - fz * (khv + V.staffOff), dx: s.x, dz: s.z, nx: fx, nz: fz, r: R, offers: offersAt(GAS) };
  });
}

/** OFFER_KINDS indices a venue kind sells, ascending (from CONFIG.economy.offers[...].at). */
export function offersAt(kind: number): number[] {
  const name = VENUE_KINDS[kind]; const out: number[] = [];
  OFFER_KINDS.forEach((o, i) => { if (CONFIG.economy.offers[o]?.at.includes(name)) out.push(i); });
  return out;
}
/** A venue trades as long as its building stands. */
export const venueOpen = (v: Venue, destroyed: Set<number>): boolean => !destroyed.has(v.b);
/**
 * The venue whose counter a player standing at (x, z) on the ground with height h may use now, or null. The shared
 * rule for the buy prompt (client) and the purchase check (server). A venue qualifies when: the player is no taller
 * than venues.maxBuyerHeight; the venue is open (venueOpen); the player is on the customer side (in front of the
 * customer face plane: (p - counter centre) . f > hv); the plan distance to the customer face (a segment 2 hu long)
 * is at most reachFor('counter', h); and World.lineOfSight holds from chest height (h x player.muzzleHeight) to a
 * point 5 cm in front of the face at counter height. The nearest qualifying venue wins, ties to the lower id.
 * May allocate (World.raycast does); it is not part of a predicted step.
 */
export function venueInReach(x: number, z: number, h: number, venues: readonly Venue[], world: World, destroyed: Set<number>): Venue | null {
  if (h > CONFIG.venues.maxBuyerHeight) return null;
  const reach = reachFor('counter', h), ey = h * CONFIG.player.muzzleHeight; let best: Venue | null = null, bd = 0;
  for (const v of venues) {
    if (!venueOpen(v, destroyed)) continue;
    const px = x - v.cx, pz = z - v.cz, ahead = px * v.fx + pz * v.fz; if (ahead <= v.hv) continue;
    let along = -px * v.fz + pz * v.fx; along = along < -v.hu ? -v.hu : along > v.hu ? v.hu : along;   // along the face: u = (-fz, fx)
    const qx = v.cx + v.fx * v.hv - v.fz * along, qz = v.cz + v.fz * v.hv + v.fx * along, ex = x - qx, ez = z - qz, d = Math.sqrt(ex * ex + ez * ez);
    if (d > reach || (best && (d > bd || (d === bd && v.id > best.id)))) continue;
    if (!world.lineOfSight(x, ey, z, qx + v.fx * 0.05, v.ch, qz + v.fz * 0.05, destroyed)) continue;
    best = v; bd = d;
  }
  return best;
}
