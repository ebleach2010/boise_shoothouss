/**
 * Deterministic movement steps. The server runs these for authority; the client runs the very
 * same functions for prediction and replays un-acknowledged inputs after each server snapshot.
 */
import { CONFIG, kneeHeight, playerRadius, playerSpeed, stepHeight } from './config';
import { clamp } from './math';
import { datan2, dcos, dsin } from './physics/dmath';
import { SURFACE_KINDS, type Box, type Building, type CollideOpts, type Nearby, type SurfaceFeature, type World } from './world';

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
  braced: 32,    // a system's veto: applyKnock is refused while it is set. The brace after getting up needs no bit: applyKnock keeps it itself (KnockLedger, knockBraced)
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
  rollBuf: number;          // a buffered roll request is honoured while this is above 0: move.roll.bufferTicks + 1 in the step of the press, one less every step after
  rollCd: number;           // ticks until the next roll or dive may start; its first move.roll.recoveryTicks ticks also refuse sprint
  sprintT: number;          // consecutive ticks spent sprinting, capped at 255 (a dive needs move.dive.minSprintTicks)
  spd: number;              // speed multiplier written by the server (1 = none; bandaging 0.5, drunk 0.9; they multiply)
  mods: number;             // MM bits
  ph: number;               // drunk-drift phase: 0..63, advanced by stepPlayer2 once per call. Server state, never taken from the client's seq
}
/**
 * applyKnock's anti-lock ledger: two step counters kept by stepPlayer2 beside the movement state. SERVER ONLY: nothing
 * the owner predicts reads them (knocks never happen inside a replay), so they are not in MoveV2, packMove or MeSnap.mv.
 */
export interface KnockLedger {
  braceT: number;           // steps of brace left: applyKnock is refused. Loaded when a knockdown ends (the get-up plus move.knock.bracedTicks), counted down on every step that is not spent down
  downT: number;            // steps spent in the current knockdown: later knocks may lengthen it only up to move.down.maxTicks counted from its FIRST step
}
/** v1 fields are required; the v2 block is optional so v1 code and literals keep compiling until CONFIG.features.move2 is switched on. */
export interface MoveState extends Partial<MoveV2>, Partial<KnockLedger> { x: number; z: number; yaw: number; h: number; cover: CoverState | null; rampage: boolean; peek: number; moving: number }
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
// MOVEMENT v2 (Build 2, CONFIG.features.move2). stepPlayer and stepVehicle above are frozen: the golden traces replay them.
//
// One call = one step of DT. stepPlayer2 is a pure function of (state, input, world, destroyed): no RNG, no clock,
// exact operations and dmath only (heading vectors come from dsin / dcos, not fwdX / fwdZ; playerSpeed and the World
// queries are v1 code and keep their own arithmetic). It keeps nothing it allocates, with one exception it shares with
// v1: the CoverState object made in the step a character ENTERS cover. It does leave short-lived garbage on every call
// (World.gather / collideCircle refilling their lists, boxed doubles around calls V8 does not inline: about 1.4 KB a
// step), as chassis.ts and heli.ts do. The server runs it for authority, the owner's client replays unacknowledged
// inputs from MeSnap.mv (+ MeSnap.cv for cover).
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
//   normal --roll request while sprintT >= dive.minSprintTicks, stam >= dive.cost--> dive (dive.airTicks, then dive.slideTicks)
//          A request is refused (and stays buffered) in cover, while rampaging, while MM.rooted, during rollCd and
//          without the stamina. Too little stamina for the dive but enough for a roll: it rolls.
//   roll   --timer--> normal (rollCd = roll.cooldownTicks, no sprint for its first roll.recoveryTicks)
//   dive   --timer--> getup --getupTicks--> normal (rollCd = roll.cooldownTicks from the end of the dive)
//   dive   --hits a wall at >= dive.stunFrac x playerSpeed--> stun (standing, no input, dive.stunTicks) --> normal
//   dive   --hits a wall at >= dive.koFrac x playerSpeed----> ko   (lying, dive.koTicks) --> getup
//   normal (at >= trip.minSpeedFrac x playerSpeed), roll, dive --low obstacle--> down (at least trip.downTicks, keeps
//          trip.keepFrac of the velocity). Never while rampaging or in cover.
//   any    --applyKnock (server only: vehicle strike, thrown item, blast)--> down (slides under down.frictionFrac)
//   down   --timer--> getup --> normal. The timer is set when the knockdown starts: the ticks asked for (down.minTicks ..
//          down.maxTicks), stretched to the time the slide needs to stop, so nobody stands up while still sliding.
//
// TIMERS. A mode entered with mt = N shows in exactly N consecutive states (the state after the step or the knock that
// entered it is the first), then the next mode: a roll is roll.ticks steps of rolling. Every timer counts stepPlayer2
// calls, never a clock.
//
// OBSTACLES, by the height of their top (probeCircle): a WALL is higher than kneeHeight(h), a LOW obstacle is between
// stepHeight(h) and kneeHeight(h), anything lower is only stood against. All three stop the body (the push-out is
// v1's); what differs is the event. An IMPACT is a contact whose closing speed (the velocity along the contact normal,
// into the obstacle) is at least move.impactFrac x playerSpeed; slower touches are sliding along and report nothing
// but MoveOut.hit. Impacts: wall + dive -> slam (stun / ko by closing speed, with a rebound of dive.bounce);
// wall + roll -> slam, and rollBlocked from roll.blockedFrac; wall or low + down -> slam (information only);
// low + roll / dive / fast normal -> trip. Every contact takes away the part of the velocity that points into it.
// RAISED SURFACES (MapData.surf: kerb pads, speed bumps, ramps; none on Boise) are not solid to a character, which has
// no height of its own yet: nothing pushes it out of one and it walks over all of them. Only their EDGE can trip it:
// a sub-step whose circle (with the skin) starts clear of a feature's footprint and ends on it meets the edge, at the
// feature's height there (a pad's or a bump's crest; a ramp's height at that point, so walking up its low end is
// nothing), and that edge is a low obstacle by the same rules (impact speed, trip range, mode). The contact has kind
// 'surf' and is never MoveOut.hit, which is for solids.
//
// Order inside a tick: (1) timers count down, (2) a roll request sets rollBuf, (3) mode transitions, (4) velocity from
// the mode: normal steers towards stick x playerSpeed x sneak / sprint / spd (+ drunk drift) at playerSpeed /
// (move.accelTime x inertiaScale(h)) (move.brakeTime x inertiaScale(h) with the stick released), in a straight line in
// velocity space, so a turn or a stop takes time and the path curves. inertiaScale(h) = (h / refHeight) x runSpeed /
// playerSpeed(h), i.e. (h / refHeight)^(1 - speedExponent) below player.maxSpeed: speeding up and stopping cover the
// same number of BODY LENGTHS at every size (a giant takes 1.6 s to reach its run and 1.1 s to stop from it, a
// six-inch body 3 and 2 ticks), so mass reads the same at every scale; roll and dive are BALLISTIC: the velocity is set once along the locked heading
// (speedFrac x playerSpeed x spd, or the speed already carried along it if that is more) and from then on only
// contacts change it, the dive's slide phase also ground friction; down, getup, stun, ko: ground friction only
// (down.frictionFrac), no input, (5) stamina, (6) cover as v1 (the velocity is the slide along the wall), (7) sub-stepped
// collision with at most move.maxSubsteps steps: each sub-step first moves the circle to the ATTEMPTED position,
// calls probeCircle there with the skin r + move.skinFrac x h (this is where trip / slam / rollBlocked and the contact
// normal come from: after the push-out there is no penetration left to classify), then pushes out with
// World.collideCircle as v1, (8) `moving` as v1, (9) ph = (ph + 1) & 63.
// NO TUNNELLING: a sub-step is never longer than max(0.03, 0.9 r) (speed is clamped to maxSubsteps of them a tick, and
// to player.maxSpeed). A push-out that moves the body further than its own radius, or leaves its CENTRE inside a solid
// building, is not a contact but a throw (v1 hurled a body that did not fit between the buildings around it across
// whole blocks, until its sub-steps were limited to one run step; that limit leaves it wedged): the body WADES instead, to where its remaining velocity takes its centre if that is open ground
// (outside every footprint, rooms included), and otherwise the sub-step is undone. Whichever way a sub-step that
// touched something ends, the segment from the old centre to the new one may not cross a solid outline, an interior
// wall or a parked car's box: a push-out that crosses one is replaced by the wade, and a wade that crosses one (or
// ends in a footprint) undoes the sub-step and stops the body. That covers a body whose CIRCLE starts a step
// overlapping solids with its centre outside them (a kill doubled it in place next to a building, a rampage ended
// beside one): a push-out of less than a radius could otherwise carry its centre out through the far side of a small
// building. Such a body wades between the footprints, its centre in the open, until it fits again. So a character whose centre starts a step outside every solid footprint
// never moves it across one, ends the step outside every solid footprint, and no step moves it further than its speed
// allows plus one radius; nothing has to settle a grown body first. A centre that is already inside one (a rampage
// ended there) is pushed out through the nearest wall, as in v1.
// Sprint: inp.sprint, stick forward (my >= move.sprintStick), not sneaking, not in cover, not rooted, stam > 0,
// MM.noSprint clear and not in the recovery after a roll. Drunk drift is a triangle wave of MoveV2.ph (period 64 steps,
// integer arithmetic): the phase is server state replicated in MeSnap.mv, so it replays exactly and a client cannot
// pick it by numbering its commands.
// There is NO invulnerability in any mode: only the hitbox changes (hitboxHeight / hitboxRadius below); the server
// alone applies damage, stun and knockdowns it reads from MoveOut.
//
// ANTI-LOCK (applyKnock, KnockLedger). Three rules, all inside applyKnock and stepPlayer2, so no caller can break them:
//  - no knockdown lasts longer than min(down.maxTicks, knock.maxDownInWindow - getupTicks) steps counted from its
//    first one (a knock on a character that is already down may push it and lengthen the knockdown up to that), so
//    the knockdown and the get-up after it together are at most knock.maxDownInWindow states;
//  - when a knockdown ends the character is BRACED: applyKnock is refused through the get-up and then for
//    max(knock.bracedTicks, knock.windowTicks - knock.maxDownInWindow) steps standing, whatever the character does;
//  - the brace does not run down while the character is down (it tripped during it), so no knock can ride on that.
// Together: of any knock.windowTicks consecutive states at most knock.maxDownInWindow are HELPLESS (down or getting
// up) because of knocks (a knockdown no knock started or lengthened, a trip, is the character's own doing and is not
// counted). An attacker who knocks whenever it can gets a cycle of knock.windowTicks: down, get-up, then the
// standing brace, during which the victim acts.
// Damage is never refused here: that is the server's business (strike.pairCooldownTicks, downedDamageMult).
// =====================================================================================================================

/** What one stepPlayer2 call tells the server (the client ignores everything except `started` for animation). Reset by the callee. */
export interface MoveOut {
  started: number;          // MODE entered this tick (the last one when there were two: dive, then stun), -1 = no change
  trip: boolean;            // tripped over a low obstacle this tick
  slam: number;             // hardest impact of the tick while diving, rolling or sliding on the ground: closing speed, m/s; 0 = none. Compare with dive.stunFrac / koFrac x playerSpeed(h)
  rollBlocked: boolean;     // a roll ran into a wall at roll.blockedFrac x playerSpeed or more (disarm chance CONFIG.disarm.rollBlockedChance). Once per impact: a roll does not drive into the wall again
  hit: MoveContact;         // the deepest contact of the tick (kind 'none' when nothing was touched), impact or not
}
/** One contact found by probeCircle. */
export interface MoveContact {
  kind: 'none' | 'building' | 'car' | 'tree' | 'furniture' | 'edge' | 'surf'; // 'edge' = the world boundary; 'surf' = the edge of a raised surface (never from probeCircle)
  id: number;               // building / car / tree id, index in World.surf for 'surf', -1 otherwise
  nx: number; nz: number;   // unit normal pointing from the obstacle to the circle
  depth: number;            // penetration, m (of the radius the probe was given: stepPlayer2's includes the skin)
  top: number;              // height of the obstacle's top, m (decides stand-against / trip / wall); Infinity for the world edge
}
export const newMoveContact = (): MoveContact => ({ kind: 'none', id: -1, nx: 0, nz: 0, depth: 0, top: 0 });
export const newMoveOut = (): MoveOut => ({ started: -1, trip: false, slam: 0, rollBlocked: false, hit: newMoveContact() });

const V2_DEFAULTS: MoveV2 = { vx: 0, vz: 0, mode: 0, mt: 0, dirQ: 0, stam: 1, stamT: 0, rollBuf: 0, rollCd: 0, sprintT: 0, spd: 1, mods: 0, ph: 0 };
/** Number of values packMove writes: x, z, then the MoveV2 fields in declaration order. */
export const MOVE_N = 15;
/** A fresh v2 state standing still at the origin. */
export function makeMoveState(h: number): MoveState2 {
  return { x: 0, z: 0, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0, ...V2_DEFAULTS, braceT: 0, downT: 0 };
}
/** Fills in whichever v2 fields are missing (in place, the knock ledger too) and returns the same object typed as MoveState2. Present fields are never touched. */
export function ensureMoveV2(p: MoveState): MoveState2 {
  const q = p as MoveState2; let k: keyof MoveV2;
  for (k in V2_DEFAULTS) if (q[k] === undefined) q[k] = V2_DEFAULTS[k];
  if (q.braceT === undefined) q.braceT = 0;
  if (q.downT === undefined) q.downT = 0;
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
/**
 * How much longer than move.accelTime / brakeTime a body of height h takes to reach its run and to stop from it:
 * (h / refHeight) x runSpeed / playerSpeed(h), which is (h / refHeight)^(1 - speedExponent) below player.maxSpeed
 * (0.40 at 0.1524 m, 1.14 at 2.4 m, 3.3 at 39 m, 7.9 at 392 m). The distance either takes is then the same number of
 * body lengths at every size. Exact operations only (playerSpeed keeps v1's arithmetic).
 */
export const inertiaScale = (h: number): number => (h / CONFIG.player.refHeight) * (CONFIG.player.runSpeed / playerSpeed(h));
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

// ---- scratch (single thread; nothing below is re-entrant) and the constants this code shares with World.collideCircle
const NEAR: Nearby = { b: [], c: [], t: [] };
const ON = { e: 0, x: 0, z: 0, s: 0 };
interface EdgeGeom { ax: number; az: number; len: number; tx: number; tz: number; nx: number; nz: number }
const EDGE: EdgeGeom = { ax: 0, az: 0, len: 0, tx: 0, tz: 0, nx: 0, nz: 0 }, EDGE2: EdgeGeom = { ax: 0, az: 0, len: 0, tx: 0, tz: 0, nx: 0, nz: 0 };
const WALL = { b: 0, e: 0, s: 0 };
const POS = { x: 0, z: 0 };
const OPTS: CollideOpts = { destroyed: undefined, rampage: false, hits: undefined };
const CT = newMoveContact(), OUT = newMoveOut();
const TALLEST = { w: null as World | null, h: 0 };
const SURF_RAMP = SURFACE_KINDS.indexOf('ramp');
const EPS = 1e-6;                              // m: closer than this to an outline, a direction is taken from the edge instead (as collideCircle)
const CAR_MIN_H = 0.19, CAR_MAX_H = 5;         // m: character heights a parked car is solid for (shorter ones walk under it, taller ones over it)
const TREE_MAX_H = 8, TREE_R = 0.3, TREE_TOP = 0.6; // trees are solid up to this character height, m; trunk radius, m; trunk top as a share of the tree's height
const SUB_MIN = 0.03, SUB_FRAC = 0.9;          // longest sub-step: max(SUB_MIN m, SUB_FRAC x radius), v1's rule
/** v1's cover rules, which stepPlayer carries as bare numbers. */
const COVER = {
  wallFrac: 0.75,                              // x height: a lower wall is too short to hide behind
  reachMin: 0.5, reachFrac: 1.6,               // a wall is taken from max(reachMin m, reachFrac x height) + radius away
  leaveDot: 0.65, leaveStick: 0.5,             // pushing the stick this far, this much away from the wall, leaves cover
  sameWallDot: 0.85,                           // two outline segments this well aligned are one wall to slide along
  peekFrac: 1.7,                               // x radius: how far past the end of the wall a peek leans out
  gap: 0.01,                                   // m between the body and the wall
  blockedFrac: 0.8,                            // x radius: pushed further than this at its place on the wall, something else stands there
};

function contact(out: MoveContact, kind: MoveContact['kind'], id: number, nx: number, nz: number, depth: number, top: number) {
  if (depth <= out.depth) return;
  out.kind = kind; out.id = id; out.nx = nx; out.nz = nz; out.depth = depth; out.top = top;
}
/** World.edge with exact arithmetic and no allocation: start point, length, unit tangent and outward unit normal of edge e. */
function edgeOf(b: Building, e: number, o: EdgeGeom): EdgeGeom {
  const p = b.pts, j = e + 1 === b.n ? 0 : e + 1;
  o.ax = p[e * 2]; o.az = p[e * 2 + 1];
  const dx = p[j * 2] - o.ax, dz = p[j * 2 + 1] - o.az;
  o.len = Math.sqrt(dx * dx + dz * dz) || EPS; o.tx = dx / o.len; o.tz = dz / o.len; o.nx = o.tz * b.sign; o.nz = -o.tx * b.sign;
  return o;
}
function probeBox(b: Box, x: number, z: number, r: number, h: number, kind: 'car' | 'furniture', id: number, out: MoveContact) {
  if (h <= b.clear) return;                    // short enough to walk under it
  const dx = x - b.x, dz = z - b.z, lu = dx * b.ux + dz * b.uz, lv = -dx * b.uz + dz * b.ux;
  const cu = lu < -b.hu ? -b.hu : lu > b.hu ? b.hu : lu, cv = lv < -b.hv ? -b.hv : lv > b.hv ? b.hv : lv;
  const pu = lu - cu, pv = lv - cv, d = Math.sqrt(pu * pu + pv * pv);
  if (d >= r) return;
  let nu: number, nv: number, depth = r - d;
  if (d > EPS) { nu = pu / d; nv = pv / d; }
  else { // the centre is inside the box: out through the nearest face, as collideBox
    const eu = b.hu - Math.abs(lu), ev = b.hv - Math.abs(lv);
    if (eu < ev) { nu = lu < 0 ? -1 : 1; nv = 0; depth = r + eu; } else { nu = 0; nv = lv < 0 ? -1 : 1; depth = r + ev; }
  }
  contact(out, kind, id, nu * b.ux - nv * b.uz, nu * b.uz + nv * b.ux, depth, b.h);
}
function probeInterior(world: World, b: Building, x: number, z: number, r: number, h: number, out: MoveContact) {
  const it = world.getInterior(b), rr = r + CONFIG.interior.wall / 2;
  for (let i = 0; i < it.walls.length; i++) {
    const w = it.walls[i], dx = w.bx - w.ax, dz = w.bz - w.az, l2 = dx * dx + dz * dz || 1e-9;
    let t = ((x - w.ax) * dx + (z - w.az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - (w.ax + dx * t), ez = z - (w.az + dz * t), d = Math.sqrt(ex * ex + ez * ez);
    if (d >= rr) continue;
    if (d > EPS) contact(out, 'building', b.id, ex / d, ez / d, rr - d, b.h);
    else { const l = Math.sqrt(l2); contact(out, 'building', b.id, dz / l, -dx / l, rr - d, b.h); }
  }
  for (let i = 0; i < it.boxes.length; i++) probeBox(it.boxes[i], x, z, r, h, 'furniture', b.id, out);
}
/**
 * Classifies what a circle of radius r (a character h metres tall) touches at (x, z) WITHOUT moving it: writes the
 * deepest contact into `out` and returns true if there is one. stepPlayer2 calls it at the ATTEMPTED position of a
 * sub-step, BEFORE World.collideCircle pushes the circle out, with r = playerRadius(h) + move.skinFrac x h (the skin
 * makes a grazing touch a contact of positive depth instead of a rounding accident). Same solids and the same rules as
 * World.collideCircle (interiors, parked cars only for 0.19 <= h <= 5, trees only for h <= 8, destroyed buildings
 * skipped and, with `rampage`, the buildings a rampaging character of that height walks through), found through
 * World.gather so the order is fixed: of two equally deep contacts the first one stays (buildings by id, then cars,
 * trees, the edge). `top` is the building height (also for the walls of an interior), the car / furniture box height,
 * 0.6 x the tree height, or Infinity for the world edge. Furniture reports the id of its building.
 */
export function probeCircle(world: World, x: number, z: number, r: number, h: number, destroyed: Set<number>, out: MoveContact, rampage = false): boolean {
  out.kind = 'none'; out.id = -1; out.nx = 0; out.nz = 0; out.depth = 0; out.top = 0;
  world.gather(x - r, z - r, x + r, z + r, NEAR);
  for (let i = 0; i < NEAR.b.length; i++) {
    const id = NEAR.b[i]; if (destroyed.has(id)) continue;
    const b = world.buildings[id];
    if (x + r < b.minX || x - r > b.maxX || z + r < b.minZ || z - r > b.maxZ) continue;
    if (rampage && h > b.h) continue;
    if (world.isEnterable(b, h)) { probeInterior(world, b, x, z, r, h, out); continue; }
    const d = world.closestOnOutline(b, x, z, ON);
    if (world.pointInBuilding(b, x, z)) { edgeOf(b, ON.e, EDGE); contact(out, 'building', id, EDGE.nx, EDGE.nz, r + d, b.h); }
    else if (d >= r) continue;
    else if (d > EPS) contact(out, 'building', id, (x - ON.x) / d, (z - ON.z) / d, r - d, b.h);
    else { edgeOf(b, ON.e, EDGE); contact(out, 'building', id, EDGE.nx, EDGE.nz, r - d, b.h); }
  }
  if (h >= CAR_MIN_H && h <= CAR_MAX_H) for (let i = 0; i < NEAR.c.length; i++) probeBox(world.cars[NEAR.c[i]], x, z, r, h, 'car', NEAR.c[i], out);
  if (h <= TREE_MAX_H) for (let i = 0; i < NEAR.t.length; i++) {
    const t = world.trees[NEAR.t[i]], dx = x - t.x, dz = z - t.z, d = Math.sqrt(dx * dx + dz * dz), rr = r + TREE_R;
    if (d < rr && d > EPS) contact(out, 'tree', NEAR.t[i], dx / d, dz / d, rr - d, t.h * TREE_TOP);
  }
  const dc = Math.sqrt(x * x + z * z), lim = world.radius - r;
  if (dc > lim && dc > EPS) contact(out, 'edge', -1, -x / dc, -z / dc, dc - lim, Infinity);
  return out.kind !== 'none';
}
/** True when the point is inside the footprint of a building that is solid for this character (not destroyed, not walked through in a rampage, and not enterable unless `rooms` asks for those too). */
function inSolid(world: World, x: number, z: number, h: number, destroyed: Set<number>, rampage: boolean, rooms = false): boolean {
  world.gather(x, z, x, z, NEAR);
  for (let i = 0; i < NEAR.b.length; i++) {
    const id = NEAR.b[i]; if (destroyed.has(id)) continue;
    const b = world.buildings[id];
    if ((rampage && h > b.h) || (!rooms && world.isEnterable(b, h))) continue;
    if (world.pointInBuilding(b, x, z)) return true;
  }
  return false;
}
/** True when segments AB and CD cross at a point strictly inside both (touching at an end does not count). */
function segCross(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const ex = bx - ax, ez = bz - az, fx = dx - cx, fz = dz - cz;
  const d1 = ex * (cz - az) - ez * (cx - ax), d2 = ex * (dz - az) - ez * (dx - ax);
  const d3 = fx * (az - cz) - fz * (ax - cx), d4 = fx * (bz - cz) - fz * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
/**
 * True when the centre's move from (x0, z0) to (x1, z1) crosses something solid for this character: the outline of a
 * solid building, an interior wall of an enterable one (outer walls included, so not through a wall beside a door),
 * or passes through a parked car's box it did not start in. The NO TUNNELLING rule of the contract.
 */
function crosses(world: World, x0: number, z0: number, x1: number, z1: number, h: number, destroyed: Set<number>, rampage: boolean): boolean {
  world.gather(Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), NEAR);
  for (let i = 0; i < NEAR.b.length; i++) {
    const id = NEAR.b[i]; if (destroyed.has(id)) continue;
    const b = world.buildings[id];
    if (rampage && h > b.h) continue;
    if (world.isEnterable(b, h)) {
      const W = (b.interior ?? world.getInterior(b)).walls;
      for (let k = 0; k < W.length; k++) if (segCross(x0, z0, x1, z1, W[k].ax, W[k].az, W[k].bx, W[k].bz)) return true;
      continue;
    }
    const p = b.pts;
    for (let e = 0; e < b.n; e++) { const j = e + 1 === b.n ? 0 : e + 1; if (segCross(x0, z0, x1, z1, p[e * 2], p[e * 2 + 1], p[j * 2], p[j * 2 + 1])) return true; }
  }
  if (h >= CAR_MIN_H && h <= CAR_MAX_H) for (let i = 0; i < NEAR.c.length; i++) {
    const c = world.cars[NEAR.c[i]]; if (h <= c.clear) continue;
    // Liang-Barsky in the box's frame: the open interval of the segment inside the box
    const ax = x0 - c.x, az = z0 - c.z, u0 = ax * c.ux + az * c.uz, v0 = -ax * c.uz + az * c.ux;
    const dx = x1 - x0, dz = z1 - z0, du = dx * c.ux + dz * c.uz, dv = -dx * c.uz + dz * c.ux;
    if (Math.abs(u0) < c.hu && Math.abs(v0) < c.hv) continue;   // started in it: leaving is allowed
    let t0 = 0, t1 = 1;
    if (du === 0) { if (Math.abs(u0) >= c.hu) continue; } else { const a = (-c.hu - u0) / du, b = (c.hu - u0) / du; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    if (dv === 0) { if (Math.abs(v0) >= c.hv) continue; } else { const a = (-c.hv - v0) / dv, b = (c.hv - v0) / dv; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    if (t0 < t1) return true;
  }
  return false;
}
/** Distance from a point to the footprint of a raised surface, 0 on it. */
function surfDist(f: SurfaceFeature, x: number, z: number): number {
  const dx = x - f.x, dz = z - f.z, lu = dx * f.ux + dz * f.uz, lv = -dx * f.uz + dz * f.ux;
  const pu = lu < -f.hu ? lu + f.hu : lu > f.hu ? lu - f.hu : 0, pv = lv < -f.hv ? lv + f.hv : lv > f.hv ? lv - f.hv : 0;
  return Math.sqrt(pu * pu + pv * pv);
}
/**
 * The edge of a raised surface (World.surf) that a circle of radius r meets moving from (x0, z0) to (x1, z1): clear of
 * the footprint before, on it after. Writes the deepest such edge into `out` (kind 'surf', its normal, `top` = the
 * feature's height at the edge) and returns true if there is one. See RAISED SURFACES in the contract.
 */
function surfEdge(world: World, x0: number, z0: number, x1: number, z1: number, r: number, out: MoveContact): boolean {
  out.kind = 'none'; out.id = -1; out.nx = 0; out.nz = 0; out.depth = 0; out.top = 0;
  const S = world.surf;
  for (let i = 0; i < S.length; i++) {
    const f = S[i]; if (surfDist(f, x0, z0) < r) continue;   // already on it or touching it: no new edge
    const dx = x1 - f.x, dz = z1 - f.z, lu = dx * f.ux + dz * f.uz, lv = -dx * f.uz + dz * f.ux;
    const cu = lu < -f.hu ? -f.hu : lu > f.hu ? f.hu : lu, cv = lv < -f.hv ? -f.hv : lv > f.hv ? f.hv : lv;
    const pu = lu - cu, pv = lv - cv, d = Math.sqrt(pu * pu + pv * pv);
    if (d >= r || d <= EPS) continue;                         // not reached; or the centre jumped onto it, which a sub-step (< r) cannot do
    contact(out, 'surf', i, (pu * f.ux - pv * f.uz) / d, (pu * f.uz + pv * f.ux) / d, r - d, f.kind === SURF_RAMP ? (f.h * (cu + f.hu)) / (2 * f.hu) : f.h);
  }
  return out.kind !== 'none';
}
/** Height of the tallest building of a world (cached for the last world asked about), m: a body more than 1 / COVER.wallFrac times as tall finds no cover anywhere, and skips the search. */
function tallestIn(world: World): number {
  if (TALLEST.w !== world) {
    let t = 0; const B = world.buildings; for (let i = 0; i < B.length; i++) if (B[i].h > t) t = B[i].h;
    TALLEST.w = world; TALLEST.h = t;
  }
  return TALLEST.h;
}
/** World.nearestWall (the wall a character could take cover against) without allocation, candidates in World.gather order. Writes WALL. */
function findWall(world: World, x: number, z: number, reach: number, h: number, destroyed: Set<number>): boolean {
  if (tallestIn(world) < h * COVER.wallFrac) return false;    // the same answer as the search below; at 392 m on Boise that search gathers a 740 m square every tick
  let best = Infinity;
  world.gather(x - reach, z - reach, x + reach, z + reach, NEAR);
  for (let i = 0; i < NEAR.b.length; i++) {
    const id = NEAR.b[i]; if (destroyed.has(id)) continue;
    const b = world.buildings[id];
    if (b.h < h * COVER.wallFrac) continue;
    if (x + reach < b.minX || x - reach > b.maxX || z + reach < b.minZ || z - reach > b.maxZ) continue;
    if (world.pointInBuilding(b, x, z)) continue;
    const d = world.closestOnOutline(b, x, z, ON);
    if (d < reach && d < best) { best = d; WALL.b = id; WALL.e = ON.e; WALL.s = ON.s; }
  }
  return best < Infinity;
}
/**
 * Cover as stepPlayer does it (same rules and constants; exact arithmetic, and the hop onto a neighbouring wall
 * segment is a loop instead of a restart of the step), with one repair: a wall is left when it is lower than
 * wallFrac of the body, the height from which it is taken. `speed` is the walking speed along the wall before
 * player.coverSpeedFactor. Returns true when the character is in cover after it: it has then been placed on the wall
 * and its velocity is its slide along it.
 */
function coverStep(p: MoveState2, inp: InputCmd, dt: number, world: World, destroyed: Set<number>, r: number, speed: number, wx: number, wz: number, mag: number): boolean {
  const P = CONFIG.player, h = p.h; let cov = p.cover;
  if (cov) {
    // v1 leaves a wall lower than the body, yet takes one from wallFrac of it: between the two it took cover and left it on alternate ticks. Here one rule does both
    if (!inp.cover || destroyed.has(cov.b) || world.buildings[cov.b].h < h * COVER.wallFrac || p.rampage) cov = p.cover = null;
  } else if (inp.cover && !p.rampage) {
    if (findWall(world, p.x, p.z, Math.max(COVER.reachMin, h * COVER.reachFrac) + r, h, destroyed) && edgeOf(world.buildings[WALL.b], WALL.e, EDGE).len > r * 2) cov = p.cover = { b: WALL.b, e: WALL.e, s: WALL.s };
  }
  if (!cov) return false;
  const bl = world.buildings[cov.b], E = EDGE;
  for (let hops = 0; ; hops++) {
    edgeOf(bl, cov.e, E);
    if (wx * E.nx + wz * E.nz > COVER.leaveDot && mag > COVER.leaveStick) { p.cover = null; return false; }
    if (hops === bl.n) break;
    // walls are often several nearly collinear segments: keep sliding onto the next one instead of "peeking" into it
    if (cov.s > E.len) { const ne = cov.e + 1 === bl.n ? 0 : cov.e + 1; edgeOf(bl, ne, EDGE2); if (EDGE2.tx * E.tx + EDGE2.tz * E.tz > COVER.sameWallDot) { cov.s -= E.len; cov.e = ne; continue; } }
    else if (cov.s < 0) { const pe = cov.e === 0 ? bl.n - 1 : cov.e - 1; edgeOf(bl, pe, EDGE2); if (EDGE2.tx * E.tx + EDGE2.tz * E.tz > COVER.sameWallDot) { cov.s += EDGE2.len; cov.e = pe; continue; } }
    break;
  }
  const peekMax = r * COVER.peekFrac, off = r + COVER.gap, along = wx * E.tx + wz * E.tz, s0 = cov.s;
  const s = cov.s = clamp(s0 + along * speed * P.coverSpeedFactor * dt, -peekMax, E.len + peekMax);
  POS.x = E.ax + E.tx * s + E.nx * off; POS.z = E.az + E.tz * s + E.nz * off;
  const tx = POS.x, tz = POS.z;
  OPTS.destroyed = destroyed; OPTS.rampage = false; OPTS.hits = undefined;
  world.collideCircle(POS, r, h, OPTS);
  const ox = POS.x - tx, oz = POS.z - tz;
  if (Math.sqrt(ox * ox + oz * oz) > r * COVER.blockedFrac) {
    cov.s = clamp(s, 0, E.len);
    POS.x = E.ax + E.tx * cov.s + E.nx * off; POS.z = E.az + E.tz * cov.s + E.nz * off;
  }
  p.peek = s < 0 ? -1 : s > E.len ? 1 : 0;
  p.moving = Math.abs(along) * P.coverSpeedFactor * (inp.sneak ? P.sneakFactor : 1);
  p.x = POS.x; p.z = POS.z;
  // the body leaves cover with the speed it had along the wall, not from a standstill; a jump back from a blocked peek is a placement, not a speed
  const want = Math.abs(along * speed * P.coverSpeedFactor), slide = clamp((cov.s - s0) / dt, -want, want); p.vx = E.tx * slide; p.vz = E.tz * slide;
  return true;
}
/** Ground friction: takes `dec` m/s off the speed, down to a dead stop. */
function brake(p: MoveState2, dec: number) {
  const sp = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
  if (sp <= dec) { p.vx = 0; p.vz = 0; } else { const k = (sp - dec) / sp; p.vx *= k; p.vz *= k; }
}
/**
 * Puts the character on the ground with the velocity it has: for `ticks`, stretched to the time its slide needs to
 * stop, and never past min(down.maxTicks, knock.maxDownInWindow - getupTicks) counted from the first step of the
 * knockdown (the get-up after it is helpless too). A character that is already down keeps the longer of the two times.
 */
function fall(p: MoveState2, ticks: number, ps: number) {
  const M = CONFIG.move, cap = Math.min(M.down.maxTicks, M.knock.maxDownInWindow - M.getupTicks), dec = M.down.frictionFrac * ps * DT;
  const t = Math.max(ticks, dec > 0 ? Math.ceil(Math.sqrt(p.vx * p.vx + p.vz * p.vz) / dec) : 0);
  if (p.mode === MODE.down) p.mt = Math.max(p.mt, Math.min(t, cap - (p.downT ?? 0)));
  else { p.mode = MODE.down; p.mt = Math.min(t, cap); p.downT = 0; }
  p.sprintT = 0;
}
/** An impact (closing speed c m/s into contact `ct`): the event it causes, by mode and by the height of the obstacle. */
function impact(p: MoveState2, ct: MoveContact, c: number, ps: number, o: MoveOut) {
  const M = CONFIG.move, mode = p.mode;
  if (ct.top < stepHeight(p.h)) return;        // lower than a step: only stood against
  if (mode === MODE.down) { if (c > o.slam) o.slam = c; return; }
  if (ct.top <= kneeHeight(p.h)) {             // a low obstacle trips whoever is fast enough
    if (p.rampage || (mode !== MODE.roll && mode !== MODE.dive && !(mode === MODE.normal && Math.sqrt(p.vx * p.vx + p.vz * p.vz) >= M.trip.minSpeedFrac * ps))) return;
    p.vx *= M.trip.keepFrac; p.vz *= M.trip.keepFrac;
    fall(p, M.trip.downTicks, ps); o.trip = true; o.started = MODE.down;
  } else if (mode === MODE.dive) {
    if (c > o.slam) o.slam = c;
    const ko = c >= M.dive.koFrac * ps;
    if (!ko && c < M.dive.stunFrac * ps) return;
    p.mode = ko ? MODE.ko : MODE.stun; p.mt = ko ? M.dive.koTicks : M.dive.stunTicks; o.started = p.mode;
    const k = (1 + M.dive.bounce) * c; p.vx += k * ct.nx; p.vz += k * ct.nz; // thrown back off the wall
  } else if (mode === MODE.roll) {
    if (c > o.slam) o.slam = c;
    if (c >= M.roll.blockedFrac * ps) o.rollBlocked = true;
  }
}
/**
 * The WADE of the contract: puts POS where the velocity left after the contacts takes the centre from (x, z) in `sdt`
 * (clamped to the world edge), and returns false if that is inside a footprint (rooms included) or the way there
 * crosses one: then the sub-step does not happen.
 */
function wade(world: World, x: number, z: number, sdt: number, p: MoveState2, r: number, destroyed: Set<number>): boolean {
  POS.x = x + p.vx * sdt; POS.z = z + p.vz * sdt;
  const dc = Math.sqrt(POS.x * POS.x + POS.z * POS.z), edge = world.radius - r;
  if (dc > edge) { POS.x *= edge / dc; POS.z *= edge / dc; }
  return !inSolid(world, POS.x, POS.z, p.h, destroyed, p.rampage, true) && !crosses(world, x, z, POS.x, POS.z, p.h, destroyed, p.rampage);
}
/** (7) and (8) of the contract: moves the body by its velocity in sub-steps, probing each attempted position before the v1 push-out. */
function moveBody(p: MoveState2, dt: number, world: World, destroyed: Set<number>, r: number, ps: number, rampageHits: number[] | undefined, o: MoveOut) {
  const M = CONFIG.move, h = p.h, lim = Math.max(SUB_MIN, r * SUB_FRAC), top = Math.min(CONFIG.player.maxSpeed, (M.maxSubsteps * lim) / dt);
  let sp = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
  if (sp > top) { p.vx *= top / sp; p.vz *= top / sp; sp = top; }
  const n = Math.max(1, Math.min(M.maxSubsteps, Math.ceil((sp * dt) / lim))), sdt = dt / n, probeR = r + M.skinFrac * h, hit = o.hit;
  let x = p.x, z = p.z;
  OPTS.destroyed = destroyed; OPTS.rampage = p.rampage; OPTS.hits = rampageHits;
  for (let i = 0; i < n; i++) {
    const ax = x + p.vx * sdt, az = z + p.vz * sdt;
    if (probeCircle(world, ax, az, probeR, h, destroyed, CT, p.rampage)) {
      if (CT.depth > hit.depth) { hit.kind = CT.kind; hit.id = CT.id; hit.nx = CT.nx; hit.nz = CT.nz; hit.depth = CT.depth; hit.top = CT.top; }
      let c = -(p.vx * CT.nx + p.vz * CT.nz);
      if (c >= M.impactFrac * ps) { impact(p, CT, c, ps, o); c = -(p.vx * CT.nx + p.vz * CT.nz); }
      if (c > 0) { p.vx += c * CT.nx; p.vz += c * CT.nz; } // what points into the obstacle is lost; the rest slides along it
    }
    if (p.mode !== MODE.down && surfEdge(world, x, z, ax, az, probeR, CT) && CT.top >= stepHeight(h) && CT.top <= kneeHeight(h)) {
      const c = -(p.vx * CT.nx + p.vz * CT.nz);                // a raised edge only trips: it takes nothing else off the velocity
      if (c >= M.impactFrac * ps) impact(p, CT, c, ps, o);
    }
    POS.x = ax; POS.z = az;
    if (world.collideCircle(POS, r, h, OPTS) && !inSolid(world, x, z, h, destroyed, p.rampage)) {
      const ex = POS.x - ax, ez = POS.z - az;
      if (ex * ex + ez * ez > r * r || inSolid(world, POS.x, POS.z, h, destroyed, p.rampage)) {
        // not a contact any more: the push-out THREW the body (it does not fit where it stands, or it was squeezed
        // into another building). It wades instead: to where the velocity it has left takes its centre, if that is
        // open ground inside the world (never a room: indoors the walls are thinner than a step); otherwise this
        // sub-step did not happen.
        if (!wade(world, x, z, sdt, p, r, destroyed)) { p.vx = 0; p.vz = 0; break; }
      } else if (crosses(world, x, z, POS.x, POS.z, h, destroyed, p.rampage) && !wade(world, x, z, sdt, p, r, destroyed)) { p.vx = 0; p.vz = 0; break; }
      // (a body that started this sub-step overlapping solids can be pushed out through the far side of a small one: it wades instead)
    }
    x = POS.x; z = POS.z;
  }
  const dx = x - p.x, dz = z - p.z;
  p.moving = Math.sqrt(dx * dx + dz * dz) / dt / Math.max(0.001, ps);
  p.x = x; p.z = z;
}
/**
 * v2 movement step: one command, one step of `dt` (always DT). The contract is the block above. `out` is reset and
 * filled when given. `rampageHits` collects the buildings a rampaging character walked into, as in stepPlayer.
 */
export function stepPlayer2(p: MoveState2, inp: InputCmd, dt: number, world: World, destroyed: Set<number>, rampageHits?: number[], out?: MoveOut): void {
  const M = CONFIG.move, P = CONFIG.player, S = M.stamina, o = out ?? OUT, hit = o.hit;
  o.started = -1; o.trip = false; o.slam = 0; o.rollBlocked = false;
  hit.kind = 'none'; hit.id = -1; hit.nx = 0; hit.nz = 0; hit.depth = 0; hit.top = 0;
  const h = p.h, r = playerRadius(h), ps = playerSpeed(h);
  p.yaw = inp.yaw; p.peek = 0;

  // (1) timers; the knock ledger counts with them
  if (p.mt > 0) p.mt--;
  if (p.stamT > 0) p.stamT--;
  if (p.rollBuf > 0) p.rollBuf--;
  if (p.rollCd > 0) p.rollCd--;
  if (p.mode === MODE.down) p.downT = (p.downT ?? 0) + 1; else if (p.braceT! > 0) p.braceT!--;
  // (2) the press is honoured in this step and in the bufferTicks steps after it
  if (inp.roll) p.rollBuf = M.roll.bufferTicks + 1;

  // stick -> world-space wish direction; its length is the stick deflection, at most 1
  let mx = clamp(inp.mx, -1, 1), my = clamp(inp.my, -1, 1), mag = Math.sqrt(mx * mx + my * my);
  if (mag > 1) { mx /= mag; my /= mag; mag = 1; }
  const sy = dsin(p.yaw), cy = dcos(p.yaw), wx = cy * mx - sy * my, wz = -sy * mx - cy * my;
  const ramp = inp.rampage && h >= CONFIG.rampage.minHeight, rooted = (p.mods & MM.rooted) !== 0;

  // (3) mode transitions: a timer that ran out, then a buffered roll request
  if (p.mode !== MODE.normal && p.mt === 0) {
    const was = p.mode;
    if (was === MODE.roll || was === MODE.getup || was === MODE.stun) p.mode = MODE.normal;
    else { p.mode = MODE.getup; p.mt = M.getupTicks; }
    if (was === MODE.roll || was === MODE.dive) p.rollCd = M.roll.cooldownTicks;
    if (was === MODE.down) p.braceT = M.getupTicks + Math.max(M.knock.bracedTicks, M.knock.windowTicks - M.knock.maxDownInWindow);
    o.started = p.mode;
  }
  if (p.mode === MODE.normal && p.rollBuf > 0 && p.rollCd === 0 && p.cover === null && !ramp && !rooted) {
    const dive = p.sprintT >= M.dive.minSprintTicks && p.stam >= M.dive.cost;
    if (dive || p.stam >= M.roll.cost) {
      let hx = -sy, hz = -cy;                  // no stick: straight ahead
      if (mag >= M.roll.stickMin) { hx = wx / mag; hz = wz / mag; }
      p.dirQ = Math.round(datan2(-hx, -hz) * 1024); // the heading is what dirQ says, so it survives the wire as an integer
      hx = -dsin(p.dirQ / 1024); hz = -dcos(p.dirQ / 1024);
      const sp = Math.min(P.maxSpeed, Math.max(ps * p.spd * (dive ? M.dive.speedFrac : M.roll.speedFrac), p.vx * hx + p.vz * hz));
      p.vx = hx * sp; p.vz = hz * sp;
      p.stam -= dive ? M.dive.cost : M.roll.cost; p.stamT = S.regenDelayTicks;
      p.mode = dive ? MODE.dive : MODE.roll; p.mt = dive ? M.dive.airTicks + M.dive.slideTicks : M.roll.ticks; p.rollBuf = 0;
      o.started = p.mode;
    }
  }
  p.rampage = ramp && p.mode === MODE.normal;   // only on the feet: nothing slides or rolls through a building
  if (p.mode !== MODE.normal) p.cover = null;

  // (4) velocity from the mode, with (6) cover first: on a wall the velocity is the slide along it, set there
  let covered = false, sprinting = false;
  if (p.mode === MODE.normal) {
    const slow = p.spd * (inp.sneak ? P.sneakFactor : 1);
    covered = (p.cover !== null || inp.cover) && coverStep(p, inp, dt, world, destroyed, r, rooted ? 0 : ps * slow, wx, wz, mag);
    if (!covered) {
      sprinting = inp.sprint === true && my >= M.sprintStick && !inp.sneak && !rooted && p.stam > 0 && (p.mods & MM.noSprint) === 0 && p.rollCd <= M.roll.cooldownTicks - M.roll.recoveryTicks;
      let top = ps * slow;
      if (sprinting) top *= M.sprintMult * ((p.mods & MM.energy) !== 0 ? CONFIG.effects.energy.sprintMult : 1);
      if (top > P.maxSpeed) top = P.maxSpeed;
      if (rooted) top = 0;
      // drunk drift: the heading weaves from side to side with the phase (a triangle wave, -1..1 over 64 steps)
      const tri = ((p.ph < 32 ? p.ph : 64 - p.ph) - 16) / 16, drift = CONFIG.effects.alcohol.driftFrac[drunkLevel(p.mods)] * tri;
      const tx = (wx - wz * drift) * top, tz = (wz + wx * drift) * top;
      const dvx = tx - p.vx, dvz = tz - p.vz, dv = Math.sqrt(dvx * dvx + dvz * dvz), step = (ps / ((top > 0 && mag > 0 ? M.accelTime : M.brakeTime) * inertiaScale(h))) * dt;
      if (dv <= step) { p.vx = tx; p.vz = tz; } else { p.vx += (dvx / dv) * step; p.vz += (dvz / dv) * step; }
    }
  } else if (p.mode !== MODE.roll && !(p.mode === MODE.dive && p.mt > M.dive.slideTicks)) brake(p, M.down.frictionFrac * ps * dt);

  // (5) stamina
  if (sprinting) {
    p.stam -= S.sprintPerSec * ((p.mods & MM.energy) !== 0 ? CONFIG.effects.energy.staminaDrainMult : 1) * dt; p.stamT = S.regenDelayTicks;
    if (p.sprintT < 255) p.sprintT++;
  } else {
    p.sprintT = 0;
    if (p.stamT === 0 && p.stam < 1) p.stam = Math.min(1, p.stam + S.regenPerSec * dt);
  }
  if (p.stam <= 0) { p.stam = 0; p.mods |= MM.noSprint; }
  else if ((p.mods & MM.noSprint) !== 0 && p.stam > S.exhaustedUntil) p.mods &= ~MM.noSprint;

  // (7), (8)
  if (!covered) moveBody(p, dt, world, destroyed, r, ps, rampageHits, o);
  OPTS.destroyed = undefined; OPTS.hits = undefined;
  // (9)
  p.ph = (p.ph + 1) & 63;
}
/**
 * Server only: knocks a character down with launch velocity (vx, vz) m/s (capped at knock.maxSpeedFrac x playerSpeed)
 * for `ticks` (clamped to move.down.minTicks .. maxTicks, then stretched to the time the slide needs to stop). Leaves
 * cover, cancels roll / dive / stun / a get-up from a dive, sets mode = down. A character that is already down is
 * pushed and may stay down longer, within the anti-lock cap. Returns false and changes nothing when the character is
 * braced (it has just been down: knockBraced; or a system holds MM.braced), already knocked out, or rampaging, and
 * for a velocity or a tick count that is not a finite number. The owner's client learns of it from MeSnap.mv and the
 * `kd` event. Call it between steps (the knockdown system's `tick`), not from inside one.
 */
export function applyKnock(p: MoveState2, vx: number, vz: number, ticks: number): boolean {
  const D = CONFIG.move.down;
  if (knockBraced(p) || p.mode === MODE.ko || p.rampage) return false;
  const sp = Math.sqrt(vx * vx + vz * vz);
  if (!(sp < Infinity) || !(ticks - ticks === 0)) return false;
  const ps = playerSpeed(p.h), top = Math.min(CONFIG.player.maxSpeed, CONFIG.move.knock.maxSpeedFrac * ps);
  p.vx = sp > top ? (vx * top) / sp : vx; p.vz = sp > top ? (vz * top) / sp : vz;
  fall(p, Math.max(D.minTicks, Math.min(D.maxTicks, Math.round(ticks))), ps);
  p.cover = null; p.peek = 0; p.rollBuf = 0;
  return true;
}
/** True while applyKnock refuses because the character has just been down (the anti-lock brace) or a system holds MM.braced: for the HUD, and for a caller that wants to know before it works out a strike. */
export const knockBraced = (p: MoveState): boolean => ((p.mods ?? 0) & MM.braced) !== 0 || (p.braceT ?? 0) > 0;
