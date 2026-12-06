/**
 * Authoritative match simulation. No sockets in here: Room feeds it inputs and broadcasts what it emits,
 * and the unit tests drive it directly. Clients never tell the server about kills, health, ammo,
 * growth, pickups, destruction or victory - all of that is decided in this file.
 */
import {
  CONFIG, WEAPONS, WEAPON_ORDER, WeaponId, World, MoveState, VehState, InputCmd, CoverState, GameEvent, Snapshot, MatchInit, PSnap,
  LobbyPlayer, F, VF, PICKUP_KINDS, PickupKind, stepPlayer, stepVehicle, emptyInput, DT, fwdX, fwdZ, heightForKills, maxHealthForKills,
  playerRadius, sizeScale, winHeight, isFirearm, rayCylinder, rayBox, mulberry32, clamp, Box,
} from '@dr/shared';
import { BotBrain, botThink } from './bots';

export interface Ammo { mag: number; reserve: number }
export interface Player extends MoveState {
  id: number; name: string; color: number; bot: boolean; connected: boolean; gone: boolean;
  pitch: number; kills: number; lifetimeKills: number; deaths: number; hp: number; maxHp: number; alive: boolean;
  respawnAt: number; protectedUntil: number; flash: boolean; vehicle: number; weapon: WeaponId;
  owned: Set<WeaponId>; ammo: Record<string, Ammo>; grenades: number; healthPacks: number;
  reloadUntil: number; nextFireAt: number; lastSeq: number; queue: InputCmd[]; credit: number; lastInput: InputCmd;
  ramUntil: number; hist: { t: number; x: number; z: number }[];
}
export interface Vehicle extends VehState { id: number; lights: boolean; driver: number }
export interface Pickup { id: number; kind: PickupKind; x: number; z: number; avail: boolean; respawnAt: number }
interface Projectile { id: number; kind: 'grenade' | 'rocket'; owner: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; mult: number; scale: number; dmgScale: number }
export interface MatchOpts { seed?: number; winHeight?: number }

export class Match {
  time = 0;
  over = false;
  winner = -1;
  players = new Map<number, Player>();
  vehicles: Vehicle[] = [];
  pickups: Pickup[] = [];
  projectiles: Projectile[] = [];
  destroyed = new Map<number, number>();
  destroyedSet = new Set<number>();
  bots = new Map<number, BotBrain>();
  winH: number;
  rng: () => number;
  onEvent: (e: GameEvent) => void = () => {};
  private nextProj = 1;
  private spawnPts: number[][];

  constructor(public world: World, roster: LobbyPlayer[], opts: MatchOpts = {}) {
    this.rng = mulberry32(opts.seed ?? 12345);
    this.winH = opts.winHeight ?? winHeight(world.tallest);
    this.spawnPts = world.map.spawns.slice();
    const pts = this.pickSeparated(roster.length);
    roster.forEach((lp, i) => {
      const s = pts[i]; const yaw = Math.atan2(-Math.cos(s[2]), -Math.sin(s[2]));
      const v: Vehicle = { id: i, x: s[0], z: s[1], yaw, speed: 0, engine: true, lights: false, driver: lp.id };
      this.vehicles.push(v);
      const p = this.makePlayer(lp); p.x = v.x; p.z = v.z; p.yaw = yaw; p.vehicle = v.id;
      this.players.set(lp.id, p);
      if (lp.bot) this.bots.set(lp.id, new BotBrain());
    });
    this.generatePickups();
  }

  private pickSeparated(n: number): number[][] {
    const pool = this.spawnPts.slice(); const out: number[][] = [];
    out.push(pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
    while (out.length < n && pool.length) { // farthest-point sampling keeps the taxis apart
      let bi = 0, bd = -1;
      pool.forEach((c, i) => { const d = Math.min(...out.map((o) => Math.hypot(o[0] - c[0], o[1] - c[1]))); if (d > bd) { bd = d; bi = i; } });
      out.push(pool.splice(bi, 1)[0]);
    }
    while (out.length < n) out.push([out.length * 8, 0, 0]);
    return out;
  }

  private makePlayer(lp: LobbyPlayer): Player {
    const p = {
      id: lp.id, name: lp.name, color: lp.color, bot: lp.bot, connected: true, gone: false,
      x: 0, z: 0, yaw: 0, pitch: 0, h: 0, cover: null as CoverState | null, rampage: false, peek: 0, moving: 0,
      kills: 0, lifetimeKills: 0, deaths: 0, hp: 0, maxHp: 0, alive: true, respawnAt: 0, protectedUntil: 0, flash: false, vehicle: -1,
      weapon: 'pistol' as WeaponId, owned: new Set<WeaponId>(), ammo: {}, grenades: 0, healthPacks: 0, reloadUntil: 0, nextFireAt: 0,
      lastSeq: 0, queue: [], credit: 2, lastInput: emptyInput(), ramUntil: 0, hist: [],
    } as Player;
    this.resetLife(p);
    return p;
  }

  /** Everything that death takes away: size, health, streak, pickups. Lifetime kills stay on the scoreboard. */
  private resetLife(p: Player) {
    p.kills = 0; p.h = heightForKills(0); p.maxHp = maxHealthForKills(0); p.hp = p.maxHp; p.alive = true;
    p.cover = null; p.rampage = false; p.flash = false; p.vehicle = -1;
    p.owned = new Set<WeaponId>(['pistol', 'blade']); p.weapon = 'pistol';
    p.ammo = { pistol: { mag: WEAPONS.pistol.magazine, reserve: WEAPONS.pistol.startReserve } };
    p.grenades = 0; p.healthPacks = 0; p.reloadUntil = 0; p.nextFireAt = 0;
  }

  private generatePickups() {
    const cand: { x: number; z: number; w: number }[] = [];
    for (const b of this.world.buildings) {
      if (!b.doorEdges) continue;
      for (const s of this.world.getInterior(b).spots.slice(0, 2)) cand.push({ x: s[0], z: s[1], w: 1.6 / (1 + Math.hypot(s[0], s[1]) / 350) });
    }
    for (const r of this.world.map.roads) {
      if (r.c !== 'service' && r.c !== 'footway' && r.c !== 'residential' && r.c !== 'pedestrian') continue;
      const n = r.p.length / 2; const i = Math.floor(this.rng() * n);
      const x = r.p[i * 2] + (this.rng() - 0.5) * 2, z = r.p[i * 2 + 1] + (this.rng() - 0.5) * 2;
      if (Math.hypot(x, z) > this.world.radius - 30 || this.world.buildingAt(x, z)) continue;
      cand.push({ x, z, w: 1 / (1 + Math.hypot(x, z) / 350) });
    }
    const weights = CONFIG.pickups.weights; const total = Object.values(weights).reduce((a, b) => a + b, 0);
    let sumW = cand.reduce((a, c) => a + c.w, 0);
    for (let k = 0; k < CONFIG.pickups.count && cand.length; k++) {
      let r = this.rng() * sumW, ci = 0;
      for (; ci < cand.length - 1; ci++) { r -= cand[ci].w; if (r <= 0) break; }
      const c = cand.splice(ci, 1)[0]; sumW -= c.w;
      if (this.pickups.some((q) => Math.hypot(q.x - c.x, q.z - c.z) < 6)) { k--; continue; }
      let t = this.rng() * total, kind: PickupKind = 'ammo';
      for (const key of PICKUP_KINDS) { t -= weights[key]; if (t <= 0) { kind = key; break; } }
      this.pickups.push({ id: this.pickups.length, kind, x: +c.x.toFixed(2), z: +c.z.toFixed(2), avail: true, respawnAt: 0 });
    }
  }

  // ------------------------------------------------------------------ client intents
  queueInput(id: number, inp: InputCmd) {
    const p = this.players.get(id); if (!p || p.gone) return;
    if (inp.seq <= p.lastSeq && p.queue.length === 0 && inp.seq !== 0) return; // stale / replayed
    p.queue.push(inp); if (p.queue.length > 10) p.queue.splice(0, p.queue.length - 10);
  }

  /** The player's client restarted (page reload / reconnect): its input numbering starts again from 1, so forget where the old one had got to. */
  rejoined(id: number) { const p = this.players.get(id); if (!p) return; p.lastSeq = 0; p.queue.length = 0; p.lastInput = { ...emptyInput(0), yaw: p.yaw, pitch: p.pitch }; }

  action(id: number, a: string, v = 0) {
    const p = this.players.get(id); if (!p || !p.alive || this.over) return;
    switch (a) {
      case 'reload': this.startReload(p); break;
      case 'flash': p.flash = !p.flash; this.emit({ k: 'snd', s: 'lights', i: p.id }); break;
      case 'weapon': {
        const w = WEAPON_ORDER[v | 0]; if (!w || w === p.weapon) break;
        if (w === 'grenade' ? p.grenades <= 0 : !p.owned.has(w)) break;
        p.weapon = w; p.reloadUntil = 0; p.nextFireAt = Math.max(p.nextFireAt, this.time + 0.25); break;
      }
      case 'heal':
        if (p.healthPacks > 0 && p.hp < p.maxHp) { p.healthPacks--; p.hp = Math.min(p.maxHp, p.hp + p.maxHp * CONFIG.pickups.healFraction); this.emit({ k: 'snd', s: 'heal', i: p.id }); }
        break;
      case 'pickup': this.tryPickups(p, true); break;
      case 'enter': {
        if (p.vehicle >= 0 || p.h > CONFIG.vehicle.maxDriverHeight) break;
        let best: Vehicle | null = null, bd = CONFIG.vehicle.enterReach + playerRadius(p.h);
        for (const veh of this.vehicles) { if (veh.driver >= 0) continue; const d = Math.hypot(veh.x - p.x, veh.z - p.z); if (d < bd) { bd = d; best = veh; } }
        if (best) { best.driver = p.id; p.vehicle = best.id; p.cover = null; p.rampage = false; p.x = best.x; p.z = best.z; this.emit({ k: 'snd', s: 'door', i: p.id }); }
        break;
      }
      case 'exit': this.exitVehicle(p); break;
      case 'engine': { const veh = this.vehicles[p.vehicle]; if (veh) { veh.engine = !veh.engine; this.emit({ k: 'snd', s: 'engine', i: p.id }); } break; }
      case 'lights': { const veh = this.vehicles[p.vehicle]; if (veh) { veh.lights = !veh.lights; this.emit({ k: 'snd', s: 'lights', i: p.id }); } break; }
    }
  }

  private exitVehicle(p: Player) {
    const veh = this.vehicles[p.vehicle]; if (!veh) return;
    veh.driver = -1; p.vehicle = -1;
    const rx = Math.cos(veh.yaw), rz = -Math.sin(veh.yaw); const r = playerRadius(p.h);
    const pos = { x: veh.x - rx * (1.25 + r), z: veh.z - rz * (1.25 + r) }; // driver's side
    this.world.collideCircle(pos, r, p.h, { destroyed: this.destroyedSet });
    p.x = pos.x; p.z = pos.z; p.yaw = veh.yaw;
    this.emit({ k: 'snd', s: 'door', i: p.id });
  }

  private startReload(p: Player) {
    const w = WEAPONS[p.weapon]; const am = p.ammo[p.weapon];
    if (!am || w.magazine === 0 || p.reloadUntil > 0 || am.mag >= w.magazine || am.reserve <= 0) return;
    p.reloadUntil = this.time + w.reload; this.emit({ k: 'snd', s: 'reload', i: p.id });
  }

  flashOn(p: Player) { return p.flash && isFirearm(p.weapon) && p.vehicle < 0 && p.alive; }

  /** Client asks to fire along `d`. Position, timing, ammo and hits are all resolved here. */
  fire(id: number, d: number[], rewind = 0) {
    const p = this.players.get(id);
    if (!p || !p.alive || this.over || p.vehicle >= 0 || this.time < p.nextFireAt || p.reloadUntil > 0) return;
    let dx = +d[0], dy = +d[1], dz = +d[2]; const len = Math.hypot(dx, dy, dz);
    if (!(len > 1e-6) || !Number.isFinite(len)) return;
    dx /= len; dy /= len; dz /= len;
    const w = WEAPONS[p.weapon]; const wi = WEAPON_ORDER.indexOf(p.weapon);
    p.nextFireAt = this.time + w.fireInterval - 0.012; // small tolerance for network jitter
    p.protectedUntil = 0; // shooting ends spawn protection
    const mult = this.flashOn(p) ? CONFIG.flashlight.damageDealtMult : 1;
    const scale = sizeScale(p.h); const oy = p.h * CONFIG.player.muzzleHeight;

    if (w.kind === 'melee') {
      const reach = playerRadius(p.h) + p.h * 0.7; let hit = -1, bd = 1e9;
      for (const q of this.players.values()) {
        if (q === p || !q.alive || q.vehicle >= 0) continue;
        const ex = q.x - p.x, ez = q.z - p.z; const dist = Math.hypot(ex, ez); const gap = dist - playerRadius(q.h);
        if (gap > reach || gap >= bd) continue;
        const hl = Math.hypot(dx, dz) || 1; if (dist > 1e-6 && (ex * dx + ez * dz) / (dist * hl) < 0.3 && gap > 0) continue; // must roughly face the target
        if (!this.world.lineOfSight(p.x, oy, p.z, q.x, Math.min(q.h * 0.5, oy), q.z, this.destroyedSet)) continue;
        bd = gap; hit = q.id;
      }
      this.emit({ k: 'melee', i: p.id, hit });
      if (hit >= 0) this.damage(this.players.get(hit)!, p, w.damage, wi, 1);
      return;
    }
    if (w.kind === 'thrown') {
      if (p.grenades <= 0) return;
      p.grenades--; const sp = w.projectileSpeed! * Math.sqrt(scale);
      this.projectiles.push({ id: this.nextProj++, kind: 'grenade', owner: p.id, x: p.x + dx * playerRadius(p.h), y: oy, z: p.z + dz * playerRadius(p.h),
        vx: dx * sp, vy: dy * sp + sp * 0.28, vz: dz * sp, life: w.fuse!, mult: 1, scale, dmgScale: this.attackScale(p) });
      this.emit({ k: 'snd', s: 'throw', i: p.id });
      if (p.grenades <= 0) p.weapon = 'pistol';
      return;
    }
    const am = p.ammo[p.weapon];
    if (!am || am.mag <= 0) { this.emit({ k: 'snd', s: 'empty', i: p.id }); this.startReload(p); return; }
    am.mag--;
    // server-side spread
    if (w.spread > 0) {
      dx += (this.rng() - 0.5) * 2 * w.spread; dy += (this.rng() - 0.5) * 2 * w.spread; dz += (this.rng() - 0.5) * 2 * w.spread;
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    }
    if (w.kind === 'rocket') {
      const sp = w.projectileSpeed! * Math.sqrt(scale); const off = playerRadius(p.h) * 1.2;
      this.projectiles.push({ id: this.nextProj++, kind: 'rocket', owner: p.id, x: p.x + dx * off, y: oy + dy * off, z: p.z + dz * off,
        vx: dx * sp, vy: dy * sp, vz: dz * sp, life: (w.range * scale) / sp, mult, scale, dmgScale: this.attackScale(p) });
      this.emit({ k: 'shot', i: p.id, w: wi, o: [p.x, oy, p.z], e: [p.x + dx * off * 2, oy + dy * off * 2, p.z + dz * off * 2], hit: -1 });
      if (am.mag <= 0) this.startReload(p);
      return;
    }
    // hitscan
    const range = w.range * scale;
    const wh = this.world.raycast(p.x, oy, p.z, dx, dy, dz, range, this.destroyedSet);
    let bestT = wh.t, hitP: Player | null = null, armor = 1;
    for (const q of this.players.values()) {
      if (q === p || !q.alive || q.vehicle >= 0) continue;
      const pos = this.rewound(q, rewind);
      const t = rayCylinder(p.x, oy, p.z, dx, dy, dz, pos.x, pos.z, playerRadius(q.h), 0, q.h);
      if (t >= 0 && t < bestT) { bestT = t; hitP = q; armor = 1; }
    }
    for (const veh of this.vehicles) {
      if (veh.driver === p.id) continue;
      const t = rayBox(vehBox(veh), p.x, oy, p.z, dx, dy, dz, bestT);
      if (t < bestT) { bestT = t; hitP = veh.driver >= 0 ? this.players.get(veh.driver)! : null; armor = CONFIG.vehicle.armor; }
    }
    this.emit({ k: 'shot', i: p.id, w: wi, o: [r2(p.x), r2(oy), r2(p.z)], e: [r2(p.x + dx * bestT), r2(oy + dy * bestT), r2(p.z + dz * bestT)], hit: hitP ? hitP.id : -1 });
    if (hitP) this.damage(hitP, p, w.damage * armor, wi, mult);
    if (am.mag <= 0) this.startReload(p);
  }

  private rewound(q: Player, rewind: number) {
    if (rewind <= 0 || !q.hist.length) return q;
    const t = this.time - Math.min(rewind, 0.3);
    for (let i = q.hist.length - 1; i >= 0; i--) if (q.hist[i].t <= t) return q.hist[i];
    return q.hist[0];
  }

  /** How much a player's attacks are multiplied by their size (see CONFIG.growth.attackerDamageExponent). */
  attackScale(p: Player) { return Math.pow(p.h / CONFIG.growth.startHeight, CONFIG.growth.attackerDamageExponent); }

  /** The single place where health changes. `flashMult` is the attacker's flashlight bonus at the time of firing. */
  damage(target: Player, attacker: Player | null, base: number, weapon: number, flashMult: number, attackScale?: number) {
    if (!target.alive || this.over || this.time < target.protectedUntil) return 0;
    let dmg = base * flashMult;
    if (attacker) {
      dmg *= attackScale ?? this.attackScale(attacker);
      if (attacker !== target && target.h > attacker.h) dmg *= Math.pow(target.h / attacker.h, CONFIG.growth.underdogDamageExponent);
    }
    if (this.flashOn(target)) dmg *= CONFIG.flashlight.damageTakenMult;
    target.hp -= dmg;
    this.emit({ k: 'dmg', i: target.id, by: attacker ? attacker.id : -1, a: Math.round(dmg), hp: Math.max(0, Math.round(target.hp)) });
    if (target.hp <= 0) this.kill(target, attacker, weapon);
    return dmg;
  }

  private kill(victim: Player, killer: Player | null, weapon: number) {
    if (!victim.alive) return; // never count an already-eliminated player twice
    victim.alive = false; victim.hp = 0; victim.deaths++; victim.respawnAt = this.time + CONFIG.respawn.delay;
    victim.cover = null; victim.rampage = false; victim.queue.length = 0;
    if (victim.vehicle >= 0) { this.vehicles[victim.vehicle].driver = -1; victim.vehicle = -1; }
    const valid = killer && killer !== victim && killer.alive; // suicides and environment never grow anyone
    if (valid) {
      const pct = killer!.hp / killer!.maxHp;
      killer!.kills++; killer!.lifetimeKills++;
      killer!.h = heightForKills(killer!.kills);
      killer!.maxHp = maxHealthForKills(killer!.kills);
      killer!.hp = killer!.maxHp * pct; // keep the same health percentage
      if (killer!.cover && killer!.h > this.world.buildings[killer!.cover.b].h) killer!.cover = null;
      if (killer!.vehicle >= 0 && killer!.h > CONFIG.vehicle.maxDriverHeight) { this.exitVehicle(killer!); this.emit({ k: 'eject', i: killer!.id }); }
    }
    this.emit({ k: 'kill', v: victim.id, by: valid ? killer!.id : -1, w: weapon, h: valid ? killer!.h : 0, streak: valid ? killer!.kills : 0 });
    if (valid && killer!.h >= this.winH) {
      this.over = true; this.winner = killer!.id;
      this.emit({ k: 'win', i: killer!.id, h: killer!.h, kills: killer!.lifetimeKills, dur: this.time, mult: Math.pow(CONFIG.growth.factorPerKill, killer!.kills) });
    }
  }

  private explode(x: number, y: number, z: number, owner: Player | null, base: number, radius: number, mult: number, dmgScale: number) {
    this.emit({ k: 'boom', x: r2(x), y: r2(y), z: r2(z), r: r2(radius), by: owner ? owner.id : -1 });
    for (const q of [...this.players.values()]) {
      if (!q.alive) continue;
      const cy = clamp(y, 0, q.h); const d = Math.max(0, Math.hypot(q.x - x, cy - y, q.z - z) - playerRadius(q.h));
      if (d >= radius) continue;
      if (!this.world.lineOfSight(x, Math.max(0.03, y), z, q.x, Math.max(q.h * 0.6, 0.03), q.z, this.destroyedSet)) continue;
      this.damage(q, owner, base * (1 - d / radius), owner ? WEAPON_ORDER.indexOf('grenade') : -1, mult, dmgScale);
    }
  }

  private destroyBuilding(id: number, by: Player) {
    if (this.destroyedSet.has(id)) return;
    const b = this.world.buildings[id]; if (!(by.h > b.h)) return; // server re-checks the size rule
    const seed = Math.floor(this.rng() * 0x7fffffff);
    this.destroyed.set(id, seed); this.destroyedSet.add(id);
    this.emit({ k: 'destroy', b: id, seed, by: by.id });
    for (const q of [...this.players.values()]) { // anyone hiding inside gets flattened
      if (q === by || !q.alive) continue;
      if (q.cover && q.cover.b === id) q.cover = null;
      if (this.world.pointInBuilding(b, q.x, q.z)) this.damage(q, by, 60, -2, 1);
    }
  }

  private stomp(p: Player) {
    const S = CONFIG.stomp; const r = playerRadius(p.h) * 0.85;
    for (const q of [...this.players.values()]) {
      if (q === p || !q.alive || q.vehicle >= 0 || p.h < q.h * S.ratio || this.time < q.ramUntil) continue;
      if (Math.hypot(q.x - p.x, q.z - p.z) > r) continue;
      if (this.world.buildingAt(q.x, q.z, this.destroyedSet) && !this.world.buildingAt(p.x, p.z, this.destroyedSet)) continue; // sheltered indoors
      q.ramUntil = this.time + S.interval; this.damage(q, p, S.damage, -4, 1);
    }
  }

  private tryPickups(p: Player, pressed: boolean) {
    if (p.vehicle >= 0) return;
    const reach = Math.max(CONFIG.player.pickupReachMin, p.h * CONFIG.player.pickupReachPerHeight);
    for (const pk of this.pickups) {
      if (!pk.avail || Math.abs(pk.x - p.x) > reach || Math.abs(pk.z - p.z) > reach || Math.hypot(pk.x - p.x, pk.z - p.z) > reach) continue;
      const auto = pk.kind === 'ammo' || pk.kind === 'health';
      if (!auto && !pressed) continue;
      if (!this.give(p, pk.kind)) continue;
      pk.avail = false; pk.respawnAt = this.time + CONFIG.pickups.respawnSeconds; // taken: nobody else can grab it this tick
      this.emit({ k: 'pk', id: pk.id, by: p.id });
    }
  }

  private give(p: Player, kind: PickupKind): boolean {
    if (kind === 'health') { if (p.healthPacks >= CONFIG.player.maxHealthPacks) return false; p.healthPacks++; return true; }
    if (kind === 'grenade') { if (p.grenades >= WEAPONS.grenade.maxReserve) return false; p.grenades = Math.min(WEAPONS.grenade.maxReserve, p.grenades + WEAPONS.grenade.pickupReserve); return true; }
    if (kind === 'ammo') {
      const order: WeaponId[] = [isFirearm(p.weapon) ? p.weapon : 'pistol', 'pistol'];
      for (const w of order) { const am = p.ammo[w], def = WEAPONS[w]; if (am && am.reserve < def.maxReserve) { am.reserve = Math.min(def.maxReserve, am.reserve + Math.max(def.magazine, 8)); return true; } }
      return false;
    }
    const def = WEAPONS[kind];
    if (!p.owned.has(kind)) { p.owned.add(kind); p.ammo[kind] = { mag: def.pickupMag, reserve: def.pickupReserve }; p.weapon = kind; p.reloadUntil = 0; return true; }
    const am = p.ammo[kind]; if (am.reserve >= def.maxReserve) return false;
    am.reserve = Math.min(def.maxReserve, am.reserve + def.pickupMag + def.pickupReserve); return true;
  }

  // ------------------------------------------------------------------ simulation tick
  tick(dt = DT) {
    if (this.over) return;
    this.time += dt;
    const hits: number[] = [];
    for (const p of this.players.values()) {
      if (p.gone) continue;
      if (!p.alive) { if (this.time >= p.respawnAt) this.respawn(p); else { p.queue.length = 0; continue; } }
      p.credit = Math.min(6, p.credit + 1);
      const brain = this.bots.get(p.id);
      if (brain) { p.queue.length = 0; p.queue.push(botThink(this, p, brain)); }
      else if (!p.connected) { p.queue.length = 0; p.queue.push({ ...emptyInput(p.lastSeq), yaw: p.yaw, pitch: p.pitch }); }
      let n = 0;
      while (p.queue.length && p.credit > 0 && n < 4 && p.alive) {
        const inp = p.queue.shift()!; p.credit--; n++;
        if (p.vehicle >= 0) {
          const veh = this.vehicles[p.vehicle];
          stepVehicle(veh, inp, DT, this.world, this.destroyedSet);
          p.x = veh.x; p.z = veh.z; p.yaw = inp.yaw; p.cover = null; p.rampage = false; p.moving = 0;
        } else {
          hits.length = 0;
          stepPlayer(p, inp, DT, this.world, this.destroyedSet, hits);
          for (const b of hits) this.destroyBuilding(b, p);
        }
        p.pitch = inp.pitch; p.lastSeq = inp.seq; p.lastInput = inp;
      }
      if (p.reloadUntil > 0 && this.time >= p.reloadUntil) {
        p.reloadUntil = 0; const am = p.ammo[p.weapon], def = WEAPONS[p.weapon];
        if (am) { const need = Math.min(def.magazine - am.mag, am.reserve); am.mag += need; am.reserve -= need; }
      }
      if (p.alive) this.tryPickups(p, false);
      if (p.alive && p.vehicle < 0 && p.moving > 0.2) this.stomp(p);
      p.hist.push({ t: this.time, x: p.x, z: p.z }); if (p.hist.length > 14) p.hist.shift();
    }
    // driverless taxis keep rolling until drag stops them; occupied ones can run people over
    const idle = emptyInput();
    for (const veh of this.vehicles) {
      if (veh.driver < 0) { if (Math.abs(veh.speed) > 0.01) stepVehicle(veh, idle, dt, this.world, this.destroyedSet); continue; }
      if (Math.abs(veh.speed) < CONFIG.vehicle.ramMinSpeed) continue;
      const driver = this.players.get(veh.driver)!; const box = vehBox(veh);
      for (const q of [...this.players.values()]) {
        if (q === driver || !q.alive || q.vehicle >= 0 || q.h > 3 || this.time < q.ramUntil) continue;
        const ex = q.x - box.x, ez = q.z - box.z; const lu = ex * box.ux + ez * box.uz, lv = -ex * box.uz + ez * box.ux; const r = playerRadius(q.h);
        if (Math.abs(lu) < box.hu + r && Math.abs(lv) < box.hv + r) { q.ramUntil = this.time + 0.7; this.damage(q, driver, Math.abs(veh.speed) * CONFIG.vehicle.ramDamagePerMps, -3, 1, 1); }
      }
    }
    this.stepProjectiles(dt);
    for (const pk of this.pickups) if (!pk.avail && this.time >= pk.respawnAt) { pk.avail = true; this.emit({ k: 'pkr', id: pk.id }); }
  }

  private stepProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i]; const owner = this.players.get(pr.owner) ?? null;
      const def = WEAPONS[pr.kind]; let boom = false;
      const sp = Math.hypot(pr.vx, pr.vy, pr.vz); const step = sp * dt;
      const dx = pr.vx / (sp || 1), dy = pr.vy / (sp || 1), dz = pr.vz / (sp || 1);
      let tHit = step + 1;
      const wh = sp > 1e-6 ? this.world.raycast(pr.x, pr.y, pr.z, dx, dy, dz, step, this.destroyedSet) : null;
      if (wh && wh.kind !== 'none') tHit = wh.t;
      if (pr.kind === 'rocket') {
        for (const q of this.players.values()) {
          if (q.id === pr.owner || !q.alive) continue;
          const t = rayCylinder(pr.x, pr.y, pr.z, dx, dy, dz, q.x, q.z, playerRadius(q.h), 0, q.h); if (t >= 0 && t < tHit && t <= step) tHit = t;
        }
        if (tHit <= step) { pr.x += dx * tHit; pr.y += dy * tHit; pr.z += dz * tHit; boom = true; }
        else { pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.z += pr.vz * dt; }
      } else {
        if (tHit <= step) {
          if (wh!.kind === 'ground') { pr.y = 0.02; pr.vy = Math.abs(pr.vy) * 0.35; pr.vx *= 0.55; pr.vz *= 0.55; pr.x += pr.vx * dt; pr.z += pr.vz * dt; }
          else { pr.vx *= -0.3; pr.vz *= -0.3; pr.vy *= 0.5; }
        } else { pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.z += pr.vz * dt; }
        pr.vy -= 9.81 * dt;
        if (pr.y < 0.02) { pr.y = 0.02; pr.vy = 0; pr.vx *= 0.8; pr.vz *= 0.8; }
      }
      pr.life -= dt;
      if (boom || pr.life <= 0) {
        this.projectiles.splice(i, 1);
        this.explode(pr.x, pr.y, pr.z, owner, def.damage, def.blastRadius! * pr.scale, pr.mult, pr.dmgScale);
      }
    }
  }

  private respawn(p: Player) {
    this.resetLife(p);
    // safest spawn = the one farthest from every living opponent
    let best = this.spawnPts[0], bd = -1;
    for (const s of this.spawnPts) {
      let d = 1e9;
      for (const q of this.players.values()) if (q !== p && q.alive && !q.gone) d = Math.min(d, Math.hypot(q.x - s[0], q.z - s[1]) - q.h * 3);
      d += this.rng() * 40;
      if (d > bd) { bd = d; best = s; }
    }
    const pos = { x: best[0] + Math.sin(best[2]) * 3.2, z: best[1] - Math.cos(best[2]) * 3.2 }; // step off the roadway
    this.world.collideCircle(pos, playerRadius(p.h), p.h, { destroyed: this.destroyedSet });
    p.x = pos.x; p.z = pos.z; p.protectedUntil = this.time + CONFIG.respawn.protection; p.hist.length = 0;
    this.emit({ k: 'spawn', i: p.id, x: r2(p.x), z: r2(p.z) });
  }

  removePlayer(id: number) {
    const p = this.players.get(id); if (!p) return;
    if (p.vehicle >= 0) { this.vehicles[p.vehicle].driver = -1; p.vehicle = -1; }
    p.gone = true; p.alive = false; p.respawnAt = Infinity;
  }

  /** Test/dev hooks (server must be started with DEBUG_HOOKS=1). */
  debug(id: number, cmd: string, a: number, b: number) {
    const p = this.players.get(id); if (!p || !p.alive) return;
    if (cmd === 'tp') { if (p.vehicle >= 0) this.exitVehicle(p); const pos = { x: a, z: b }; this.world.collideCircle(pos, playerRadius(p.h), p.h, { destroyed: this.destroyedSet }); p.x = pos.x; p.z = pos.z; p.cover = null; p.protectedUntil = 0; }
    else if (cmd === 'grow') { const k = clamp(a | 0, 0, 20); const pct = p.hp / p.maxHp; p.kills = k; p.h = heightForKills(k); p.maxHp = maxHealthForKills(k); p.hp = p.maxHp * pct; if (p.vehicle >= 0 && p.h > CONFIG.vehicle.maxDriverHeight) this.exitVehicle(p); }
    else if (cmd === 'give') { for (const w of ['smg', 'rifle', 'sniper', 'rocket'] as WeaponId[]) { p.owned.add(w); p.ammo[w] = { mag: WEAPONS[w].magazine, reserve: WEAPONS[w].maxReserve }; } p.grenades = 4; p.healthPacks = 2; p.ammo.pistol.reserve = 32; }
    else if (cmd === 'hp') { p.hp = clamp(a, 1, p.maxHp); }
  }

  // ------------------------------------------------------------------ serialisation
  snapshot(): Snapshot {
    const ps: PSnap[] = [];
    for (const p of this.players.values()) {
      if (p.gone) continue;
      const am = p.ammo[p.weapon]; let inv = 0; for (const w of p.owned) inv |= 1 << WEAPON_ORDER.indexOf(w);
      let f = 0;
      if (p.alive) f |= F.alive; if (this.flashOn(p)) f |= F.flash; if (p.rampage) f |= F.rampage; if (p.cover) f |= F.cover;
      if (this.time < p.protectedUntil) f |= F.protected; if (p.connected) f |= F.connected; if (p.reloadUntil > 0) f |= F.reloading;
      if (p.bot) f |= F.bot; if (p.peek) f |= F.peek;
      const s: PSnap = {
        i: p.id, x: r3(p.x), z: r3(p.z), yw: r3(p.yaw), pt: r3(p.pitch), h: p.h, hp: Math.max(0, Math.round(p.hp * 10) / 10), mh: p.maxHp,
        k: p.kills, lk: p.lifetimeKills, d: p.deaths, f, w: WEAPON_ORDER.indexOf(p.weapon), vh: p.vehicle, sq: p.lastSeq,
        mg: am ? am.mag : 0, rs: p.weapon === 'grenade' ? p.grenades : am ? am.reserve : 0, gr: p.grenades, hk: p.healthPacks, inv,
        rl: p.reloadUntil > 0 ? Math.round((p.reloadUntil - this.time) * 1000) : 0,
      };
      if (p.cover) s.cv = [p.cover.b, p.cover.e, r3(p.cover.s)];
      ps.push(s);
    }
    return {
      t: 'snap', time: Math.round(this.time * 1000), p: ps,
      v: this.vehicles.map((v) => ({ i: v.id, x: r3(v.x), z: r3(v.z), yw: r3(v.yaw), sp: r3(v.speed), f: (v.engine ? VF.engine : 0) | (v.lights ? VF.lights : 0), dr: v.driver })),
      pr: this.projectiles.map((p) => [p.id, p.kind === 'grenade' ? 0 : 1, r2(p.x), r2(p.y), r2(p.z)]),
    };
  }

  init(forId: number, roster: LobbyPlayer[]): MatchInit {
    return {
      t: 'start', you: forId, time: Math.round(this.time * 1000), startedAt: Date.now(), winHeight: this.winH, tallest: this.world.tallest, tallestName: this.world.tallestName,
      players: roster, pickups: this.pickups.map((p) => [p.id, PICKUP_KINDS.indexOf(p.kind), p.x, p.z, p.avail ? 1 : 0]),
      destroyed: [...this.destroyed.entries()],
    };
  }

  private emit(e: GameEvent) { this.onEvent(e); }
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
export function vehBox(v: VehState): Box {
  const C = CONFIG.vehicle;
  return { x: v.x, z: v.z, hu: C.length / 2, hv: C.width / 2, ux: fwdX(v.yaw), uz: fwdZ(v.yaw), h: C.height, clear: 0.2, kind: 'taxi' };
}
