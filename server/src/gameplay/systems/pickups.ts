/**
 * pickups: the static pickups of the map (v1 code, moved at S3). Owns
 *  - where they are: generatePickups, which Match calls once in its constructor, so the table exists before any
 *    system's `init` and the main generator is drawn at the same point as in v1,
 *  - taking one: automatically for ammunition and health packs at the end of a player's turn (playerPost), on the
 *    `pickup` action for everything else; the first player in reach gets it and nobody else can that tick,
 *  - bringing it back after pickups.respawnSeconds (tick).
 * The table itself is m.pickups (MatchInit.pickups is written from it by core); `pk` / `pkr` are its two events.
 * Weapons are handed over through services.giveWeapon; ammunition, grenades and health packs are counted here.
 */
import { CONFIG, WEAPONS, WEAPON_ORDER, PICKUP_KINDS, isFirearm, type PickupKind, type WeaponId, type World } from '@dr/shared';
import type { Pickup, Player } from '../match';
import type { MatchHost, MatchSystem } from '../system';

/** Scatters CONFIG.pickups.count pickups over enterable interiors and quiet streets, denser towards the centre, never two within 6 m. */
export function generatePickups(world: World, rng: () => number): Pickup[] {
  const out: Pickup[] = [];
  const cand: { x: number; z: number; w: number }[] = [];
  for (const b of world.buildings) {
    if (!b.doorEdges) continue;
    for (const s of world.getInterior(b).spots.slice(0, 2)) cand.push({ x: s[0], z: s[1], w: 1.6 / (1 + Math.hypot(s[0], s[1]) / 350) });
  }
  for (const r of world.map.roads) {
    if (r.c !== 'service' && r.c !== 'footway' && r.c !== 'residential' && r.c !== 'pedestrian') continue;
    const n = r.p.length / 2; const i = Math.floor(rng() * n);
    const x = r.p[i * 2] + (rng() - 0.5) * 2, z = r.p[i * 2 + 1] + (rng() - 0.5) * 2;
    if (Math.hypot(x, z) > world.radius - 30 || world.buildingAt(x, z)) continue;
    cand.push({ x, z, w: 1 / (1 + Math.hypot(x, z) / 350) });
  }
  const weights = CONFIG.pickups.weights; const total = Object.values(weights).reduce((a, b) => a + b, 0);
  let sumW = cand.reduce((a, c) => a + c.w, 0);
  for (let k = 0; k < CONFIG.pickups.count && cand.length; k++) {
    let r = rng() * sumW, ci = 0;
    for (; ci < cand.length - 1; ci++) { r -= cand[ci].w; if (r <= 0) break; }
    const c = cand.splice(ci, 1)[0]; sumW -= c.w;
    if (out.some((q) => Math.hypot(q.x - c.x, q.z - c.z) < 6)) { k--; continue; }
    let t = rng() * total, kind: PickupKind = 'ammo';
    for (const key of PICKUP_KINDS) { t -= weights[key]; if (t <= 0) { kind = key; break; } }
    out.push({ id: out.length, kind, x: +c.x.toFixed(2), z: +c.z.toFixed(2), avail: true, respawnAt: 0 });
  }
  return out;
}

/** What one pickup gives. False = the player has no room for it (or nothing that takes it), and the pickup stays. */
function give(m: MatchHost, p: Player, kind: PickupKind): boolean {
  if (kind === 'health') { if (p.healthPacks >= CONFIG.player.maxHealthPacks) return false; p.healthPacks++; return true; }
  if (kind === 'grenade') { if (p.grenades >= WEAPONS.grenade.maxReserve) return false; p.grenades = Math.min(WEAPONS.grenade.maxReserve, p.grenades + WEAPONS.grenade.pickupReserve); return true; }
  if (kind === 'ammo') {
    const order: WeaponId[] = [isFirearm(p.weapon) ? p.weapon : 'pistol', 'pistol'];
    for (const w of order) { const am = p.ammo[w], def = WEAPONS[w]; if (am && am.reserve < def.maxReserve) { am.reserve = Math.min(def.maxReserve, am.reserve + Math.max(def.magazine, 8)); return true; } }
    return false;
  }
  return m.services.giveWeapon(p, WEAPON_ORDER.indexOf(kind), WEAPONS[kind].pickupMag, WEAPONS[kind].pickupReserve);
}

function tryPickups(m: MatchHost, p: Player, pressed: boolean) {
  if (p.vehicle >= 0) return;
  const reach = Math.max(CONFIG.player.pickupReachMin, p.h * CONFIG.player.pickupReachPerHeight);
  for (const pk of m.pickups) {
    if (!pk.avail || Math.abs(pk.x - p.x) > reach || Math.abs(pk.z - p.z) > reach || Math.hypot(pk.x - p.x, pk.z - p.z) > reach) continue;
    const auto = pk.kind === 'ammo' || pk.kind === 'health';
    if (!auto && !pressed) continue;
    if (!give(m, p, pk.kind)) continue;
    pk.avail = false; pk.respawnAt = m.time + CONFIG.pickups.respawnSeconds; // taken: nobody else can grab it this tick
    m.emit({ k: 'pk', id: pk.id, by: p.id });
  }
}

export function pickups(): MatchSystem {
  return {
    id: 'pickups',
    onAction(m, p, a) { if (a !== 'pickup') return false; tryPickups(m, p, true); return true; },
    playerPost(m, p) { if (p.alive) tryPickups(m, p, false); },
    tick(m) { for (const pk of m.pickups) if (!pk.avail && m.time >= pk.respawnAt) { pk.avail = true; m.emit({ k: 'pkr', id: pk.id }); } },
  };
}
