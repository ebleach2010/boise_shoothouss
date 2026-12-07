/**
 * seats: who sits in which vehicle. The ONLY writer of Player.vehicle / .seat / .y and Vehicle.driver / .seats.
 * This is the v1 half (moved at S3): every vehicle has one seat, seat 0, and whoever sits in it drives. It owns
 *  - the starting line-up: each player begins in the taxi created for it (roster order),
 *  - the `enter`, `exit`, `engine` and `lights` actions; engine and lights belong to seat 0 alone,
 *  - services.eject (out beside the vehicle, with the `door` sound) and services.unseat (seat cleared, nothing else),
 *    which core calls on death, growth and removal,
 *  - `dbg seat` (a = vehicle id, b = seat): sit there from anywhere and at any size, the way a scene seats its cast.
 * Build 3 adds the seats above 0 (`seat` action, Player.seat, Vehicle.seats, `move` for passengers) in this file.
 * Stepping a driven v1 taxi is core's (Match.exec).
 */
import { CONFIG, playerRadius } from '@dr/shared';
import type { Player, Vehicle } from '../match';
import type { MatchHost, MatchSystem } from '../system';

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

export function seats(): MatchSystem {
  return {
    id: 'seats',
    init(m) {
      let i = 0;
      for (const p of m.players.values()) { const veh = m.vehicles[i++]; veh.driver = p.id; p.vehicle = veh.id; } // core made taxi i at the feet of the i-th player
      // the `eject` event stays with the caller (growth), as in v1
      m.services.eject = (p) => { exitVehicle(m, p, true); };
      m.services.unseat = (p) => { const veh = m.vehicles[p.vehicle]; if (veh && veh.driver === p.id) veh.driver = -1; p.vehicle = -1; };
    },
    // no reach, no size limit and no sound; but a seat is for one, and today the only seat is seat 0 of a v1 taxi
    onDebug(m, p, cmd, a, b) {
      if (cmd !== 'seat') return false;
      const veh = m.vehicles[a];
      if (veh && !veh.gone && veh.kind === undefined && b === 0 && veh.driver < 0) { m.services.unseat(p); veh.driver = p.id; p.vehicle = veh.id; p.cover = null; p.rampage = false; p.x = veh.x; p.z = veh.z; }
      return true;
    },
    onAction(m, p, a) {
      if (a === 'enter') enterVehicle(m, p);
      else if (a === 'exit') exitVehicle(m, p, false);
      else if (a === 'engine') { const veh = driven(m, p); if (veh) { veh.engine = !veh.engine; m.emit({ k: 'snd', s: 'engine', i: p.id }); } }
      else if (a === 'lights') { const veh = driven(m, p); if (veh) { veh.lights = !veh.lights; m.emit({ k: 'snd', s: 'lights', i: p.id }); } }
      else return false;
      return true;
    },
  };
}
