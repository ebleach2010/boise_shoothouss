import { readFileSync } from 'node:fs';
import { World, MapData, CONFIG, WEAPON_ORDER, heightForKills, playerRadius, playerSpeed, emptyInput, GameEvent, LobbyPlayer, InputCmd, DT } from '/home/user/boise_shoothouss/shared/src/index.ts';
import { Match, Player } from '/home/user/boise_shoothouss/server/src/gameplay/match.ts';
const world = new World(JSON.parse(readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8')) as MapData);
const roster = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: 'P' + i, color: i, ready: true, connected: true, bot: false }));
function openSpot(w: World) { for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) return { x, z }; } throw new Error('no open spot'); }
const spot = openSpot(world);
function arena(n = 2) { const m = new Match(world, roster(n), { seed: 7 }); const events: GameEvent[] = []; m.onEvent = (e) => events.push(e); const ps = [...m.players.values()]; ps.forEach((p, i) => { m.action(p.id, 'exit'); p.x = spot.x + i * 0.5; p.z = spot.z; p.protectedUntil = 0; }); events.length = 0; return { m, ps, events }; }
const aim = (a: Player, b: Player) => { const dx = b.x - a.x, dy = b.h * 0.5 - a.h * 0.62, dz = b.z - a.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; };
const run = (m: Match, s: number) => { for (let i = 0; i < Math.round(s * 30); i++) m.tick(); };
const say = (name: string, v: unknown) => console.log(`${name}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
let seqN = 1;
console.log('open spot', spot, 'world radius', world.radius);

// S1b: per-tick displacement of non-rampage giants vs. the speed cap
for (const k of [7, 8, 9, 10, 11]) for (const start of [[0, 0], [spot.x, spot.z], [-200, 150]]) {
  const { m, ps: [a, b] } = arena(2); b.x = 1400; b.z = 0;
  m.debug(a.id, 'grow', k, 0); a.x = start[0]; a.z = start[1];
  const cap = playerSpeed(a.h) * DT; let maxJump = 0, over = 0, total = 0; const x0 = a.x, z0 = a.z; let path = 0;
  for (let i = 0; i < 150; i++) { const px = a.x, pz = a.z; m.queueInput(a.id, { ...emptyInput(seqN++), my: 1, yaw: Math.PI / 2 }); m.tick(); const d = Math.hypot(a.x - px, a.z - pz); path += d; maxJump = Math.max(maxJump, d); if (d > cap * 1.05) over++; total++; }
  say(`S1b k=${k} h=${a.h.toFixed(1)} r=${playerRadius(a.h).toFixed(1)} start=${start} NO rampage`, { perTickCap: +cap.toFixed(2), maxPerTickJump: +maxJump.toFixed(1), ticksOverCap: `${over}/${total}`, net: +Math.hypot(a.x - x0, a.z - z0).toFixed(0), path: +path.toFixed(0), allowedPath: +(cap * 150).toFixed(0) });
}
// standing still (zero stick) as a non-rampage giant: does collision alone move you?
for (const k of [9, 10, 11]) {
  const { m, ps: [a, b] } = arena(2); b.x = 1400; b.z = 0; m.debug(a.id, 'grow', k, 0); a.x = 0; a.z = 0; let path = 0, maxJump = 0;
  for (let i = 0; i < 90; i++) { const px = a.x, pz = a.z; m.queueInput(a.id, { ...emptyInput(seqN++), yaw: 0 }); m.tick(); const d = Math.hypot(a.x - px, a.z - pz); path += d; maxJump = Math.max(maxJump, d); }
  say(`S1c k=${k} standing still 3 s, no input, NO rampage`, { path: +path.toFixed(1), maxPerTickJump: +maxJump.toFixed(1), end: [+a.x.toFixed(0), +a.z.toFixed(0)] });
}

// S2 rocket kill weapon code (human-sized players so the rocket connects)
{
  const { m, ps: [a, b], events } = arena(2);
  m.debug(a.id, 'grow', 3, 0); m.debug(b.id, 'grow', 3, 0); b.x = a.x + 10; m.debug(a.id, 'give', 0, 0); m.action(a.id, 'weapon', WEAPON_ORDER.indexOf('rocket')); run(m, 0.5); events.length = 0;
  b.hp = 10; m.fire(a.id, aim(a, b)); run(m, 2);
  say('S2 rocket kill: events (rocket index 6, grenade index 5)', events.filter((e) => e.k === 'kill' || e.k === 'boom' || e.k === 'shot'));
}

// S9 win boundary by stomp, rampage on
{
  const { m, ps: [a, b], events } = arena(2);
  m.debug(a.id, 'grow', 11, 0); run(m, 0.1); b.x = a.x + 60; b.z = a.z;
  let i = 0; for (; i < 90 && !m.over; i++) { m.queueInput(a.id, { ...emptyInput(seqN++), my: 1, yaw: -Math.PI / 2, rampage: true }); m.tick(); }
  say('S9 12th kill by stomp (rampage on): ticks, over, winner, a.h, win event', [i, m.over, m.winner, a.h, events.find((e) => e.k === 'win') ?? null]);
  const t = m.time; run(m, 2); say('S9 clock frozen after win', m.time === t);
  m.action(b.id, 'flash'); m.fire(a.id, [1, 0, 0]); say('S9 snapshot after win still served, phase flags', m.snapshot().p.map((s) => [s.i, s.h, s.k, s.f & 1]));
}
// S9b a pinned non-rampage giant cannot stomp (moving < 0.2)
{
  const { m, ps: [a, b], events } = arena(2);
  m.debug(a.id, 'grow', 11, 0); run(m, 0.1); b.x = a.x + 30; b.z = a.z;
  for (let i = 0; i < 90 && !m.over; i++) { m.queueInput(a.id, { ...emptyInput(seqN++), my: 1, yaw: -Math.PI / 2 }); m.tick(); }
  say('S9b 312 m giant, rampage OFF, six-inch player 30 m away for 3 s: over, b.alive, b.deaths, dmg events on b', [m.over, b.alive, b.deaths, events.filter((e) => e.k === 'dmg' && e.i === b.id).length]);
}
