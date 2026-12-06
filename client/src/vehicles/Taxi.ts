/**
 * The cars: the starter taxi and the deployable car, one generated three-box saloon in two liveries.
 *
 * An original, generic night cab built in code to be looked at from six inches off the ground: a lofted body with
 * real wheel arches and liners, treaded tyres on steel wheels, glass you can see through to seats, a wheel and a
 * glowing dash, lamp lenses that are dark until switched on, a roof sign, bumpers, mirrors, plates and an underbody
 * with an exhaust, a prop shaft and a fuel tank. Body, lamps and trim are ONE mesh; glass is a second; each wheel is one.
 *
 * `Taxi` keeps the surface Game.ts has always used (group, update(dt, speed, steer, engine, lights), setDriver) and
 * adds the VehicleView API (setChassis / setWheels / setLights / setDamage / setSeat / setDeploy) for the rigid-body
 * chassis. Use one or the other per vehicle: update() fakes body roll and pitch, setChassis() shows the real ones.
 */
import * as THREE from 'three';
import type { Character } from '../player/Character';
import { SURF, Sculpt, V3, keyed, smooth, xf } from './sculpt';
import { CAR_DIMS, CAR_SHAPE, TAXI_DIMS, VehicleDims, VehicleKind } from './dims';
import { LightInput, PartPose, VehicleBase, clamp, dent, fin } from './view';

/** Lamp cells of a car. */
const L = { headL: 0, headR: 1, tailL: 2, tailR: 3, reverse: 4, sign: 5, dome: 6, dash: 7, plate: 8 } as const;
/** Part tags of a car (vertex groups that damage and doors move). */
const T = { hood: 1, trunk: 2, bumperF: 3, bumperR: 4, doorL: 5, doorR: 6, crackF: 7, crackR: 8 } as const;
const ROWS = 10;
/** The cab's checker band, as distances below the shoulder line (bottom, top): it follows the shoulder down the bonnet. */
const BAND = [0.1, 0.036] as const;
export interface CarStyle { paint: number; taxi: boolean; plate: string; stripe: boolean }
const TAXI_STYLE: CarStyle = { paint: 0xf2b20a, taxi: true, plate: 'TX 2086', stripe: true };
const CAR_STYLE: CarStyle = { paint: 0x2f6f8f, taxi: false, plate: 'BD 4417', stripe: false };

/** Tyre carcass with a block tread, axis along X, outer face +X. Shared by every wheeled vehicle. */
export function sculptTyre(s: Sculpt, R: number, W: number, rim: number, seg: number, round = 0) {
  const hw = W / 2, tb = R - 0.009, ty = hw * (0.76 - round * 0.3), sh = R - 0.016 - round * 0.02; const m = new THREE.Matrix4().makeRotationZ(-Math.PI / 2); // profile +Y -> +X
  const k = R - rim;
  s.ink(0x121315, SURF.matte).revolve([[rim, -hw * 0.8], [rim + k * 0.5, -hw], [sh, -hw * 0.9], [tb, -ty], [tb, ty], [sh, hw * 0.9], [rim + k * 0.5, hw], [rim, hw * 0.8]], seg, m);
  // tread: a checker of raised blocks, so the edge of the tyre is visibly knobbly against the road
  const pt = (r: number, a: number, f: number): V3 => [a, -r * Math.cos(f), r * Math.sin(f)];
  s.ink(0x191a1d, SURF.matte);
  for (let i = 0; i < seg; i++) for (const side of [0, 1]) {
    if ((i + side) % 2) continue; const f0 = (i / seg) * Math.PI * 2, f1 = ((i + 1) / seg) * Math.PI * 2, fm = (f0 + f1) / 2; const a0 = side ? 0.004 : -ty, a1 = side ? ty : -0.004;
    const t00 = pt(R, a0, f0), t10 = pt(R, a1, f0), t11 = pt(R, a1, f1), t01 = pt(R, a0, f1), b00 = pt(tb, a0, f0), b10 = pt(tb, a1, f0), b11 = pt(tb, a1, f1), b01 = pt(tb, a0, f1);
    s.face([t00, t10, t11, t01], 0, -Math.cos(fm), Math.sin(fm)).face([b00, b10, t10, t00], 0, -Math.sin(fm), -Math.cos(fm)).face([b01, b11, t11, t01], 0, Math.sin(fm), Math.cos(fm)).face([b00, b01, t01, t00], -1, 0, 0).face([b10, b11, t11, t10], 1, 0, 0);
  }
}
/** A car wheel: tyre, dished steel rim with five windows, hub cap, nuts, and the dark back of the wheel. */
function sculptCarWheel(R: number, W: number): Sculpt {
  const s = new Sculpt(); const hw = W / 2, rim = R * 0.63, seg = 28; const m = new THREE.Matrix4().makeRotationZ(-Math.PI / 2);
  sculptTyre(s, R, W, rim, seg);
  s.ink(0xc3c8ce, SURF.chrome).revolve([[rim, hw * 0.8], [rim - 0.004, hw * 0.9], [rim - 0.02, hw * 0.88], [rim - 0.034, hw * 0.58], [R * 0.31, hw * 0.5], [R * 0.31, hw * 0.5], [R * 0.24, hw * 0.74], [R * 0.1, hw * 0.82], [0, hw * 0.82]], 16, m);
  s.ink(0x17181b, SURF.matte).revolve([[0, -hw * 0.3], [rim - 0.03, -hw * 0.3], [rim, -hw * 0.8]], 12, m);
  s.ink(0x4a4d52, SURF.satin).revolve([[0, -hw * 0.55], [R * 0.2, -hw * 0.55], [R * 0.2, -hw * 0.3]], 8, m); // hub and brake drum behind
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2; const r1 = R * 0.36, r2 = rim - 0.05, da = 0.33, ax = hw * 0.565; const pt = (r: number, f: number): V3 => [ax, -r * Math.cos(f), r * Math.sin(f)];
    s.ink(0x0d0e10, SURF.matte).face([pt(r1, a - da * 0.7), pt(r2, a - da), pt(r2, a), pt(r1, a)], 1, 0, 0).face([pt(r1, a), pt(r2, a), pt(r2, a + da), pt(r1, a + da * 0.7)], 1, 0, 0);
    const b = a + Math.PI / 5; s.ink(0x8d9298, SURF.chrome).box(0.02, 0.022, 0.022, xf(hw * 0.84, -R * 0.15 * Math.cos(b), R * 0.15 * Math.sin(b)));
  }
  return s;
}

interface CarBuild { body: Sculpt; glass: Sculpt; wheel: Sculpt; booster: Sculpt; sideX: (z: number, y: number) => number; roofY: number; hl: number; pts: Record<string, V3> }
function buildCar(d: VehicleDims, st: CarStyle): CarBuild {
  const B = new Sculpt(), G = new Sculpt();
  // The SHELL is shorter than the collision box by the depth of a bumper at each end, so that the car with its
  // bumpers and plates on ends where the box ends (dims.length is bumper to bumper).
  const hl = d.body.half[2] - CAR_SHAPE.bumper, hwm = d.body.half[0], ax = d.wheelbase / 2, tr = d.track / 2, R = d.wheelRadius, ww = d.wheels[0].width;
  const archR = R + d.suspension.bump * 0.8 + 0.022, archY = R + 0.015, sill = d.clearance + CAR_SHAPE.sill;
  const cowl = CAR_SHAPE.cowl, header = -0.3, bp0 = 0.42, bp1 = 0.5, cp0 = 0.93, rhead = 1.19, deck = CAR_SHAPE.deck, roofY = d.height;
  // How far inboard each wheel well has to reach: a rear tyre only goes up and down, a front one also swings to full lock.
  const xinR = tr - ww / 2 - 0.07, xinF = tr - ((ww / 2) * Math.cos(d.maxSteer) + R * Math.sin(d.maxSteer)) - 0.03;
  const PAINT = st.paint, DARK = 0x0c0c0e, TRIM = 0x17181b, CHROME = 0xcfd3d8, SEAM = new THREE.Color(st.paint).multiplyScalar(0.45).getHex();
  // ---- the body as stations along the length, each a half cross-section of ROWS points from the sill up and over to the centre line
  const hw = keyed([[-hl, hwm - 0.1], [-hl + 0.06, hwm - 0.05], [-hl + 0.4, hwm - 0.012], [-ax, hwm], [ax, hwm], [hl - 0.4, hwm - 0.018], [hl - 0.06, hwm - 0.06], [hl, hwm - 0.11]]);
  const ys = keyed([[-hl, 0.79], [-hl + 0.06, 0.835], [cowl, 0.95], [rhead, 0.975], [deck, 0.985], [hl - 0.06, 0.955], [hl, 0.9]]);       // shoulder: bonnet edge, belt line, boot edge
  const base = keyed([[-hl, 0.37], [-hl + 0.06, 0.31], [-ax - archR, 0.24], [-ax + archR, sill], [ax - archR, sill], [ax + archR, 0.25], [hl - 0.06, 0.33], [hl, 0.39]]);
  const yr = keyed([[header, roofY - 0.045], [0.12, roofY], [0.8, roofY], [rhead, roofY - 0.04]]);
  const green = (z: number) => (z <= cowl ? 0 : z < header ? (z - cowl) / (header - cowl) : z <= rhead ? 1 : z < deck ? 1 - (z - rhead) / (deck - rhead) : 0); // 0 = bonnet / boot, 1 = under the roof
  const arch = (z: number) => { for (const zc of [-ax, ax]) { const dz = z - zc; if (Math.abs(dz) <= archR) return archY + Math.sqrt(archR * archR - dz * dz); } return -1; };
  const wr = 0.7;
  const sec = new Float32Array(ROWS * 2);
  const section = (z: number, o: Float32Array = sec) => {
    const w = hw(z), s = ys(z), a = arch(z), yb = Math.max(base(z), a), g = green(z), top = yr(z), cr = 0.04, fold = s - BAND[0] - 0.005;
    // the flank folds once, just under the stripe band: stripes, seams and letters each lie on one flat facet of it
    o[0] = w + (a > 0 ? 0.012 : -0.045); o[1] = yb; o[2] = w - 0.006; o[3] = yb + (fold - yb) * 0.45; o[4] = w + 0.006; o[5] = fold; o[6] = w - 0.014; o[7] = s - 0.03; o[8] = w - 0.05; o[9] = s;
    const hx = [w - 0.075, w - 0.15, w * 0.6, w * 0.3, 0], hy = [s + 0.004, s + 0.012, s + cr * 0.75, s + cr * 0.95, s + cr];
    const tx = [wr + 0.03, wr - 0.04, wr * 0.6, wr * 0.3, 0], ty = [top - 0.09, top - 0.035, top - 0.008, top - 0.002, top];
    for (let k = 0; k < 5; k++) { o[10 + k * 2] = hx[k] + (tx[k] - hx[k]) * g; o[11 + k * 2] = hy[k] + (ty[k] - hy[k]) * g; }
    return o;
  };
  /** Half width of the flank at (z, y): lets trim, lettering and seams sit on the curved body. */
  const sideX = (z: number, y: number) => { const o = section(z); for (let j = 0; j < 4; j++) if (y <= o[j * 2 + 3]) { const t = clamp((y - o[j * 2 + 1]) / Math.max(1e-6, o[j * 2 + 3] - o[j * 2 + 1]), 0, 1); return o[j * 2] + (o[j * 2 + 2] - o[j * 2]) * t; } return o[8]; };
  const key = new Set<number>([-hl, -hl + 0.06, -hl + 0.4, cowl, header, 0.12, bp0, bp1, 0.8, cp0, rhead, deck, hl - 0.4, hl - 0.06, hl]);
  const all: number[] = [...key];
  for (const zc of [-ax, ax]) { for (const e of [zc - archR - 0.004, zc + archR + 0.004, zc - archR, zc + archR]) { key.add(e); all.push(e); } for (let k = 1; k < 12; k++) all.push(zc - archR * Math.cos((k * Math.PI) / 12)); }
  all.sort((a, b) => a - b); const zk: number[] = [];
  for (const z of all) { const p = zk[zk.length - 1]; if (zk.length && z - p < 0.014 && !(key.has(z) && key.has(p))) { if (key.has(z)) zk[zk.length - 1] = z; continue; } zk.push(z); }
  // No panel longer than 0.2 m: damage bends the skin between its stations, and the stripes and letters painted on
  // it bend between their own vertices. Short panels keep the two within millimetres of each other.
  const zs: number[] = [];
  for (let i = 0; i < zk.length; i++) { if (i) { const a = zk[i - 1], n = Math.ceil((zk[i] - a) / 0.2 - 1e-6); for (let k = 1; k < n; k++) zs.push(a + ((zk[i] - a) * k) / n); } zs.push(zk[i]); }
  const nu = zs.length; const P = new Float32Array(nu * ROWS * 3);
  for (let i = 0; i < nu; i++) { const o = section(zs[i]); for (let j = 0; j < ROWS; j++) { P[(i * ROWS + j) * 3] = o[j * 2]; P[(i * ROWS + j) * 3 + 1] = o[j * 2 + 1]; P[(i * ROWS + j) * 3 + 2] = zs[i]; } }
  const doorAt = (z: number) => z > cowl && z < bp0; // the front door is the skin between the scuttle and the B pillar, exactly
  Sculpt.loft(P, nu, ROWS, (i, j) => {
    const z = (zs[i] + zs[i + 1]) / 2; const zone = z < cowl ? 0 : z < header ? 1 : z < rhead ? 2 : z < deck ? 3 : 4; B.tag(0); G.tag(0);
    if (j <= 3) return B.ink(PAINT).tag(doorAt(z) ? T.doorR : 0);
    if (j === 4) { if (zone === 0 || zone === 4) return B.ink(PAINT); if (z > bp0 && z < bp1) return B.ink(TRIM, SURF.satin); if (z > cp0) return B.ink(PAINT); return G.tag(doorAt(z) ? T.doorR : 0); }
    if (j === 5) return B.ink(PAINT);
    if (zone === 0) return B.ink(PAINT).tag(z > -hl + 0.06 ? T.hood : 0);
    if (zone === 1 || zone === 3) return G;
    if (zone === 2) return B.ink(PAINT);
    return B.ink(PAINT).tag(z < hl - 0.06 ? T.trunk : 0);
  });
  B.tag(0); G.tag(0);
  // ---- wheel-arch liners, built on the right and mirrored with the skin. The rear wells also get their CABIN side
  // (the humps either side of the rear bench): without it the back of the liner is culled and the tyre shows through.
  const fy = 0.3, xc = hwm - 0.09; // cabin floor height; inner face of the doors and side trim
  for (const zc of [-ax, ax]) {
    const front = zc < 0, xin = front ? xinF : xinR; const ring: V3[] = [], rin: V3[] = []; const N = 12;
    for (let k = 0; k <= N; k++) { const f = (k * Math.PI) / N, z = zc - archR * Math.cos(f), y = archY + archR * Math.sin(f); ring.push([hw(z) + 0.012, y, z]); rin.push([xin, y, z]); }
    B.ink(DARK, SURF.matte);
    for (let k = 0; k < N; k++) { const zm = (ring[k][2] + ring[k + 1][2]) / 2, ym = (ring[k][1] + ring[k + 1][1]) / 2; B.face([ring[k], ring[k + 1], rin[k + 1], rin[k]], 0, archY - ym, zc - zm); B.face([[xin, archY, zc], rin[k], rin[k + 1]], 1, 0, 0); }
    B.face([[xin, sill + 0.02, zc - archR], [xin, archY, zc - archR], [xin, archY, zc + archR], [xin, sill + 0.02, zc + archR]], 1, 0, 0);
    for (const e of [-1, 1]) B.face([[xin, sill + 0.02, zc + e * archR], [hw(zc + e * archR) - 0.03, sill + 0.02, zc + e * archR], [hw(zc + e * archR) + 0.012, archY, zc + e * archR], [xin, archY, zc + e * archR]], 0, 0, -e);
    const sx = front ? xin + 0.05 : tr - 0.185; // the strut stands clear of a tyre on full lock
    B.ink(0x5d1a14, SURF.satin).tube([[sx + 0.015, R + 0.02, zc + 0.02], [sx - 0.015, archY + archR - 0.03, zc + 0.02]], 0.045, 6); // coil-over in the well
    if (front) continue;
    B.ink(0x1d1c1f, SURF.matte);
    for (let k = 0; k < N; k++) { const zm = (ring[k][2] + ring[k + 1][2]) / 2, ym = (ring[k][1] + ring[k + 1][1]) / 2; B.face([ring[k], ring[k + 1], rin[k + 1], rin[k]], 0, ym - archY, zm - zc); B.face([[xin, archY, zc], rin[k], rin[k + 1]], -1, 0, 0); }
    B.face([[xin, fy, zc - archR], [xin, archY, zc - archR], [xin, archY, zc + archR], [xin, fy, zc + archR]], -1, 0, 0);
    B.face([[xin, fy, zc - archR], [xc, fy, zc - archR], [xc, archY, zc - archR], [xin, archY, zc - archR]], 0, 0, -1);
  }
  // ---- cabin: what you see through the glass
  const cushY = d.seats[0]?.y ?? 0.56; const VINYL = 0x33261e, CLOTH = 0x4a382c;
  const seatPair = (z: number, x: number) => {
    B.ink(VINYL, SURF.satin).rbox(0.5, 0.15, 0.5, 0.05, xf(x, cushY - 0.075, z)); B.rbox(0.5, 0.62, 0.13, 0.05, xf(x, cushY + 0.27, z + 0.3, 0.14));
    B.ink(CLOTH, SURF.matte).rbox(0.26, 0.17, 0.1, 0.04, xf(x, cushY + 0.67, z + 0.345, 0.1));
  };
  seatPair(d.seats[0]?.z ?? 0.1, Math.abs(d.seats[0]?.x ?? 0.38)); // right front seat; the mirror below makes the driver's
  // the rear bench stops short of the wheel-arch humps (xinR): nothing of the cabin may stand inside a wheel well
  const rz = d.seats[2]?.z ?? 1.0, bw = xinR - 0.02; B.ink(VINYL, SURF.satin).rbox(bw, 0.15, 0.48, 0.05, xf(bw / 2, cushY - 0.075, rz)); B.rbox(bw, 0.56, 0.13, 0.05, xf(bw / 2, cushY + 0.25, rz + 0.3, 0.2));
  B.ink(0x1b1c1f, SURF.satin).rbox(0.86, 0.24, 0.34, 0.07, xf(0.41, 0.88, cowl + 0.19)); // dash, half; mirrored
  const zw = ax - archR, ztrim = rz + 0.36;
  B.ink(0x121214, SURF.matte).face([[0, fy, cowl], [xc, fy, cowl], [xc, fy, zw], [0, fy, zw]], 0, 1, 0).face([[0, fy, zw], [xinR, fy, zw], [xinR, fy, deck], [0, fy, deck]], 0, 1, 0); // floor, cut round the rear humps
  B.face([[xc, fy, bp0], [xc, 0.94, bp0], [xc, 0.95, zw], [xc, fy, zw]], -1, 0, 0); // rear door card
  for (let k = 0; k < 5; k++) { const za = zw + ((ztrim - zw) * k) / 5, zb = zw + ((ztrim - zw) * (k + 1)) / 5; B.face([[xc, Math.max(fy, arch(za)), za], [xc, 0.95, za], [xc, 0.95, zb], [xc, Math.max(fy, arch(zb)), zb]], -1, 0, 0); } // side trim above the hump
  B.face([[0, fy, cowl], [xc, fy, cowl], [xc, 0.95, cowl], [0, 0.95, cowl]], 0, 0, 1); // bulkhead
  // ---- the front doors are slabs, not skins: an inner card, an armrest and closed edges, all tagged so they swing
  // with the outer panel. The body keeps a sill step and two jambs, which is what shows in the opening.
  const dz0 = cowl + 0.012, dz1 = bp0 - 0.012, dyb = sill + 0.006, dyt = 0.94, JAMB = new THREE.Color(st.paint).multiplyScalar(0.6).getHex(), skin = (z: number, y: number): V3 => [sideX(z, y) - 0.004, y, z];
  B.tag(T.doorR).ink(0x1b1b1e, SURF.matte).face([[xc, dyb, dz0], [xc, dyt, dz0], [xc, dyt, dz1], [xc, dyb, dz1]], -1, 0, 0);
  B.ink(0x2b2622, SURF.satin).box(0.05, 0.045, 0.5, xf(xc - 0.025, 0.71, 0.02)).ink(0x8f959b, SURF.chrome).box(0.02, 0.02, 0.09, xf(xc - 0.01, 0.82, -0.3)); // armrest, inner handle
  B.ink(JAMB, SURF.paint);
  for (const [z, nz] of [[dz0, -1], [dz1, 1]] as const) B.face([[xc, dyb, z], skin(z, sill + 0.002), skin(z, 0.6), skin(z, dyt), [xc, dyt, z]], 0, 0, nz);
  B.face([[xc, dyb, dz0], skin(dz0, sill + 0.002), skin(dz1, sill + 0.002), [xc, dyb, dz1]], 0, -1, 0).ink(0x17181b, SURF.matte).face([[xc, dyt, dz0], skin(dz0, dyt + 0.008), skin(dz1, dyt + 0.008), [xc, dyt, dz1]], 0, 1, 0).tag(0);
  B.ink(JAMB, SURF.paint).face([[xc, fy, cowl], skin(cowl, sill + 0.035), skin(bp0, sill + 0.035), [xc, fy, bp0]], 0.3, 1, 0); // sill step
  B.face([[hwm - 0.05, sill, cowl], skin(cowl, sill + 0.035), skin(bp0, sill + 0.035), [hwm - 0.05, sill, bp0]], 1, 0, 0); // the rocker under the door, behind its skin when shut
  B.face([[xc, fy, cowl], skin(cowl, sill + 0.035), skin(cowl, 0.6), skin(cowl, 0.95), [xc, 0.95, cowl]], 0, 0, 1).face([[xc, fy, bp0], skin(bp0, sill + 0.035), skin(bp0, 0.6), skin(bp0, 0.95), [xc, 0.95, bp0]], 0, 0, -1); // hinge and latch jambs
  B.ink(0x26221f, SURF.matte).face([[0, 0.975, rz + 0.36], [hwm - 0.09, 0.975, rz + 0.36], [hwm - 0.09, 0.975, deck], [0, 0.975, deck]], 0, 1, 0); // parcel shelf
  B.ink(0x8f8a80, SURF.matte).face([[0, roofY - 0.035, header + 0.02], [wr - 0.06, roofY - 0.05, header + 0.02], [wr - 0.06, roofY - 0.05, rhead - 0.02], [0, roofY - 0.035, rhead - 0.02]], 0, -1, 0); // headlining
  // ---- flanks: seams, handles, mirrors, stripe, side markers (right side, mirrored below)
  // Paint ON the skin (seams, stripes, letters) is a decal: laid a few millimetres off the panel, cut no longer than
  // the panels are, and flagged so that damage keeps it on top of the metal it bends with.
  // A decal is cut where the skin under it is cut: along the car at the skin's stations, up the flank at its folds.
  // Its corners then sit over skin vertices' own lines, and whatever bends the skin bends the paint the same way.
  const cuts = (a: number, b: number, at: readonly number[]) => { const c = [a]; for (const v of at) if (v > a + 1e-4 && v < b - 1e-4) c.push(v); c.push(b); return c; };
  /** A strip of paint between two heights given as functions of z (constants allowed), `e` proud of the skin. */
  const flank = (z0: number, z1: number, y0: number | ((z: number) => number), y1: number | ((z: number) => number), e = 0.004) => {
    const f0 = typeof y0 === 'number' ? () => y0 : y0, f1 = typeof y1 === 'number' ? () => y1 : y1, zc = cuts(z0, z1, zs);
    for (let i = 0; i + 1 < zc.length; i++) {
      const a = zc[i], b = zc[i + 1], o = section((a + b) / 2), yc = cuts(0, 1, [1, 2, 3].map((j) => (o[j * 2 + 1] - f0((a + b) / 2)) / Math.max(1e-6, f1((a + b) / 2) - f0((a + b) / 2))).sort((p, q) => p - q));
      for (let k = 0; k + 1 < yc.length; k++) { const P = (z: number, t: number): V3 => { const y = f0(z) + (f1(z) - f0(z)) * t; return [sideX(z, y) + e, y, z]; }; B.face([P(a, yc[k]), P(a, yc[k + 1]), P(b, yc[k + 1]), P(b, yc[k])], 1, 0, 0); }
    }
  };
  B.ink(SEAM, SURF.matte).decal();
  for (const z of [cowl + 0.008, bp0 - 0.008]) { B.tag(T.doorR); flank(z - 0.006, z + 0.006, sill + 0.05, ys(z) - 0.035); }
  B.tag(T.doorR); flank(cowl + 0.014, bp0 - 0.014, sill + 0.045, sill + 0.057); B.tag(0);
  flank(cp0 - 0.006, cp0 + 0.006, arch(cp0) + 0.02, ys(cp0) - 0.035); B.decal(false); // rear door's trailing edge, down to the arch
  B.ink(CHROME, SURF.chrome).tag(T.doorR).box(0.03, 0.028, 0.13, xf(hwm + 0.014, 0.865, 0.3)).tag(0).box(0.03, 0.028, 0.13, xf(hwm + 0.014, 0.875, 0.82));
  B.ink(PAINT).tag(T.doorR).rbox(0.07, 0.12, 0.17, 0.035, xf(hwm + 0.1, 1.03, cowl + 0.2, 0, 0.12, 0)).ink(TRIM, SURF.matte).box(0.1, 0.03, 0.05, xf(hwm + 0.03, 0.985, cowl + 0.18));
  B.ink(0xaab4bd, SURF.chrome).face([[hwm + 0.07, 0.985, cowl + 0.288], [hwm + 0.13, 0.985, cowl + 0.281], [hwm + 0.13, 1.075, cowl + 0.281], [hwm + 0.07, 1.075, cowl + 0.288]], 0, 0, 1).tag(0); // mirror glass
  B.ink(0xc2620a, SURF.satin).box(0.02, 0.035, 0.09, xf(sideX(-hl + 0.2, 0.66) + 0.004, 0.66, -hl + 0.2)).ink(0x8a0f0a, SURF.satin).box(0.02, 0.035, 0.09, xf(sideX(hl - 0.2, 0.72) + 0.004, 0.72, hl - 0.2));
  if (st.stripe) { // the checker band of a cab, following the curve of the flank; it breaks exactly at the door's edges so each piece belongs to one part
    const lo = (z: number) => ys(z) - BAND[0], mid = (z: number) => ys(z) - (BAND[0] + BAND[1]) / 2, hi = (z: number) => ys(z) - BAND[1]; B.decal();
    for (const [za, zb] of [[-hl + 0.25, cowl], [cowl, bp0], [bp0, hl - 0.25]]) {
      const m = Math.round((zb - za) / 0.064); B.tag(doorAt((za + zb) / 2) ? T.doorR : 0).ink(0xf4f1e6, SURF.paint); flank(za, zb, lo, hi, 0.003);
      B.ink(0x0e0e10, SURF.paint); for (let i = 0; i < m; i++) { const a = za + ((zb - za) * i) / m, b = za + ((zb - za) * (i + 1)) / m; if (i % 2) flank(a, b, mid, hi, 0.005); else flank(a, b, lo, mid, 0.005); }
    }
    B.tag(0).decal(false);
  }
  // ---- nose and tail lamps (right side, mirrored below)
  const zf = -hl - 0.004, zr = hl + 0.004;
  B.ink(CHROME, SURF.chrome).rbox(0.31, 0.2, 0.06, 0.035, xf(0.655, 0.635, zf + 0.012)); B.ink(0xb9bfc6, SURF.lamp + L.headR).rbox(0.265, 0.155, 0.06, 0.03, xf(0.655, 0.635, zf - 0.006));
  B.ink(0xc2620a, SURF.satin).box(0.2, 0.05, 0.04, xf(0.69, 0.495, zf));
  B.ink(CHROME, SURF.chrome).box(0.56, 0.165, 0.04, xf(0.535, 0.745, zr - 0.012)); B.ink(0x6f0d08, SURF.lamp + L.tailR).rbox(0.4, 0.13, 0.05, 0.025, xf(0.6, 0.745, zr + 0.004));
  B.ink(0xb4b9be, SURF.lamp + L.reverse).box(0.1, 0.13, 0.04, xf(0.325, 0.745, zr + 0.006));
  // ---- everything so far is the right half: mirror it
  const swap = (t: number) => (t === T.doorR ? T.doorL : t), lamp = (c: number) => (c === SURF.lamp + L.headR ? SURF.lamp + L.headL : c === SURF.lamp + L.tailR ? SURF.lamp + L.tailL : c);
  B.mirror(0, swap, lamp); G.mirror(0, swap);
  // ---- closed ends of the shell
  for (const [i, nz] of [[0, -1], [nu - 1, 1]] as const) {
    const o = section(zs[i]); const ring: V3[] = [[0, o[1], zs[i]]]; for (let j = 0; j < ROWS; j++) ring.push([o[j * 2], o[j * 2 + 1], zs[i]]); for (let j = ROWS - 2; j >= 0; j--) ring.push([-o[j * 2], o[j * 2 + 1], zs[i]]);
    const c: V3 = [0, (o[1] + o[19]) / 2, zs[i]]; B.ink(PAINT); for (let k = 0; k < ring.length; k++) B.face([c, ring[k], ring[(k + 1) % ring.length]], 0, 0, nz);
  }
  // ---- grille, plates, bumpers
  B.ink(0x09090b, SURF.matte).face([[-0.47, 0.52, zf], [0.47, 0.52, zf], [0.47, 0.745, zf], [-0.47, 0.745, zf]], 0, 0, -1);
  B.ink(CHROME, SURF.chrome); for (let i = 0; i < 4; i++) B.box(0.94, 0.016, 0.03, xf(0, 0.558 + i * 0.05, zf - 0.012)); B.box(0.98, 0.024, 0.045, xf(0, 0.757, zf - 0.012)).box(0.98, 0.024, 0.045, xf(0, 0.508, zf - 0.012));
  for (const x of [-0.485, 0.485]) B.box(0.024, 0.27, 0.045, xf(x, 0.632, zf - 0.012));
  B.ink(0x09090b, SURF.matte).face([[-0.21, 0.655, zr], [0.21, 0.655, zr], [0.21, 0.835, zr], [-0.21, 0.835, zr]], 0, 0, 1);
  const plate = (z: number, y: number, nz: number, tag: number) => { B.tag(tag).ink(0xe9ebe6, SURF.lamp + L.plate).box(0.36, 0.16, 0.012, xf(0, y, z)); B.decal().ink(0x15255e, SURF.matte).text(st.plate, [0, y - 0.006, z + nz * 0.0075], [nz, 0, 0], [0, 1, 0], 0.0072); B.ink(0xb3261b, SURF.matte).text('BOISE', [0, y + 0.055, z + nz * 0.0075], [nz, 0, 0], [0, 1, 0], 0.0032).tag(0).decal(false); };
  plate(zr + 0.008, 0.745, 1, 0);
  const bumper = (sgn: number, tag: number) => {
    const ze = sgn * hl, y = 0.41; const path: V3[] = []; const pl: [number, number][] = [[hwm - 0.04, 0.33], [hwm - 0.03, 0.16], [hwm - 0.07, 0.0], [hwm - 0.15, -0.062], [hwm - 0.32, -0.082], [0, -0.092]]; // the returns stop short of the wheel arches and stand about 2 cm proud of the box's sides
    for (const [x, dz] of pl) path.push([-x, y, ze - sgn * dz]); for (let i = pl.length - 2; i >= 0; i--) path.push([pl[i][0], y, ze - sgn * pl[i][1]]);
    B.tag(tag).ink(CHROME, SURF.chrome).tube(path, 0.076, 8, undefined, 0.72);
    B.ink(TRIM, SURF.matte); for (const x of [-0.36, 0.36]) B.box(0.07, 0.19, 0.05, xf(x, y + 0.005, ze + sgn * 0.118)); B.tag(0);
  };
  bumper(-1, T.bumperF); bumper(1, T.bumperR); plate(-hl - 0.152, 0.41, -1, T.bumperF);
  // ---- wipers, door lettering, roof sign
  const scr = (x: number, v: number, lift: number): V3 => { const a = section(cowl, new Float32Array(20)), b = section(header, new Float32Array(20)); const y0 = a[19] - 0.03 * (x / 0.7) ** 2, y1 = b[19] - 0.04 * (x / 0.7) ** 2; const n = new THREE.Vector3(0, header - cowl, -(y1 - y0)).normalize(); return [x, y0 + (y1 - y0) * v + n.y * lift, cowl + (header - cowl) * v + n.z * lift]; };
  B.ink(0x0b0b0d, SURF.matte); for (const x of [-0.42, 0.12]) B.tube([scr(x, 0.03, 0.02), scr(x + 0.34, 0.2, 0.016)], 0.011, 4);
  if (st.taxi) {
    B.ink(0x0e0e10, SURF.paint);
    B.decal(); for (const s of [-1, 1]) B.tag(s > 0 ? T.doorR : T.doorL).text('TAXI', [s * (hwm + 0.006), 0.6, -0.17], [0, 0, -s], [0, 1, 0], 0.03);
    B.tag(0).decal(false);
    const sy = roofY + 0.115, sz = 0.28; B.ink(0xf6e9b4, SURF.lamp + L.sign).rbox(0.66, 0.19, 0.2, 0.05, xf(0, sy, sz)); B.ink(TRIM, SURF.matte).box(0.1, 0.04, 0.16, xf(-0.22, roofY + 0.012, sz)).box(0.1, 0.04, 0.16, xf(0.22, roofY + 0.012, sz));
    B.ink(0x0e0e10, SURF.matte).text('TAXI', [0, sy, sz - 0.102], [-1, 0, 0], [0, 1, 0], 0.019).text('TAXI', [0, sy, sz + 0.102], [1, 0, 0], [0, 1, 0], 0.019);
  }
  // ---- dash: binnacle glow, wheel, meter; dome light
  const dx = d.seats[0]?.x ?? -0.38;
  B.ink(0x9fe8dc, SURF.lamp + L.dash).face([[dx - 0.13, 0.955, cowl + 0.372], [dx + 0.13, 0.955, cowl + 0.372], [dx + 0.13, 1.0, cowl + 0.34], [dx - 0.13, 1.0, cowl + 0.34]], 0, 0.4, 1);
  B.ink(0x1b1c1f, SURF.satin).box(0.32, 0.07, 0.1, xf(dx, 1.005, cowl + 0.3));
  B.ink(0x101012, SURF.satin).torus(0.165, 0.017, 5, 14, xf(dx, 0.99, cowl + 0.47, -0.42)).tube([[dx, 0.99, cowl + 0.47], [dx, 0.9, cowl + 0.3]], 0.022, 5).box(0.3, 0.02, 0.012, xf(dx, 0.99, cowl + 0.468, -0.42));
  if (st.taxi) { B.ink(0x141416, SURF.satin).box(0.16, 0.09, 0.07, xf(0.02, 1.045, cowl + 0.3)); B.ink(0xff4a2a, SURF.lamp + L.sign).text('208', [0.02, 1.047, cowl + 0.336], [1, 0, 0], [0, 1, 0], 0.0075); }
  B.ink(0xf4ead2, SURF.lamp + L.dome).box(0.14, 0.02, 0.2, xf(0, roofY - 0.06, 0.45));
  // ---- underbody: tiny players walk under here
  // `low` is the floor under everything that hangs from the car: dims.clearance, the number physics and the tests
  // hold the model to. It is bump travel + 7 cm, so the sump stays off the road with every wheel on its bump stop.
  const fl = sill + 0.025, low = d.clearance + 0.004, fx = tr - 0.2; B.ink(0x121316, SURF.matte);
  for (const [za, zb, x] of [[-hl + 0.12, -ax - archR, fx], [-ax - archR, -ax + archR, Math.min(fx, xinF)], [-ax + archR, ax - archR, fx], [ax - archR, ax + archR, Math.min(fx, xinR)], [ax + archR, hl - 0.12, fx]]) B.face([[-x, fl, za], [x, fl, za], [x, fl, zb], [-x, fl, zb]], 0, -1, 0); // the pan is cut back where a wheel well is
  for (const s of [-1, 1]) B.face([[s * fx, fl, -ax + archR], [s * (hwm - 0.03), sill, -ax + archR], [s * (hwm - 0.03), sill, ax - archR], [s * fx, fl, ax - archR]], 0, -1, 0);
  for (const e of [-1, 1]) B.face([[-(hwm - 0.12), fl + 0.04, e * (hl - 0.08)], [hwm - 0.12, fl + 0.04, e * (hl - 0.08)], [hwm - 0.06, fl + 0.02, e * (ax + archR)], [-(hwm - 0.06), fl + 0.02, e * (ax + archR)]], 0, -1, 0);
  B.ink(0x2a2d31, SURF.satin).rbox(0.52, 0.13, 0.62, 0.05, xf(0, low + 0.065, -ax - 0.08)).rbox(0.3, 0.12, 0.7, 0.05, xf(0, low + 0.07, -ax + 0.6)); // sump, gearbox
  B.ink(0x3a3d42, SURF.satin).tube([[0, low + 0.05, -ax + 0.95], [0, R + 0.03, ax - 0.12]], 0.035, 6).ball(0.115, 8, 6, xf(0, R + 0.01, ax, 0, 0, 0, 1, 1, 1.15)); // prop shaft, differential
  B.tube([[-tr + ww / 2 + 0.02, R, ax], [tr - ww / 2 - 0.02, R, ax]], 0.04, 6).tube([[-tr + ww / 2 + 0.02, R - 0.02, -ax], [-0.2, low + 0.04, -ax + 0.05], [0.2, low + 0.04, -ax + 0.05], [tr - ww / 2 - 0.02, R - 0.02, -ax]], 0.03, 5); // rear axle; front arms, which end in the hollow back of each wheel at hub height (they are part of the body: they do not rise with the wheel)
  B.ink(0x4b4f55, SURF.satin).tube([[0.2, low + 0.045, -ax + 0.25], [0.3, low + 0.04, 0.1], [0.3, low + 0.04, 0.55]], 0.032, 6).rbox(0.2, 0.11, 0.5, 0.045, xf(0.31, low + 0.06, 0.8))
    .tube([[0.31, low + 0.04, 1.05], [0.36, low + 0.06, ax - 0.25], [0.5, R + 0.1, ax + 0.1], [0.52, low + 0.06, hl - 0.33], [0.52, low + 0.045, hl - 0.05]], 0.03, 6);
  B.ink(CHROME, SURF.chrome).cyl(0.04, 0.04, 0.12, 8, xf(0.52, low + 0.045, hl + 0.01, Math.PI / 2), true);
  B.ink(0x1c1e22, SURF.satin).rbox(0.8, 0.11, 0.4, 0.045, xf(-0.12, low + 0.06, ax + 0.5)); // fuel tank
  // ---- cracks, collapsed to nothing until the glass is hit
  const crack = (tag: number, at: (x: number, v: number) => V3, cx: number, cv: number, seed: number) => {
    let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647); B.tag(tag).ink(0xdfe6ea, SURF.matte);
    for (let r = 0; r < 9; r++) { let a = (r / 9) * Math.PI * 2 + rnd() * 0.5, x = cx, v = cv, len = 0.07 + rnd() * 0.08; for (let k = 0; k < 3; k++) { const x1 = clamp(x + Math.cos(a) * len, -0.62, 0.62), v1 = clamp(v + Math.sin(a) * len * 1.3, 0.04, 0.96); const w = 0.005 * (3 - k) / 3 + 0.002; const p = at(x, v), q = at(x1, v1), p2 = at(x + w, v + w), q2 = at(x1 + w * 0.5, v1 + w * 0.5); B.face([p, q, q2, p2], 0, 1, tag === T.crackF ? -1 : 1); x = x1; v = v1; a += (rnd() - 0.5) * 1.1; len *= 0.8; } }
    B.tag(0);
  };
  crack(T.crackF, (x, v) => scr(x, v, 0.012), -0.2, 0.55, 7);
  const rscr = (x: number, v: number): V3 => { const a = section(rhead, new Float32Array(20)), b = section(deck, new Float32Array(20)); const y0 = a[19] - 0.04 * (x / 0.7) ** 2, y1 = b[19] - 0.03 * (x / 0.7) ** 2; const n = new THREE.Vector3(0, deck - rhead, y0 - y1).normalize(); return [x, y0 + (y1 - y0) * v + n.y * 0.012, rhead + (deck - rhead) * v + n.z * 0.012]; };
  crack(T.crackR, rscr, 0.15, 0.45, 23);
  // ---- the booster: phone books so a six-inch driver can see over the wheel (unit height, scaled to fit)
  const K = new Sculpt(); const books = [0xb03a2e, 0x2e6eb0, 0xd9b23c, 0x3f8f5a];
  for (let i = 0; i < 4; i++) { K.ink(books[i], SURF.matte).rbox(0.3 - (i % 2) * 0.03, 0.235, 0.36 - ((i + 1) % 2) * 0.04, 0.02, xf((i % 2) * 0.015, 0.125 + i * 0.25, 0, 0, (i - 1.5) * 0.12)); K.ink(0xe8e2d0, SURF.matte).box(0.28 - (i % 2) * 0.03, 0.18, 0.005, xf((i % 2) * 0.015, 0.125 + i * 0.25, -0.18 + ((i + 1) % 2) * 0.02, 0, (i - 1.5) * 0.12)); }
  return { body: B, glass: G, wheel: sculptCarWheel(R, ww), booster: K, sideX, roofY, hl, pts: { hinge: [0, ys(cowl), cowl], deck: [0, ys(deck), deck], screen: scr(0, 0.5, 0), sign: [0, roofY + 0.115, 0.28] } };
}

const HEAD = { kind: 'spot' as const, color: 0xfff1d6, intensity: 60, distance: 70, angle: 0.62 };
const WNAME = ['fl', 'fr', 'rl', 'rr'];

export class CarView extends VehicleBase {
  readonly kind: VehicleKind;
  private hood = new PartPose(); private trunk = new PartPose(); private bumpF = new PartPose(); private bumpR = new PartPose(); private doorL = new PartPose(); private doorR = new PartPose();
  private doors = [0, 0]; private hl: number; private hw: number; private shell: number; private ax: number;
  private spin = 0; private lastSpeed = 0; private accel = 0; private roll = 0; private pitch = 0; private clock = 0;
  private legacy: LightInput = { head: 0, sign: 0, interior: 0, brake: 0, reverse: 0 }; // reused by update(): nothing is built per frame

  constructor(dims: VehicleDims = TAXI_DIMS, readonly style: CarStyle = TAXI_STYLE) {
    super(dims); this.kind = dims.kind; this.hl = dims.body.half[2]; this.hw = dims.body.half[0]; this.ax = dims.wheelbase / 2;
    const c = buildCar(dims, style); const hl = (this.shell = c.hl), hw = this.hw, end = this.hl; // hl: where the sheet metal ends; end: where the bumpers do
    this.glassMat.side = THREE.DoubleSide; // an open door's window is looked at from both sides
    this.mesh(c.body, this.body, 'body', this.mat, true); this.mesh(c.glass, this.body, 'glass', this.glassMat, true).renderOrder = 2;
    const wg = c.wheel.build(); this.geos.push(wg); dims.wheels.forEach((_, i) => this.addWheel(i, wg, WNAME[i] ?? String(i)));
    this.boosterGeo = c.booster.build(); this.geos.push(this.boosterGeo);
    this.addSeats();
    // anchors: lamps face the way they shine
    this.anchor('headlight_l', this.body, -0.655, 0.635, -hl - 0.04, 0, -0.03, HEAD); this.anchor('headlight_r', this.body, 0.655, 0.635, -hl - 0.04, 0, -0.03, HEAD);
    // The lens itself is the tail light (emissive, bloom does the rest). What hangs here is only its spill on the road:
    // a cone thrown backwards from behind the bumper, which cannot reach the boot lid and bleach it.
    const TAIL = { kind: 'spot' as const, color: 0xff2010, intensity: 5, distance: 7, angle: 0.95 };
    this.anchor('taillight_l', this.body, -0.6, 0.745, end + 0.02, Math.PI, -0.25, TAIL); this.anchor('taillight_r', this.body, 0.6, 0.745, end + 0.02, Math.PI, -0.25, TAIL);
    this.anchor('exhaust', this.body, 0.52, dims.clearance + 0.05, hl + 0.08, Math.PI); this.anchor('smoke', this.body, 0, 0.98, -hl + 0.75); this.anchor('interior', this.body, 0, dims.height - 0.09, 0.45, 0, 0, { kind: 'point', color: 0xffe2b0, intensity: 0.8, distance: 3 });
    if (style.taxi) this.anchor('sign', this.body, c.pts.sign[0], c.pts.sign[1], c.pts.sign[2], 0, 0, { kind: 'point', color: 0xffc840, intensity: 0.9, distance: 5 });
    this.anchor('door_fl', this.body, -hw - 0.05, 0.86, 0.3, Math.PI / 2); this.anchor('door_fr', this.body, hw + 0.05, 0.86, 0.3, -Math.PI / 2); this.anchor('door_rl', this.body, -hw - 0.05, 0.87, 0.9, Math.PI / 2); this.anchor('door_rr', this.body, hw + 0.05, 0.87, 0.9, -Math.PI / 2);
    const hinge = c.pts.hinge, deck = c.pts.deck;
    this.pose = (p, n, tag) => this.poseCar(p, n, tag, hinge[1], hinge[2], deck[1], deck[2]);
    this.applyLights(); this.repose();
  }

  /**
   * Where the metal goes: crumple by zone, then swing the loose parts.
   *
   * The push NORMAL to a panel is kept simple across it: on the nose and the tail it is a plane in x and y (one corner
   * goes in further), on a flank a straight line in y and free along the car, where the paint is cut at the skin's
   * own stations. So grille bars, lamps, plates, stripes and letters stay on the metal they are fixed to instead of
   * sinking into it. Wrinkles are kept for where nothing is painted: bonnet, roof and boot lid.
   */
  private poseCar(p: THREE.Vector3, n: THREE.Vector3, tag: number, hy: number, hz: number, dy: number, dz: number): number {
    const D = this.damage, hl = this.hl, hw = this.hw, ax = this.ax; let w = 0;
    const crack = tag === T.crackF || tag === T.crackR;
    if (crack && (tag === T.crackF ? D.front : D.rear) < 0.3) { p.set(0, tag === T.crackF ? hy + 0.2 : dy + 0.2, tag === T.crackF ? hz + 0.3 : dz - 0.2); return 0; }
    const x = p.x, y = p.y, z = p.z, s = Math.sign(x) || 1, side = s < 0 ? D.left : D.right;
    const wf = D.front * smooth(-hl + 1.5, -hl, z), wr = D.rear * smooth(hl - 1.3, hl, z), up = 1 - 0.5 * smooth(0.9, 1.4, y), kx = x / hw, ky = y - 0.6;
    if (wf > 0.001) { p.z += wf * (0.29 + 0.09 * kx - 0.1 * ky) * up; p.y += wf * 0.07 * dent(z, x, 0, 1.7); p.x *= 1 - wf * (0.035 + 0.04 * ky); w = Math.max(w, wf); }
    if (wr > 0.001) { p.z -= wr * (0.26 - 0.08 * kx - 0.08 * ky) * up; p.y += wr * 0.06 * dent(z, x, 0, 2.1); w = Math.max(w, wr); }
    if (side > 0.001) {
      // a side hit caves the doors in between the wheels (most at the belt line, least at the sill and over the wheels, where there is a tyre behind the metal)
      const dw = Math.min(Math.abs(z + ax), Math.abs(z - ax)), wz = (0.15 + 0.85 * smooth(0.2, 0.9, dw)) * (1 - 0.6 * smooth(ax, hl, Math.abs(z)));
      const wy = y < 1 ? Math.max(0.4, 0.55 + 0.5625 * (y - 0.2)) : 1 - smooth(1, 1.45, y), ws = side * smooth(hw - 0.5, hw - 0.05, Math.abs(x)) * wy * wz;
      if (ws > 0.001) { p.x -= s * ws * (0.17 + 0.06 * Math.sin(z * 3.1 + (s < 0 ? 2.6 : 0.9))); w = Math.max(w, ws); }
    }
    if (crack) return 0; // a crack rides on its glass, and is never shaded as bent metal
    if (tag === T.hood) this.hood.apply(p, n); else if (tag === T.trunk) this.trunk.apply(p, n); else if (tag === T.bumperF) this.bumpF.apply(p, n); else if (tag === T.bumperR) this.bumpR.apply(p, n);
    else if (tag === T.doorL) this.doorL.apply(p, n); else if (tag === T.doorR) this.doorR.apply(p, n);
    return w;
  }
  protected applyDamage() {
    const D = this.damage, hl = this.shell, hw = this.hw;
    this.hood.set(0, 0.95, CAR_SHAPE.cowl, -0.34 * smooth(0.3, 1, D.front), 0, 0.05 * smooth(0.5, 1, D.front)); this.trunk.set(0, 0.985, CAR_SHAPE.deck, 0.3 * smooth(0.4, 1, D.rear), 0, 0);
    this.bumpF.set(hw - 0.1, 0.41, -hl, 0.1 * smooth(0.45, 1, D.front), 0, 0.42 * smooth(0.45, 1, D.front), 0, 0, -0.05 * smooth(0.45, 1, D.front)); // hangs from its right end
    this.bumpR.set(-hw + 0.1, 0.41, hl, -0.1 * smooth(0.5, 1, D.rear), 0, -0.36 * smooth(0.5, 1, D.rear), 0, 0, 0.05 * smooth(0.5, 1, D.rear));
    this.poseDoors(); super.applyDamage();
    this.anchors.smoke.userData.amount = smooth(0.35, 1, D.front); // how hard the bonnet should be smoking, for the effects system
  }
  private poseDoors() {
    const D = this.damage; const l = Math.max(this.doors[0], 0.22 * smooth(0.55, 1, D.left)), r = Math.max(this.doors[1], 0.22 * smooth(0.55, 1, D.right));
    const hz = CAR_SHAPE.cowl + 0.02; // hinge line, just behind the door's leading edge
    this.doorL.set(-this.hw, 0.6, hz, 0, -l * 1.15, -0.05 * smooth(0.55, 1, D.left)); this.doorR.set(this.hw, 0.6, hz, 0, r * 1.15, 0.05 * smooth(0.55, 1, D.right));
  }
  /** Swing a front door: 0 = left, 1 = right; open 0..1. Costs a re-pose of the body mesh, so call it on change, not per frame. */
  setDoor(i: number, open: number) { const v = Math.round(clamp(fin(open, 0), 0, 1) * 16) / 16; if (i !== 0 && i !== 1) return; if (this.doors[i] === v) return; this.doors[i] = v; this.poseDoors(); this.repose(); }

  protected applyLights() {
    const s = this.lights, okL = 1 - s.damageLeft, okR = 1 - s.damageRight; const tail = Math.max(0.8 * s.head, 4.5 * s.brake);
    this.lamps.set(L.headL, 0xfff1d6, 6.5 * s.head * okL); this.lamps.set(L.headR, 0xfff1d6, 6.5 * s.head * okR);
    this.lamps.set(L.tailL, 0xff1a0c, tail * okL); this.lamps.set(L.tailR, 0xff1a0c, tail * okR);
    this.lamps.set(L.reverse, 0xf2f6ff, 3 * s.reverse); this.lamps.set(L.sign, 0xffc23a, 2.4 * s.sign); this.lamps.set(L.dome, 0xffe2b0, 2 * s.interior);
    this.lamps.set(L.dash, 0x7fe6d6, 1.1 * Math.max(s.interior, 0.7 * s.head, 0.5 * s.sign)); this.lamps.set(L.plate, 0xfff0d0, 0.5 * s.head);
  }
  // ------------------------------------------------------------------ the surface Game.ts uses today
  setDriver(c: Character | null) { this.setSeat(0, c); }
  /**
   * Point-mass driving, as the game does it now: the caller places `group` on the ground and passes speed (m/s),
   * steer (-1..1, positive = right) and the two switches. Body roll, pitch and brake / reverse lamps are faked from those.
   */
  update(dt: number, speed: number, steer: number, engine: boolean, lights: boolean) {
    dt = clamp(fin(dt, 0), 0, 0.1); speed = fin(speed, 0); steer = clamp(fin(steer, 0), -1, 1); const d = this.dims; this.clock += dt;
    this.spin = (this.spin + (speed * dt) / d.wheelRadius) % (Math.PI * 2);
    for (let i = 0; i < this.wheels.length; i++) { const st = this.wheels[i]; st.spin = this.spin; st.steer = d.wheels[i].steered ? -steer * 0.5 : 0; st.compression = d.suspension.rest; st.contact = true; st.slip = 0; this.placeWheel(i); }
    const a = dt > 0 ? clamp((speed - this.lastSpeed) / dt, -30, 30) : 0; this.lastSpeed = speed; const k = Math.min(1, dt * 7); this.accel += (a - this.accel) * k;
    this.roll += (steer * Math.min(1, Math.abs(speed) / 18) * 0.055 * Math.sign(speed || 1) - this.roll) * k; this.pitch += (clamp(this.accel * 0.0035, -0.04, 0.03) - this.pitch) * k;
    this.body.rotation.set(this.pitch, 0, this.roll); this.body.position.y = engine ? Math.sin(this.clock * 50) * 0.003 : 0; // weight transfer for show, and the idle shake
    const L = this.legacy; L.head = lights; L.sign = engine; L.brake = engine && this.accel < -4 && Math.abs(speed) > 0.5; L.reverse = engine && speed < -0.3; this.setLights(L);
    this.tick(dt);
  }
}

/** The starter taxi. `new Taxi()` is all Game.ts needs. */
export class Taxi extends CarView { constructor() { super(TAXI_DIMS, TAXI_STYLE); } }
/** The deployable car: same platform, plain paint, no cab equipment. */
export class Car extends CarView { constructor(paint = CAR_STYLE.paint) { super(CAR_DIMS, { ...CAR_STYLE, paint }); } }
export { TAXI_DIMS, CAR_DIMS };
