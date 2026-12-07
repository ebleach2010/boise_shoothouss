/**
 * vehicles (Build 3): the rigid-body taxi, car and motorcycle (shared/src/physics/chassis.ts, contact.ts) on the
 * server. Inert while CONFIG.features.chassis is off (nothing installed, nothing converted: the v1 taxi of core runs).
 * With the switch on it owns
 *  - the bodies: one ChassisState per vehicle of a ground kind (VEHICLE_KINDS taxi, car, moto), kept here and mirrored
 *    into Vehicle.x / z / yaw / speed after every step (what v1 code, `dbg`, scenes and the wire read). The starter
 *    taxis core made are turned into chassis taxis in `init`. A pose somebody else writes into the Vehicle (a scene's
 *    set-up, `dbg`) is taken over at the next look: the body is rebuilt there, at the Vehicle.speed written with it;
 *  - WHO STEPS WHEN (chassis.ts): seat 0's commands step its vehicle, one stepChassis per command (`move`, true);
 *    awake vehicles that nobody stepped this tick get one step with hands off in `tick`; asleep ones are skipped;
 *  - the step's surroundings (PhysEnv), rebuilt from current poses before EACH step: `others` = vehicles that do not
 *    move this tick (asleep and driverless, and every vehicle of another system as its owner reports it),
 *    `actors` = characters on foot heavy enough to be solid for this body (contact.ts solidFor), ascending id;
 *  - waking (preTick): a resting vehicle within the reach of a moving one is woken before anything steps, so the pair
 *    pass meets it with its own mass instead of as a wall (vehicles.wakeReach); a flattened building wakes them all;
 *  - the pair pass (`tick`, after the driverless steps): resolveBodyPair for every pair of awake vehicles, ascending
 *    (id, id). Both masses count: a taxi shoves a motorcycle aside and barely slows. A motorcycle whose pair hit
 *    closes faster than its throwHitSpeed throws its rider (chassis.ts motoThrownByHit), as does leaning past lean.fall;
 *  - crashes, once per tick per vehicle: `vhit` for its fastest impact from crash.vhitMinSpeed (closing speed; one
 *    event per pair, sent by the lower id), and for its worst impact above crash.minSpeed hit points off a
 *    destructible vehicle (crash.hpPerMps) and a share of max health off every occupant (crash.occupantFracPerMps,
 *    damageExact, CAUSE.crash; the other vehicle's driver is credited). Against a wall the worst impact is the closing
 *    speed; against another vehicle only the other's share of the two masses of it (mass matters: a taxi that hits a
 *    motorcycle hardly feels it, the motorcycle's rider does);
 *  - hit points: services.damageVehicle for its kinds. A weapon hit takes hp x the shooter's attack scale off a
 *    destructible vehicle (the starter taxi has none) and passes the armour share on to the occupant nearest the
 *    point as a weapon hit. At 0 the vehicle is a wreck (VF.wreck: engine dead, everyone thrown out, cannot be
 *    boarded; still a body with its mass, pushed and pushing like any other) for crash.wreckSeconds, then it is
 *    removed with `veh-` c 1;
 *  - services.spawnVehicle for its kinds (refused at vehicles.maxLive), with `veh+`; services.vehicleBody, whose box
 *    reaches down to the road under the wheels (reachY), so knockdown's strike meets a 0.1524 m character;
 *  - running people over while move2 is off: core's v1 ram skips vehicles with a kind, so a driven chassis rams with
 *    the same v1 rule here (ram); with move2 on, knockdown's strike is the one path;
 *  - the wire: VSnap.k y q sa hp and VF.hand / grounded / wreck / asleep (writeVehicle), MeSnap.vs for the driver
 *    (packChassis, unrounded: what the driver's prediction replays from).
 * Who sits where is the seats system's (it reads Vehicle.wreck); deploying from a kit is the deploy system's.
 */
import {
  CAUSE, CONFIG, VEHICLE_KINDS, VF, secToTicks, chassisDef, makeChassis, stepChassis, driveInput, packChassis, chassisAsleep, chassisBox,
  newStepOut, resolveBodyPair, motoThrownByHit, wheelTelemetry, solidFor, actorCyl, bodyAxes, datan2, WHEEL_STRIDE, fwdX, fwdZ, playerRadius,
  type ActorCyl, type ChassisDef, type ChassisState, type DriveInput, type GroundKind, type ObstacleBox, type PhysEnv, type StepOut, type VSnap,
} from '@dr/shared';
import type { Player, Vehicle } from '../match';
import type { MatchHost, MatchSystem, VehicleBody } from '../system';

declare module '../match' {
  interface Vehicle {
    wreck?: boolean;                    // destroyed: a burning hulk that still collides and cannot be boarded. Written by vehicles only
  }
}

/** One vehicle of a ground kind. */
interface Rec {
  v: Vehicle; d: ChassisDef; s: ChassisState; out: StepOut;
  hp: number;                           // hit points left (ChassisTuning.hp; 0 = indestructible and never lowered)
  hand: boolean;                        // handbrake of the last step (VF.hand)
  stepped: number;                      // m.tickN of the last step
  lx: number; lz: number; lyaw: number; // the pose last written into the Vehicle: anything else there was put by somebody else
  hit: number; hx: number; hy: number; hz: number; quiet: boolean; // fastest impact this tick (closing speed), where, and whether its `vhit` is the other vehicle's of the pair to send
  sev: number; by: number;              // worst impact this tick for the occupants (closing speed x the other body's share of the two masses; a wall's share is 1) and the driver of the other vehicle (-1 = none)
  thrown: boolean;                      // the rider is to be thrown off at the end of the tick
  wreckAt: number;                      // tick at which a wreck is removed
}

const GROUND = new Set<number>([0, 1, 2]);   // VEHICLE_KINDS indices of the kinds this system simulates
const ZERO: DriveInput = { throttle: 0, steer: 0, hand: false };
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
// scratch (single thread; each is filled right before it is read)
const DI: DriveInput = { throttle: 0, steer: 0, hand: false };
const AX = new Float64Array(9);
const TELE = new Float32Array(4 * WHEEL_STRIDE);
const BODY: VehicleBody = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 };
const SEAT = { x: 0, y: 0, z: 0 };

/**
 * Body-frame centre (above the centre of mass) and half height of the box services.vehicleBody reports for a chassis:
 * the body box carried down to the road under its wheels (bottom at the road at rest on level ground). The body box
 * itself rides ChassisDef.ride + cy - hy above the road (0.25 m for the taxi), and everything that asks for "the
 * vehicle" (knockdown's strike, rays, deploy, seats) must meet what is under it too: a 0.1524 m character is run over,
 * not driven over. Collisions between bodies keep the body box (chassisBox).
 */
export function reachY(d: ChassisDef): { cy: number; hy: number } {
  const gap = Math.max(0, d.ride + d.cy - d.hy);
  return { cy: d.cy - gap / 2, hy: d.hy + gap / 2 };
}
const REACH = new Map<ChassisDef, { cy: number; hy: number }>();
/** The reach box (reachY) of body `s` into `o`: as chassisBox, with the box carried down to the road. */
function reachBox(id: number, s: ChassisState, d: ChassisDef, o: VehicleBody) {
  let y = REACH.get(d); if (!y) REACH.set(d, (y = reachY(d)));
  bodyAxes(s, AX);
  o.id = id; o.x = s.px + AX[3] * y.cy; o.y = s.py + AX[4] * y.cy; o.z = s.pz + AX[5] * y.cy; o.qx = s.qx; o.qy = s.qy; o.qz = s.qz; o.qw = s.qw; o.hx = d.hx; o.hy = y.hy; o.hz = d.hz;
}

/** Heading of a body: its forward axis laid flat (chassis.ts uses the same). */
function yawOf(s: ChassisState): number { bodyAxes(s, AX); return datan2(AX[6], AX[8]); }
/** Speed along the body's forward axis, m/s (+ = forward). */
function fwdSpeed(s: ChassisState): number { bodyAxes(s, AX); return -(s.vx * AX[6] + s.vy * AX[7] + s.vz * AX[8]); }
/** Attack scale of a shooter, as combat.ts applies it to a character: a giant's bullet does more to a car too. */
const attackScale = (p: Player | null) => (p ? Math.pow(p.baseH / CONFIG.growth.startHeight, CONFIG.growth.attackerDamageExponent) : 1);

export interface Vehicles extends MatchSystem {
  /** Tests and tools: the exact body of a vehicle of a ground kind, undefined for anything else. */
  body(id: number): ChassisState | undefined;
  /** Tests and tools: hit points left, undefined for a vehicle that is not of a ground kind. */
  hp(id: number): number | undefined;
}

export function vehicles(): Vehicles {
  const recs: (Rec | undefined)[] = [];
  const others: ObstacleBox[] = [], actors: ActorCyl[] = [], boxPool: ObstacleBox[] = [], cylPool: ActorCyl[] = [];
  let env: PhysEnv | null = null;
  const on = () => CONFIG.features.chassis;
  const live = (r: Rec | undefined): r is Rec => !!r && !r.v.gone;

  /** Mirrors the body into the Vehicle and remembers the pose written. */
  const writeBack = (r: Rec) => { const v = r.v; v.x = r.s.px; v.z = r.s.pz; v.yaw = yawOf(r.s); v.speed = fwdSpeed(r.s); r.lx = v.x; r.lz = v.z; r.lyaw = v.yaw; };
  /**
   * A pose written into the Vehicle by somebody else (scene set-up, debug, a test) wins: the body is rebuilt there on its
   * wheels, moving straight ahead at the Vehicle.speed written with it (0 = at rest), as a v1 taxi put there would.
   */
  const sync = (m: MatchHost, r: Rec) => {
    const v = r.v; if (v.x === r.lx && v.z === r.lz && v.yaw === r.lyaw) return;
    r.s = makeChassis(r.d, v.x, v.z, v.yaw, envOf(m)); r.s.engine = v.engine;
    if (v.speed !== 0 && Number.isFinite(v.speed)) { bodyAxes(r.s, AX); r.s.vx = -AX[6] * v.speed; r.s.vy = -AX[7] * v.speed; r.s.vz = -AX[8] * v.speed; }
    writeBack(r);
  };
  const envOf = (m: MatchHost): PhysEnv => (env ??= { world: m.world, destroyed: m.destroyedSet, others, actors });

  const make = (m: MatchHost, v: Vehicle): Rec => {
    const name = VEHICLE_KINDS[v.kind!] as GroundKind, d = chassisDef(name);
    const r: Rec = { v, d, s: makeChassis(d, v.x, v.z, v.yaw, envOf(m)), out: newStepOut(), hp: d.t.hp, hand: false, stepped: -1, lx: 0, lz: 0, lyaw: 0,
      hit: 0, hx: 0, hy: 0, hz: 0, quiet: false, sev: 0, by: -1, thrown: false, wreckAt: 0 };
    r.s.engine = v.engine; recs[v.id] = r; writeBack(r);
    return r;
  };

  /** The surroundings of one step of `self`, from current poses: what does not move this tick, and characters solid for it. */
  const fill = (m: MatchHost, self: Rec): PhysEnv => {
    const e = envOf(m); let n = 0;
    for (const v of m.vehicles) {
      if (v.gone || v.id === self.v.id) continue;
      const r = recs[v.id], box = boxPool[n] ??= { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0 };
      if (r) { if (!chassisAsleep(r.s) || v.driver >= 0) continue; chassisBox(v.id, r.s, r.d, box); }
      else { if (!m.services.vehicleBody(v, BODY)) continue; Object.assign(box, { id: BODY.id, x: BODY.x, y: BODY.y, z: BODY.z, qx: BODY.qx, qy: BODY.qy, qz: BODY.qz, qw: BODY.qw, hx: BODY.hx, hy: BODY.hy, hz: BODY.hz }); }
      others[n++] = box;
    }
    others.length = n; n = 0;
    for (const p of m.players.values()) {
      if (p.gone || !p.alive || p.vehicle >= 0 || !solidFor(p.h, self.d.mass)) continue;
      const c = cylPool[n] ??= { id: 0, x: 0, y: 0, z: 0, r: 0, h: 0 };
      actors[n++] = actorCyl(p.id, p.x, p.y ?? 0, p.z, p.h, c);
    }
    actors.length = n; if (n > 1) actors.sort((a, b) => a.id - b.id);
    return e;
  };

  /**
   * Records an impact: the fastest closing speed of the tick (its `vhit`) and the worst severity (crash damage). Severity
   * is the velocity change the impact can give this body: the closing speed against something immovable, and only the
   * other body's share of the two masses of it against another vehicle (a taxi that hits a motorcycle at 17 m/s feels
   * 2 m/s of it, the motorcycle 15).
   */
  const note = (r: Rec, speed: number, sev: number, x: number, y: number, z: number, by: number, quiet: boolean) => {
    if (speed > r.hit) { r.hit = speed; r.hx = x; r.hy = y; r.hz = z; r.quiet = quiet; }
    if (sev > r.sev) { r.sev = sev; r.by = by; }
  };
  /** One tick of one vehicle with the given controls. */
  const step = (m: MatchHost, r: Rec, inp: DriveInput) => {
    sync(m, r);
    r.s.engine = r.v.engine && !r.v.wreck;
    stepChassis(r.s, r.d, inp, fill(m, r), r.out);
    const o = r.out;
    if (o.hitSpeed > 0) note(r, o.hitSpeed, o.hitSpeed, o.hx, o.hy, o.hz, o.hitKind === 'vehicle' && o.hitId >= 0 ? (m.vehicles[o.hitId]?.driver ?? -1) : -1, false);
    if (o.thrown) r.thrown = true;
    r.hand = inp.hand; r.stepped = m.tickN;
    writeBack(r);
  };

  /** hp 0: a wreck. Everyone aboard is thrown out; it burns for crash.wreckSeconds. */
  const destroy = (m: MatchHost, r: Rec) => {
    if (r.v.wreck) return;
    r.v.wreck = true; r.v.engine = false; r.s.engine = false; r.hp = 0; r.wreckAt = m.tickN + secToTicks(CONFIG.crash.wreckSeconds);
    for (const id of occupants(r.v)) { const p = m.players.get(id); if (p) m.services.eject(p, true); }
  };
  /** Ids of everyone aboard, seat order (a copy: ejecting changes the seats). */
  const occupants = (v: Vehicle): number[] => (v.seats ? v.seats.filter((id) => id >= 0) : v.driver >= 0 ? [v.driver] : []);

  const sys: Vehicles = {
    id: 'vehicles',
    body: (id) => recs[id]?.s,
    hp: (id) => recs[id]?.hp,
    init(m) {
      if (!on()) return;
      const prevBody = m.services.vehicleBody, prevDamage = m.services.damageVehicle, prevSpawn = m.services.spawnVehicle;
      m.services.vehicleBody = (v, out) => {
        const r = recs[v.id]; if (!r) return prevBody(v, out);
        if (v.gone) return false;
        sync(m, r); reachBox(v.id, r.s, r.d, out); out.vx = r.s.vx; out.vy = r.s.vy; out.vz = r.s.vz; out.mass = r.d.mass;
        return true;
      };
      m.services.damageVehicle = (id, hp, by, cause, x, y, z) => {
        const r = recs[id]; if (!r) return prevDamage(id, hp, by, cause, x, y, z);
        if (r.v.gone || r.v.wreck || !(hp > 0)) return 0;
        let lost = 0;
        if (r.d.t.hp > 0) { lost = Math.min(r.hp, hp * attackScale(by)); r.hp -= lost; }
        // the armour share goes to the occupant nearest the point, as a weapon hit
        let near: Player | undefined, nd = Infinity; const seats = r.v.seats ?? [r.v.driver];
        seats.forEach((pid, i) => {
          const p = pid >= 0 ? m.players.get(pid) : undefined; if (!p || !p.alive || i >= r.d.t.seats.length) return;
          seatPos(r, i); const dd = (SEAT.x - x) * (SEAT.x - x) + (SEAT.y - y) * (SEAT.y - y) + (SEAT.z - z) * (SEAT.z - z);
          if (dd < nd) { nd = dd; near = p; }
        });
        if (near && r.d.t.armor > 0) m.damage(near, by, hp * r.d.t.armor, cause, 1, undefined, by?.x, by?.z);
        if (r.d.t.hp > 0 && r.hp <= 0) destroy(m, r);
        return lost;
      };
      m.services.spawnVehicle = (kind, x, y, z, yaw) => {
        if (!GROUND.has(kind)) return prevSpawn(kind, x, y, z, yaw);
        if (!on() || ![x, z, yaw].every(Number.isFinite)) return -1;
        let n = 0; for (const v of m.vehicles) if (!v.gone) n++;
        if (n >= CONFIG.vehicles.maxLive) return -1;
        const v: Vehicle = { id: m.vehicles.length, x, z, yaw, speed: 0, engine: true, lights: false, driver: -1, kind };
        m.vehicles.push(v); const r = make(m, v);
        const s: VSnap = { i: v.id, x: r3(v.x), z: r3(v.z), yw: r3(v.yaw), sp: 0, f: VF.engine, dr: -1 }; write(m, r, s);
        m.emit({ k: 'veh+', v: s, tm: Math.round(m.time * 1000) });
        return v.id;
      };
      // the starter taxis become chassis taxis, engine running as at any match start
      for (const v of m.vehicles) if (!v.gone && v.kind === undefined) { v.kind = 0; make(m, v); }
    },
    preTick(m) {
      if (!on()) return;
      for (const r of recs) if (live(r)) sync(m, r);
      // wake a resting vehicle within the reach of a moving one: the pair pass then meets it with its own mass
      const W = CONFIG.vehicles.wakeReach;
      for (const a of recs) {
        if (!live(a) || chassisAsleep(a.s)) continue;
        const ra = Math.sqrt(a.d.hx * a.d.hx + a.d.hy * a.d.hy + a.d.hz * a.d.hz), sp = Math.sqrt(a.s.vx * a.s.vx + a.s.vy * a.s.vy + a.s.vz * a.s.vz);
        for (const b of recs) {
          if (!live(b) || b === a || !chassisAsleep(b.s)) continue;
          const rb = Math.sqrt(b.d.hx * b.d.hx + b.d.hy * b.d.hy + b.d.hz * b.d.hz), reach = ra + rb + sp * 4 / CONFIG.tickRate + W;
          const dx = b.s.px - a.s.px, dy = b.s.py - a.s.py, dz = b.s.pz - a.s.pz;
          if (dx * dx + dy * dy + dz * dz < reach * reach) b.s.still = 0;
        }
      }
    },
    move(m, p, inp) {
      if (!on()) return false;
      const v = p.vehicle >= 0 ? m.vehicles[p.vehicle] : undefined, r = v ? recs[v.id] : undefined;
      if (!v || !r || v.gone || v.driver !== p.id) return false;
      step(m, r, driveInput(inp, DI));
      p.yaw = inp.yaw; p.cover = null; p.rampage = false; p.moving = 0;
      return true;
    },
    tick(m) {
      if (!on()) return;
      // driverless (or not stepped) awake vehicles roll on, hands off
      for (const r of recs) if (live(r) && r.stepped !== m.tickN && !chassisAsleep(r.s)) step(m, r, ZERO);
      // the pair pass: every pair of awake vehicles, ascending (id, id); both masses count
      const P = CONFIG.physics;
      for (let i = 0; i < recs.length; i++) {
        const a = recs[i]; if (!live(a) || chassisAsleep(a.s)) continue;
        for (let j = i + 1; j < recs.length; j++) {
          const b = recs[j]; if (!live(b) || chassisAsleep(b.s)) continue;
          const hit = resolveBodyPair(a.s, a.d, a.d.hx, a.d.hy, a.d.hz, a.d.cy, b.s, b.d, b.d.hx, b.d.hy, b.d.hz, b.d.cy, P.restitution, P.friction, a.out, b.out);
          if (!(hit > 0)) continue;
          a.s.still = 0; b.s.still = 0;
          const ma = a.d.mass, mb = b.d.mass;
          note(a, hit, (hit * mb) / (ma + mb), a.out.hx, a.out.hy, a.out.hz, b.v.driver, false); note(b, hit, (hit * ma) / (ma + mb), b.out.hx, b.out.hy, b.out.hz, a.v.driver, true);
          if (motoThrownByHit(a.d, hit)) a.thrown = true;
          if (motoThrownByHit(b.d, hit)) b.thrown = true;
          writeBack(a); writeBack(b);
        }
      }
      // while move2 is off nobody else runs people over: core's v1 ram skips vehicles with a kind (taxi.ts), so a driven
      // chassis rams with the v1 rule itself (knockdown's strike on services.vehicleBody takes over with move2 on)
      if (!CONFIG.features.move2) for (const r of recs) if (live(r) && !r.v.wreck && r.v.driver >= 0) ram(m, r);
      // crashes, riders thrown off, wrecks that have burnt out
      const C = CONFIG.crash;
      for (const r of recs) {
        if (!live(r)) continue;
        if (r.hit > 0) {
          const hit = r.hit, over = r.sev - C.minSpeed; r.hit = 0; r.sev = 0;
          if (hit >= C.vhitMinSpeed && !r.quiet) m.emit({ k: 'vhit', i: r.v.id, x: r2(r.hx), y: r2(r.hy), z: r2(r.hz), s: r2(hit) });
          if (over > 0) {
            if (r.d.t.hp > 0 && !r.v.wreck) r.hp = Math.max(0, r.hp - over * C.hpPerMps);
            const by = r.by >= 0 ? m.players.get(r.by) ?? null : null;
            for (const id of occupants(r.v)) {
              const p = m.players.get(id); if (!p || !p.alive) continue;
              m.damageExact(p, by && by !== p && by.alive ? by : null, p.maxHp * over * C.occupantFracPerMps, CAUSE.crash, r.hx, r.hz);
            }
            if (r.d.t.hp > 0 && r.hp <= 0) destroy(m, r);
          }
        }
        if (r.thrown) { r.thrown = false; for (const id of occupants(r.v)) { const p = m.players.get(id); if (p) m.services.eject(p, true); } }
        if (r.v.wreck && m.tickN >= r.wreckAt) {
          for (const id of occupants(r.v)) { const p = m.players.get(id); if (p) m.services.unseat(p); }
          r.v.gone = true; m.emit({ k: 'veh-', i: r.v.id, tm: Math.round(m.time * 1000), c: 1 });
        }
      }
    },
    onDestroy() { for (const r of recs) if (live(r)) r.s.still = 0; },
    writeVehicle(m, v, s) { const r = recs[v.id]; if (r && on()) write(m, r, s); },
    writeMe(m, p, me) {
      if (!on() || p.vehicle < 0) return;
      const v = m.vehicles[p.vehicle], r = recs[p.vehicle];
      if (r && v && !v.gone && v.driver === p.id) { const a: number[] = []; packChassis(r.s, a); me.vs = a; }
    },
  };

  /**
   * The v1 ram (taxi.ts taxiPhase) for a driven chassis while move2 is off: faster than vehicle.ramMinSpeed, every
   * living character on foot of h <= 3 m inside the body's footprint (half length d.hz, half width d.hx, along its
   * heading) grown by its radius takes |speed| x vehicle.ramDamagePerMps from the driver, at most once per 0.7 s.
   */
  function ram(m: MatchHost, r: Rec) {
    const v = r.v, V = CONFIG.vehicle;
    if (Math.abs(v.speed) < V.ramMinSpeed) return;
    const driver = m.players.get(v.driver); if (!driver) return;
    const ux = fwdX(v.yaw), uz = fwdZ(v.yaw);
    for (const q of m.players.values()) {
      if (q === driver || q.gone || !q.alive || q.vehicle >= 0 || q.h > 3 || m.time < q.ramUntil) continue;
      const ex = q.x - v.x, ez = q.z - v.z, lu = ex * ux + ez * uz, lv = -ex * uz + ez * ux, pr = playerRadius(q.h);
      if (Math.abs(lu) < r.d.hz + pr && Math.abs(lv) < r.d.hx + pr) { q.ramUntil = m.time + 0.7; m.damage(q, driver, Math.abs(v.speed) * V.ramDamagePerMps, -3, 1, 1, v.x, v.z); }
    }
  }
  /** World position of seat i of a vehicle of this system into SEAT. */
  function seatPos(r: Rec, i: number) {
    const q = r.d.t.seats[i], x = q[1], y = q[2] + r.d.seatLift + r.d.cy, z = q[3]; bodyAxes(r.s, AX);
    SEAT.x = r.s.px + AX[0] * x + AX[3] * y + AX[6] * z; SEAT.y = r.s.py + AX[1] * x + AX[4] * y + AX[7] * z; SEAT.z = r.s.pz + AX[2] * x + AX[5] * y + AX[8] * z;
  }
  /** The v2 fields of a vehicle of this system, each omitted at its default. */
  function write(m: MatchHost, r: Rec, s: VSnap) {
    const v = r.v, st = r.s;
    if (v.kind) s.k = v.kind;
    s.y = r2(st.py); s.q = [r3(st.qx), r3(st.qy), r3(st.qz), r3(st.qw)];
    const sa = r2(st.steer); if (sa !== 0) s.sa = sa;
    if (r.d.t.hp > 0) s.hp = Math.max(0, Math.ceil(r.hp));
    if (r.hand) s.f |= VF.hand;
    const n = wheelTelemetry(st, r.d, ZERO, envOf(m), TELE); for (let i = 0; i < n; i++) if (TELE[i * WHEEL_STRIDE + 7] !== 0) { s.f |= VF.grounded; break; }
    if (v.wreck) s.f |= VF.wreck;
    if (chassisAsleep(st) && v.driver < 0) s.f |= VF.asleep;
  }
  return sys;
}
