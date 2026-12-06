/**
 * Development bots. Deliberately simple: walk at the nearest opponent, shoot when there is a clear line,
 * wander when stuck. They exist so growth / giant-scale play can be exercised without four humans.
 * They are flagged as bots everywhere and are NOT evidence that networking works.
 */
import { CONFIG, WEAPONS, WeaponId, InputCmd, emptyInput, playerRadius, playerSpeed, sizeScale, DT } from '@dr/shared';
import type { Match, Player } from './match';

export class BotBrain { seq = 1; wanderUntil = 0; wanderYaw = 0; checkAt = 0; lastX = 0; lastZ = 0; nextShot = 1.5; strafe = 1; nextAct = 0 }

export function botThink(m: Match, p: Player, b: BotBrain): InputCmd {
  const inp = emptyInput(b.seq++); inp.yaw = p.yaw; inp.pitch = 0;
  if (p.vehicle >= 0) { m.action(p.id, 'exit'); return inp; }
  inp.rampage = p.h >= CONFIG.rampage.minHeight;
  let target: Player | null = null, td = 1e9;
  for (const q of m.players.values()) { if (q === p || !q.alive || q.gone) continue; const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < td) { td = d; target = q; } }
  if (m.time > b.nextAct) { b.nextAct = m.time + 0.5; m.action(p.id, 'pickup'); if (p.hp < p.maxHp * 0.5) m.action(p.id, 'heal'); }
  if (m.time > b.checkAt) { // stuck detection
    const moved = Math.hypot(p.x - b.lastX, p.z - b.lastZ);
    if (moved < playerSpeed(p.h) * 0.25 && m.time > b.wanderUntil && td > p.h * 2) { b.wanderUntil = m.time + 1.2 + m.rng() * 1.5; b.wanderYaw = p.yaw + (m.rng() < 0.5 ? 1 : -1) * (1.2 + m.rng()); }
    b.lastX = p.x; b.lastZ = p.z; b.checkAt = m.time + 0.8; if (m.rng() < 0.3) b.strafe = -b.strafe;
  }
  if (!target) { inp.yaw = b.wanderYaw; inp.my = 0.6; return inp; }
  // choose the best weapon that has ammo
  let best: WeaponId = 'blade';
  for (const w of ['rocket', 'sniper', 'rifle', 'smg', 'pistol'] as WeaponId[]) { const am = p.ammo[w]; if (p.owned.has(w) && am && am.mag + am.reserve > 0) { best = w; break; } }
  if (best !== p.weapon) m.action(p.id, 'weapon', ['pistol', 'blade', 'smg', 'rifle', 'sniper', 'grenade', 'rocket'].indexOf(best));
  const w = WEAPONS[p.weapon]; const am = p.ammo[p.weapon];
  if (am && am.mag === 0 && am.reserve > 0) m.action(p.id, 'reload');
  const toYaw = Math.atan2(-(target.x - p.x), -(target.z - p.z));
  const oy = p.h * CONFIG.player.muzzleHeight, ty = target.h * 0.55;
  const melee = w.kind === 'melee';
  const range = melee ? playerRadius(p.h) + p.h * 0.7 + playerRadius(target.h) : w.range * sizeScale(p.h) * 0.8;
  const los = m.world.lineOfSight(p.x, oy, p.z, target.x, ty, target.z, m.destroyedSet);
  if (m.time < b.wanderUntil) { inp.yaw = b.wanderYaw; inp.my = 1; }
  else {
    inp.yaw = toYaw;
    const keep = melee ? 0 : Math.min(range * 0.5, p.h * 6 + 2);
    inp.my = td > keep + playerRadius(target.h) ? 1 : 0; inp.mx = melee || !los ? 0 : b.strafe * 0.5;
  }
  if (los && td < range && m.time >= b.nextShot && m.time >= target.protectedUntil) {
    const e = CONFIG.bots.aimError; const dx = target.x - p.x, dy = ty - oy, dz = target.z - p.z; const d = Math.hypot(dx, dy, dz) || 1;
    m.fire(p.id, [dx / d + (m.rng() - 0.5) * e, dy / d + (m.rng() - 0.5) * e, dz / d + (m.rng() - 0.5) * e]);
    b.nextShot = m.time + Math.max(w.fireInterval, CONFIG.bots.reaction + m.rng() * 0.3);
  }
  void DT;
  return inp;
}
