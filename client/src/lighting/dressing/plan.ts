/**
 * Where the dressing goes. Pure data, no three.js, so the tests can check it against the model without a GPU.
 *
 * Everything is read from the model's own light list (generateStaticLights) and the map, never invented:
 *  - a fixture's lamp head is centred EXACTLY on its StaticLight (x, y, z); only the post, arm or bracket that holds
 *    it is placed around it;
 *  - a building is "lit tonight" when the model hung interior lamps in it, and a wall is a shopfront when the model
 *    hung a shopfront row on it (door lights at light.door.front of the door power). Window glow and signs follow
 *    those two facts, so the outside of a building agrees with the light the model says comes out of it;
 *  - buildings the model does not light at all (offices, flats, houses with no door in the map) get window glow from
 *    the SAME seeded draw the model uses for "lit tonight" (mulberry32(streamSeed(ws, 'lit') ^ id) < share). A glow
 *    casts nothing: those windows light no street.
 */
import { CONFIG, mulberry32, streamSeed, type Building, type MapRoad, type StaticLight, type World } from '@dr/shared';

// --------------------------------------------------------------------------------------------------- road index
const CELL = 40;
const ckey = (ix: number, iz: number) => (ix + 512) * 1024 + iz + 512;
/** What a road is to the dressing. */
export const R_DRIVE = 1, R_LIT = 2, R_KERB = 4, R_COVER = 8;
/** v1 draws these as thin paths, not streets (CityRenderer RC): no kerb, no paint. */
const MINOR = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'track', 'rail']);
export function roadFlags(r: MapRoad): number {
  const S = CONFIG.light.street; let f = 0;
  if (S.carriageway.includes(r.c)) f |= R_DRIVE;
  if (S.classes.includes(r.c)) f |= R_LIT;
  const street = !MINOR.has(r.c);                                  // drawn as a road ribbon by CityRenderer (service included)
  if (street && r.c !== 'service' && r.c !== 'motorway') f |= R_KERB;   // ...with a pavement apron either side: a kerb between them
  if (street || r.c === 'pedestrian') f |= R_COVER;                // a surface that cuts another road's kerb and paint
  return f;
}
const vkey = (x: number, z: number) => (Math.round(x * 2) + 1048576) * 2097152 + Math.round(z * 2) + 1048576;

/**
 * Every road segment on a 40 m grid, built a few hundred roads at a time (step). seg holds, per segment:
 * ax, az, bx, bz, half width, flags, road index (7 numbers). `arms` counts, per vertex of a street, the road ends and
 * pass-throughs meeting there (as the model does for its lamps) and the widest of those roads.
 */
export class RoadIndex {
  readonly seg: number[] = [];
  readonly flags: Uint8Array;
  private cells = new Map<number, number[]>();
  readonly arms = new Map<number, number[]>();
  private next = 0;
  constructor(readonly world: World) { this.flags = new Uint8Array(world.map.roads.length); }
  get done() { return this.next >= this.world.map.roads.length; }
  /** Index up to `n` more roads. Returns true when every road is in. */
  step(n: number): boolean {
    const roads = this.world.map.roads;
    for (const end = Math.min(roads.length, this.next + n); this.next < end; this.next++) {
      const ri = this.next, r = roads[ri], f = roadFlags(r), p = r.p; this.flags[ri] = f; if (!f) continue;
      if (f & R_COVER) for (let i = 0; i + 1 < p.length; i += 2) {
        const k = vkey(p[i], p[i + 1]); let a = this.arms.get(k); if (!a) this.arms.set(k, a = [0, 0]);
        a[0] += i === 0 || i + 2 === p.length ? 1 : 2; if (r.w > a[1]) a[1] = r.w;
      }
      for (let i = 0; i + 3 < p.length; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], hw = r.w / 2 + 3, s = this.seg.length; this.seg.push(ax, az, bx, bz, r.w / 2, f, ri);
        for (let ix = Math.floor((Math.min(ax, bx) - hw) / CELL); ix <= Math.floor((Math.max(ax, bx) + hw) / CELL); ix++)
          for (let iz = Math.floor((Math.min(az, bz) - hw) / CELL); iz <= Math.floor((Math.max(az, bz) + hw) / CELL); iz++) {
            const k = ckey(ix, iz); const c = this.cells.get(k); if (c) c.push(s); else this.cells.set(k, [s]);
          }
      }
    }
    return this.done;
  }
  /** Arms meeting at a vertex and the widest road there: [count, width], or undefined. */
  junction(x: number, z: number) { return this.arms.get(vkey(x, z)); }
  /** Squared distance from (x, z) to the surface (centre line widened by its half width + margin) of segment s; <= 0 inside. */
  private outside(s: number, x: number, z: number, margin: number): number {
    const g = this.seg, ax = g[s], az = g[s + 1], dx = g[s + 2] - ax, dz = g[s + 3] - az, l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - ax - dx * t, ez = z - az - dz * t, w = g[s + 4] + margin; return ex * ex + ez * ez - w * w;
  }
  /** Is (x, z) on the surface (+ margin) of a road with any of `mask`, other than road `own`? */
  covered(x: number, z: number, margin: number, mask = R_COVER, own = -1): boolean {
    const c = this.cells.get(ckey(Math.floor(x / CELL), Math.floor(z / CELL))); if (!c) return false;
    for (const s of c) if (this.seg[s + 5] & mask && this.seg[s + 6] !== own && this.outside(s, x, z, margin) < 0) return true;
    return false;
  }
  /** Nearest segment (centre line) of a road with any of `mask` within 40 m: its index into seg, or -1. Writes the closest point and the unit direction into `out`. */
  nearest(x: number, z: number, mask: number, out: { x: number; z: number; tx: number; tz: number; d: number }): number {
    let best = -1, bd = 1600; const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL), g = this.seg;
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const c = this.cells.get(ckey(ix + ox, iz + oz)); if (!c) continue;
      for (const s of c) {
        if (!(g[s + 5] & mask)) continue;
        const ax = g[s], az = g[s + 1], dx = g[s + 2] - ax, dz = g[s + 3] - az, l2 = dx * dx + dz * dz; if (l2 < 1e-9) continue;
        let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = ax + dx * t, qz = az + dz * t, d = (x - qx) * (x - qx) + (z - qz) * (z - qz);
        if (d < bd) { bd = d; best = s; const l = Math.sqrt(l2); out.x = qx; out.z = qz; out.tx = dx / l; out.tz = dz / l; }
      }
    }
    out.d = Math.sqrt(bd); return best;
  }
}

// --------------------------------------------------------------------------------------------------- lights
/** Fixture kinds. */
export const FX_ARM = 1, FX_POST = 2, FX_BRACKET = 3, FX_CANOPY = 4, FX_PENDANT = 5, FX_HEAD = 6;
/** Road classes whose lamps hang from an arm over the carriageway; the rest stand on lantern posts. */
const ARM_ROADS = new Set(['motorway', 'primary', 'secondary', 'tertiary', 'unknown']);
/** Door lights at or under this share of a door pool's power are the shopfront row (light.door.front = 0.4 of it). */
export const isShopfront = (l: StaticLight): boolean => {
  const D = CONFIG.light.door, full = (D.color[0] + D.color[1] + D.color[2]) * D.power; return l.kind === 'door' && l.cr + l.cg + l.cb < full * (1 + D.front) / 2;
};

/** What the model's light list says about the buildings: lit tonight (interior lamps hung), and which walls are shopfronts. */
export class LitFacts {
  readonly lit = new Set<number>();
  /** bid * 4096 + edge of every wall the model hung a shopfront row on. */
  readonly fronts = new Set<number>();
  private near = { e: 0, x: 0, z: 0, s: 0 }; private next = 0;
  /** `all`: read the whole list now (tests); the game reads it a slice per frame with step(). */
  constructor(readonly world: World, readonly lights: readonly StaticLight[], all = true) { if (all) while (!this.step(1e9)); }
  get done() { return this.next >= this.lights.length; }
  step(n: number): boolean {
    const { world, lights } = this;
    for (const end = Math.min(lights.length, this.next + n); this.next < end; this.next++) {
      const l = lights[this.next];
      if (l.kind === 'interior' && l.bid >= 0) this.lit.add(l.bid);
      else if (l.bid >= 0 && isShopfront(l)) { world.closestOnOutline(world.buildings[l.bid], l.x, l.z, this.near); this.fronts.add(l.bid * 4096 + this.near.e); }
    }
    return this.done;
  }
  isFront(bid: number, edge: number) { return this.fronts.has(bid * 4096 + edge); }
}

/**
 * Where one light's fixture goes. Head = the light (x, y, z) always. (bx, bz) is the foot of the post or the point on
 * the wall the bracket or canopy is fixed to; (ux, uz) the unit direction from that foot towards the head (an arm's
 * reach, a bracket's arm, out of the wall); len its horizontal length. ry = atan2(ux, uz): local +Z turned onto it.
 */
export interface Fixture { kind: number; bx: number; bz: number; ux: number; uz: number; len: number; ry: number; edge: number }
const tmp = { x: 0, z: 0, tx: 0, tz: 0, d: 0 }, near = { e: 0, x: 0, z: 0, s: 0 };
/**
 * `armReach`: horizontal distance from an arm post's axis to the centre of its head (measured on the prop kit's mesh).
 * An arm lamp reaches out over the road it lights; its post stands behind the head, away from the road. When that
 * spot is in a building or on a road, the lamp becomes a lantern post standing right under its head.
 */
export function planFixture(l: StaticLight, world: World, roads: RoadIndex, facts: LitFacts, armReach: number, out: Fixture): Fixture {
  out.edge = -1; out.len = 0;
  if (l.kind === 'street') {
    let ux = 0, uz = 1; const s = roads.nearest(l.x, l.z, R_LIT, tmp);
    if (s >= 0) { if (tmp.d > 1e-3) { ux = (tmp.x - l.x) / tmp.d; uz = (tmp.z - l.z) / tmp.d; } else { ux = -tmp.tz; uz = tmp.tx; } }
    out.ux = ux; out.uz = uz; out.ry = Math.atan2(ux, uz);
    const road = s >= 0 ? world.map.roads[roads.seg[s + 6]] : null;
    if (road && !road.b && ARM_ROADS.has(road.c)) {
      const bx = l.x - ux * armReach, bz = l.z - uz * armReach;
      if (!world.buildingAt(bx, bz) && !roads.covered(bx, bz, 0.4, R_COVER)) { out.kind = FX_ARM; out.bx = bx; out.bz = bz; out.len = armReach; return out; }
    }
    out.kind = FX_POST; out.bx = l.x; out.bz = l.z; return out;
  }
  if (l.kind === 'door' && l.bid >= 0) {
    const b = world.buildings[l.bid]; const o = world.closestOnOutline(b, l.x, l.z, near); const e = world.edge(b, near.e);
    out.bx = near.x; out.bz = near.z; out.ux = e.nx; out.uz = e.nz; out.len = o; out.ry = Math.atan2(e.nx, e.nz); out.edge = near.e;
    out.kind = facts.isFront(l.bid, near.e) ? FX_CANOPY : FX_BRACKET; return out;
  }
  out.bx = l.x; out.bz = l.z; out.ux = 0; out.uz = 1; out.ry = 0;
  out.kind = l.kind === 'interior' ? FX_PENDANT : FX_HEAD;   // venue signs (bar / gas / shop) are Build 6's: a bare glowing head until then
  return out;
}

// --------------------------------------------------------------------------------------------------- windows
/** Share of upper windows lit in a building lit tonight, by category. */
const UPPER: Record<string, number> = { office: 0.45, hotel: 0.55, apartments: 0.5, house: 0.35, restaurant: 0.25, retail: 0.2, civic: 0.3, garage: 0.08, industrial: 0.12 };
/** "Occupied tonight" for buildings the model gives no lamps (no door in the map, or a category it never lights): the model's litFrac where it has one, else this. */
const OCCUPIED: Record<string, number> = { apartments: 0.8, house: 0.55, hotel: 1, restaurant: 0.5, retail: 0.4 };
export interface WindowSpec { upper: number; groundFront: number; groundOther: number; seed: number }
/**
 * Window glow of one building, or null for a building dark tonight (or a shed: v1 draws sheds without windows).
 * Enterable buildings follow the model exactly: lit iff it hung interior lamps; ground floor glass fully lit on a
 * shopfront wall, a third of it on the other walls. Others: the model's seeded draw for "lit tonight".
 */
export function windowSpec(b: Building, facts: LitFacts, ws: number): WindowSpec | null {
  if (b.cat === 'shed') return null;
  const seed = (Math.imul(b.id, 2654435761) >>> 0) % 997;
  if (b.doorEdges) {
    if (!facts.lit.has(b.id)) return null;
    return { upper: UPPER[b.cat] ?? 0.2, groundFront: 1, groundOther: 0.35, seed };
  }
  const share = CONFIG.light.interior.litFrac[b.cat] ?? OCCUPIED[b.cat] ?? 0.3;
  if (!(mulberry32((streamSeed(ws, 'lit') ^ b.id) >>> 0)() < share)) return null;
  return { upper: UPPER[b.cat] ?? 0.25, groundFront: 0.3, groundOther: 0.3, seed };
}
/** How CityRenderer.addBuilding sizes the walls (wall top), so window glow lands on its window grid. */
export function wallTop(b: Building): number {
  const pitched = (b.cat === 'house' || b.cat === 'shed') && b.n <= 8 && b.h > 3.2;
  return b.name === 'Idaho State Capitol' ? b.h * 0.36 : pitched ? b.h * 0.7 : b.h;
}
/**
 * The facade pieces CityRenderer draws for a building, with the same "metres along the outline" u, split around the
 * doors the same way. cb(edge, ax, az, bx, bz, y0, y1, u0, u1, nx, nz).
 */
export function facadePieces(world: World, b: Building, cb: (e: number, ax: number, az: number, bx: number, bz: number, y0: number, y1: number, u0: number, u1: number, nx: number, nz: number) => void) {
  const top = wallTop(b), it = b.doorEdges ? world.getInterior(b) : null, DH = CONFIG.interior.doorHeight; let u = 0;
  for (let e = 0; e < b.n; e++) {
    const ed = world.edge(b, e); const door = it?.doors.find((d) => d.edge === e);
    if (door) {
      const ax = ed.ax + ed.tx * door.t0, az = ed.az + ed.tz * door.t0, cx = ed.ax + ed.tx * door.t1, cz = ed.az + ed.tz * door.t1;
      cb(e, ed.ax, ed.az, ax, az, 0, top, u, u + door.t0, ed.nx, ed.nz); cb(e, cx, cz, ed.bx, ed.bz, 0, top, u + door.t1, u + ed.len, ed.nx, ed.nz);
      cb(e, ax, az, cx, cz, DH, top, u + door.t0, u + door.t1, ed.nx, ed.nz);
    } else cb(e, ed.ax, ed.az, ed.bx, ed.bz, 0, top, u, u + ed.len, ed.nx, ed.nz);
    u += ed.len;
  }
}

// --------------------------------------------------------------------------------------------------- signs
/** The only words a sign may carry: generic, never a business name or a brand. Colour per word. */
export const SIGN_WORDS: Record<string, number> = { BAR: 0xff2f55, OPEN: 0xff4a2a, '24 HR': 0x39c6ff, LIQUOR: 0x5a8cff, EATS: 0xffa21f, GAS: 0x36ff8a };
const SIGN_PICK: Record<string, [number, string[]]> = {   // chance a lit building of the category has a sign, and the words it draws from
  restaurant: [0.6, ['EATS', 'BAR', 'OPEN', 'BAR', 'EATS']], retail: [0.45, ['OPEN', 'LIQUOR', '24 HR', 'OPEN']], hotel: [0.5, ['OPEN', '24 HR']],
};
export interface SignSpot { bid: number; word: string; x: number; y: number; z: number; ry: number; light: number }
/** Sign letter height (m) and the plate size the prop kit's neon generator makes for a word, roughly: used to check it fits the wall. */
export const SIGN_SIZE = 0.42;
export const signWidth = (word: string) => (word.length * 5.5 - 1.5) * SIGN_SIZE / 6 + SIGN_SIZE * 0.76;
/**
 * A sign over the first door of a lit shop, restaurant or hotel, on the shopfront wall above the canopy, chosen by a
 * seed (streamSeed(ws, 'dressing:sign') ^ building id). Only over a door whose door lamp the model hangs (light index
 * `light`), so a sign is always where light comes out of a building. Null if the building gets none or the wall is too
 * low or short for it.
 */
export function signFor(b: Building, doorLight: StaticLight, world: World, facts: LitFacts, ws: number): SignSpot | null {
  const pick = SIGN_PICK[b.cat]; if (!pick || !facts.lit.has(b.id)) return null;
  const r = mulberry32((streamSeed(ws, 'dressing:sign') ^ b.id) >>> 0); if (r() >= pick[0]) return null;
  const word = pick[1][Math.floor(r() * pick[1].length)];
  world.closestOnOutline(b, doorLight.x, doorLight.z, near); if (!facts.isFront(b.id, near.e)) return null;
  const e = world.edge(b, near.e), w = signWidth(word);
  if (wallTop(b) < 4.1 || e.len < w + 0.6) return null;
  const s = Math.min(Math.max(near.s, w / 2 + 0.3), e.len - w / 2 - 0.3);   // along the wall, kept clear of the corners
  return { bid: b.id, word, x: e.ax + e.tx * s + e.nx * 0.03, y: 3.5, z: e.az + e.tz * s + e.nz * 0.03, ry: Math.atan2(e.nx, e.nz), light: doorLight.id };
}

// --------------------------------------------------------------------------------------------------- street surface
/** Kerb and paint sizes (m). The kerb is drawn only: the simulation has no kerb, so it stays low enough that a six-inch player walking through it does not look like walking through a wall. */
export const KERB = { h: 0.07, top: 0.3, gutter: 0.35, edgeLine: 0.12, edgeIn: 0.45, dash: 3, gap: 6, bar: 0.45, barGap: 0.5, barLen: 3 };
/** Simple growable float list. */
export class Floats { a: Float32Array; n = 0; constructor(cap = 1024) { this.a = new Float32Array(cap); }
  push(...v: number[]) { if (this.n + v.length > this.a.length) { const b = new Float32Array(Math.max(this.a.length * 2, this.n + v.length)); b.set(this.a); this.a = b; } for (const x of v) this.a[this.n++] = x; }
  reset() { this.n = 0; } }
/** Triangle soup with flat normals and colours: position, normal, colour (3 floats each per vertex). */
export class Soup {
  p = new Floats(); nr = new Floats(); c = new Floats();
  get verts() { return this.p.n / 3; }
  /** Quad a b c d (counter-clockwise seen from the side the normal points to). */
  quad(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number, r: number, g: number, b: number) {
    // orient by the normal: the winding three treats as front must face (nx, ny, nz)
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * nx + fy * ny + fz * nz < 0) this.p.push(ax, ay, az, cx, cy, cz, bx, by, bz, ax, ay, az, dx, dy, dz, cx, cy, cz);
    else this.p.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    for (let i = 0; i < 6; i++) { this.nr.push(nx, ny, nz); this.c.push(r, g, b); }
  }
}
const ZEBRA = new Set(['primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'unknown']);
const LINED = new Set(['primary', 'secondary', 'tertiary', 'unknown', 'motorway']);
/**
 * Kerbs (into `kerb`) and gutters, edge lines, lane dashes and zebra crossings (into `paint`) of road `ri`. Every
 * piece is cut where it runs onto another street's surface, so nothing crosses a junction. Flat paint lies at y = 0
 * (its material carries a polygon offset over the road layers).
 */
export function roadSurface(roads: RoadIndex, ri: number, kerb: Soup, paint: Soup): void {
  const r = roads.world.map.roads[ri], f = roads.flags[ri]; if (!(f & R_KERB) && !(f & R_DRIVE && LINED.has(r.c))) return;
  const p = r.p, hw = r.w / 2, K = KERB, kerbs = (f & R_KERB) !== 0, lined = LINED.has(r.c) && r.w >= 7, lanes = r.w >= 12 && f & R_DRIVE;
  const W = [0.5, 0.49, 0.46], G = [0.045, 0.045, 0.05], KT = [0.24, 0.235, 0.225], KF = [0.2, 0.195, 0.185];
  const free = (x: number, z: number) => !roads.covered(x, z, 0.15, R_COVER, ri) && !roads.world.buildingAt(x, z);
  // a strip at offsets o0..o1 (signed, + = left of the travel direction) along segment a-b, cut into runs of free
  // samples: tested every STEP m, each end of a run then found to 10 cm by bisection (a long avenue costs a few hundred tests, not thousands)
  const STEP = 3;
  const strip = (ax: number, az: number, tx: number, tz: number, len: number, o0: number, o1: number, emit: (s0: number, s1: number) => void) => {
    const lx = -tz, lz = tx, om = (o0 + o1) / 2, ok = (s: number) => free(ax + tx * s + lx * om, az + tz * s + lz * om);
    const edge = (a: number, b: number) => { let okS = a, bad = b; while (Math.abs(bad - okS) > 0.1) { const m = (okS + bad) / 2; if (ok(m)) okS = m; else bad = m; } return okS; };   // a free, b not: the last free point between them
    let run = -1, prevS = 0, prevOk = false; const n = Math.max(1, Math.ceil(len / STEP));
    for (let i = 0; i <= n; i++) {
      const s = Math.min(len, i * STEP), now = ok(s);
      if (now && !prevOk) run = i === 0 ? 0 : edge(s, prevS);
      if (!now && prevOk && run >= 0) { const e = edge(prevS, s); if (e - run > 0.4) emit(run, e); run = -1; }
      prevOk = now; prevS = s;
    }
    if (prevOk && run >= 0 && len - run > 0.4) emit(run, len);
  };
  let arc = 0;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i], az = p[i + 1], dx = p[i + 2] - ax, dz = p[i + 3] - az, len = Math.hypot(dx, dz); if (len < 0.3) continue;
    const tx = dx / len, tz = dz / len, lx = -tz, lz = tx;
    const P = (s: number, o: number): [number, number] => [ax + tx * s + lx * o, az + tz * s + lz * o];
    for (const side of [1, -1]) {
      if (kerbs) strip(ax, az, tx, tz, len, side * (hw + 0.05), side * (hw + K.top), (s0, s1) => {
        const [x0, z0] = P(s0, side * hw), [x1, z1] = P(s1, side * hw), [x2, z2] = P(s1, side * (hw + K.top)), [x3, z3] = P(s0, side * (hw + K.top)), h = K.h;
        kerb.quad(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, h, z0, -lx * side, 0, -lz * side, KF[0], KF[1], KF[2]);   // face towards the road
        kerb.quad(x0, h, z0, x1, h, z1, x2, h, z2, x3, h, z3, 0, 1, 0, KT[0], KT[1], KT[2]);                     // top
        kerb.quad(x3, 0, z3, x2, 0, z2, x2, h, z2, x3, h, z3, lx * side, 0, lz * side, KF[0] * 0.8, KF[1] * 0.8, KF[2] * 0.8);   // back, to the pavement
        const [g0x, g0z] = P(s0, side * (hw - K.gutter)), [g1x, g1z] = P(s1, side * (hw - K.gutter));
        paint.quad(g0x, 0, g0z, g1x, 0, g1z, x1, 0, z1, x0, 0, z0, 0, 1, 0, G[0], G[1], G[2]);                 // gutter: darker, damp
      });
      if (lined) strip(ax, az, tx, tz, len, side * (hw - K.edgeIn - K.edgeLine), side * (hw - K.edgeIn), (s0, s1) => {
        const o0 = side * (hw - K.edgeIn - K.edgeLine), o1 = side * (hw - K.edgeIn); const [x0, z0] = P(s0, o0), [x1, z1] = P(s1, o0), [x2, z2] = P(s1, o1), [x3, z3] = P(s0, o1);
        paint.quad(x0, 0, z0, x1, 0, z1, x2, 0, z2, x3, 0, z3, 0, 1, 0, W[0], W[1], W[2]);
      });
      if (lanes) {   // dashed lane line a quarter of the width out from the centre, dashes counted along the whole road
        const o = side * hw / 2, period = K.dash + K.gap; let s = (period - (arc % period)) % period;
        for (; s < len; s += period) {
          const s1 = Math.min(len, s + K.dash); if (s1 - s < 0.5 || !free(...P((s + s1) / 2, o))) continue;
          const [x0, z0] = P(s, o - 0.06), [x1, z1] = P(s1, o - 0.06), [x2, z2] = P(s1, o + 0.06), [x3, z3] = P(s, o + 0.06);
          paint.quad(x0, 0, z0, x1, 0, z1, x2, 0, z2, x3, 0, z3, 0, 1, 0, W[0], W[1], W[2]);
        }
      }
    }
    arc += len;
  }
  // zebra crossings where a street meets a junction of three or more arms: bars along the road, across its width
  if (!ZEBRA.has(r.c) || r.w < 6) return;
  for (const end of [0, 1]) {
    const i = end ? p.length - 2 : 0, j = end ? p.length - 4 : 2; if (j < 0 || j + 1 >= p.length) continue;
    const a = roads.junction(p[i], p[i + 1]); if (!a || a[0] < 3) continue;
    const dx = p[j] - p[i], dz = p[j + 1] - p[i + 1], len = Math.hypot(dx, dz), back = a[1] / 2 + 1.2; if (len < back + K.barLen + 2) continue;
    const tx = dx / len, tz = dz / len, lx = -tz, lz = tx, cx = p[i] + tx * (back + K.barLen / 2), cz = p[i + 1] + tz * (back + K.barLen / 2);
    if (!free(cx, cz)) continue;
    for (let o = -hw + 0.4; o + K.bar <= hw - 0.3; o += K.bar + K.barGap) {
      const s0 = back, s1 = back + K.barLen; const pt = (s: number, q: number): [number, number] => [p[i] + tx * s + lx * q, p[i + 1] + tz * s + lz * q];
      const [x0, z0] = pt(s0, o), [x1, z1] = pt(s1, o), [x2, z2] = pt(s1, o + K.bar), [x3, z3] = pt(s0, o + K.bar);
      paint.quad(x0, 0, z0, x1, 0, z1, x2, 0, z2, x3, 0, z3, 0, 1, 0, W[0], W[1], W[2]);
    }
    const [s0x, s0z] = [p[i] + tx * (back + K.barLen + 0.6) + lx * -hw * 0.98, p[i + 1] + tz * (back + K.barLen + 0.6) + lz * -hw * 0.98];   // stop line on the approach half
    const [s1x, s1z] = [p[i] + tx * (back + K.barLen + 0.6), p[i + 1] + tz * (back + K.barLen + 0.6)];
    paint.quad(s0x, 0, s0z, s1x, 0, s1z, s1x + tx * 0.3, 0, s1z + tz * 0.3, s0x + tx * 0.3, 0, s0z + tz * 0.3, 0, 1, 0, W[0], W[1], W[2]);
  }
}

/** A damp patch in the gutter near a street lamp, or null (seeded: about a third of the lamps on a kerbed street get one). x, z, half sizes, yaw. */
export function puddleFor(l: StaticLight, roads: RoadIndex, ws: number): { x: number; z: number; rx: number; rz: number; ry: number } | null {
  if (l.kind !== 'street') return null;
  const r = mulberry32((streamSeed(ws, 'dressing:puddle') ^ l.id) >>> 0); if (r() > 0.35) return null;
  const s = roads.nearest(l.x, l.z, R_KERB, tmp); if (s < 0 || tmp.d > 25) return null;
  const hw = roads.seg[s + 4]; let ox = l.x - tmp.x, oz = l.z - tmp.z; const d = Math.hypot(ox, oz) || 1; ox /= d; oz /= d;
  const along = (r() - 0.5) * 7, inset = hw - 0.5 - r() * 0.9, rx = 0.5 + r() * 1.3, rz = 0.25 + r() * 0.45;
  const x = tmp.x + ox * inset + tmp.tx * along, z = tmp.z + oz * inset + tmp.tz * along;
  if (roads.covered(x, z, 0, R_COVER, roads.seg[s + 6])) return null;   // not out in a junction
  return { x, z, rx, rz, ry: Math.atan2(tmp.tx, tmp.tz) };
}
