/**
 * Simulation benchmark: how much of the 33.3 ms tick budget the authoritative server uses, how big snapshots are, and
 * what a Room's send to its sockets costs. Runs real matches headless (no sockets, no browser).
 *   npx tsx tools/bench/sim.ts [--load=bots|combat] [--seconds=60] [--players=4] [--matches=1] [--out=file.json]
 * "matches" runs that many independent matches in the same loop, which is what a busy server does.
 * Two loads:
 *   bots    (default) bots from a normal start doing everything bots do: they mostly walk and seldom meet.
 *   combat  scripted fighters kept together on open road with every weapon (see `drive`): shots, hits, blasts, kills
 *           and respawns every second, which is the code the walking bots hardly reach (hit tests, the damage and
 *           kill hooks, projectiles). The script's own work is outside the timed window.
 * Two measurements, one after the other so that the second cannot disturb the first:
 *   tick    one Match.tick per match, plus one public snapshot serialised on the ticks a snapshot is due;
 *   send    what Room.sendSnapshots does when every player is a socket: the public snapshot built once, then one
 *           tailored copy (Match.snapshotFor) serialised per player.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { World, MapData, LobbyPlayer, CONFIG, WEAPON_ORDER, emptyInput } from '@dr/shared';
import { Match } from '../../server/src/gameplay/match';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const seconds = Number(arg('seconds', '60')), players = Number(arg('players', '4')), matches = Number(arg('matches', '1')), load = arg('load', 'bots');
if (load !== 'bots' && load !== 'combat') { console.error(`unknown load: ${load} (bots or combat)`); process.exit(2); }
const combat = load === 'combat';
const world = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const roster = (): LobbyPlayer[] => Array.from({ length: players }, (_, i) => ({ id: i, name: (combat ? 'Fighter' : 'Bot') + i, color: i, ready: true, connected: true, bot: !combat }));
// the fighters never win: a match that ends stops ticking, and the load must last the whole run
const ms: Match[] = Array.from({ length: matches }, (_, i) => new Match(world, roster(), combat ? { seed: 1000 + i, winHeight: 1e9 } : { seed: 1000 + i }));
let events = 0; for (const m of ms) m.onEvent = () => { events++; };

/** The first place on the map with nothing to bump into within 12 m: where the fighters are kept. */
function openSpot() {
  for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) {
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(a * 0.785) * d, z: z + Math.sin(a * 0.785) * d }; if (world.buildingAt(p.x, p.z) || world.collideCircle({ ...p }, 0.5, 1.2)) { ok = false; break; } }
    if (ok) return { x, z };
  }
  throw new Error('no open spot on this map');
}
const spot = combat ? openSpot() : { x: 0, z: 0 };
let seq = 0;
/**
 * One tick of the combat script for one match. Everyone alive is on foot around the open spot: a new life, or anyone
 * who strayed 30 m, is put on a 6 m ring and re-armed with the dev hooks (`tp` also takes it out of its taxi). Each
 * walks into the next living player, circling, and pulls the trigger every tick: the server's own fire rate, reloads
 * and ammunition decide what leaves the barrel. The weapon changes every three seconds through all seven, so blades,
 * grenades and rockets take their turn. Nobody keeps more than three kills (1.2 m): no giants, and the same fight
 * from the first second to the last.
 */
function drive(m: Match) {
  const ps = [...m.players.values()], n = ps.length;
  ps.forEach((p, i) => {
    if (!p.alive) return;
    if (!p.owned.has('rocket') || Math.hypot(p.x - spot.x, p.z - spot.z) > 30) {
      const a = (i / n) * Math.PI * 2; m.debug(p.id, 'tp', spot.x + Math.sin(a) * 6, spot.z + Math.cos(a) * 6); m.debug(p.id, 'give', 0, 0);
    }
    if (seq % 300 === 0) m.debug(p.id, 'give', 0, 0);
    if (p.kills > 3) m.debug(p.id, 'grow', 3, 0);
    m.action(p.id, 'weapon', (Math.floor(seq / 90) + i) % WEAPON_ORDER.length); // asked every tick: a new life holds the pistol again, and a weapon already in hand is no change
    let q = p; for (let k = 1; k < n && q === p; k++) if (ps[(i + k) % n].alive) q = ps[(i + k) % n];
    if (q === p) return;
    const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz) || 1, dy = q.h * 0.5 - p.h * CONFIG.player.muzzleHeight, l = Math.hypot(dx, dy, dz) || 1;
    m.queueInput(p.id, { ...emptyInput(seq), yaw: Math.atan2(-dx, -dz), my: d > p.h * 0.5 ? 1 : 0, mx: Math.floor(seq / 20) % 2 ? 1 : -1 });
    m.fire(p.id, [dx / l, dy / l, dz / l]);
  });
}
/** The script's turn for this tick (the bots need none: they think inside the tick). */
const script = () => { if (!combat) return; seq++; for (const m of ms) drive(m); };
const step = () => { script(); for (const m of ms) m.tick(); };

const ticks = Math.round(seconds * CONFIG.tickRate); const snapEvery = Math.round(CONFIG.tickRate / CONFIG.snapshotRate * 2) / 2; // 1.5 ticks
const tickMs = new Float64Array(ticks); const snapBytes: number[] = []; let snapAcc = 0;
for (let i = 0; i < 90; i++) step(); // warm up the JIT, not measured
for (let t = 0; t < ticks; t++) {
  script();
  const t0 = performance.now();
  for (const m of ms) m.tick();
  snapAcc += 1; if (snapAcc >= snapEvery) { snapAcc -= snapEvery; for (const m of ms) snapBytes.push(JSON.stringify(m.snapshot()).length); }
  tickMs[t] = performance.now() - t0;
}
const kills = ms.reduce((n, m) => n + [...m.players.values()].reduce((k, p) => k + p.lifetimeKills, 0), 0); const tickEvents = events;

// the send measurement: the same matches play on for up to 30 s more; only the sends are timed
const sendMs: number[] = []; let sendBytes = 0;
for (let t = 0; t < Math.min(ticks, 30 * CONFIG.tickRate); t++) {
  step();
  snapAcc += 1; if (snapAcc < snapEvery) continue;
  snapAcc -= snapEvery;
  for (const m of ms) {
    const t0 = performance.now(); const base = m.snapshot();
    for (const id of m.players.keys()) sendBytes += JSON.stringify(m.snapshotFor(id, base)).length;
    sendMs.push(performance.now() - t0);
  }
}

const s = [...tickMs].sort((a, b) => a - b); const q = (p: number) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3);
const budget = 1000 / CONFIG.tickRate; const avg = s.reduce((a, b) => a + b, 0) / s.length;
const send = sendMs.sort((a, b) => a - b); const perSocket = send.length ? sendBytes / (send.length * players) : 0;
const result = {
  when: new Date().toISOString(), load, seconds, players, matches, ticks,
  tickMs: { avg: +avg.toFixed(3), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +s[s.length - 1].toFixed(3) }, budgetMs: +budget.toFixed(2), budgetUsedAvg: +(avg / budget).toFixed(4), budgetUsedP99: +(q(0.99) / budget).toFixed(4),
  ticksOverBudget: s.filter((x) => x > budget).length,
  snapshotBytes: { avg: Math.round(snapBytes.reduce((a, b) => a + b, 0) / snapBytes.length), max: Math.max(...snapBytes) }, kbpsPerClient: +((snapBytes.reduce((a, b) => a + b, 0) / snapBytes.length) * CONFIG.snapshotRate * 8 / 1000).toFixed(1),
  roomSend: { sockets: players, sends: send.length, avgMs: +(send.reduce((a, b) => a + b, 0) / (send.length || 1)).toFixed(4), p99Ms: +(send[Math.min(send.length - 1, Math.floor(0.99 * send.length))] ?? 0).toFixed(4), bytesPerSocket: Math.round(perSocket), kbpsPerSocket: +(perSocket * CONFIG.snapshotRate * 8 / 1000).toFixed(1) },
  events: tickEvents, kills, machine: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version },
};
console.log(`${matches} match(es) x ${players} ${combat ? 'scripted fighters' : 'bots'}, ${seconds}s simulated (${ticks} ticks)\n  tick ms: avg ${result.tickMs.avg}  p50 ${result.tickMs.p50}  p95 ${result.tickMs.p95}  p99 ${result.tickMs.p99}  max ${result.tickMs.max}   (budget ${result.budgetMs} ms, avg uses ${(result.budgetUsedAvg * 100).toFixed(2)}%, ${result.ticksOverBudget} ticks over)\n  snapshot: avg ${result.snapshotBytes.avg} bytes, max ${result.snapshotBytes.max}  -> ${result.kbpsPerClient} kbit/s per client at ${CONFIG.snapshotRate} Hz\n  room send to ${players} sockets (the public snapshot once + ${players} tailored copies): avg ${result.roomSend.avgMs} ms, p99 ${result.roomSend.p99Ms} ms, ${result.roomSend.bytesPerSocket} bytes per socket -> ${result.roomSend.kbpsPerSocket} kbit/s each\n  ${tickEvents} events, ${kills} kills\n  ${result.machine.cpu} (${result.machine.cores} cores), node ${result.machine.node}`);
const out = arg('out', ''); if (out) { mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); writeFileSync(out, JSON.stringify(result, null, 1)); }
