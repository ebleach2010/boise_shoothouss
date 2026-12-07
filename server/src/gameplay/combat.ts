/**
 * Core combat: everything between a fire request and its consequences. Owns the v1 fire body (rate, ammunition,
 * spread, blade, launching grenades and rockets, hitscan), the hit tests (hitCylinder, hitscan and the ray against
 * a vehicle body), the two damage paths with the single place where health changes, and the kill: growth, the
 * `kill` event and the win check (which also ends every running channel). Match's methods of the same names delegate
 * here; the order of the hook calls in every function is the CALL SITES list of system.ts.
 */
import {
  CONFIG, DT, WEAPONS, WEAPON_ORDER, GameEvent, heightForKills, maxHealthForKills, playerRadius, sizeScale, isFirearm, hitboxHeight, hitboxRadius,
  rayCylinder, rayBox, ObstacleBox, qrotInv, quat, v3, vset,
} from '@dr/shared';
import type { HistEntry, Match, Player } from './match';
import type { DamageCtx, HitCyl, KillCtx, ShotCtx, ShotHit, VehicleBody } from './system';
import { startReload } from './systems/weapons';
import { vehBox } from './taxi';

const r2 = (v: number) => Math.round(v * 100) / 100;
/**
 * How early a shot may arrive and still count, s. `fire` runs between ticks but m.time only moves in whole ticks, so a
 * shot sent exactly one interval after the last can read up to one tick less on this clock; plus 12 ms of network jitter.
 */
const FIRE_EARLY = DT + 0.012;
/** A rocket launched against a surface starts this far in front of it, m. */
const ROCKET_GAP = 0.01;
// scratch for the hit tests (single thread; every value is read before anything else can run)
const CYL: HitCyl = { x: 0, y: 0, z: 0, r: 0, h: 0 };
const SHOT: ShotHit = { t: 0, x: 0, y: 0, z: 0, player: null, vehicle: -1 };
const BODY: VehicleBody = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 };
const Q = quat(), RO = v3(), RD = v3();

/** The tactical flashlight counts (x2 dealt, x2 taken, F.flash) only on a drawn firearm, on foot and alive. */
export const flashOn = (p: Player) => p.flash && isFirearm(p.weapon) && p.vehicle < 0 && p.alive;
/** An attacker as it was when a delayed attack left it: its permanent height then, and which life it was (its Player.deaths then). */
export interface AsFired { h: number; life: number }
export const asFired = (p: Player): AsFired => ({ h: p.baseH, life: p.deaths });

/** How much a player's attacks are multiplied by their PERMANENT size (see CONFIG.growth.attackerDamageExponent); a temporary size changes nothing here. */
const attackScale = (p: Player) => Math.pow(p.baseH / CONFIG.growth.startHeight, CONFIG.growth.attackerDamageExponent);

/**
 * Client asks to fire along `d`. Position, timing, ammo and hits are all resolved here.
 * Order (system.ts, CALL SITES): dead / over / bad direction -> allowFire -> onFire (the owner takes the whole shot)
 * -> the v1 checks -> modifyShot -> the v1 body -> fired.
 */
export function fire(m: Match, id: number, d: number[], rewind: number) {
  const p = m.players.get(id);
  if (!p || !p.alive || m.over) return;
  let dx = +d[0], dy = +d[1], dz = +d[2]; const len = Math.hypot(dx, dy, dz);
  if (!(len > 1e-6) || !Number.isFinite(len)) return;
  dx /= len; dy /= len; dz /= len;
  if (!m.systems.allow('allowFire', m, p)) return;
  if (m.systems.first('onFire', m, p, [dx, dy, dz], rewind)) return;
  if (p.vehicle >= 0 || m.time + FIRE_EARLY < p.nextFireAt || p.reloadUntil > 0) return;
  const w = WEAPONS[p.weapon]; const wi = WEAPON_ORDER.indexOf(p.weapon);
  const shot: ShotCtx = { weapon: p.weapon, spread: w.spread, pellets: 1 };
  m.systems.run('modifyShot', m, p, shot);
  // the next shot is due one interval after this one was DUE, not after it arrived: an early shot (within FIRE_EARLY) pushes the
  // schedule, so the average rate never beats the weapon's, while a shot on time is never refused because the clock is in ticks
  p.nextFireAt = Math.max(p.nextFireAt, m.time) + w.fireInterval;
  p.protectedUntil = 0; // shooting ends spawn protection
  const mult = flashOn(p) ? CONFIG.flashlight.damageDealtMult : 1;
  const scale = sizeScale(p.h); const oy = p.h * CONFIG.player.muzzleHeight;

  if (w.kind === 'melee') {
    const reach = playerRadius(p.h) + p.h * 0.7; let hit = -1, bd = 1e9;
    for (const q of m.players.values()) {
      if (q === p || q.vehicle >= 0 || !hitCylinder(m, q, 0, CYL)) continue;
      const ex = CYL.x - p.x, ez = CYL.z - p.z; const dist = Math.hypot(ex, ez); const gap = dist - CYL.r;
      if (gap > reach || gap >= bd) continue;
      const hl = Math.hypot(dx, dz) || 1; if (dist > 1e-6 && (ex * dx + ez * dz) / (dist * hl) < 0.3 && gap > 0) continue; // must roughly face the target
      if (!m.world.lineOfSight(p.x, oy, p.z, CYL.x, Math.min(CYL.y + CYL.h * 0.5, oy), CYL.z, m.destroyedSet)) continue;
      bd = gap; hit = q.id;
    }
    m.emit({ k: 'melee', i: p.id, hit });
    if (hit >= 0) damage(m, m.players.get(hit)!, p, w.damage, wi, 1, undefined, p.x, p.z);
    m.fired(p, wi, p.x, oy, p.z);
    return;
  }
  if (w.kind === 'thrown') {
    if (p.grenades <= 0) return;
    p.grenades--; const sp = w.projectileSpeed! * Math.sqrt(scale);
    m.projectiles.push({ id: m.nextProj++, kind: 'grenade', owner: p.id, x: p.x + dx * playerRadius(p.h), y: oy, z: p.z + dz * playerRadius(p.h),
      vx: dx * sp, vy: dy * sp + sp * 0.28, vz: dz * sp, life: w.fuse!, mult: 1, scale, dmgScale: attackScale(p), from: asFired(p) });
    m.emit({ k: 'snd', s: 'throw', i: p.id });
    if (p.grenades <= 0) p.weapon = 'pistol';
    m.fired(p, wi, p.x, oy, p.z);
    return;
  }
  const am = p.ammo[p.weapon];
  if (!am || am.mag <= 0) { m.emit({ k: 'snd', s: 'empty', i: p.id }); startReload(m, p); return; }
  am.mag--;
  const ax = dx, ay = dy, az = dz; // the aimed direction: every pellet scatters from it. A rocket is always one projectile
  for (let k = w.kind === 'rocket' ? 1 : shot.pellets; k > 0; k--) {
    dx = ax; dy = ay; dz = az;
    if (shot.spread > 0) { // server-side spread
      dx += (m.rng() - 0.5) * 2 * shot.spread; dy += (m.rng() - 0.5) * 2 * shot.spread; dz += (m.rng() - 0.5) * 2 * shot.spread;
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    }
    if (w.kind === 'rocket') {
      const sp = w.projectileSpeed! * Math.sqrt(scale); let off = playerRadius(p.h) * 1.2;
      // the launch point is outside the body; when a wall (car, tree, ground) is nearer than that, the rocket starts just
      // in front of it and meets it on its first step, instead of starting behind it and flying through the building
      const wall = m.world.raycast(p.x, oy, p.z, dx, dy, dz, off, m.destroyedSet);
      if (wall.kind !== 'none') off = Math.max(0, wall.t - ROCKET_GAP);
      m.projectiles.push({ id: m.nextProj++, kind: 'rocket', owner: p.id, x: p.x + dx * off, y: oy + dy * off, z: p.z + dz * off,
        vx: dx * sp, vy: dy * sp, vz: dz * sp, life: (w.range * scale) / sp, mult, scale, dmgScale: attackScale(p), from: asFired(p) });
      m.emit({ k: 'shot', i: p.id, w: wi, o: [p.x, oy, p.z], e: [p.x + dx * off * 2, oy + dy * off * 2, p.z + dz * off * 2], hit: -1 });
      continue;
    }
    hitscan(m, p, p.x, oy, p.z, dx, dy, dz, w.range * scale, rewind, SHOT);
    const hitP = SHOT.player, veh = SHOT.vehicle >= 0 ? m.vehicles[SHOT.vehicle] : null; const hx = SHOT.x, hy = SHOT.y, hz = SHOT.z;
    const ev: GameEvent = { k: 'shot', i: p.id, w: wi, o: [r2(p.x), r2(oy), r2(p.z)], e: [r2(hx), r2(hy), r2(hz)], hit: hitP ? hitP.id : -1 };
    if (veh) { if (veh.kind === undefined) ev.hit = veh.driver; else ev.v = veh.id; } // a v1 taxi keeps the v1 event: `hit` names its driver
    m.emit(ev);
    if (hitP) damage(m, hitP, p, w.damage, wi, mult, undefined, p.x, p.z);
    // the flashlight bonus rides in `hp`: the vehicle's owner applies the armour share, and x2 commutes exactly with it
    else if (veh) m.services.damageVehicle(veh.id, w.damage * mult, p, wi, hx, hy, hz);
  }
  if (am.mag <= 0) startReload(m, p);
  m.fired(p, wi, p.x, oy, p.z);
}

/** The lag-compensation sample of `q` from `rewind` seconds ago (never further back than net.rewindMaxMs, or than the history goes); undefined when there is none yet. */
function rewound(m: Match, q: Player, rewind: number): HistEntry | undefined {
  const H = q.hist; if (!H.length) return undefined;
  const t = m.time - Math.min(rewind, CONFIG.net.rewindMaxMs / 1000);
  for (let i = H.length - 1; i >= 0; i--) if (H[i].t <= t) return H[i];
  return H[0];
}

/** MatchHost.hitCylinder: without a rewind the cylinder is the player as it stands now; with one, place and stance both come from the same history sample. */
export function hitCylinder(m: Match, q: Player, rewind: number, out: HitCyl): boolean {
  if (!q.alive || q.gone) return false;
  const veh = q.vehicle >= 0 ? m.vehicles[q.vehicle] : undefined; if (veh && veh.kind !== undefined) return false; // inside a v2 vehicle: only damageVehicle reaches it
  const e = rewind > 0 ? rewound(m, q, rewind) : undefined;
  if (e) { out.x = e.x; out.y = e.y; out.z = e.z; out.r = e.hr; out.h = e.hh; }
  else { out.x = q.x; out.y = q.y ?? 0; out.z = q.z; out.r = hitboxRadius(q); out.h = hitboxHeight(q); }
  return true;
}

export function hitscan(m: Match, shooter: Player, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number, rewind: number, out: ShotHit): boolean {
  let t = m.world.raycast(ox, oy, oz, dx, dy, dz, range, m.destroyedSet).t; out.player = null; out.vehicle = -1;
  for (const q of m.players.values()) {
    if (q === shooter || q.vehicle >= 0 || !hitCylinder(m, q, rewind, CYL)) continue; // a rider is reached through its vehicle's body
    const tc = rayCylinder(ox, oy, oz, dx, dy, dz, CYL.x, CYL.z, CYL.r, CYL.y, CYL.y + CYL.h);
    if (tc >= 0 && tc < t) { t = tc; out.player = q; }
  }
  for (const veh of m.vehicles) {
    if (veh.gone || veh.id === shooter.vehicle) continue;
    // a v1 taxi keeps its v1 ray box (0.2 m of clearance under the floor); every other kind is the body its owner reports
    const tv = veh.kind === undefined ? rayBox(vehBox(veh), ox, oy, oz, dx, dy, dz, t) : m.services.vehicleBody(veh, BODY) ? rayObb(BODY, ox, oy, oz, dx, dy, dz, t) : Infinity;
    if (tv < t) { t = tv; out.player = null; out.vehicle = veh.id; }
  }
  out.t = t; out.x = ox + dx * t; out.y = oy + dy * t; out.z = oz + dz * t;
  return out.player !== null || out.vehicle >= 0;
}

/** A weapon hit: the v1 multipliers, then the shared path. `flashMult` is the attacker's flashlight bonus at the time of firing. */
export function damage(m: Match, target: Player, attacker: Player | null, base: number, weapon: number, flashMult: number, scale?: number, sx?: number, sz?: number, from?: AsFired) {
  if (!target.alive || m.over || m.time < target.protectedUntil) return 0;
  let dmg = base * flashMult;
  if (attacker) {
    dmg *= scale ?? attackScale(attacker);
    const ah = from ? from.h : attacker.baseH; // a grenade or rocket hits with the size its thrower had, not the one it has now
    if (attacker !== target && target.baseH > ah) dmg *= Math.pow(target.baseH / ah, CONFIG.growth.underdogDamageExponent);
  }
  if (flashOn(target)) dmg *= CONFIG.flashlight.damageTakenMult;
  const d: DamageCtx = { target, attacker, weapon, amount: dmg, absorbed: 0, frac: 0, lethal: false, exact: false, sx, sz };
  if (from) d.from = from;
  return hurt(m, d);
}

export function damageExact(m: Match, target: Player, attacker: Player | null, hp: number, cause: number, sx?: number, sz?: number) {
  if (!target.alive || m.over || m.time < target.protectedUntil) return 0;
  return hurt(m, { target, attacker, weapon: cause, amount: hp, absorbed: 0, frac: 0, lethal: false, exact: true, sx, sz });
}

/** The single place where health changes: modifyDamage -> health -> `dmg` event -> onDamage -> kill. */
function hurt(m: Match, d: DamageCtx): number {
  const target = d.target;
  m.systems.run('modifyDamage', m, d);
  if (!(d.amount > 0)) d.amount = 0; // a system may absorb all of it; nothing ever heals through here
  target.hp -= d.amount; d.frac = d.amount / target.maxHp; d.lethal = target.hp <= 0;
  const ev: GameEvent = { k: 'dmg', i: target.id, by: d.attacker ? d.attacker.id : -1, a: Math.round(d.amount), hp: Math.max(0, Math.round(target.hp)) };
  if (d.absorbed > 0) ev.os = Math.max(0, Math.round(d.shield ?? 0));
  if (d.exact) ev.w = d.weapon;
  m.emit(ev);
  m.systems.run('onDamage', m, d);
  if (target.hp <= 0) kill(m, target, d.attacker, d.weapon, d.from);
  return d.amount;
}

/**
 * `from` (a grenade or rocket): the kill belongs to the life that launched it. While that life goes on it is a normal
 * kill; once it has ended (dead, or respawned as a new six-inch life) the elimination still counts for the thrower on
 * the scoreboard and in the feed (`late`), but nobody grows and no system scores it.
 */
function kill(m: Match, victim: Player, killer: Player | null, weapon: number, from?: AsFired) {
  if (!victim.alive) return; // never count an already-eliminated player twice
  victim.alive = false; victim.hp = 0; victim.deaths++; victim.respawnAt = m.time + CONFIG.respawn.delay;
  victim.cover = null; victim.rampage = false; victim.queue.length = 0;
  m.services.unseat(victim);
  const sameLife = !!killer && killer.alive && (!from || from.life === killer.deaths);
  const credited = !!killer && killer !== victim && (sameLife || !!from); // suicides and environment never count
  const valid = credited && sameLife; // ...and only the life that did it grows
  const k: KillCtx = { victim, killer: valid ? killer : null, weapon, credits: 1, money: 0, respawnExtra: 0 };
  m.systems.run('onKill', m, k);
  victim.respawnAt += k.respawnExtra;
  if (valid) {
    const pct = killer!.hp / killer!.maxHp;
    killer!.kills += k.credits; killer!.lifetimeKills++; // credits climb the growth ladder; the scoreboard counts eliminations
    m.setHeight(killer!, heightForKills(killer!.kills));
    killer!.maxHp = maxHealthForKills(killer!.kills);
    killer!.hp = killer!.maxHp * pct; // keep the same health percentage
    m.refit(killer!);
  }
  else if (credited) killer!.lifetimeKills++; // a late kill: on the scoreboard only
  // the event and the win check carry the permanent height, never one a growth shot inflated
  const ev: GameEvent = { k: 'kill', v: victim.id, by: credited ? killer!.id : -1, w: weapon, h: credited ? killer!.baseH : 0, streak: credited ? killer!.kills : 0 };
  if (credited && !valid) ev.late = 1;
  if (valid && k.credits !== 1) ev.c = k.credits;
  if (valid && k.money) ev.$ = k.money;
  m.emit(ev);
  if (valid && killer!.baseH >= m.winH) {
    for (const p of m.players.values()) m.services.cancelChannel(p, 'over'); // nothing ticks after the end: every running channel gets its `chanx` now, ahead of the `win`
    m.over = true; m.winner = killer!.id;
    m.emit({ k: 'win', i: killer!.id, h: killer!.baseH, kills: killer!.lifetimeKills, dur: m.time, mult: Math.pow(CONFIG.growth.factorPerKill, killer!.kills) });
  }
}

/** Ray against an oriented box given by its centre pose and half extents (a vehicle body). Returns the distance to the entry point (0 when the ray starts inside) or Infinity. */
export function rayObb(b: ObstacleBox, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax: number): number {
  Q.x = b.qx; Q.y = b.qy; Q.z = b.qz; Q.w = b.qw;
  qrotInv(RO, Q, vset(RO, ox - b.x, oy - b.y, oz - b.z)); qrotInv(RD, Q, vset(RD, dx, dy, dz));
  let t0 = 0, t1 = tMax;
  for (let i = 0; i < 3; i++) {
    const o = i === 0 ? RO.x : i === 1 ? RO.y : RO.z, d = i === 0 ? RD.x : i === 1 ? RD.y : RD.z, h = i === 0 ? b.hx : i === 1 ? b.hy : b.hz;
    if (Math.abs(d) < 1e-9) { if (o < -h || o > h) return Infinity; continue; }
    let a = (-h - o) / d, c = (h - o) / d; if (a > c) { const s = a; a = c; c = s; }
    if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return Infinity;
  }
  return t0;
}
