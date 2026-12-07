/**
 * Deterministic movement steps. The server runs these for authority; the client runs the very
 * same functions for prediction and replays un-acknowledged inputs after each server snapshot.
 */
import { CONFIG, playerRadius, playerSpeed } from './config';
import { clamp } from './math';
import type { World } from './world';

export interface CoverState { b: number; e: number; s: number }
/** Movement modes of the v2 character (PSnap.m). Append only. */
export const MODE = { normal: 0, roll: 1, dive: 2, down: 3, getup: 4, stun: 5, ko: 6 } as const;
/**
 * MoveV2.mods bits. `noSprint` is latched by stepPlayer2 itself (stamina ran out); every other bit is written by the
 * server's systems and reaches the owner in MeSnap.mv, so prediction applies the same modifiers.
 * COMPOSE RULE (several systems feed these two fields): at the start of every tick, before preTick, the server's core
 * sets spd = 1 and mods &= MM.noSprint. In preTick a system may only MULTIPLY spd and OR bits into mods; nobody
 * assigns either, nobody restores anything when an effect ends.
 */
export const MM = {
  noSprint: 1,   // exhausted: no sprint until stamina is back above move.stamina.exhaustedUntil
  rooted: 2,     // cannot move (a channel that roots). The ONLY way to root a character: stepPlayer2 still runs, so timers and stamina stay in step with the owner's replay
  energy: 4,     // energy drink: effects.energy.sprintMult and staminaDrainMult apply
  drunk1: 8, drunk2: 16, // alcohol level 0..3 = (mods >> 3) & 3: lateral drift effects.alcohol.driftFrac[level]
  braced: 32,    // just got up: applyKnock is refused (anti-lock, move.knock.bracedTicks)
} as const;
/**
 * State the v2 movement adds. Every timer is a whole number of 30 Hz ticks; nothing here is derived from a clock.
 * packMove writes these (with x, z) unrounded into MeSnap.mv so the owner replays from the exact server state.
 */
export interface MoveV2 {
  vx: number; vz: number;   // planar velocity, m/s (momentum: knockdown slides, roll carry)
  mode: number;             // MODE
  mt: number;               // ticks left in the current mode (0 in normal)
  dirQ: number;             // heading locked for roll / dive / slide: Math.round(yaw * 1024), an integer
  stam: number;             // stamina 0..1
  stamT: number;            // ticks until stamina starts to regenerate
  rollBuf: number;          // ticks a buffered roll request stays valid
  rollCd: number;           // ticks until the next roll or dive may start
  sprintT: number;          // consecutive ticks spent sprinting, capped at 255 (a dive needs move.dive.minSprintTicks)
  spd: number;              // speed multiplier written by the server (1 = none; bandaging 0.5, drunk 0.9; they multiply)
  mods: number;             // MM bits
  ph: number;               // drunk-drift phase: 0..63, advanced by stepPlayer2 once per call. Server state, never taken from the client's seq
}
/** v1 fields are required; the v2 block is optional so v1 code and literals keep compiling until CONFIG.features.move2 is switched on. */
export interface MoveState extends Partial<MoveV2> { x: number; z: number; yaw: number; h: number; cover: CoverState | null; rampage: boolean; peek: number; moving: number }
/** A MoveState whose v2 block is present (what stepPlayer2 takes). Get one from makeMoveState or ensureMoveV2. */
export type MoveState2 = MoveState & MoveV2;
export interface VehState { x: number; z: number; yaw: number; speed: number; engine: boolean }
export interface InputCmd {
  seq: number;
  mx: number; my: number;      // stick: right / forward, each -1..1
  yaw: number; pitch: number;  // look direction
  sneak: boolean; cover: boolean; rampage: boolean;
  throttle: number; steer: number; brake: boolean; // driving
  sprint?: boolean;            // v2 (B.sprint): held
  roll?: boolean;              // v2 (B.roll): true in exactly ONE command per key press; stepPlayer2 buffers it
}
export const DT = 1 / CONFIG.tickRate;
export const emptyInput = (seq = 0): InputCmd => ({ seq, mx: 0, my: 0, yaw: 0, pitch: 0, sneak: false, cover: false, rampage: false, throttle: 0, steer: 0, brake: false, sprint: false, roll: false });

/** forward for a yaw (three.js convention: yaw 0 looks down -Z, positive yaw turns left) */
export const fwdX = (yaw: number) => -Math.sin(yaw);
export const fwdZ = (yaw: number) => -Math.cos(yaw);

const pos = { x: 0, z: 0 };

export function stepPlayer(p: MoveState, inp: InputCmd, dt: number, world: World, destroyed: Set<number>, rampageHits?: number[]) {
  p.yaw = inp.yaw;
  p.rampage = inp.rampage && p.h >= CONFIG.rampage.minHeight;
  let mx = clamp(inp.mx, -1, 1), my = clamp(inp.my, -1, 1);
  const mag = Math.hypot(mx, my); if (mag > 1) { mx /= mag; my /= mag; }
  const r = playerRadius(p.h);
  let speed = playerSpeed(p.h) * (inp.sneak ? CONFIG.player.sneakFactor : 1);
  // world-space wish direction
  const wx = Math.cos(p.yaw) * mx + fwdX(p.yaw) * my, wz = -Math.sin(p.yaw) * mx + fwdZ(p.yaw) * my;

  // ---- cover handling
  if (p.cover) {
    const b = world.buildings[p.cover.b];
    if (!inp.cover || destroyed.has(p.cover.b) || p.h > b.h || p.rampage) p.cover = null;
  } else if (inp.cover && !p.rampage) {
    const w = world.nearestWall(p.x, p.z, Math.max(0.5, p.h * 1.6) + r, p.h, destroyed);
    if (w && world.edge(world.buildings[w.b], w.e).len > r * 2) p.cover = { b: w.b, e: w.e, s: w.s };
  }
  p.peek = 0;
  if (p.cover) {
    const e = world.edge(world.buildings[p.cover.b], p.cover.e);
    if (wx * e.nx + wz * e.nz > 0.65 && Math.hypot(mx, my) > 0.5) p.cover = null; // pushing away from the wall leaves cover
    else {
      const peekMax = r * 1.7; const bl = world.buildings[p.cover.b];
      // walls are often several nearly collinear segments: keep sliding onto the next one instead of "peeking" into it
      if (p.cover.s > e.len) { const n2 = world.edge(bl, (p.cover.e + 1) % bl.n); if (n2.tx * e.tx + n2.tz * e.tz > 0.85) { p.cover = { b: p.cover.b, e: (p.cover.e + 1) % bl.n, s: p.cover.s - e.len }; return stepPlayer(p, inp, dt, world, destroyed, rampageHits); } }
      else if (p.cover.s < 0) { const pe = (p.cover.e + bl.n - 1) % bl.n; const n2 = world.edge(bl, pe); if (n2.tx * e.tx + n2.tz * e.tz > 0.85) { p.cover = { b: p.cover.b, e: pe, s: n2.len + p.cover.s }; return stepPlayer(p, inp, dt, world, destroyed, rampageHits); } }
      p.cover.s = clamp(p.cover.s + (wx * e.tx + wz * e.tz) * speed * CONFIG.player.coverSpeedFactor * dt, -peekMax, e.len + peekMax);
      const s = p.cover.s;
      pos.x = e.ax + e.tx * s + e.nx * (r + 0.01); pos.z = e.az + e.tz * s + e.nz * (r + 0.01);
      const tx = pos.x, tz = pos.z;
      world.collideCircle(pos, r, p.h, { destroyed });
      if (Math.hypot(pos.x - tx, pos.z - tz) > r * 0.8) { // something else is in the way at that spot
        p.cover.s = clamp(s, 0, e.len);
        pos.x = e.ax + e.tx * p.cover.s + e.nx * (r + 0.01); pos.z = e.az + e.tz * p.cover.s + e.nz * (r + 0.01);
      }
      p.peek = s < 0 ? -1 : s > e.len ? 1 : 0;
      p.moving = Math.abs(wx * e.tx + wz * e.tz) * CONFIG.player.coverSpeedFactor * (inp.sneak ? CONFIG.player.sneakFactor : 1);
      p.x = pos.x; p.z = pos.z;
      return;
    }
  }

  // ---- free movement (sub-stepped so nobody tunnels through thin walls at giant speeds)
  const dist = speed * dt * Math.min(1, Math.hypot(mx, my));
  const steps = Math.max(1, Math.min(8, Math.ceil(dist / Math.max(0.03, r * 0.9))));
  // Collision may stop or deflect a sub-step, never carry the body further than a run step: a circle wider than the
  // street is pushed out of one building into the next, and the full push-out threw giants tens to hundreds of metres
  // in a tick. Bounded, they slide out of the squeeze at running speed instead. The map edge still holds absolutely.
  const most = (playerSpeed(p.h) * dt) / steps, edge = world.radius - r;
  pos.x = p.x; pos.z = p.z;
  for (let i = 0; i < steps; i++) {
    const sx = pos.x, sz = pos.z;
    pos.x += (wx * speed * dt) / steps; pos.z += (wz * speed * dt) / steps;
    world.collideCircle(pos, r, p.h, { destroyed, rampage: p.rampage, hits: rampageHits });
    const ddx = pos.x - sx, ddz = pos.z - sz, dd = Math.hypot(ddx, ddz);
    // (an unobstructed full step is `most` give or take the last bit: leave it exactly as it was). A sub-step that starts
    // with the centre inside a solid building is pushed out in full, as v1 did: capped, the pushes between two abutting
    // buildings cancel and the body can never walk out (cover sliding still leaves centres there)
    if (dd > most * (1 + 1e-9) && !solidAt(world, sx, sz, p.h, p.rampage, destroyed)) {
      pos.x = sx + (ddx / dd) * most; pos.z = sz + (ddz / dd) * most;
      const dc = Math.hypot(pos.x, pos.z); if (dc > edge) { pos.x *= edge / dc; pos.z *= edge / dc; }
      // ...and never deeper into a building: a deflection that lands the centre inside a solid one is a block
      if (solidAt(world, pos.x, pos.z, p.h, p.rampage, destroyed) && !solidAt(world, sx, sz, p.h, p.rampage, destroyed)) { pos.x = sx; pos.z = sz; break; }
    }
  }
  p.moving = Math.hypot(pos.x - p.x, pos.z - p.z) / dt / Math.max(0.001, playerSpeed(p.h));
  p.x = pos.x; p.z = pos.z;
}

/** A building this body cannot be inside: not destroyed, not one it can walk into (an interior at its size), not one its rampage flattens. */
function solidAt(world: World, x: number, z: number, h: number, rampage: boolean, destroyed: Set<number>): boolean {
  const b = world.buildingAt(x, z, destroyed);
  return !!b && !world.isEnterable(b, h) && !(rampage && h > b.h);
}

const BUMPERS = [-1.45, 0, 1.45];
export function stepVehicle(v: VehState, inp: InputCmd, dt: number, world: World, destroyed: Set<number>) {
  const C = CONFIG.vehicle;
  const thr = v.engine ? clamp(inp.throttle, -1, 1) : 0;
  if (inp.brake) {
    v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), C.brake * dt);
  } else if (thr > 0.001) {
    const target = Math.pow(thr, 1.6) * C.maxSpeed; // gentle low end -> easy to hold a crawl
    if (v.speed < target) v.speed = Math.min(target, v.speed + C.accel * (1 - 0.6 * Math.max(0, v.speed) / C.maxSpeed) * dt);
    else v.speed = Math.max(target, v.speed - (C.coastDrag + C.airDrag * Math.abs(v.speed)) * dt);
  } else if (thr < -0.001) {
    if (v.speed > 0.3) v.speed = Math.max(0, v.speed - C.brake * -thr * dt);
    else v.speed = Math.max(thr * C.maxReverse, v.speed - C.accel * 0.6 * dt);
  } else {
    const drag = (C.coastDrag + C.airDrag * Math.abs(v.speed)) * dt;
    v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), drag);
  }
  const steer = clamp(inp.steer, -1, 1);
  const ang = (C.maxSteer * steer) / (1 + Math.abs(v.speed) / C.steerSpeedFalloff);
  v.yaw -= ((v.speed * Math.tan(ang)) / C.wheelBase) * dt;
  const fx = fwdX(v.yaw), fz = fwdZ(v.yaw);
  const steps = Math.max(1, Math.ceil((Math.abs(v.speed) * dt) / 0.8));
  for (let s = 0; s < steps; s++) {
    v.x += (fx * v.speed * dt) / steps; v.z += (fz * v.speed * dt) / steps;
    let px = 0, pz = 0;
    for (const o of BUMPERS) {
      pos.x = v.x + fx * o; pos.z = v.z + fz * o; const sx = pos.x, sz = pos.z;
      if (world.collideCircle(pos, 0.95, C.height, { destroyed, vehicle: true })) { px += pos.x - sx; pz += pos.z - sz; }
    }
    const pm = Math.hypot(px, pz);
    if (pm > 1e-4) {
      v.x += px; v.z += pz;
      const head = ((px / pm) * fx + (pz / pm) * fz) * Math.sign(v.speed || 1);
      v.speed *= head < -0.35 ? 0.25 : 0.94; // head-on crunch vs. scraping along a wall
      if (head < -0.35) break;
    }
  }
}

// =====================================================================================================================
// MOVEMENT v2 (Build 2, CONFIG.features.move2). Types and helpers are live; stepPlayer2 is the contract Build 2 fills in.
// stepPlayer and stepVehicle above are frozen: the golden traces replay them.
//
// One call = one step of DT. stepPlayer2 is a pure function of (state, input, world, destroyed): no RNG, no clock, no
// allocation, exact operations and dmath only (heading vectors come from dsin / dcos, not fwdX / fwdZ). The server
// runs it for authority, the owner's client replays unacknowledged inputs from MeSnap.mv (+ MeSnap.cv for cover).
//
// WHO STEPS WHEN (server core, the same rule for a character, a chassis and a helicopter; it replaces v1's
// "no command, no step" as soon as CONFIG.features.move2 or .chassis is on, and is not in force before):
//  - every ALIVE player is stepped at least once per server tick. With commands queued it is stepped once per command
//    (at most 4 a tick, v1's credit rule). With an empty queue it is stepped ONCE with a synthetic command: the last
//    one received with the one-shot `roll` bit cleared for net.holdTicks ticks, after that a neutral one (stick,
//    throttle, steer and buttons zero; look direction kept). So no mode timer, slide, fall or bleed ever waits for a
//    client, and withholding input buys nothing.
//  - each synthetic step is OWED: Player.owed++ (capped at net.owedMax). At the player's next turn that many queued
//    commands are discarded before anything is executed: lastSeq advances, the newest discarded command becomes "the
//    last one received", and a `roll` bit in a discarded command is carried into the next executed one. A burst after
//    a stall therefore never runs more steps than ticks have passed (plus the credit of 6, as today).
//  - the owner learns the debt from MeSnap.ow and drops that many pending commands before replaying, so its
//    prediction does not run ahead of what the server will accept.
//
//   normal --roll request, stam >= roll.cost, rollCd = 0------------------> roll   (roll.ticks, heading locked in dirQ)
//   normal --roll request while sprintT >= dive.minSprintTicks------------> dive   (dive.airTicks, then dive.slideTicks)
//   roll   --timer--> normal (rollCd = roll.cooldownTicks, no sprint for roll.recoveryTicks)
//   dive   --timer--> getup --getupTicks--> normal
//   dive   --hits a solid at >= dive.stunFrac x playerSpeed--> stun (standing, no input, dive.stunTicks) --> normal
//   dive   --hits a solid at >= dive.koFrac x playerSpeed----> ko   (lying, dive.koTicks) --> getup
//   normal (at >= trip.minSpeedFrac x playerSpeed), roll, dive slide --obstacle top between stepHeight(h) and
//          kneeHeight(h)--> down (trip.downTicks, keeps trip.keepFrac of the velocity). Never while rampaging or in cover.
//   any    --applyKnock (server only: vehicle strike, thrown item, blast)--> down (slides under down.frictionFrac)
//   down   --timer 0 and nearly stopped (never before down.minTicks, never after down.maxTicks)--> getup --> normal
//
// Order inside a tick: (1) timers count down, (2) a roll request sets rollBuf, (3) mode transitions, (4) wish velocity
// from the mode (normal: stick x playerSpeed x sneak / sprint / spd / drunk drift, approached with time constant
// move.accelTime; roll and dive: locked heading at speedFrac; down: friction only; getup, stun, ko: zero), (5) stamina,
// (6) cover exactly as v1 (velocity zeroed while in cover), (7) sub-stepped collision with at most move.maxSubsteps
// steps: each sub-step first moves the circle to the ATTEMPTED position, calls probeCircle there with the skin
// r + 0.02 h (this is where trip / slam / rollBlocked and the contact normal come from: after the push-out there is
// no penetration left to classify), then pushes out with World.collideCircle as v1, (8) `moving` as v1, (9) ph =
// (ph + 1) & 63.
// Sprint: inp.sprint, stick forward, not sneaking, not in cover, stam > 0 and MM.noSprint clear. Drunk drift is a
// triangle wave of MoveV2.ph (period 64 steps, integer arithmetic): the phase is server state replicated in MeSnap.mv,
// so it replays exactly and a client cannot pick it by numbering its commands.
// There is NO invulnerability in any mode: only the hitbox changes (hitboxHeight / hitboxRadius below); the server
// alone applies damage, stun and knockdowns it reads from MoveOut.
// =====================================================================================================================

/** What one stepPlayer2 call tells the server (the client ignores everything except `started` for animation). Reset by the callee. */
export interface MoveOut {
  started: number;          // MODE entered this tick, -1 = no change
  trip: boolean;            // tripped over a low obstacle this tick
  slam: number;             // closing speed (m/s) into a solid while diving, rolling or sliding; 0 = none
  rollBlocked: boolean;     // a roll ran into a solid (disarm chance CONFIG.disarm.rollBlockedChance)
  hit: MoveContact;         // the deepest contact of the tick (kind 'none' when nothing was touched)
}
/** One contact found by probeCircle. */
export interface MoveContact {
  kind: 'none' | 'building' | 'car' | 'tree' | 'furniture' | 'edge'; // 'edge' = the world boundary
  id: number;               // building / car / tree id, -1 otherwise
  nx: number; nz: number;   // unit normal pointing from the obstacle to the circle
  depth: number;            // penetration, m
  top: number;              // height of the obstacle's top, m (decides step-over / trip / wall)
}
export const newMoveContact = (): MoveContact => ({ kind: 'none', id: -1, nx: 0, nz: 0, depth: 0, top: 0 });
export const newMoveOut = (): MoveOut => ({ started: -1, trip: false, slam: 0, rollBlocked: false, hit: newMoveContact() });

const V2_DEFAULTS: MoveV2 = { vx: 0, vz: 0, mode: 0, mt: 0, dirQ: 0, stam: 1, stamT: 0, rollBuf: 0, rollCd: 0, sprintT: 0, spd: 1, mods: 0, ph: 0 };
/** Number of values packMove writes: x, z, then the MoveV2 fields in declaration order. */
export const MOVE_N = 15;
/** A fresh v2 state standing still at the origin. */
export function makeMoveState(h: number): MoveState2 {
  return { x: 0, z: 0, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0, ...V2_DEFAULTS };
}
/** Fills in whichever v2 fields are missing (in place) and returns the same object typed as MoveState2. Present fields are never touched. */
export function ensureMoveV2(p: MoveState): MoveState2 {
  const q = p as MoveState2; let k: keyof MoveV2;
  for (k in V2_DEFAULTS) if (q[k] === undefined) q[k] = V2_DEFAULTS[k];
  return q;
}
/** Exact (unrounded) movement state for MeSnap.mv: [x, z, vx, vz, mode, mt, dirQ, stam, stamT, rollBuf, rollCd, sprintT, spd, mods, ph]. yaw and h travel in PSnap, the exact cover state in MeSnap.cv. */
export function packMove(p: MoveState2, out: number[] = []): number[] {
  out[0] = p.x; out[1] = p.z; out[2] = p.vx; out[3] = p.vz; out[4] = p.mode; out[5] = p.mt; out[6] = p.dirQ; out[7] = p.stam;
  out[8] = p.stamT; out[9] = p.rollBuf; out[10] = p.rollCd; out[11] = p.sprintT; out[12] = p.spd; out[13] = p.mods; out[14] = p.ph; out.length = MOVE_N;
  return out;
}
/** Inverse of packMove. Returns false (and changes nothing) unless `a` holds MOVE_N finite numbers. */
export function unpackMove(p: MoveState, a: readonly number[]): p is MoveState2 {
  if (a.length !== MOVE_N) return false;
  for (let i = 0; i < MOVE_N; i++) if (typeof a[i] !== 'number' || a[i] !== a[i] || a[i] - a[i] !== 0) return false;
  p.x = a[0]; p.z = a[1]; p.vx = a[2]; p.vz = a[3]; p.mode = a[4]; p.mt = a[5]; p.dirQ = a[6]; p.stam = a[7];
  p.stamT = a[8]; p.rollBuf = a[9]; p.rollCd = a[10]; p.sprintT = a[11]; p.spd = a[12]; p.mods = a[13]; p.ph = a[14];
  return true;
}
/** Alcohol level 0..3 encoded in the MM.drunk bits. */
export const drunkLevel = (mods: number): number => (mods >> 3) & 3;
/**
 * Height of the hitbox in the current mode, m. A v1 state (no mode) is standing. This is the ONLY protection a roll or
 * dive gives. The server stores this and hitboxRadius in every lag-compensation history entry, so a rewound shot is
 * tested against the hitbox the target had THEN (MatchHost.hitCylinder), never an old position with today's stance.
 */
export function hitboxHeight(p: MoveState): number {
  const M = CONFIG.move; const m = p.mode ?? 0;
  return p.h * (m === MODE.roll ? M.roll.hitboxFrac : m === MODE.dive ? M.dive.hitboxFrac : m === MODE.down || m === MODE.ko ? M.down.hitboxFrac : m === MODE.getup ? M.getupHitboxFrac : 1);
}
/** Radius of the hitbox in the current mode, m: a body lying on the ground is longer than a standing one is wide. */
export function hitboxRadius(p: MoveState): number {
  const m = p.mode ?? 0;
  return playerRadius(p.h) * (m === MODE.down || m === MODE.ko ? CONFIG.move.down.radiusMult : 1);
}

/**
 * Classifies what a circle of radius r (a character h metres tall) touches at (x, z) WITHOUT moving it: writes the
 * deepest contact into `out` and returns true if there is one. stepPlayer2 calls it at the ATTEMPTED position of a
 * sub-step, BEFORE World.collideCircle pushes the circle out, with r = playerRadius(h) + 0.02 h (the skin makes a
 * grazing touch a contact of positive depth instead of a rounding accident). Same solids and the same rules as World.collideCircle
 * (interiors, parked cars only for 0.19 <= h <= 5, trees only for h <= 8, destroyed buildings skipped), found through
 * World.gather so the order is fixed. `top` is the building height, the car / furniture box height, 0.6 x the tree
 * height, or Infinity for the world edge.
 */
export function probeCircle(world: World, x: number, z: number, r: number, h: number, destroyed: Set<number>, out: MoveContact): boolean {
  void world; void x; void z; void r; void h; void destroyed; void out;
  throw new Error('not implemented: probeCircle');
}
/** v2 movement step. See the contract above. `out` is reset and filled when given. Build 2. */
export function stepPlayer2(p: MoveState2, inp: InputCmd, dt: number, world: World, destroyed: Set<number>, rampageHits?: number[], out?: MoveOut): void {
  void p; void inp; void dt; void world; void destroyed; void rampageHits; void out;
  throw new Error('not implemented: stepPlayer2');
}
/**
 * Server only: knocks a character down with launch velocity (vx, vz) m/s for `ticks` (clamped to move.down.minTicks ..
 * maxTicks). Leaves cover, cancels roll / dive, sets mode = down. Returns false and changes nothing when the character
 * is braced (MM.braced), already knocked out, or rampaging. The owner's client learns of it from MeSnap.mv and the `kd` event.
 */
export function applyKnock(p: MoveState2, vx: number, vz: number, ticks: number): boolean {
  void p; void vx; void vz; void ticks;
  throw new Error('not implemented: applyKnock');
}
