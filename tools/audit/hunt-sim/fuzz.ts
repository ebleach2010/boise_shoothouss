import { mk, world, Match, Player, CONFIG, WEAPONS, WEAPON_ORDER, heightForKills, maxHealthForKills, playerRadius, playerSpeed, DT, mulberry32, emptyInput, InputCmd, GameEvent } from './common.ts';

const SEEDS = (process.env.SEEDS ?? '1,2,3,4,5,6,7,8').split(',').map(Number);
const TICKS = Number(process.env.TICKS ?? 6000);
const MAXK = Number(process.env.MAXK ?? 12);
const viol = new Map<string, { n: number; first: string[] }>();
function V(cat: string, msg: string) { let e = viol.get(cat); if (!e) viol.set(cat, (e = { n: 0, first: [] })); e.n++; if (e.first.length < 4) e.first.push(msg); }
const fin = (v: number) => typeof v === 'number' && Number.isFinite(v);

for (const seed of SEEDS) {
  const rnd = mulberry32(seed * 7919 + 1);
  const { m, w, ps, events } = mk(4, { seed, winHeight: 1e9, bots: Number(process.env.BOTS ?? 0) });
  const R = (a: number, b: number) => a + rnd() * (b - a);
  let T = 0; const aliveAtCall = new Map<number, boolean>();
  m.onEvent = (e) => { events.push(e);
    if (e.k === 'kill' && e.by >= 0 && !m.players.get(e.by)!.alive) V('kill-credit-dead', `seed ${seed} t ${T} ${JSON.stringify(e)}`);
    if ((e.k === 'shot' || e.k === 'melee') && aliveAtCall.get(e.i) === false) V('dead-fired', `seed ${seed} t ${T} ${JSON.stringify(e)}`);
    if (e.k === 'dmg' && !(e.a >= 0)) V('negative-or-nan-damage', `seed ${seed} t ${T} ${JSON.stringify(e)}`);
  };
  const TR = (process.env.TRACE ?? '').split(':').map(Number); // seed:player:t0:t1
  const cur: InputCmd[] = ps.map(() => emptyInput(0)); const seq = ps.map(() => 0); const hold = ps.map(() => 0);
  const prev = ps.map((p) => ({ x: p.x, z: p.z, kills: p.kills, alive: p.alive, vehicle: p.vehicle, h: p.h, deaths: p.deaths, life: 0 }));
  const insideSince = ps.map(() => -1); const settle = ps.map(() => -1); const t0 = Date.now();
  const pkAvail = new Map<number, boolean>(m.pickups.map((p) => [p.id, true]));
  let evIdx = 0;
  for (let t = 0; t < TICKS; t++) {
    T = t;
    const teleported = ps.map((_, i) => t <= settle[i]);
    // ---- random stimuli
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (hold[i]-- <= 0) {
        hold[i] = Math.floor(R(1, 90));
        const c = emptyInput(0); c.mx = rnd() < 0.3 ? R(-1, 1) : 0; c.my = rnd() < 0.85 ? R(-0.2, 1) : 0; c.yaw = R(-Math.PI, Math.PI); c.pitch = R(-1, 1);
        c.sneak = rnd() < 0.1; c.cover = rnd() < 0.15; c.rampage = rnd() < 0.6; c.throttle = rnd() < 0.8 ? R(0.2, 1) : R(-1, 0); c.steer = rnd() < 0.5 ? R(-1, 1) : 0; c.brake = rnd() < 0.05;
        // sometimes head toward another player so fights happen
        if (rnd() < 0.5) { const q = ps[Math.floor(rnd() * ps.length)]; if (q !== p) c.yaw = Math.atan2(-(q.x - p.x), -(q.z - p.z)); }
        cur[i] = c;
      }
      const nIn = rnd() < 0.08 ? 0 : rnd() < 0.9 ? 1 : Math.floor(R(2, 5));
      for (let k = 0; k < nIn; k++) m.queueInput(p.id, { ...cur[i], seq: ++seq[i] });
      const r = rnd();
      if (r < 0.01) m.action(p.id, 'enter'); else if (r < 0.015) m.action(p.id, 'exit'); else if (r < 0.02) m.action(p.id, 'engine'); else if (r < 0.025) m.action(p.id, 'lights');
      else if (r < 0.035) m.action(p.id, 'flash'); else if (r < 0.06) m.action(p.id, 'weapon', Math.floor(R(-1, 8))); else if (r < 0.07) m.action(p.id, 'heal'); else if (r < 0.1) m.action(p.id, 'pickup'); else if (r < 0.12) m.action(p.id, 'reload');
      if (rnd() < 0.25) { // fire, usually aimed at someone
        const q = ps[Math.floor(rnd() * ps.length)]; let d = [R(-1, 1), R(-0.5, 0.5), R(-1, 1)];
        if (q !== p && rnd() < 0.8) { d = [q.x - p.x, q.h * 0.5 - p.h * 0.62, q.z - p.z]; }
        aliveAtCall.set(p.id, p.alive); m.fire(p.id, d, rnd() < 0.5 ? R(0, 0.3) : 0); aliveAtCall.delete(p.id);
      }
      // debug-style stimuli (direct state changes that the real server only does through match.debug)
      if (rnd() < 0.002) { const before = p.vehicle; m.debug(p.id, 'grow', Math.floor(R(0, MAXK + 1)), 0); teleported[i] = true; settle[i] = t + 5; }
      if (rnd() < 0.003) { m.debug(p.id, 'give', 0, 0); }
      if (rnd() < 0.004) { const q = ps[Math.floor(rnd() * ps.length)]; m.debug(p.id, 'tp', q.x + R(-1, 1) * Math.max(3, q.h * 2), q.z + R(-1, 1) * Math.max(3, q.h * 2)); teleported[i] = true; settle[i] = t + 5; }
      if (rnd() < 0.001) { m.debug(p.id, 'tp', R(-1700, 1700), R(-1700, 1700)); teleported[i] = true; settle[i] = t + 5; }
    }
    for (let i = 0; i < ps.length; i++) if (ps[i].alive && ps[i].kills > MAXK) { m.debug(ps[i].id, 'grow', Math.floor(R(0, MAXK + 1)), 0); settle[i] = t + 5; }
    const preTick = ps.map((p) => ({ x: p.x, z: p.z, alive: p.alive, vehicle: p.vehicle, h: p.h, cover: !!p.cover, q: Math.min(p.queue.length, 4, Math.min(6, p.credit + 1)) }));
    m.tick();
    if (TR[0] === seed && t >= TR[2] && t <= TR[3]) { const p = ps[TR[1]]; const b = w.buildingAt(p.x, p.z, m.destroyedSet); const all = w.buildings.filter((bb) => !m.destroyedSet.has(bb.id) && w.pointInBuilding(bb, p.x, p.z)).map((bb) => bb.id + (bb.doorEdges ? 'E' : 'S')).join('+'); console.log(`TRACE t=${t} ALL=[${all}] pos=(${p.x.toFixed(4)},${p.z.toFixed(4)}) pre=(${preTick[TR[1]].x.toFixed(4)},${preTick[TR[1]].z.toFixed(4)}) h=${p.h.toFixed(3)} alive=${p.alive} veh=${p.vehicle} cover=${JSON.stringify(p.cover)} ramp=${p.rampage} moving=${p.moving.toFixed(2)} in=${b ? b.id + (b.doorEdges ? 'E' : 'S') + ' bh=' + b.h : '-'} yaw=${p.lastInput.yaw.toFixed(2)} mx=${p.lastInput.mx.toFixed(2)} my=${p.lastInput.my.toFixed(2)} cov=${p.lastInput.cover} q=${preTick[TR[1]].q}`); }
    // ---- events
    const tickEvents = events.slice(evIdx); evIdx = events.length;
    for (const e of tickEvents) {
      if (e.k === 'pk') { if (pkAvail.get(e.id) === false) V('pickup-dup', `seed ${seed} t ${t} pickup ${e.id} taken twice`); pkAvail.set(e.id, false); }
      if (e.k === 'pkr') pkAvail.set(e.id, true);
      if (e.k === 'spawn') teleported[e.i] = true;
      if (e.k === 'kill' && e.by >= 0) { teleported[e.by] = true; settle[e.by] = t + 5; }
      for (const v of Object.values(e)) if (typeof v === 'number' && !fin(v)) V('event-nan', JSON.stringify(e));
    }
    // ---- invariants
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i]; const pv = prev[i]; const tag = `seed ${seed} t ${t} p${i} h=${p.h.toFixed(3)} pos=(${p.x.toFixed(3)},${p.z.toFixed(3)})`;
      for (const k of ['x', 'z', 'yaw', 'pitch', 'h', 'hp', 'maxHp', 'kills', 'nextFireAt', 'reloadUntil', 'moving', 'respawnAt'] as const) if (!fin(p[k] as number)) V('nan-player', `${tag} ${k}=${p[k]}`);
      if (p.alive && !(p.hp > 0)) V('alive-hp<=0', `${tag} hp=${p.hp}`);
      if (p.hp > p.maxHp + 1e-6 || p.hp < 0) V('hp-range', `${tag} hp=${p.hp} max=${p.maxHp}`);
      if (Math.abs(p.h - heightForKills(p.kills)) > 1e-9 || Math.abs(p.maxHp - maxHealthForKills(p.kills)) > 1e-9) V('growth-mismatch', `${tag} kills=${p.kills} maxHp=${p.maxHp}`);
      const r = playerRadius(p.h);
      if (p.alive && Math.hypot(p.x, p.z) > w.radius - (p.vehicle >= 0 ? 0 : r) + 1e-3) V('outside-map' + (teleported[i] ? '[settling]' : ''), `${tag} d=${Math.hypot(p.x, p.z).toFixed(2)} veh=${p.vehicle}`);
      for (const [wid, am] of Object.entries(p.ammo)) { if (am.mag < 0 || am.reserve < 0 || !Number.isInteger(am.mag) || !Number.isInteger(am.reserve)) V('ammo-negative', `${tag} ${wid} ${JSON.stringify(am)}`); if (am.mag > WEAPONS[wid as 'pistol'].magazine) V('mag-over', `${tag} ${wid} ${JSON.stringify(am)}`); }
      if (p.grenades < 0 || p.healthPacks < 0 || p.grenades > 4 || p.healthPacks > 2) V('inv-range', `${tag} gr=${p.grenades} hk=${p.healthPacks}`);
      if (p.kills < pv.kills && p.deaths === pv.deaths && !teleported[i]) V('kills-decreased', `${tag} ${pv.kills}->${p.kills}`);
      if (!p.owned.has(p.weapon) && p.weapon !== 'grenade') V('weapon-not-owned', `${tag} ${p.weapon}`);
      if (p.weapon === 'grenade' && p.grenades <= 0) V('holding-no-grenade', tag);
      // vehicle consistency
      if (p.vehicle >= 0) { const v = m.vehicles[p.vehicle]; if (!v || v.driver !== p.id) V('veh-link', `${tag} veh=${p.vehicle} driver=${v?.driver}`); if (!p.alive) V('dead-driver', tag); if (p.h > CONFIG.vehicle.maxDriverHeight) V('giant-driver', tag); if (v && (v.x !== p.x || v.z !== p.z) ) V('driver-pos-desync', `${tag} veh=(${v.x},${v.z})`); }
      // dead players must not move/act
      if (!preTick[i].alive && !p.alive && (p.x !== preTick[i].x || p.z !== preTick[i].z)) V('dead-moved', tag);
      // solid-building containment
      if (p.alive && p.vehicle < 0) {
        const b = w.buildingAt(p.x, p.z, m.destroyedSet);
        const ok = !b || w.isEnterable(b, p.h) || (p.rampage && p.h > b.h);
        if (!ok) { if (insideSince[i] < 0) insideSince[i] = t; const tmp = { e: 0, x: 0, z: 0, s: 0 }; const depth = w.closestOnOutline(b!, p.x, p.z, tmp); V('inside-solid' + (p.h < 3 ? '[h<3]' : p.h < 40 ? '[3..40]' : '[40+]') + (teleported[i] ? '[settling]' : '') + (Math.hypot(p.x, p.z) > w.radius - r - 2 ? '[at-map-edge]' : '') + (p.cover ? '[in-cover]' : '') + (depth < Math.max(0.02, r * 0.25) ? '[shallow]' : '[deep]'), `${tag} bld=${b!.id} bh=${b!.h} enterable=${!!b!.doorEdges} depth=${depth.toFixed(3)} cover=${!!p.cover} ramp=${p.rampage} tp=${teleported[i]}`); if (t - insideSince[i] === 60) V('inside-solid-2s+' + (p.h < 3 ? '[h<3]' : p.h < 40 ? '[3..40]' : '[40+]') + (Math.hypot(p.x, p.z) > w.radius - r - 2 ? '[at-map-edge]' : ''), `${tag} bld=${b!.id} bh=${b!.h} since t=${insideSince[i]}`); }
        else insideSince[i] = -1;
      } else insideSince[i] = -1;
      // movement budget on foot
      if (p.alive && preTick[i].alive && p.vehicle < 0 && preTick[i].vehicle < 0 && !teleported[i] && p.h === preTick[i].h) {
        const moved = Math.hypot(p.x - preTick[i].x, p.z - preTick[i].z); const budget = 4 * playerSpeed(p.h) * DT * 1.001 + 1e-6;
        if (moved > budget) V((p.cover || preTick[i].cover ? 'overspeed-cover' : 'overspeed-foot') + (p.h < 3 ? '[h<3]' : p.h < 40 ? '[3..40]' : '[40+]') + (p.rampage ? '[rampage]' : ''), `${tag} moved=${moved.toFixed(3)} budget=${budget.toFixed(3)} from=(${preTick[i].x.toFixed(3)},${preTick[i].z.toFixed(3)}) cover=${preTick[i].cover}->${!!p.cover}`);
      }
      prev[i] = { x: p.x, z: p.z, kills: p.kills, alive: p.alive, vehicle: p.vehicle, h: p.h, deaths: p.deaths, life: 0 };
    }
    const drivers = new Set<number>();
    for (const v of m.vehicles) {
      for (const k of ['x', 'z', 'yaw', 'speed'] as const) if (!fin(v[k])) V('nan-vehicle', `seed ${seed} t ${t} veh ${v.id} ${k}=${v[k]}`);
      if (Math.abs(v.speed) > CONFIG.vehicle.maxSpeed + 1e-6) V('veh-overspeed', `seed ${seed} t ${t} veh ${v.id} speed=${v.speed}`);
      if (v.speed < -CONFIG.vehicle.maxReverse - 1e-6) V('veh-reverse-overspeed', `seed ${seed} t ${t} veh ${v.id} speed=${v.speed}`);
      if (Math.hypot(v.x, v.z) > w.radius + 1e-3) V('veh-outside-map', `seed ${seed} t ${t} veh ${v.id} d=${Math.hypot(v.x, v.z)}`);
      if (v.driver >= 0) { if (drivers.has(v.driver)) V('two-vehicles-one-driver', `veh ${v.id}`); drivers.add(v.driver); const d = m.players.get(v.driver); if (!d || d.vehicle !== v.id) V('veh-link2', `seed ${seed} t ${t} veh ${v.id} driver ${v.driver} p.vehicle=${d?.vehicle}`); }
      const b = w.buildingAt(v.x, v.z, m.destroyedSet); if (b) V('veh-inside-building', `seed ${seed} t ${t} veh ${v.id} pos=(${v.x.toFixed(2)},${v.z.toFixed(2)}) bld=${b.id} speed=${v.speed.toFixed(2)}`);
    }
    for (const pr of m.projectiles) for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'life'] as const) if (!fin(pr[k])) V('nan-projectile', `seed ${seed} t ${t} ${JSON.stringify(pr)}`);
    if (m.projectiles.length > 200) V('projectile-leak', `seed ${seed} t ${t} n=${m.projectiles.length}`);
    for (const pk of m.pickups) if (pkAvail.get(pk.id) !== pk.avail) V('pickup-state-desync', `seed ${seed} t ${t} pk ${pk.id}`);
    const snap = m.snapshot(); const js = JSON.stringify(snap); if (js.includes('null')) V('snapshot-null', `seed ${seed} t ${t} ${js.slice(0, 300)}`);
  }
  const kills = events.filter((e) => e.k === 'kill').length, destroyed = m.destroyedSet.size;
  console.log(`seed ${seed}: ${TICKS} ticks in ${Date.now() - t0} ms, kills=${kills}, destroyed=${destroyed}, shots=${events.filter((e) => e.k === 'shot').length}, booms=${events.filter((e) => e.k === 'boom').length}, pk=${events.filter((e) => e.k === 'pk').length}`);
}
console.log('\n=== VIOLATIONS ===');
for (const [k, v] of [...viol.entries()].sort((a, b) => b[1].n - a[1].n)) { console.log(`\n[${k}] x${v.n}`); for (const s of v.first) console.log('   ', s); }
if (!viol.size) console.log('none');
