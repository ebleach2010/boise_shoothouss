/**
 * scenes: debug scenes (D10) and the debug commands that belong to no other system. Every match has one. Owns
 *  - its `dbg` commands (table below);
 *  - Player.scripted: a scripted player gets exactly one command per tick from here (playerPre), the held input of
 *    its scene's script or a neutral one that keeps the look direction, and the bots system leaves it alone;
 *  - with a SceneDef (shared/src/scenes.ts): the set-up, the script, MatchInit.scene / map and the `scn` event.
 *
 * WHO ANSWERS WHICH `dbg` COMMAND (numeric arguments a, b, d). Room passes a client's `dbg` on only when the server
 * runs with DEBUG_HOOKS=1; a scene's script needs no such leave.
 *   core (match.ts)  tp     a, b = x, z: out of the vehicle, pushed out of solids; ends cover and spawn protection
 *                    grow   a = kills: that rung of the growth ladder
 *                    give   every firearm, grenades, health packs
 *                    hp     a = hit points
 *   seats            seat   a = vehicle id, b = seat: sit there without the reach and size checks
 *   scenes           time   a = seconds to fast-forward, at most scenes.warpMaxSeconds; refused inside a script
 *                    stat   a = STATS index: answered to the asker alone with a `stat` event
 *                    bot    b = behaviour of every bot in the match: 0 idle (scripted), 1 normal (the bots system).
 *                           `a` (add / remove a bot) does nothing: a running match cannot gain or lose players yet
 *                    veh    a = VEHICLE_KINDS index: services.spawnVehicle ahead of me, at the deploy distance of the kind
 *                    money  a = credits: services.addMoney
 *                    item   a = ITEM_KINDS index, b = sub-kind, d = amount: services.spawnItem at my feet
 *                    wound  a = severity: services.wound
 *   their builds     fx (effects), kd (knockdown), crate (loot), amb (light): the onDebug of that system; nobody yet
 * The four that go through a service do nothing until the system that provides the service exists.
 *
 * A SCENE. Room (ALLOW_SCENES=1) and runScene build the match with the roster in SLOT order and scenes(def) among
 * MatchOpts.systems. Slot i of the definition is the i-th player of the match.
 *  - Set-up (init: inside the Match constructor, so nobody has seen anything yet). Everybody leaves the starter
 *    taxi. The scene's taxis are the starter taxis in order, moved to their poses; a taxi beyond those and every
 *    other kind comes from services.spawnVehicle, and one that cannot be built is left out. Starter taxis the scene
 *    has no use for become tombstones. Each slot is then grown, placed and seated with grow, tp and seat (a slot
 *    whose vehicle was left out stays on foot at that spot), turned to its yaw and given its weapon; items come from
 *    services.spawnItem and the ambient light from `dbg amb`.
 *  - Who the script drives: idle bots, any bot standing in for a human slot and, headless, the human slots too.
 *    A connected human does its own input, act and fire; debug steps and expects apply to every slot.
 *  - The script (preTick). Tick t of a definition is the Match.tick call during which m.tickN is t + 1: steps with
 *    `at` <= t that have not run yet are applied in list order before anything moves, so an `expect` at t sees the
 *    world after t ticks. `finish` applies the steps that fall on the tick after the last one simulated.
 *  - `scn` (public): st = index of a step as it is applied, -(index + 1) for an expect that failed, and
 *    def.steps.length once, when a script with a length (def.ticks > 0) has reached it.
 */
import {
  CONFIG, VEHICLE_KINDS, WEAPONS, WEAPON_ORDER, clamp, emptyInput, fwdX, fwdZ, playerSpeed, secToTicks,
  type InputCmd, type ItemInit, type SceneDef, type SceneStep,
} from '@dr/shared';
import type { Player } from '../match';
import type { MatchHost, MatchSystem, VehicleBody } from '../system';

/** `dbg stat` ids (append only): the name the `stat` event carries. */
export const STATS = ['tick', 'players', 'vehicles', 'projectiles', 'destroyed', 'step', 'failed'] as const;

type Check = Extract<SceneStep, { expect: unknown }>;
/** One judged `expect` step: what was asked (step index, tick, slot) and what was found. `why` is '' when it held. */
export interface ExpectResult { step: number; at: number; who: number; veh: boolean; ok: boolean; why: string; x: number; z: number; y: number; speed: number }
export interface Scenes extends MatchSystem {
  readonly expects: ExpectResult[];
  /** Headless runs: apply the steps of the tick after the last one simulated (a live match gets there by itself). */
  finish(m: MatchHost): void;
}

const BODY: VehicleBody = { id: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0, mass: 0 }; // scratch (single thread)
/** Height of the lowest point of a body box above y = 0: the centre less the reach of its three half extents along the world's up axis. */
const lowest = (b: VehicleBody) => b.y - Math.abs(2 * (b.qx * b.qy + b.qw * b.qz)) * b.hx - Math.abs(1 - 2 * (b.qx * b.qx + b.qz * b.qz)) * b.hy - Math.abs(2 * (b.qy * b.qz - b.qw * b.qx)) * b.hz;
const look = (p: Player) => { const c = Math.cos(p.pitch); return [fwdX(p.yaw) * c, Math.sin(p.pitch), fwdZ(p.yaw) * c]; };

/** Judges an `expect` against the slot's character, or the vehicle it rides when `veh`. A rider moves as fast as its vehicle. */
function judge(m: MatchHost, p: Player, s: Check, step: number): ExpectResult {
  const e = s.expect; const veh = p.vehicle >= 0 ? m.vehicles[p.vehicle] : undefined;
  const body = veh !== undefined && m.services.vehicleBody(veh, BODY);
  const r: ExpectResult = { step, at: s.at, who: s.who, veh: !!e.veh, ok: false, why: '', x: p.x, z: p.z, y: p.y ?? 0, speed: body ? Math.hypot(BODY.vx, BODY.vy, BODY.vz) : p.moving * playerSpeed(p.h) };
  if (e.veh && body) { r.x = BODY.x; r.z = BODY.z; r.y = lowest(BODY); }
  const dist = Math.hypot(r.x - e.x, r.z - e.z);
  if (e.veh && !body) r.why = 'not in a vehicle';
  else if (!(dist <= e.r)) r.why = `${dist.toFixed(2)} m from the mark`;
  else if (e.minY !== undefined && !(r.y >= e.minY)) r.why = `only ${r.y.toFixed(2)} m high`;
  else if (e.alive !== undefined && p.alive !== (e.alive === 1)) r.why = p.alive ? 'alive' : 'dead';
  else if (e.maxSpeed !== undefined && !(r.speed <= e.maxSpeed)) r.why = `moving at ${r.speed.toFixed(2)} m/s`;
  r.ok = r.why === '';
  return r;
}

/** `headless`: nobody else sends input, so the script drives the human slots too (runScene). */
export function scenes(def?: SceneDef, o: { headless?: boolean } = {}): Scenes {
  const slots: Player[] = [];           // slot -> player (roster order)
  const hold = new Map<number, { inp: Partial<InputCmd>; until: number }>(); // player id -> the held input of its latest `inp` step and the script tick it ends at
  const expects: ExpectResult[] = [];
  let next = 0, inScript = false, ended = false;

  const stat = (m: MatchHost, n: (typeof STATS)[number]): number => {
    if (n === 'tick') return m.tickN;
    if (n === 'players') { let k = 0; for (const p of m.players.values()) if (p.alive) k++; return k; }
    if (n === 'vehicles') return m.vehicles.filter((v) => !v.gone).length;
    if (n === 'projectiles') return m.projectiles.length;
    if (n === 'destroyed') return m.destroyedSet.size;
    return n === 'step' ? next : expects.filter((r) => !r.ok).length;
  };

  const sys: Scenes = {
    id: 'scenes', expects, finish() {},
    playerPre(m, p) {
      if (!p.scripted) return;
      const h = hold.get(p.id); const cmd: InputCmd = { ...emptyInput(m.tickN), yaw: p.yaw, pitch: p.pitch };
      if (h && m.tickN - 1 < h.until) Object.assign(cmd, h.inp);
      p.queue.length = 0; p.queue.push(cmd);
    },
    onDebug(m, p, cmd, a, b, d) {
      if (cmd === 'time') { if (!inScript) for (let n = secToTicks(clamp(a, 0, CONFIG.scenes.warpMaxSeconds)); n > 0 && !m.over; n--) m.tick(); }
      else if (cmd === 'stat') { const n = STATS[a | 0]; if (n) m.emitTo(p.id, { k: 'stat', n, v: stat(m, n) }); }
      else if (cmd === 'bot') { for (const q of m.players.values()) if (q.bot) q.scripted = b < 1; }
      else if (cmd === 'veh') {
        const D = CONFIG.deploy.distance as Record<string, number>; const dist = D[VEHICLE_KINDS[a | 0]] ?? D.car;
        m.services.spawnVehicle(a | 0, p.x + fwdX(p.yaw) * dist, p.y ?? 0, p.z + fwdZ(p.yaw) * dist, p.yaw);
      } else if (cmd === 'money') m.services.addMoney(p, a | 0);
      else if (cmd === 'item') { const it: Omit<ItemInit, 'id'> = { k: a | 0, s: b | 0, x: p.x, y: p.y ?? 0, z: p.z, yw: p.yaw }; if (d > 0) it.n = d | 0; m.services.spawnItem(it); }
      else if (cmd === 'wound') m.services.wound(p, a | 0, null);
      else return false;
      return true;
    },
  };
  if (!def) return sys;

  const D = def, steps = def.steps;
  const apply = (m: MatchHost, s: SceneStep, i: number) => {
    const p = slots[s.who];
    if ('expect' in s) { const r = judge(m, p, s, i); expects.push(r); m.emit({ k: 'scn', id: D.id, st: r.ok ? i : -(i + 1) }); return; }
    if ('c' in s) m.debug(p.id, s.c, s.a ?? 0, s.b ?? 0, s.d ?? 0);
    else if (p.scripted) {
      if ('inp' in s) hold.set(p.id, { inp: s.inp, until: s.at + s.ticks });
      else if ('act' in s) m.action(p.id, s.act, s.v ?? 0, s.w ?? 0);
      else m.fire(p.id, look(p));
    }
    m.emit({ k: 'scn', id: D.id, st: i });
  };
  /** Applies every step up to script tick t that has not run yet. */
  const runTo = (m: MatchHost, t: number) => {
    inScript = true;
    for (; next < steps.length && steps[next].at <= t; next++) apply(m, steps[next], next);
    inScript = false;
    if (!ended && D.ticks > 0 && t >= D.ticks) { ended = true; m.emit({ k: 'scn', id: D.id, st: steps.length }); }
  };

  sys.init = (m) => {
    slots.push(...m.players.values());
    if (slots.length !== D.players.length) throw new Error(`scene ${D.id} has ${D.players.length} slots, the roster has ${slots.length} players`);
    for (const p of slots) m.services.unseat(p);
    const vid: number[] = []; let starter = 0; // scene vehicle index -> vehicle id, -1 = left out; core made taxi i for roster member i
    for (const v of D.vehicles) {
      if (VEHICLE_KINDS[v.kind] !== 'taxi' || starter >= slots.length) { vid.push(m.services.spawnVehicle(v.kind, v.x, v.y ?? 0, v.z, v.yaw)); continue; }
      const t = m.vehicles[starter]; t.x = v.x; t.z = v.z; t.yaw = v.yaw; t.speed = 0; vid.push(starter++);
    }
    for (; starter < slots.length; starter++) m.vehicles[starter].gone = true;
    D.players.forEach((sp, i) => {
      const p = slots[i];
      if (sp.kills) m.debug(p.id, 'grow', sp.kills, 0);
      m.debug(p.id, 'tp', sp.x, sp.z);
      if (sp.seat && vid[sp.seat[0]] >= 0) m.debug(p.id, 'seat', vid[sp.seat[0]], sp.seat[1]);
      p.yaw = sp.yaw; p.pitch = 0;
      const w = sp.weapon === undefined ? undefined : WEAPON_ORDER[sp.weapon];
      if (w) { m.services.giveWeapon(p, sp.weapon!, WEAPONS[w].magazine, WEAPONS[w].maxReserve); m.action(p.id, 'weapon', sp.weapon); }
      if (sp.bot !== 2 && (o.headless || p.bot)) p.scripted = true;
    });
    for (const it of D.items) { const init: Omit<ItemInit, 'id'> = { k: it.kind, s: it.sub, x: it.x, y: 0, z: it.z, yw: 0 }; if (it.n !== undefined) init.n = it.n; m.services.spawnItem(init); }
    if (D.ambient !== undefined) m.debug(slots[0].id, 'amb', D.ambient, 0);
  };
  sys.preTick = (m) => runTo(m, m.tickN - 1);
  sys.finish = (m) => runTo(m, m.tickN);
  sys.writeInit = (_m, _p, init) => { init.scene = D.id; if (D.map !== 'boise') init.map = D.map; };
  return sys;
}
