// Quick skeptic checks through the real Match. Run: cd /home/user/boise_shoothouss && npx tsx /tmp/claude-0/s/403591834359/scratchpad/audit/verify-characters/fuzz4.ts
import { readFileSync } from 'node:fs';
import { World, MapData, LobbyPlayer, GameEvent, emptyInput, CONFIG, playerRadius, playerSpeed, heightForKills, InputCmd, fwdX, fwdZ } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const w = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
const inp = (o: Partial<InputCmd>): InputCmd => ({ ...emptyInput(1), ...o }); const f = (v: number, d = 3) => +v.toFixed(d); const log = (...a: unknown[]) => console.log(...a);
const OPEN = { x: -300, z: -223 };
function arena(n = 2) { const m = new Match(w, roster(n), { seed: 7 }); const ev: GameEvent[] = []; m.onEvent = (e) => ev.push(e); const ps = [...m.players.values()]; ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = OPEN.x + i * 0.5; p.z = OPEN.z; p.protectedUntil = 0; }); ev.length = 0; return { m, ps, ev }; }
const go = (m: Match, p: Player, o: Partial<InputCmd> = {}) => m.queueInput(p.id, inp({ seq: p.lastSeq + 1, yaw: p.yaw, ...o }));

log('=== Q1. smallest stomp: attacker with 2 kills (0.61 m) walks through a fresh six-inch player (100 hp)');
{ const { m, ps, ev } = arena(); const [A, B] = ps; m.debug(A.id, 'grow', 2, 0); A.x = OPEN.x; A.z = OPEN.z + 1; B.x = OPEN.x; B.z = OPEN.z; ev.length = 0;
  for (let i = 0; i < 60 && B.alive; i++) { go(m, A, { my: 1, yaw: 0 }); go(m, B); m.tick(); }
  log(`A stomped at h=0.61 (4x the victim); A is now h=${A.h} -> events ${JSON.stringify(ev.filter((e) => e.k === 'dmg' || e.k === 'kill'))}; B alive=${B.alive}; A kills=${A.kills}`); }
{ const { m, ps, ev } = arena(); const [A, B] = ps; m.debug(A.id, 'grow', 1, 0); A.x = OPEN.x; A.z = OPEN.z + 1; B.x = OPEN.x; B.z = OPEN.z; ev.length = 0;
  for (let i = 0; i < 60 && B.alive; i++) { go(m, A, { my: 1, yaw: 0 }); go(m, B); m.tick(); }
  log(`control: A with 1 kill (0.30 m) -> dmg/kill events ${ev.filter((e) => e.k === 'dmg' || e.k === 'kill').length}; B alive=${B.alive}; closest centre distance reached < 0.05 m: walked through (no body collision)`); }

log('\n=== Q2. hitbox radius at the extremes: sniper (spread zeroed by pinning the RNG), near-level shot from 3 m outside the target, whose line passes the target axis at a perpendicular distance of 0.95 r and 1.05 r');
for (const [ks, kt] of [[0, 0], [0, 11], [11, 0], [3, 3]] as [number, number][]) {
  const res: string[] = [];
  for (const k of [0.95, 1.05]) {
    const { m, ps, ev } = arena(); const [A, B] = ps; m.debug(A.id, 'grow', ks, 0); m.debug(B.id, 'grow', kt, 0); m.debug(A.id, 'give', 0, 0); m.action(A.id, 'weapon', 4); m.rng = () => 0.5;
    const rT = playerRadius(B.h); const dist = rT + playerRadius(A.h) + 3; A.x = OPEN.x; A.z = OPEN.z; B.x = OPEN.x; B.z = OPEN.z - dist; B.protectedUntil = 0;
    for (let i = 0; i < 12; i++) m.tick(); ev.length = 0;
    // aim level at a point offset sideways by k*r from the target axis, at a height both bodies share
    const oy = A.h * CONFIG.player.muzzleHeight; const ty = Math.min(oy, B.h * 0.9); const th = Math.asin(Math.min(0.999, k * rT / dist)); const dx = Math.sin(th), dz = -Math.cos(th), dy = (ty - oy) / dist; const l = Math.hypot(dx, dy, dz);
    m.destroyedSet = new Set(w.buildings.map((b) => b.id)); // remove buildings so only the cylinder test decides
    m.fire(A.id, [dx / l, dy / l, dz / l]); const s = ev.find((e) => e.k === 'shot') as { hit: number } | undefined; res.push(`${k} r -> ${s ? (s.hit === B.id ? 'HIT' : 'miss') : 'no shot'}`);
  }
  log(`shooter kills=${ks} (h ${f(heightForKills(ks), 2)}) vs target kills=${kt} (h ${f(heightForKills(kt), 2)}, r ${f(playerRadius(heightForKills(kt)), 3)}): ${res.join('; ')}`);
}

log('\n=== Q3. taxi strike vs input bursts: taxi at full speed passes over a standing six-inch player 100 times with slightly different phase; inputs arrive 1, 2 or 3 per server tick');
for (const burst of [1, 2, 3]) {
  let hits = 0, passes = 0;
  for (let t = 0; t < 100; t++) {
    const { m, ps, ev } = arena(); const [A, B] = ps; const veh = m.vehicles[0]; veh.x = OPEN.x; veh.z = OPEN.z + 6 + t * 0.053; veh.yaw = 0; veh.speed = CONFIG.vehicle.maxSpeed; veh.engine = true; veh.driver = A.id; A.vehicle = veh.id;
    B.x = OPEN.x; B.z = OPEN.z; B.hp = B.maxHp = 1e6; ev.length = 0; let k = 0;
    for (let i = 0; i < 12; i++) { if (i % burst === 0) for (let j = 0; j < burst; j++) m.queueInput(A.id, inp({ seq: ++k, throttle: 1, yaw: 0 })); m.tick(); }
    passes++; if (ev.some((e) => e.k === 'dmg' && e.i === B.id)) hits++;
  }
  log(`${burst} input(s) per tick (taxi advances ${f(burst * CONFIG.vehicle.maxSpeed / 30, 2)} m per server tick; hit window = car length 4.6 m + 2 radii): victim registered a hit in ${hits}/${passes} passes`);
}
{ // driverless rolling taxi
  const { m, ps, ev } = arena(); const [A, B] = ps; const veh = m.vehicles[0]; veh.x = OPEN.x; veh.z = OPEN.z + 6; veh.yaw = 0; veh.speed = 20; veh.driver = -1; B.x = OPEN.x; B.z = OPEN.z; ev.length = 0;
  for (let i = 0; i < 40; i++) { go(m, A); go(m, B); m.tick(); }
  log(`driverless taxi rolling at 20 m/s through a standing player: dmg events ${ev.filter((e) => e.k === 'dmg').length}, taxi now ${f(OPEN.z - veh.z, 1)} m past the victim, victim moved ${f(Math.hypot(B.x - OPEN.x, B.z - OPEN.z), 3)} m`);
}

log('\n=== Q4. server-side speed limit: client sends 3 full-speed inputs per tick for 3 s');
{ const { m, ps } = arena(); const [A] = ps; const sx = A.x, sz = A.z; let k = 0; for (let i = 0; i < 90; i++) { for (let j = 0; j < 3; j++) m.queueInput(A.id, inp({ seq: ++k, my: 1, yaw: 0 })); m.tick(); }
  log(`moved ${f(Math.hypot(A.x - sx, A.z - sz))} m in 3 s; legit distance ${f(playerSpeed(A.h) * 3)} m`); }
