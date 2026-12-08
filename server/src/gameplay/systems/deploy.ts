/**
 * deploy (Build 3; the helicopter kit joins with Build 4): a vehicle out of a kit from the bag. Inert while
 * CONFIG.features.chassis is off. `act item` with v = the INV_KINDS index of a kit (kitCar, kitMoto; kitHeli only
 * while CONFIG.features.heli is on) is this system's; every other `item` is left to the system of that item.
 * The server decides everything from its own state; the client only says which kit:
 *  1. the kit is in the bag (services.bagCount), else `deny` 'nothing'; on foot, else 'busy';
 *  2. the spot: shared/src/interact.ts deployPose, the function the client's prompt calls too, on the server's own
 *     world: every live vehicle (services.vehicleBody, asleep or not) in `others` and EVERY living character but the
 *     deployer in `actors`, so a kit never lands on a player or on a vehicle ('occupied'); 'tooBig', 'cap', 'indoors',
 *     'blocked' as deployPose says;
 *  3. a channel of deploy.seconds (CHANNEL_KINDS deploy): rooted, broken by sprint, fire, roll, knock, seat, weapon
 *     and any hit; a channel that cannot start is 'busy'. Nothing is spent yet;
 *  4. when it completes: the bag and the spot are checked AGAIN (someone may have walked or parked there in the
 *     meantime; the deployer may have turned), services.spawnVehicle builds it (`veh+`), and only then is the kit taken
 *     from the bag (give before take). A failure here is a `deny` and the kit stays.
 * Every refusal is a PRIVATE `deny` with a = 'item' and r = the DENY index.
 */
import {
  CHANNEL_KINDS, CONFIG, DENY, INV_KINDS, VEHICLE_KINDS, actorCyl, deployPose, secToTicks,
  type ActorCyl, type ObstacleBox, type PhysEnv,
} from '@dr/shared';
import type { Player } from '../match';
import type { MatchHost, MatchSystem, VehicleBody } from '../system';

/** INV_KINDS index of a kit -> the VEHICLE_KINDS index it deploys. */
const KITS: ReadonlyMap<number, number> = new Map([
  [INV_KINDS.indexOf('kitCar'), VEHICLE_KINDS.indexOf('car')],
  [INV_KINDS.indexOf('kitMoto'), VEHICLE_KINDS.indexOf('moto')],
  [INV_KINDS.indexOf('kitHeli'), VEHICLE_KINDS.indexOf('heli')],
]);
const HELI = VEHICLE_KINDS.indexOf('heli');
const CH_DEPLOY = CHANNEL_KINDS.indexOf('deploy');
const INTERRUPT = ['sprint', 'fire', 'roll', 'knock', 'seat', 'weapon', 'hit'] as const;
const deny = (m: MatchHost, p: Player, why: number) => m.emitTo(p.id, { k: 'deny', a: 'item', r: why });

export function deploy(): MatchSystem {
  const others: ObstacleBox[] = [], actors: ActorCyl[] = [];
  const POSE = { x: 0, y: 0, z: 0, yaw: 0 };
  /** deployPose on the server's state now: every live vehicle and every living character but `p`. */
  const check = (m: MatchHost, p: Player, kind: number): number => {
    others.length = 0; actors.length = 0; let live = 0;
    for (const v of m.vehicles) {
      if (v.gone) continue; live++;
      const b: VehicleBody = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 };
      if (m.services.vehicleBody(v, b)) others.push(b);
    }
    for (const q of m.players.values()) if (q !== p && q.alive && !q.gone) actors.push(actorCyl(q.id, q.x, q.y ?? 0, q.z, q.h));
    actors.sort((a, b) => a.id - b.id);
    const env: PhysEnv = { world: m.world, destroyed: m.destroyedSet, others, actors };
    return deployPose(kind, p.x, p.z, p.h, p.yaw, live, env, POSE);
  };
  return {
    id: 'deploy',
    onAction(m, p, a, v) {
      if (a !== 'item' || !CONFIG.features.chassis) return false;
      const kind = KITS.get(v); if (kind === undefined || (kind === HELI && !CONFIG.features.heli)) return false;
      if (m.services.bagCount(p, v) < 1) { deny(m, p, DENY.indexOf('nothing')); return true; }
      if (p.vehicle >= 0) { deny(m, p, DENY.indexOf('busy')); return true; }
      const r = check(m, p, kind); if (r >= 0) { deny(m, p, r); return true; }
      const ok = m.services.startChannel(p, CH_DEPLOY, secToTicks(CONFIG.deploy.seconds), {
        rooted: true, interrupt: INTERRUPT,
        done: (q) => {
          if (m.services.bagCount(q, v) < 1) { deny(m, q, DENY.indexOf('nothing')); return false; }
          if (q.vehicle >= 0) { deny(m, q, DENY.indexOf('busy')); return false; }
          const why = check(m, q, kind); if (why >= 0) { deny(m, q, why); return false; }
          const id = m.services.spawnVehicle(kind, POSE.x, POSE.y, POSE.z, POSE.yaw);
          if (id < 0) { deny(m, q, DENY.indexOf('cap')); return false; }
          m.services.bagTake(q, v, 1);   // give before take: the vehicle exists, and the count was checked above
          return true;
        },
      });
      if (!ok) deny(m, p, DENY.indexOf('busy'));
      return true;
    },
  };
}
