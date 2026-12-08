/**
 * projectiles: grenades and rockets in flight (v1 code, moved at S3). Owns their motion and their end: every tick
 * each one in m.projectiles flies one step (a rocket straight until it meets the world or a character, a grenade on
 * a bouncing arc until its fuse runs out), and the ones that end are removed and explode: a `boom` event and blast
 * damage that falls off with distance and is stopped by walls.
 * Launching is core (Match.fire puts them into m.projectiles) and so is sending them (Snapshot.pr).
 */
import { WEAPONS, WEAPON_ORDER, DT, clamp, rayCylinder } from '@dr/shared';
import type { Player, Projectile } from '../match';
import type { HitCyl, MatchHost, MatchSystem } from '../system';

const r2 = (v: number) => Math.round(v * 100) / 100;
const CYL: HitCyl = { x: 0, y: 0, z: 0, r: 0, h: 0 }; // scratch (single thread): read before m.damage can run anything else

/**
 * A rocket that stops ON a surface (a wall, a parked car) must not have that very surface block its own blast: a
 * sight line starting exactly on it re-hits it a hair further on whenever the rounding lands that way (more than half
 * of all wall hits). The sight lines start this far back along the rocket's flight, on the side it came from, m.
 */
const LOS_BACK = 0.01;

function explode(m: MatchHost, x: number, y: number, z: number, owner: Player | null, pr: Projectile, base: number, radius: number) {
  m.emit({ k: 'boom', x: r2(x), y: r2(y), z: r2(z), r: r2(radius), by: owner ? owner.id : -1 });
  let lx = x, ly = y, lz = z;
  if (pr.kind === 'rocket') { const sp = Math.hypot(pr.vx, pr.vy, pr.vz); if (sp > 1e-6) { lx -= (pr.vx / sp) * LOS_BACK; ly -= (pr.vy / sp) * LOS_BACK; lz -= (pr.vz / sp) * LOS_BACK; } }
  for (const q of [...m.players.values()]) {
    if (!m.hitCylinder(q, 0, CYL)) continue;
    const cy = clamp(y, CYL.y, CYL.y + CYL.h); const d = Math.max(0, Math.hypot(CYL.x - x, cy - y, CYL.z - z) - CYL.r); // from the blast to the nearest point of the body
    if (d >= radius) continue;
    if (!m.world.lineOfSight(lx, Math.max(0.03, ly), lz, CYL.x, Math.max(CYL.y + CYL.h * 0.6, 0.03), CYL.z, m.destroyedSet)) continue;
    m.damage(q, owner, base * (1 - d / radius), owner ? WEAPON_ORDER.indexOf(pr.kind) : -1, pr.mult, pr.dmgScale, x, z, pr.from);
  }
}

/** One projectile, one tick. Returns true when it must explode where it now is. */
function step(m: MatchHost, pr: Projectile): boolean {
  let boom = false;
  const sp = Math.hypot(pr.vx, pr.vy, pr.vz); const dist = sp * DT;
  const dx = pr.vx / (sp || 1), dy = pr.vy / (sp || 1), dz = pr.vz / (sp || 1);
  let tHit = dist + 1;
  const wh = sp > 1e-6 ? m.world.raycast(pr.x, pr.y, pr.z, dx, dy, dz, dist, m.destroyedSet) : null;
  if (wh && wh.kind !== 'none') tHit = wh.t;
  if (pr.kind === 'rocket') {
    for (const q of m.players.values()) {
      if (q.id === pr.owner || !m.hitCylinder(q, 0, CYL)) continue;
      const t = rayCylinder(pr.x, pr.y, pr.z, dx, dy, dz, CYL.x, CYL.z, CYL.r, CYL.y, CYL.y + CYL.h); if (t >= 0 && t < tHit && t <= dist) tHit = t;
    }
    if (tHit <= dist) { pr.x += dx * tHit; pr.y += dy * tHit; pr.z += dz * tHit; boom = true; }
    else { pr.x += pr.vx * DT; pr.y += pr.vy * DT; pr.z += pr.vz * DT; }
  } else {
    if (tHit <= dist) {
      if (wh!.kind === 'ground') { pr.y = 0.02; pr.vy = Math.abs(pr.vy) * 0.35; pr.vx *= 0.55; pr.vz *= 0.55; pr.x += pr.vx * DT; pr.z += pr.vz * DT; }
      else { pr.vx *= -0.3; pr.vz *= -0.3; pr.vy *= 0.5; }
    } else { pr.x += pr.vx * DT; pr.y += pr.vy * DT; pr.z += pr.vz * DT; }
    pr.vy -= 9.81 * DT;
    if (pr.y < 0.02) { pr.y = 0.02; pr.vy = 0; pr.vx *= 0.8; pr.vz *= 0.8; }
  }
  pr.life -= DT;
  return boom || pr.life <= 0;
}

export function projectiles(): MatchSystem {
  return {
    id: 'projectiles',
    tick(m) {
      for (let i = m.projectiles.length - 1; i >= 0; i--) { // from the end: removing one does not move the ones still to visit
        const pr = m.projectiles[i]; const owner = m.players.get(pr.owner) ?? null; const def = WEAPONS[pr.kind];
        if (!step(m, pr)) continue;
        m.projectiles.splice(i, 1);
        explode(m, pr.x, pr.y, pr.z, owner, pr, def.damage, def.blastRadius! * pr.scale);
      }
    },
  };
}
