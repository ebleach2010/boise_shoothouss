/**
 * What a moving heavy body does to a character it hits (Build 2). Server only, pure
 * arithmetic, no state. vehicleStrike is live and tested at h = 0.1524, 2.4, 39 and 392 m. The thrown-item counterpart
 * (itemStrike, Build 5) lives in item.ts and fills the same StrikeResult.
 *
 * The rule the owner asked for: being run over is NEVER an automatic kill. One strike takes at most
 * CONFIG.strike.maxDamageFrac of the victim's MAX health, and how hard it lands depends on the mass ratio, so a taxi
 * that flattens a 15 cm player bounces off the ankle of a 39 m one without effect.
 *
 * APPLYING IT (server, knockdown system): damageFrac x victim.maxHp goes through MatchHost.damageExact with
 * CAUSE.ram and the driver as attacker. damageExact skips the attacker's size scale, the underdog factor and BOTH
 * flashlight multipliers, so the cap below is what leaves the health bar whatever the two sizes are and whether or not
 * the victim's flashlight is on (Match.damage would turn 0.6 into 1.2, or into 2.1 for a six-inch driver: a kill).
 * `slow` is information for effects: the body's own reaction comes from PhysEnv.actors (a character heavier than
 * strike.solidMassRatio x the body is a static cylinder for it), lighter victims do not slow the vehicle.
 */
import { CONFIG, charMass, playerSpeed } from '../config';

export interface StrikeResult {
  felt: number;         // speed the victim "feels", m/s: mass share x closing speed x (1 + restitution) x glance factor
  knock: boolean;       // knock the victim down (the caller still honours MM.braced and the anti-lock window)
  vx: number; vz: number; // launch velocity for applyKnock, m/s
  downTicks: number;    // how long the knockdown lasts
  damageFrac: number;   // damage as a share of the victim's max health, 0..strike.maxDamageFrac
  wound: number;        // 0 none, 1 minor, 2 major (Build 7)
  slow: number;         // speed the striking body loses along the normal, m/s. Against a giant this exceeds the closing speed: the body bounces back
}
export const newStrike = (): StrikeResult => ({ felt: 0, knock: false, vx: 0, vz: 0, downTicks: 0, damageFrac: 0, wound: 0, slow: 0 });

/**
 * A body of `mass` kg hits a character of height h. (rvx, rvz) is the body's velocity MINUS the character's at the
 * contact, (nx, nz) the unit vector from the body towards the character, `downed` whether the victim already lies on
 * the ground. Returns false (and a zeroed result) when the closing speed is below strike.minSpeed.
 *   closing = rv . n            glance = 1 - closing / |rv|  (0 = square on, towards 1 = sideswipe)
 *   share   = mass / (mass + charMass(h))
 *   felt    = share x closing x (1 + restitution) x (1 - glanceLoss x glance)
 *   knock   = felt >= knockDvFrac x playerSpeed(h); launch = n x min(felt, maxDvFrac x playerSpeed(h))
 *   damage  = min(maxDamageFrac, damageFracPerMps x max(0, felt - minSpeed)), x downedDamageMult when downed
 *   down    = down.minTicks .. down.maxTicks, linear in felt from minSpeed to fullSpeedMps
 *   wound   = 2 from bleedMajorMps, 1 from bleedMinorMps
 */
export function vehicleStrike(mass: number, rvx: number, rvz: number, nx: number, nz: number, h: number, downed: boolean, out: StrikeResult): boolean {
  const S = CONFIG.strike, D = CONFIG.move.down;
  out.felt = 0; out.knock = false; out.vx = 0; out.vz = 0; out.downTicks = 0; out.damageFrac = 0; out.wound = 0; out.slow = 0;
  const closing = rvx * nx + rvz * nz; if (!(closing >= S.minSpeed)) return false;
  const rel = Math.sqrt(rvx * rvx + rvz * rvz); const glance = rel > 1e-9 ? Math.max(0, 1 - closing / rel) : 0;
  const share = mass / (mass + charMass(h)); const ps = playerSpeed(h);
  const felt = share * closing * (1 + S.restitution) * (1 - S.glanceLoss * glance);
  out.felt = felt; out.slow = (1 - share) * closing * (1 + S.restitution);
  out.knock = felt >= S.knockDvFrac * ps;
  if (out.knock) {
    const dv = Math.min(felt, S.maxDvFrac * ps); out.vx = nx * dv; out.vz = nz * dv;
    const k = Math.min(1, Math.max(0, (felt - S.minSpeed) / (S.fullSpeedMps - S.minSpeed)));
    out.downTicks = Math.round(D.minTicks + (D.maxTicks - D.minTicks) * k);
  }
  out.damageFrac = Math.min(S.maxDamageFrac, S.damageFracPerMps * Math.max(0, felt - S.minSpeed)) * (downed ? S.downedDamageMult : 1);
  out.wound = felt >= S.bleedMajorMps ? 2 : felt >= S.bleedMinorMps ? 1 : 0;
  return true;
}
