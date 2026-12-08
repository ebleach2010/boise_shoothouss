/**
 * weapons: what a player holds and how it is reloaded (v1 code, moved at S3). Owns
 *  - the `reload` and `weapon` (switch) actions,
 *  - the reload timer: startReload begins it (also called by core's fire when a magazine runs dry or clicks empty)
 *    and playerPost completes it, moving rounds from the reserve into the magazine,
 *  - services.giveWeapon / takeWeapon: the one way another system hands out or removes a weapon.
 * Firing itself (ammunition spent, spread, hits) is core: Match.fire. Player.owned / ammo / weapon / reloadUntil are
 * v1 fields of core's Player; pickups add reserve ammunition and grenades, weapons come through giveWeapon.
 */
import { CONFIG, WEAPONS, WEAPON_ORDER, type WeaponId } from '@dr/shared';
import type { Player } from '../match';
import type { MatchHost, MatchSystem } from '../system';

/** Starts reloading the held weapon; nothing happens without a magazine to fill, rounds to fill it with, or while one is under way. */
export function startReload(m: MatchHost, p: Player) {
  const w = WEAPONS[p.weapon]; const am = p.ammo[p.weapon];
  if (!am || w.magazine === 0 || p.reloadUntil > 0 || am.mag >= w.magazine || am.reserve <= 0) return;
  p.reloadUntil = m.time + w.reload; m.emit({ k: 'snd', s: 'reload', i: p.id });
}

/**
 * A new weapon arrives loaded as given and is drawn at once; one already owned only gains the rounds (magazine and
 * reserve together) as reserve. Refused when that reserve is full, for the blade (no ammunition) and for an unknown
 * index. Grenades are a count, not an owned weapon: they are added up to their cap.
 */
function giveWeapon(p: Player, weaponIdx: number, mag: number, reserve: number): boolean {
  const w: WeaponId | undefined = WEAPON_ORDER[weaponIdx]; if (!w) return false;
  const def = WEAPONS[w];
  if (def.kind === 'thrown') { if (p.grenades >= def.maxReserve) return false; p.grenades = Math.min(def.maxReserve, p.grenades + mag + reserve); return true; }
  if (!p.owned.has(w)) { p.owned.add(w); p.ammo[w] = { mag, reserve }; p.weapon = w; p.reloadUntil = 0; return true; }
  const am = p.ammo[w]; if (!am || am.reserve >= def.maxReserve) return false;
  am.reserve = Math.min(def.maxReserve, am.reserve + mag + reserve); return true;
}

/** Takes the held weapon with everything loaded in and carried for it; the player is left holding the blade. The weapons of disarm.neverDrop stay. */
function takeWeapon(p: Player): { w: number; mag: number; reserve: number } | null {
  const w = p.weapon; if (CONFIG.disarm.neverDrop.includes(w)) return null;
  const out = { w: WEAPON_ORDER.indexOf(w), mag: 0, reserve: 0 };
  if (WEAPONS[w].kind === 'thrown') { out.reserve = p.grenades; p.grenades = 0; }
  else { const am = p.ammo[w]; if (am) { out.mag = am.mag; out.reserve = am.reserve; } p.owned.delete(w); delete p.ammo[w]; }
  p.weapon = 'blade'; p.reloadUntil = 0;
  return out;
}

export function weapons(): MatchSystem {
  return {
    id: 'weapons',
    init(m) { m.services.giveWeapon = giveWeapon; m.services.takeWeapon = takeWeapon; },
    onAction(m, p, a, v) {
      if (a === 'reload') { startReload(m, p); return true; }
      if (a !== 'weapon') return false;
      const wp = WEAPON_ORDER[v | 0];
      if (wp && wp !== p.weapon && (wp === 'grenade' ? p.grenades > 0 : p.owned.has(wp))) { p.weapon = wp; p.reloadUntil = 0; p.nextFireAt = Math.max(p.nextFireAt, m.time + 0.25); }
      return true;
    },
    playerPost(m, p) {
      if (!(p.reloadUntil > 0 && m.time >= p.reloadUntil)) return;
      p.reloadUntil = 0; const am = p.ammo[p.weapon], def = WEAPONS[p.weapon];
      if (am) { const need = Math.min(def.magazine - am.mag, am.reserve); am.mag += need; am.reserve -= need; }
    },
  };
}
