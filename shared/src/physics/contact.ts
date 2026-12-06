/**
 * Rigid bodies against the static world: the environment every step function receives, the contact type, and the
 * narrow phase. CONTRACT ONLY (Build 3 fills in the bodies): nothing here is called by the running game yet.
 *
 * Who collides with what:
 *  - a body collides with the ground and MapData.surf features, buildings (always solid for vehicles, like
 *    `vehicle: true` in World.collideCircle), parked cars, trees, the world edge, `env.others` and `env.actors`;
 *  - vehicle against vehicle. On the SERVER two AWAKE vehicles are resolved only by the pair pass (resolveBodyPair:
 *    both masses, real impulses, run after every vehicle has stepped, pairs in ascending (id, id) order; it also
 *    wakes a sleeper that is hit hard enough). `env.others` on the server therefore holds ONLY bodies that do not
 *    move this tick: asleep vehicles and wrecks. The caller rebuilds `others` from current poses before EACH step
 *    (driven vehicles step inside the player loop, one after another), never once per tick.
 *    On the CLIENT every remote vehicle is in `others` as an immovable box at its interpolated pose: prediction never
 *    drives through one and never has to agree with the server about a two-body impulse (the snapshot corrects it);
 *  - characters: one heavier than CONFIG.strike.solidMassRatio x the body's mass is a static upright cylinder in
 *    `env.actors` on BOTH sides (a taxi against a 39 m player's ankle, a helicopter against a 392 m body), so the
 *    driver predicts the bounce. Lighter characters are not in `actors`: the vehicle passes and the server alone runs
 *    shared/src/physics/strike.ts on them (knockdown system).
 */
import type { World } from '../world';
import type { Body, BodyDef } from './body';

/** An immovable oriented box for this step (another vehicle). Pose of the box CENTRE, half extents in its own frame. */
export interface ObstacleBox { id: number; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; hx: number; hy: number; hz: number }
/** An immovable upright cylinder for this step (a character): axis at (x, z), from y to y + h, radius r. */
export interface ActorCyl { id: number; x: number; y: number; z: number; r: number; h: number }
/** Everything a step function may read besides its own state and CONFIG. A step never writes to it. */
export interface PhysEnv {
  world: World;
  destroyed: Set<number>;            // collapsed buildings: not solid
  others: readonly ObstacleBox[];    // ascending id; see "vehicle against vehicle" above for what each side puts here
  actors: readonly ActorCyl[];       // ascending id; server: current positions, owner's client: interpolated ones. For boxClear / deployPose the caller lists EVERY living character
}
export type ContactKind = 'ground' | 'building' | 'car' | 'tree' | 'vehicle' | 'actor' | 'edge';
export interface Contact {
  px: number; py: number; pz: number;   // world point on the body
  nx: number; ny: number; nz: number;   // unit normal, from the obstacle into the body
  depth: number;                        // penetration along the normal, m (> 0)
  kind: ContactKind; id: number;        // building / car / tree / vehicle / player id, -1 for ground and edge
}
export const newContact = (): Contact => ({ px: 0, py: 0, pz: 0, nx: 0, ny: 1, nz: 0, depth: 0, kind: 'ground', id: -1 });
/** What a vehicle step reports to the server (crash damage, `vhit`, ejecting riders). The client ignores it. Reset by the callee. */
export interface StepOut {
  hitSpeed: number;                     // largest closing speed of a contact resolved this tick, m/s; 0 = none
  hx: number; hy: number; hz: number;   // world point of that contact
  hitKind: ContactKind; hitId: number;
  flipped: boolean;                     // the self-right timer fired: the body was set back on its wheels this tick
  thrown: boolean;                      // motorcycle leaned past ChassisTuning.lean.fall: the rider is knocked off
  crashed: boolean;                     // helicopter: rotor strike, or a touchdown harder / more tilted than CONFIG.heli.landing
}
export const newStepOut = (): StepOut => ({ hitSpeed: 0, hx: 0, hy: 0, hz: 0, hitKind: 'ground', hitId: -1, flipped: false, thrown: false, crashed: false });

/**
 * Narrow phase of a box-shaped body against the static world. The box has half extents (hx, hy, hz) and its centre
 * sits `cy` metres above the body's centre of mass along the body's up axis.
 *
 * Two passes, both in a fixed order; a feature reports at most its deepest contact.
 * A. BODY POINTS against large things. 12 sample points (the 8 corners, then the mid-points of the 4 bottom edges):
 *   1. the ground: y < World.surfaceHeight(x, z)                      -> normal +y
 *   2. buildings from World.gather (ascending id, destroyed skipped): a point inside the footprint and below the roof
 *      leaves through the nearest outline edge (closestOnOutline) or up through the roof, whichever is shallower
 *   3. env.others: a point inside an oriented box leaves through its nearest face
 *   4. the world edge: a cylinder of radius World.radius
 * B. OBSTACLE FEATURES against the body box (things narrower than the sample spacing would slip between the points:
 *    a 0.3 m trunk meets a 1.9 m bumper between two samples a quarter of the time). Each feature is brought into the
 *    body frame and tested against the oriented box; inside = contact through the nearest box face:
 *   5. trees (World.gather, ascending id): the trunk axis as a vertical segment of radius 0.3 from 0 to 0.6 h, closest
 *      point on the box to the segment
 *   6. parked cars (ascending id): their 4 top corners and 4 bottom corners (bottom at `clear`); and the body's 12
 *      points against the car box (both directions, so neither can spear the other)
 *   7. building outline VERTICES (ascending building id, then vertex index) at the heights of the box's bottom and
 *      top faces: a wall corner entering a flank between two samples
 *   8. the corners of env.others boxes (ascending id, corner index)
 *   9. env.actors (ascending id): cylinder axis segment against the box, radius r
 * Writes up to `max` contacts into `out` (objects are reused) and returns how many. No allocation, no sorting by
 * depth: generation order is the resolution order.
 */
export function collideBodyWorld(b: Body, hx: number, hy: number, hz: number, cy: number, env: PhysEnv, out: Contact[], max: number): number {
  void b; void hx; void hy; void hz; void cy; void env; void out; void max;
  throw new Error('not implemented: collideBodyWorld');
}
/**
 * Sequential-impulse resolution of `n` contacts, in order, one pass: for each contact with closing speed vn < 0 at the
 * contact point (pointVel) apply a normal impulse j = -(1 + restitution) vn / (1/m + n . (I^-1 (r x n)) x r) and a
 * Coulomb friction impulse opposing the tangential velocity, capped at friction x j; then move the body out by the
 * deepest penetration x 0.8 (positional correction, no velocity added). Records the largest closing speed in `out`.
 * Invariant: never increases kinetic energy when restitution <= 1.
 */
export function resolveContacts(b: Body, d: BodyDef, contacts: readonly Contact[], n: number, restitution: number, friction: number, out?: StepOut): void {
  void b; void d; void contacts; void n; void restitution; void friction; void out;
  throw new Error('not implemented: resolveContacts');
}
/**
 * Server only: collision of two moving bodies (vehicle against vehicle), the one place where both masses count. Box a
 * (half extents, centre `cy` above its centre of mass, as collideBodyWorld) against box b: contact points are the
 * corners of each box inside the other, in corner order, a's first; for each with closing speed along the contact
 * normal an equal and opposite impulse j = -(1 + restitution) vn / (1/ma + 1/mb + angular terms) plus Coulomb friction,
 * then both are moved apart by 0.8 x the deepest penetration, split by inverse mass. Returns the largest closing
 * speed (0 = they do not touch); `outA` / `outB` receive it as a hit. A 1500 kg taxi shoves a 220 kg motorcycle aside
 * and barely slows; momentum is conserved and kinetic energy never grows.
 */
export function resolveBodyPair(a: Body, da: BodyDef, ahx: number, ahy: number, ahz: number, acy: number, b: Body, db: BodyDef, bhx: number, bhy: number, bhz: number, bcy: number, restitution: number, friction: number, outA?: StepOut, outB?: StepOut): number {
  void a; void da; void ahx; void ahy; void ahz; void acy; void b; void db; void bhx; void bhy; void bhz; void bcy; void restitution; void friction; void outA; void outB;
  throw new Error('not implemented: resolveBodyPair');
}
/**
 * Anti-tunnelling guard, called after each sub-step: if the segment from the previous centre (x0, y0, z0) to the
 * current one crosses a building wall or roof (World.raycast), puts the centre back `radius` short of the crossing and
 * removes the velocity component into the surface. Returns true if it had to. With maxLinVel 90 m/s and 120 Hz
 * sub-steps a body moves at most 0.75 m per sub-step, so this only fires on walls thinner than a car is wide.
 */
export function sweepGuard(b: Body, x0: number, y0: number, z0: number, radius: number, env: PhysEnv): boolean {
  void b; void x0; void y0; void z0; void radius; void env;
  throw new Error('not implemented: sweepGuard');
}
/**
 * True if an upright box (centre x, z; heading yaw; half length hl along the heading, half width hw; from y0 to y1) is
 * free of everything and lies inside the world. Used before a vehicle is deployed, a crate is placed, or a rider
 * leaves a seat. Tested: parked cars, trees, env.others (oriented boxes), env.actors (cylinders), and buildings:
 *  - `indoor` false (vehicles): no part of the box may be inside ANY standing building footprint;
 *  - `indoor` true (crates, a character stepping out, items): inside an ENTERABLE building (one with doorEdges) the
 *    box may stand on the floor as long as it clears the interior's walls and partitions (interior.wall thick), its
 *    furniture boxes and the ceiling (y1 <= interior.ceiling); solid buildings still block.
 * Writes nothing. A false result does not say why: deployPose maps the cause to DENY 'blocked' / 'occupied' by
 * calling this twice (once with empty `others` / `actors`).
 */
export function boxClear(x: number, z: number, yaw: number, hl: number, hw: number, y0: number, y1: number, env: PhysEnv, indoor = false): boolean {
  void x; void z; void yaw; void hl; void hw; void y0; void y1; void env; void indoor;
  throw new Error('not implemented: boxClear');
}
