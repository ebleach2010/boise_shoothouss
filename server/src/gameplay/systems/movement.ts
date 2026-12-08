/**
 * movement (Build 2, CONFIG.features.move2): what the server does with what stepPlayer2 (shared/src/sim.ts) reports,
 * and what the wire carries of the v2 character. Owns
 *  - the consequences of a step (postMove, right after core ran stepPlayer2 for one command of a player on foot):
 *      trip over a low obstacle      -> move.trip.damageFrac of max health through damageExact (CAUSE.slam), `kd` (cause 'trip')
 *      a dive slammed into a wall    -> stun or knock-out: move.dive.slamDamageFrac through damageExact (CAUSE.slam), `kd` (cause 'slam')
 *    a slam while already down (a knocked body sliding into a wall) is information only, as sim.ts says;
 *  - a new life starts standing, at rest, with full stamina and no knock history (onSpawn);
 *  - a rider is not a walker: while in a vehicle the v2 velocity is held at zero and the mode at normal, so nobody
 *    steps out of a car with the speed it had when it got in (playerPost);
 *  - boarding from the street, `enter` and `seat` (chassis: pick a vehicle and a seat) alike, is refused (deny `busy`)
 *    unless the character is on its feet in normal mode: nobody boards a car while rolling, diving, lying on the
 *    ground, getting up or stunned (onAction, ahead of seats in SYSTEMS order). A rider changing seats is not boarding;
 *  - the wire: PSnap.m / mt (mode and its ticks left, omitted in normal), F.sprint (sprinted in its last step), and
 *    MeSnap.cv, the exact (unrounded) cover state the owner replays from. MeSnap.mv and MeSnap.ow are core's (wire.ts).
 * Every hook is a no-op while CONFIG.features.move2 is off: then core runs the v1 step and none of this exists.
 * Nothing here draws a random number.
 */
import { CONFIG, CAUSE, DENY, F, KNOCK_CAUSES, MODE, type InputCmd, type MoveOut } from '@dr/shared';
import type { Player } from '../match';
import type { MatchHost, MatchSystem } from '../system';

const KD_TRIP = KNOCK_CAUSES.indexOf('trip'), KD_SLAM = KNOCK_CAUSES.indexOf('slam'), BUSY = DENY.indexOf('busy');
const r2 = (v: number) => Math.round(v * 100) / 100;
const on = () => CONFIG.features.move2;

/** The v2 block of a fresh life: standing, at rest, full stamina, no buffered roll, no knock history. spd / mods are core's (reset every tick). */
export function resetMove(p: Player) {
  p.vx = 0; p.vz = 0; p.mode = MODE.normal; p.mt = 0; p.dirQ = 0; p.stam = 1; p.stamT = 0; p.rollBuf = 0; p.rollCd = 0; p.sprintT = 0; p.ph = 0;
  p.braceT = 0; p.downT = 0;
}

/** What one step did to the character, applied by the server: damage and the `kd` event. */
function consequences(m: MatchHost, p: Player, out: MoveOut) {
  const M = CONFIG.move;
  if (out.trip) {
    m.emit({ k: 'kd', i: p.id, by: -1, c: KD_TRIP, v: [r2(p.vx), 0, r2(p.vz)], t: p.mt });
    m.damageExact(p, null, M.trip.damageFrac * p.maxHp, CAUSE.slam, p.x, p.z);
  } else if (out.started === MODE.stun || out.started === MODE.ko) {
    m.emit({ k: 'kd', i: p.id, by: -1, c: KD_SLAM, v: [r2(p.vx), 0, r2(p.vz)], t: p.mt });
    m.damageExact(p, null, M.dive.slamDamageFrac * p.maxHp, CAUSE.slam, p.x - out.hit.nx * p.h, p.z - out.hit.nz * p.h);
  }
}

export function movement(): MatchSystem {
  return {
    id: 'movement',
    onSpawn(_m, p) { if (on()) resetMove(p); },
    postMove(m, p, _inp: InputCmd, out) { if (on() && p.alive) consequences(m, p, out); },
    playerPost(_m, p) {
      if (!on() || p.vehicle < 0) return;
      if (p.vx !== 0 || p.vz !== 0) { p.vx = 0; p.vz = 0; }
      if (p.mode !== MODE.normal) { p.mode = MODE.normal; p.mt = 0; }
      if (p.sprintT !== 0) p.sprintT = 0;
    },
    onAction(m, p, a) {
      if (!on() || (a !== 'enter' && a !== 'seat') || p.vehicle >= 0 || p.mode === MODE.normal) return false;
      m.emitTo(p.id, { k: 'deny', a, r: BUSY });
      return true;
    },
    writePlayer(_m, p, s) {
      if (!on()) return;
      if (p.mode !== MODE.normal) { s.m = p.mode; s.mt = Math.min(255, p.mt); }
      if (p.sprintT > 0 && p.mode === MODE.normal && p.vehicle < 0) s.f |= F.sprint;
    },
    writeMe(_m, p, me) {
      if (on() && p.cover) me.cv = [p.cover.b, p.cover.e, p.cover.s];
    },
  };
}
