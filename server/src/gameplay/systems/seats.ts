/**
 * seats: who sits in which vehicle. The ONLY writer of Player.vehicle / .seat / .y and Vehicle.driver / .seats.
 * The v1 half (moved at S3, the only one while CONFIG.features.chassis is off): every vehicle has one seat, seat 0,
 * and whoever sits in it drives. It owns
 *  - the starting line-up: each player begins in the taxi created for it (roster order),
 *  - the `enter`, `exit`, `engine` and `lights` actions; engine and lights belong to seat 0 alone,
 *  - services.eject (out beside the vehicle, with the `door` sound) and services.unseat (seat cleared, nothing else),
 *    which core calls on death, growth and removal,
 *  - `dbg seat` (a = vehicle id, b = seat): sit there from anywhere and at any size, the way a scene seats its cast.
 * Stepping a driven v1 taxi is core's (Match.exec).
 *
 * The v2 half (Build 3, only while CONFIG.features.chassis is on; the v1 code above runs unchanged while it is off):
 *  - every seat of the kind's layout (ChassisTuning.seats; CONFIG.heli.seats): Vehicle.seats (occupant id per seat,
 *    -1 = empty, seats[0] mirrors driver) and Player.seat (absent = 0). Only seat 0 drives: engine, lights and the
 *    vehicle step belong to it; any other seat's commands move nothing (`move` returns true for them);
 *  - `act seat` (v = vehicle id, w = seat index or -1; also changes seat inside the same vehicle) and `enter` (the same with any vehicle in reach). w = -1 takes the nearest free driver's seat in reach if
 *    there is one, else the nearest free seat. Refused with a PRIVATE `deny`:
 *    'tooBig' (taller than the kind's maxOccupantHeight), 'closed' (a wreck), 'full' (that seat or every seat taken),
 *    'far' (the seat is out of reach, interact.reach.seat x max(1, sizeScale)), 'noLos' (a wall between), 'busy'
 *    (moving faster than vehicles.boardMaxSpeed), 'nothing' (`enter` with no vehicle in reach). Sound `door` on
 *    boarding, `seat` on a change inside;
 *  - `exit` from any seat: out on that seat's side first, then the other side, behind, in front (the first spot with
 *    no wall between it and the vehicle and not inside a building), else refused with 'blocked'. Out of a vehicle
 *    moving faster than vehicles.exitKnockSpeed the character is knocked down with the vehicle's velocity
 *    (services.knock, KNOCK_CAUSES crash); so is everyone services.eject throws out (`knock` true: a crash, a wreck,
 *    a thrown motorcycle rider, growth);
 *  - the riders' places: every rider of a ground kind is put at its seat (chassis.ts seatPosition, from the body
 *    services.vehicleBody reports) after its own commands (playerPost) and after the vehicles' tick (tick): Player.x,
 *    .z and .y. Riders of a v1 taxi stand at its centre; a helicopter's riders are the heli system's;
 *  - the wire: PSnap.se (seat when not 0), VSnap.se (every seat, when a seat above 0 is in use).
 */
import {
  CONFIG, DENY, KNOCK_CAUSES, VEHICLE_KINDS, playerRadius, reachFor, chassisDef, seatPosition, quatAxes, newBody,
  type GroundKind,
} from '@dr/shared';
import type { Player, Vehicle } from '../match';
import type { MatchHost, MatchSystem, VehicleBody } from '../system';
import { reachY } from './vehicles';

/**
 * True when a wall stands between two points on the ground: the straight path a player takes between a taxi and the
 * spot beside it. Doors are open; parked cars, trees and furniture do not count (collision already keeps the player
 * out of those).
 */
function wallBetween(m: MatchHost, ax: number, az: number, bx: number, bz: number): boolean {
  const dx = bx - ax, dz = bz - az; const d = Math.hypot(dx, dz); if (d < 1e-4) return false;
  const hit = m.world.raycast(ax, PATH_Y, az, dx / d, 0, dz / d, d, m.destroyedSet);
  return hit.kind === 'building' && hit.t < d - 0.02;
}
/** Height of that path above the ground, m: under every door lintel, above nothing a wall lets through. */
const PATH_Y = 0.3;
/** Where a player gets out, in order: the driver's side (v1), the other side, behind, in front. Unit offsets in the taxi's right / forward frame. */
const EXITS: ReadonlyArray<readonly [right: number, fwd: number]> = [[-1, 0], [1, 0], [0, -1], [0, 1]];

/**
 * Steps out on the first side that is open: pushed clear of whatever is there, with no wall between the taxi and that
 * spot and not inside a building. With every side shut, `exit` is refused (false) and the player stays in; a forced
 * eject (growth, teleport) still leaves on the driver's side as v1 did.
 */
function exitVehicle(m: MatchHost, p: Player, forced: boolean): boolean {
  const veh = m.vehicles[p.vehicle]; if (!veh) return false;
  const rx = Math.cos(veh.yaw), rz = -Math.sin(veh.yaw); const fx = rz, fz = -rx; const r = playerRadius(p.h); // right and forward (sim.ts fwdX / fwdZ)
  const C = CONFIG.vehicle; let pos: { x: number; z: number } | null = null;
  for (const [u, f] of EXITS) {
    const off = u !== 0 ? 1.25 + r : C.length / 2 + 0.2 + r;
    const c = { x: veh.x + (rx * u + fx * f) * off, z: veh.z + (rz * u + fz * f) * off };
    m.world.collideCircle(c, r, p.h, { destroyed: m.destroyedSet });
    if (!wallBetween(m, veh.x, veh.z, c.x, c.z) && !m.world.buildingAt(c.x, c.z, m.destroyedSet)) { pos = c; break; }
  }
  if (!pos) {
    if (!forced) return false;
    pos = { x: veh.x - rx * (1.25 + r), z: veh.z - rz * (1.25 + r) }; // driver's side
    m.world.collideCircle(pos, r, p.h, { destroyed: m.destroyedSet });
  }
  veh.driver = -1; p.vehicle = -1;
  p.x = pos.x; p.z = pos.z; p.yaw = veh.yaw;
  m.emit({ k: 'snd', s: 'door', i: p.id });
  return true;
}

/** Takes the nearest free v1 taxi in reach, if the player fits and no wall stands between them. */
function enterVehicle(m: MatchHost, p: Player) {
  if (p.vehicle >= 0 || p.h > CONFIG.vehicle.maxDriverHeight) return;
  let best: Vehicle | null = null, bd = CONFIG.vehicle.enterReach + playerRadius(p.h);
  for (const veh of m.vehicles) {
    if (veh.gone || veh.kind !== undefined || veh.driver >= 0) continue;
    const d = Math.hypot(veh.x - p.x, veh.z - p.z); if (d < bd && !wallBetween(m, p.x, p.z, veh.x, veh.z)) { bd = d; best = veh; }
  }
  if (best) { best.driver = p.id; p.vehicle = best.id; p.cover = null; p.rampage = false; p.x = best.x; p.z = best.z; m.emit({ k: 'snd', s: 'door', i: p.id }); }
}

/** The vehicle `p` drives (seat 0), or undefined. */
const driven = (m: MatchHost, p: Player): Vehicle | undefined => { const veh = m.vehicles[p.vehicle]; return veh && veh.driver === p.id ? veh : undefined; };

// ---------------------------------------------------------------------------------------------- v2 (Build 3)
const v2 = () => CONFIG.features.chassis;
const BODY: VehicleBody = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 }; // scratch (single thread)
const AX = new Float64Array(9);
const COM = newBody();
const SEAT = { x: 0, y: 0, z: 0 };
const KNOCK_CRASH = KNOCK_CAUSES.indexOf('crash');
const deny = (m: MatchHost, p: Player, a: string, why: (typeof DENY)[number]) => m.emitTo(p.id, { k: 'deny', a, r: DENY.indexOf(why) });

/** Seat layout of a vehicle ([role, x, y, z] per seat, box-centre frame) and the tallest character that fits. */
function layout(v: Vehicle): { seats: number[][]; tall: number } {
  const name = VEHICLE_KINDS[v.kind ?? 0];
  if (name === 'heli') return { seats: CONFIG.heli.seats, tall: CONFIG.heli.maxOccupantHeight };
  if (v.kind === undefined) return { seats: CONFIG.vehicles.taxi.seats, tall: CONFIG.vehicle.maxDriverHeight };
  const t = CONFIG.vehicles[name]; return { seats: t.seats, tall: t.maxOccupantHeight };
}
/** Vehicle.seats, made on first use (seat 0 = the driver). */
function seatArr(v: Vehicle): number[] {
  if (!v.seats) { const a = layout(v).seats.map(() => -1); a[0] = v.driver; v.seats = a; }
  return v.seats;
}
/**
 * World position of seat `i` into SEAT; false when the vehicle has no body. Ground kinds: chassis.ts seatPosition on
 * the body (centre of mass = the reported box centre less reachY(d).cy along its up axis). A v1 taxi: its centre on the ground. Other kinds:
 * the layout's box-centre offset turned by the body's orientation.
 */
function seatWorld(m: MatchHost, v: Vehicle, i: number): boolean {
  if (v.kind === undefined) { SEAT.x = v.x; SEAT.y = 0; SEAT.z = v.z; return !v.gone; }
  if (!m.services.vehicleBody(v, BODY)) return false;
  quatAxes(BODY.qx, BODY.qy, BODY.qz, BODY.qw, AX);
  const name = VEHICLE_KINDS[v.kind];
  if (name === 'heli') {
    const q = CONFIG.heli.seats[i];
    SEAT.x = BODY.x + AX[0] * q[1] + AX[3] * q[2] + AX[6] * q[3]; SEAT.y = BODY.y + AX[1] * q[1] + AX[4] * q[2] + AX[7] * q[3]; SEAT.z = BODY.z + AX[2] * q[1] + AX[5] * q[2] + AX[8] * q[3];
    return true;
  }
  const d = chassisDef(name as GroundKind), cy = reachY(d).cy;   // the reported box reaches down to the road (vehicles.ts reachY)
  COM.px = BODY.x - AX[3] * cy; COM.py = BODY.y - AX[4] * cy; COM.pz = BODY.z - AX[5] * cy; COM.qx = BODY.qx; COM.qy = BODY.qy; COM.qz = BODY.qz; COM.qw = BODY.qw;
  seatPosition(COM, d, i, SEAT); return true;
}
/** Puts every rider of a ground kind (or a v1 taxi) at its seat. A helicopter's riders are the heli system's. */
function place(m: MatchHost, v: Vehicle) {
  if (v.gone || VEHICLE_KINDS[v.kind ?? 0] === 'heli') return;
  seatArr(v).forEach((id, i) => {
    const p = id >= 0 ? m.players.get(id) : undefined; if (!p || !seatWorld(m, v, i)) return;
    p.x = SEAT.x; p.z = SEAT.z; if (v.kind !== undefined) p.y = SEAT.y;
  });
}
/** Clears a player's seat; position left alone, feet back on the ground (y absent). */
function clearSeat(m: MatchHost, p: Player) {
  const v = m.vehicles[p.vehicle];
  if (v) { if (v.seats) { const i = v.seats.indexOf(p.id); if (i >= 0) v.seats[i] = -1; } if (v.driver === p.id) v.driver = -1; }
  p.vehicle = -1; if (p.seat !== undefined) p.seat = undefined; if (p.y !== undefined) p.y = undefined;
}
/** Sits `p` in seat `i` of `v` (the caller has checked it is free). Leaves any seat it had first. */
function sit(m: MatchHost, p: Player, v: Vehicle, i: number) {
  if (p.vehicle >= 0) clearSeat(m, p);
  const a = seatArr(v); a[i] = p.id; if (i === 0) v.driver = p.id;
  p.vehicle = v.id; p.seat = i > 0 ? i : undefined; p.cover = null; p.rampage = false; p.moving = 0;
  place(m, v);
}
/** Planar speed of a vehicle's body, m/s, and its velocity in BODY. */
function bodySpeed(m: MatchHost, v: Vehicle): number {
  if (!m.services.vehicleBody(v, BODY)) { BODY.vx = 0; BODY.vz = 0; return 0; }
  return Math.sqrt(BODY.vx * BODY.vx + BODY.vz * BODY.vz);
}
/** Knocked down with velocity (vx, vz): longer the faster (strike.fullSpeedMps gives move.down.maxTicks). */
function throwDown(m: MatchHost, p: Player, vx: number, vz: number) {
  const D = CONFIG.move.down, k = Math.min(1, Math.sqrt(vx * vx + vz * vz) / CONFIG.strike.fullSpeedMps);
  m.services.knock(p, vx, vz, Math.round(D.minTicks + (D.maxTicks - D.minTicks) * k), KNOCK_CRASH, -1);
}

/** v2 exit: out on the seat's side, the other side, behind, in front. False (still seated) when every side is shut and it is not forced. */
function exitV2(m: MatchHost, p: Player, forced: boolean): boolean {
  const v = m.vehicles[p.vehicle];
  if (!v || v.gone || (v.kind === undefined ? false : !m.services.vehicleBody(v, BODY))) { clearSeat(m, p); return true; }
  let cx: number, cz: number, rx: number, rz: number, hx: number, hz: number;
  if (v.kind === undefined) { cx = v.x; cz = v.z; rx = Math.cos(v.yaw); rz = -Math.sin(v.yaw); hx = CONFIG.vehicle.width / 2; hz = CONFIG.vehicle.length / 2; }
  else {
    quatAxes(BODY.qx, BODY.qy, BODY.qz, BODY.qw, AX); cx = BODY.x; cz = BODY.z; hx = BODY.hx; hz = BODY.hz;
    const l = Math.sqrt(AX[0] * AX[0] + AX[2] * AX[2]); rx = l > 1e-6 ? AX[0] / l : 1; rz = l > 1e-6 ? AX[2] / l : 0;   // the right axis laid flat
  }
  const fx = rz, fz = -rx, r = playerRadius(p.h), seat = p.seat ?? 0, sx = layout(v).seats[seat]?.[1] ?? -1;
  const first = sx > 0 ? 1 : -1;
  const order: ReadonlyArray<readonly [number, number]> = [[first, 0], [-first, 0], [0, -1], [0, 1]];
  let pos: { x: number; z: number } | null = null;
  for (const [u, f] of order) {
    const off = u !== 0 ? hx + 0.3 + r : hz + 0.2 + r;
    const c = { x: cx + (rx * u + fx * f) * off, z: cz + (rz * u + fz * f) * off };
    m.world.collideCircle(c, r, p.h, { destroyed: m.destroyedSet });
    if (!wallBetween(m, cx, cz, c.x, c.z) && !m.world.buildingAt(c.x, c.z, m.destroyedSet)) { pos = c; break; }
  }
  if (!pos) {
    if (!forced) return false;
    pos = { x: cx + rx * first * (hx + 0.3 + r), z: cz + rz * first * (hx + 0.3 + r) };
    m.world.collideCircle(pos, r, p.h, { destroyed: m.destroyedSet });
  }
  const yaw = v.yaw; clearSeat(m, p);
  p.x = pos.x; p.z = pos.z; p.yaw = yaw;
  m.emit({ k: 'snd', s: 'door', i: p.id });
  return true;
}

/** `seat` / `enter` under v2: w = seat index, -1 = a free driver's seat in reach if there is one (the nearest), else the nearest free seat; v < 0 = any vehicle in reach (`enter`). */
function board(m: MatchHost, p: Player, vid: number, w: number, a: string) {
  const inside = p.vehicle >= 0 && p.vehicle === vid;
  if (p.vehicle >= 0 && !inside) { deny(m, p, a, 'busy'); return; }   // out of this one first
  let best: Vehicle | null = null, bs = -1, bd = Infinity, why: (typeof DENY)[number] = 'nothing';
  const reach = reachFor('seat', p.h);
  for (const v of m.vehicles) {
    if (v.gone || (vid >= 0 && v.id !== vid)) continue;
    const L = layout(v), arr = seatArr(v);
    if (p.h > L.tall) { why = 'tooBig'; continue; }
    if (v.wreck) { why = 'closed'; continue; }
    for (let i = 0; i < L.seats.length; i++) {
      if (w >= 0 && i !== w) continue;
      if (arr[i] >= 0) { if (why !== 'tooBig' && why !== 'closed') why = 'full'; continue; }
      if (!seatWorld(m, v, i)) continue;
      const d = Math.sqrt((SEAT.x - p.x) * (SEAT.x - p.x) + (SEAT.z - p.z) * (SEAT.z - p.z));
      if (!inside) {
        if (d > reach) { if (why === 'nothing' || why === 'full') why = 'far'; continue; }
        if (wallBetween(m, p.x, p.z, SEAT.x, SEAT.z)) { why = 'noLos'; continue; }
        if (bodySpeed(m, v) > CONFIG.vehicles.boardMaxSpeed) { why = 'busy'; continue; }
      }
      const better = !best ? true : (i === 0) !== (bs === 0) ? i === 0 : d < bd;   // a driver's seat beats any other, then the nearer
      if (better) { bd = d; best = v; bs = i; }
    }
  }
  if (!best) { deny(m, p, a, vid >= 0 || why !== 'nothing' ? why : 'nothing'); return; }
  sit(m, p, best, bs);
  m.emit({ k: 'snd', s: inside ? 'seat' : 'door', i: p.id });
}

export function seats(): MatchSystem {
  return {
    id: 'seats',
    init(m) {
      let i = 0;
      for (const p of m.players.values()) { const veh = m.vehicles[i++]; veh.driver = p.id; p.vehicle = veh.id; } // core made taxi i at the feet of the i-th player
      if (v2()) for (const v of m.vehicles) seatArr(v);
      // the `eject` event stays with the caller (growth), as in v1
      m.services.eject = (p, knock) => {
        if (!v2()) { exitVehicle(m, p, true); return; }
        const v = m.vehicles[p.vehicle]; let vx = 0, vz = 0; if (v && !v.gone && v.kind !== undefined) { bodySpeed(m, v); vx = BODY.vx; vz = BODY.vz; }
        if (p.vehicle < 0) return;
        exitV2(m, p, true);
        if (knock) throwDown(m, p, vx, vz);
      };
      m.services.unseat = (p) => {
        if (v2()) { clearSeat(m, p); return; }
        const veh = m.vehicles[p.vehicle]; if (veh && veh.driver === p.id) veh.driver = -1; p.vehicle = -1;
      };
    },
    // no reach, no size limit and no sound; but a seat is for one, and today the only seat is seat 0 of a v1 taxi
    onDebug(m, p, cmd, a, b) {
      if (cmd !== 'seat') return false;
      const veh = m.vehicles[a];
      if (v2()) { if (veh && !veh.gone && !veh.wreck && Number.isInteger(b) && b >= 0 && b < layout(veh).seats.length && seatArr(veh)[b] < 0) sit(m, p, veh, b); return true; }
      if (veh && !veh.gone && veh.kind === undefined && b === 0 && veh.driver < 0) { m.services.unseat(p); veh.driver = p.id; p.vehicle = veh.id; p.cover = null; p.rampage = false; p.x = veh.x; p.z = veh.z; }
      return true;
    },
    onAction(m, p, a, v, w) {
      if (v2()) {
        if (a === 'seat') { board(m, p, Number.isInteger(v) && v >= 0 ? v : -2, Number.isInteger(w) && w >= 0 ? w : -1, a); return true; }
        if (a === 'enter') { if (p.vehicle < 0) board(m, p, -1, -1, a); return true; }
        if (a === 'exit') {
          if (p.vehicle < 0) return true;
          const veh = m.vehicles[p.vehicle]; const fast = veh && !veh.gone && veh.kind !== undefined && bodySpeed(m, veh) > CONFIG.vehicles.exitKnockSpeed; const vx = BODY.vx, vz = BODY.vz;
          if (!exitV2(m, p, false)) deny(m, p, a, 'blocked');
          else if (fast) throwDown(m, p, vx, vz);
          return true;
        }
      }
      if (a === 'enter') enterVehicle(m, p);
      else if (a === 'exit') exitVehicle(m, p, false);
      else if (a === 'engine') { const veh = driven(m, p); if (veh) { veh.engine = !veh.engine; m.emit({ k: 'snd', s: 'engine', i: p.id }); } }
      else if (a === 'lights') { const veh = driven(m, p); if (veh) { veh.lights = !veh.lights; m.emit({ k: 'snd', s: 'lights', i: p.id }); } }
      else return false;
      return true;
    },
    move(m, p, inp) {
      if (!v2() || p.vehicle < 0 || !(p.seat ?? 0)) return false;
      p.yaw = inp.yaw; p.moving = 0; return true; // a passenger looks around; nothing moves
    },
    playerPost(m, p) { if (v2() && p.vehicle >= 0) { const v = m.vehicles[p.vehicle]; if (v) place(m, v); } },
    tick(m) { if (v2()) for (const v of m.vehicles) if (v.seats || v.driver >= 0) place(m, v); },
    writePlayer(_m, p, s) { if (v2() && p.vehicle >= 0 && p.seat) s.se = p.seat; },
    writeVehicle(_m, v, s) { if (v2() && v.seats && v.seats.some((id, i) => i > 0 && id >= 0)) s.se = v.seats.slice(); },
  };
}
