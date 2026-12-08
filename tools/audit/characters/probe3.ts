// Follow-ups: tunnelling details, growth-teleport trace, giant melee, tiny->giant hit. Run: cd /home/user/boise_shoothouss && npx tsx <this file>
import { readFileSync } from 'node:fs';
import {
  World, MapData, LobbyPlayer, GameEvent, emptyInput, CONFIG, stepPlayer, MoveState, DT, playerSpeed, playerRadius, heightForKills, InputCmd, mulberry32,
} from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';

const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const none = new Set<number>();
const ms = (h: number, x = 0, z = 0): MoveState => ({ x, z, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 });
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o });
const log = (...a: unknown[]) => console.log(...a);
const f = (v: number, d = 3) => +v.toFixed(d);
const tmp = { e: 0, x: 0, z: 0, s: 0 };

log('=== T1. tunnelling details (same RNG as probe2 E4)');
for (const h of [0.1524, 0.3048, 1.2192, 2.4384]) {
  const rng = mulberry32(5); const r = playerRadius(h); let trials = 0; const hitsSolid: string[] = []; let enterableCross = 0, solidCross = 0, viaDoor = 0;
  const cands = w.buildings.filter((b) => Math.hypot(b.cx, b.cz) < 500 && b.area > 60);
  for (let t = 0; t < 3000; t++) {
    const b = cands[Math.floor(rng() * cands.length)]; const ei = Math.floor(rng() * b.n); const e = w.edge(b, ei); if (e.len < 1.5) continue;
    const s = e.len * (0.1 + 0.8 * rng()); const enterable = w.isEnterable(b, h);
    if (enterable) { const it = w.getInterior(b); if (it.doors.some((d) => d.edge === ei && s > d.t0 - 0.3 && s < d.t1 + 0.3)) continue; }
    const p = ms(h, e.ax + e.tx * s + e.nx * (r + 0.3), e.az + e.tz * s + e.nz * (r + 0.3));
    if (w.buildingAt(p.x, p.z)) continue; const chk = { x: p.x, z: p.z }; if (w.collideCircle(chk, r, h, {})) continue;
    trials++; const ang = (rng() - 0.5) * 1.2; const yaw = Math.atan2(e.nx, e.nz) + ang; const start = { x: p.x, z: p.z };
    let firstInsideTick = -1; let jump = 0; let px = p.x, pz = p.z; let inOther = -1;
    for (let i = 0; i < 45; i++) {
      stepPlayer(p, inp({ my: 1, yaw }), DT, w, none); jump = Math.max(jump, Math.hypot(p.x - px, p.z - pz)); px = p.x; pz = p.z;
      if (firstInsideTick < 0 && w.pointInBuilding(b, p.x, p.z)) firstInsideTick = i;
    }
    const side = (p.x - e.ax) * e.nx + (p.z - e.az) * e.nz;
    if (side < 0 && w.pointInBuilding(b, p.x, p.z)) {
      if (enterable) {
        // legit if a door of this building is within reach of a 1.5 s slide
        const it = w.getInterior(b); const nearDoor = Math.min(...it.doors.map((d) => Math.hypot(d.x - start.x, d.z - start.z)));
        if (nearDoor < playerSpeed(h) * 1.5 + 1.2) viaDoor++; else { enterableCross++; if (hitsSolid.length < 6) hitsSolid.push(`ENTERABLE b#${b.id} cat=${b.cat} edge=${ei} s=${f(s, 2)}/${f(e.len, 2)} nearestDoor=${f(nearDoor, 2)} start=(${f(start.x, 2)},${f(start.z, 2)}) yaw=${f(yaw, 3)} insideAtTick=${firstInsideTick} maxTickStep=${f(jump, 3)}`); }
      } else { solidCross++; const other = w.buildings.find((o) => o !== b && w.pointInBuilding(o, start.x, start.z)); inOther = other ? other.id : -1; if (hitsSolid.length < 6) hitsSolid.push(`SOLID b#${b.id} h=${b.h} cat=${b.cat} edge=${ei} s=${f(s, 2)}/${f(e.len, 2)} start=(${f(start.x, 2)},${f(start.z, 2)}) yaw=${f(yaw, 3)} insideAtTick=${firstInsideTick} maxTickStep=${f(jump, 3)} (nominal ${f(playerSpeed(h) * DT, 3)}) startedInsideOther=${inOther}`); }
    }
  }
  log(`h=${h}: trials=${trials} enteredViaNearbyDoor=${viaDoor} enterableWallCross(no door near)=${enterableCross} SOLID building entered=${solidCross}`);
  for (const s of hitsSolid) log('   ', s);
}

log('\n=== T2. trace: stand on a street at (-24,-15), grow to kills=10 (156 m), rampage OFF, zero input');
{
  const m = new Match(w, roster(2), { seed: 3 }); const a = [...m.players.values()][0]; m.action(a.id, 'exit'); a.x = -24; a.z = -15; a.protectedUntil = 0;
  for (const k of [8, 9, 10]) {
    m.debug(a.id, 'grow', k, 0); const line: string[] = [];
    for (let i = 0; i < 8; i++) { const px = a.x, pz = a.z; m.queueInput(a.id, inp({ seq: m.time * 1000 + 1, yaw: 0 })); m.tick(); line.push(`${f(Math.hypot(a.x - px, a.z - pz), 1)}`); }
    log(`kills=${k} h=${f(a.h, 1)}: per-tick displacement with no input (m): [${line.join(', ')}] now at (${f(a.x, 1)}, ${f(a.z, 1)})`);
  }
}
log('\n=== T2b. same, driven through the real kill path: A (9 kills, 78 m) kills B with the pistol while standing on the street, rampage off, no movement input');
{
  const m = new Match(w, roster(2), { seed: 3 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  const [a, b] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(b.id, 'exit'); a.protectedUntil = b.protectedUntil = 0;
  m.debug(a.id, 'grow', 9, 0); a.x = -24; a.z = -15;
  for (let i = 0; i < 60; i++) { m.queueInput(a.id, inp({ seq: i + 1 })); m.tick(); } // let it settle at 78 m
  const settled = { x: a.x, z: a.z }; b.x = a.x; b.z = a.z + playerRadius(a.h) + 5; b.hp = 1;
  const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz);
  // blade: guaranteed hit at this range
  m.action(a.id, 'weapon', 1); for (let i = 0; i < 12; i++) { m.queueInput(a.id, inp({ seq: 100 + i })); m.tick(); }
  m.fire(a.id, [dx / d, dy / d, dz / d]); const killed = !b.alive; const hAfter = a.h; const at = { x: a.x, z: a.z };
  const line: string[] = []; for (let i = 0; i < 6; i++) { const px = a.x, pz = a.z; m.queueInput(a.id, inp({ seq: 200 + i })); m.tick(); line.push(f(Math.hypot(a.x - px, a.z - pz), 1) + ''); }
  log(`settled at (${f(settled.x, 1)},${f(settled.z, 1)}); kill landed=${killed}; h ${78} -> ${f(hAfter, 1)}; next ticks displacement with zero input: [${line.join(', ')}] m; total moved ${f(Math.hypot(a.x - at.x, a.z - at.z), 1)} m`);
}

log('\n=== T3. giant blade reach (kills=11, 312 m) vs a six-inch player 250 m beyond the giant\'s own radius');
{
  const m = new Match(w, roster(2), { seed: 11 }); for (const b of w.buildings) m.destroyedSet.add(b.id); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  const [a, b] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(b.id, 'exit'); a.protectedUntil = b.protectedUntil = 0; m.debug(a.id, 'grow', 11, 0);
  a.x = 0; a.z = 0; b.x = playerRadius(a.h) + 250; b.z = 0; m.action(a.id, 'weapon', 1); for (let i = 0; i < 12; i++) m.tick();
  m.fire(a.id, [1, 0, 0]); log(`events: ${JSON.stringify(ev.filter((e) => e.k === 'melee' || e.k === 'dmg' || e.k === 'kill'))}`);
}
log('\n=== T4. six-inch pistol vs 312 m giant from 30 m outside its radius, aiming level');
{
  const m = new Match(w, roster(2), { seed: 11 }); for (const b of w.buildings) m.destroyedSet.add(b.id); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  const [a, b] = [...m.players.values()]; m.action(a.id, 'exit'); m.action(b.id, 'exit'); a.protectedUntil = b.protectedUntil = 0; m.debug(a.id, 'grow', 11, 0);
  a.x = 0; a.z = 0; b.x = playerRadius(a.h) + 30; b.z = 0;
  for (let i = 0; i < 8; i++) { b.ammo.pistol.mag = 8; b.reloadUntil = 0; b.nextFireAt = 0; m.fire(b.id, [-1, 0, 0]); }
  const dm = ev.filter((e) => e.k === 'dmg').map((e) => (e as { a: number }).a);
  log(`hits ${ev.filter((e) => e.k === 'shot' && (e as { hit: number }).hit === a.id).length}/8, dmg per hit ${JSON.stringify([...new Set(dm)])} vs giant maxHp ${a.maxHp} -> ${f((dm[0] ?? 0) / a.maxHp * 100, 3)}% per bullet`);
}
log('\n=== T5. taxi strike with realistic stats: victim six inches / 100 hp, same size as driver');
for (const sp of [3.1, 10, 16.6, 16.8, 30]) {
  const m = new Match(w, roster(2), { seed: 7 }); for (const bl of w.buildings) m.destroyedSet.add(bl.id); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  const [a, b] = [...m.players.values()]; m.action(b.id, 'exit'); b.protectedUntil = 0;
  const v = m.vehicles[0]; v.x = 100; v.z = 100; v.yaw = Math.atan2(-1, 0); v.speed = sp; b.x = 106; b.z = 100; const bx0 = b.x;
  const thr = Math.pow(sp / CONFIG.vehicle.maxSpeed, 1 / 1.6);
  for (let i = 0; i < 45 && b.alive; i++) { m.queueInput(a.id, inp({ seq: i + 1, throttle: thr, yaw: v.yaw })); m.tick(); }
  const dm = ev.filter((e) => e.k === 'dmg').map((e) => (e as { a: number }).a);
  log(`taxi ${sp} m/s (${f(sp * 2.237, 0)} mph): dmg=${JSON.stringify(dm)} victim alive=${b.alive} hp=${f(b.hp, 0)} displaced=${f(b.x - bx0, 4)} m, kill credited to driver: kills=${a.kills} driver h=${f(a.h, 4)} still in taxi=${a.vehicle >= 0}`);
}
log('\n=== T6. repeated taxi hits: park on top of a 1e6 hp victim and creep back and forth at 4 m/s for 5 s');
{
  const m = new Match(w, roster(2), { seed: 7 }); for (const bl of w.buildings) m.destroyedSet.add(bl.id); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e);
  const [a, b] = [...m.players.values()]; m.action(b.id, 'exit'); b.protectedUntil = 0; b.hp = b.maxHp = 1e6;
  const v = m.vehicles[0]; v.x = 100; v.z = 100; v.yaw = Math.atan2(-1, 0); b.x = 101; b.z = 100;
  for (let i = 0; i < 150; i++) { v.x = 100; v.speed = 4; m.queueInput(a.id, inp({ seq: i + 1, throttle: 0.2, yaw: v.yaw })); m.tick(); }
  const dm = ev.filter((e) => e.k === 'dmg'); log(`hits in 5 s while overlapping: ${dm.length} (ram cooldown 0.7 s) total damage ${dm.reduce((s, e) => s + (e as { a: number }).a, 0)}; victim never displaced: x=${b.x}`);
}
