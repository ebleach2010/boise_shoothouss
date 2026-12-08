/**
 * knockdown (Build 2, CONFIG.features.move2): characters knocked off their feet, and vehicles striking characters.
 * Owns
 *  - services.knock: the ONE way any system knocks a character down. It goes through applyKnock (shared/src/sim.ts),
 *    so the anti-lock rules (brace after getting up, at most move.knock.maxDownInWindow helpless states in any
 *    move.knock.windowTicks) hold whoever calls it. Refused (false) for the dead, riders, the braced, the knocked out
 *    and rampaging giants. On success: the `kd` event (victim, by, KNOCK_CAUSES index, launch velocity, ticks down)
 *    and a 'knock' interrupt for a running channel;
 *  - vehicle STRIKES (tick, after the player loop and core's taxi phase): every live vehicle body that
 *    services.vehicleBody reports (v1 taxis from core, chassis and helicopters from their builds) against every
 *    character on foot whose hit cylinder (MatchHost.hitCylinder: the lower box while down, rolling or diving) it
 *    overlaps. physics/strike.ts vehicleStrike decides from the mass ratio and the closing speed; the damage is
 *    damageFrac x max health through damageExact with CAUSE.ram and the driver credited, so one strike never takes
 *    more than strike.maxDamageFrac of max health: being run over is never an automatic kill. A knock goes through
 *    services.knock (cause 'vehicle'), a wound through services.wound (inert until Build 7). One strike per
 *    (vehicle, character) pair per strike.pairCooldownTicks. While move2 is on this is the only vehicle-on-character
 *    damage: core's v1 ram is off (taxi.ts);
 *  - no shooting, swinging or throwing while down, knocked out, stunned or getting up (allowFire). There is NO
 *    invulnerability: a character on the ground is hit like any other, only its hitbox is lower;
 *  - `dbg kd` (a, b = launch velocity x, z in m/s): knock me down, cause 'debug'.
 * Every hook is a no-op while CONFIG.features.move2 is off. Nothing here draws a random number.
 */
import { CONFIG, CAUSE, KNOCK_CAUSES, MODE, applyKnock, newStrike, vehicleStrike } from '@dr/shared';
import type { Player } from '../match';
import type { HitCyl, MatchHost, MatchSystem, VehicleBody } from '../system';

const KD_VEHICLE = KNOCK_CAUSES.indexOf('vehicle'), KD_DEBUG = KNOCK_CAUSES.indexOf('debug');
/** `dbg kd`: ticks asked for (applyKnock stretches them to the time the slide needs to stop). */
const DEBUG_DOWN_TICKS = 60;
const r2 = (v: number) => Math.round(v * 100) / 100;
const on = () => CONFIG.features.move2;
/** Helpless modes: no firing. */
export const helpless = (p: Player) => p.mode === MODE.down || p.mode === MODE.ko || p.mode === MODE.stun || p.mode === MODE.getup;

// scratch (single thread; every value is read before anything else can run)
const BODY: VehicleBody = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 };
const CYL: HitCyl = { x: 0, y: 0, z: 0, r: 0, h: 0 };
const HIT = newStrike();
/** Footprint of a body on the ground plane: centre, unit axes (u along the body's x, w along its z), half extents, vertical span. */
const FP = { x: 0, z: 0, ux: 1, uz: 0, wx: 0, wz: 1, hu: 0, hw: 0, lo: 0, hi: 0 };
/** Contact of a cylinder with FP: unit normal from the body towards the character, and the contact point. */
const CT = { nx: 0, nz: 0, px: 0, pz: 0 };

/** FP from a body: its local x and z axes projected on the ground and normalised; its lowest and highest point. */
function footprint(b: VehicleBody) {
  const { qx, qy, qz, qw } = b;
  let ux = 1 - 2 * (qy * qy + qz * qz), uz = 2 * (qx * qz - qw * qy);   // local x axis, world x and z
  let wx = 2 * (qx * qz + qw * qy), wz = 1 - 2 * (qx * qx + qy * qy);   // local z axis, world x and z
  const lu = Math.sqrt(ux * ux + uz * uz), lw = Math.sqrt(wx * wx + wz * wz);
  if (lu > 1e-6) { ux /= lu; uz /= lu; } else { ux = 1; uz = 0; }
  if (lw > 1e-6) { wx /= lw; wz /= lw; } else { wx = -uz; wz = ux; }
  const ry = Math.abs(2 * (qx * qy + qw * qz)) * b.hx + Math.abs(1 - 2 * (qx * qx + qz * qz)) * b.hy + Math.abs(2 * (qy * qz - qw * qx)) * b.hz;
  FP.x = b.x; FP.z = b.z; FP.ux = ux; FP.uz = uz; FP.wx = wx; FP.wz = wz; FP.hu = b.hx; FP.hw = b.hz; FP.lo = b.y - ry; FP.hi = b.y + ry;
}
/** Does the cylinder overlap FP? Fills CT (normal from the body to the character). */
function touches(c: HitCyl): boolean {
  if (c.y >= FP.hi || c.y + c.h <= FP.lo) return false;
  const dx = c.x - FP.x, dz = c.z - FP.z, lu = dx * FP.ux + dz * FP.uz, lw = dx * FP.wx + dz * FP.wz;
  const cu = lu < -FP.hu ? -FP.hu : lu > FP.hu ? FP.hu : lu, cw = lw < -FP.hw ? -FP.hw : lw > FP.hw ? FP.hw : lw;
  const pu = lu - cu, pw = lw - cw, d = Math.sqrt(pu * pu + pw * pw);
  if (d >= c.r) return false;
  let nu: number, nw: number;
  if (d > 1e-9) { nu = pu / d; nw = pw / d; }
  else { const eu = FP.hu - Math.abs(lu), ew = FP.hw - Math.abs(lw); if (eu < ew) { nu = lu < 0 ? -1 : 1; nw = 0; } else { nu = 0; nw = lw < 0 ? -1 : 1; } } // centre inside: out through the nearest side
  CT.nx = nu * FP.ux + nw * FP.wx; CT.nz = nu * FP.uz + nw * FP.wz;
  CT.px = FP.x + cu * FP.ux + cw * FP.wx; CT.pz = FP.z + cu * FP.uz + cw * FP.wz;
  return true;
}

export function knockdown(): MatchSystem {
  const until = new Map<number, number>();  // (vehicle id x 65536 + player id) -> first tick a new strike of that pair may land

  /** One vehicle against everybody on foot. */
  function strikes(m: MatchHost, vid: number, driver: Player | null) {
    const S = CONFIG.strike;
    for (const q of m.players.values()) {
      if (!q.alive || q.gone || q.vehicle >= 0 || !m.hitCylinder(q, 0, CYL) || !touches(CYL)) continue;
      const key = vid * 65536 + q.id, u = until.get(key);
      if (u !== undefined) { if (m.tickN < u) continue; until.delete(key); }
      const downed = q.mode === MODE.down || q.mode === MODE.ko;
      if (!vehicleStrike(BODY.mass, BODY.vx - q.vx, BODY.vz - q.vz, CT.nx, CT.nz, q.h, downed, HIT)) continue;
      until.set(key, m.tickN + S.pairCooldownTicks);
      const by = driver && driver.alive ? driver : null;
      if (HIT.damageFrac > 0) m.damageExact(q, by, HIT.damageFrac * q.maxHp, CAUSE.ram, CT.px, CT.pz);
      if (!q.alive) continue;
      if (HIT.knock) m.services.knock(q, HIT.vx, HIT.vz, HIT.downTicks, KD_VEHICLE, by ? by.id : -1);
      if (HIT.wound > 0) m.services.wound(q, HIT.wound, by);
    }
  }

  return {
    id: 'knockdown',
    init(m) {
      m.services.knock = (p, vx, vz, ticks, cause, by) => {
        if (!on() || !p.alive || p.gone || p.vehicle >= 0) return false;
        if (!applyKnock(p, vx, vz, ticks)) return false;
        m.services.cancelChannel(p, 'knock');
        m.emit({ k: 'kd', i: p.id, by, c: cause, v: [r2(p.vx), 0, r2(p.vz)], t: p.mt });
        return true;
      };
    },
    onRemove(_m, p) { for (const k of [...until.keys()]) if (k % 65536 === p.id) until.delete(k); },
    tick(m) {
      if (!on()) return;
      for (const v of m.vehicles) {
        if (v.gone || !m.services.vehicleBody(v, BODY)) continue;
        if (BODY.vx * BODY.vx + BODY.vz * BODY.vz < CONFIG.strike.minSpeed * CONFIG.strike.minSpeed) continue; // a body slower than strike.minSpeed strikes nobody: running into a parked car is not being run over
        footprint(BODY);
        strikes(m, v.id, v.driver >= 0 ? m.players.get(v.driver) ?? null : null);
      }
    },
    allowFire(_m, p) { if (on() && helpless(p)) return false; },
    onDebug(m, p, cmd, a, b) {
      if (cmd !== 'kd' || !on()) return false;
      m.services.knock(p, a, b, DEBUG_DOWN_TICKS, KD_DEBUG, -1);
      return true;
    },
  };
}
