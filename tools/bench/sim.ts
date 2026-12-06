/**
 * Simulation benchmark: how much of the 33.3 ms tick budget the authoritative server uses, and how big snapshots are.
 * Runs real matches headless (no sockets, no browser) with bots doing everything bots do.
 *   npx tsx tools/bench/sim.ts [--seconds=60] [--players=4] [--matches=1] [--out=file.json]
 * "matches" runs that many independent matches in the same loop, which is what a busy server does.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { World, MapData, LobbyPlayer, CONFIG, DT } from '@dr/shared';
import { Match } from '../../server/src/gameplay/match';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const seconds = Number(arg('seconds', '60')), players = Number(arg('players', '4')), matches = Number(arg('matches', '1'));
const world = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const roster = (): LobbyPlayer[] => Array.from({ length: players }, (_, i) => ({ id: i, name: 'Bot' + i, color: i, ready: true, connected: true, bot: true }));
const ms: Match[] = Array.from({ length: matches }, (_, i) => new Match(world, roster(), { seed: 1000 + i }));
let events = 0; for (const m of ms) m.onEvent = () => { events++; };

const ticks = Math.round(seconds * CONFIG.tickRate); const snapEvery = Math.round(CONFIG.tickRate / CONFIG.snapshotRate * 2) / 2; // 1.5 ticks
const tickMs = new Float64Array(ticks); const snapBytes: number[] = []; let snapAcc = 0;
for (let i = 0; i < 90; i++) for (const m of ms) m.tick(DT); // warm up the JIT, not measured
for (let t = 0; t < ticks; t++) {
  const t0 = performance.now();
  for (const m of ms) m.tick(DT);
  snapAcc += 1; if (snapAcc >= snapEvery) { snapAcc -= snapEvery; for (const m of ms) snapBytes.push(JSON.stringify(m.snapshot()).length); }
  tickMs[t] = performance.now() - t0;
}
const s = [...tickMs].sort((a, b) => a - b); const q = (p: number) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3);
const budget = 1000 / CONFIG.tickRate; const avg = s.reduce((a, b) => a + b, 0) / s.length;
const kills = ms.reduce((n, m) => n + [...m.players.values()].reduce((k, p) => k + p.lifetimeKills, 0), 0);
const result = {
  when: new Date().toISOString(), seconds, players, matches, ticks,
  tickMs: { avg: +avg.toFixed(3), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +s[s.length - 1].toFixed(3) }, budgetMs: +budget.toFixed(2), budgetUsedAvg: +(avg / budget).toFixed(4), budgetUsedP99: +(q(0.99) / budget).toFixed(4),
  ticksOverBudget: s.filter((x) => x > budget).length,
  snapshotBytes: { avg: Math.round(snapBytes.reduce((a, b) => a + b, 0) / snapBytes.length), max: Math.max(...snapBytes) }, kbpsPerClient: +((snapBytes.reduce((a, b) => a + b, 0) / snapBytes.length) * CONFIG.snapshotRate * 8 / 1000).toFixed(1),
  events, kills, machine: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version },
};
console.log(`${matches} match(es) x ${players} bots, ${seconds}s simulated (${ticks} ticks)\n  tick ms: avg ${result.tickMs.avg}  p50 ${result.tickMs.p50}  p95 ${result.tickMs.p95}  p99 ${result.tickMs.p99}  max ${result.tickMs.max}   (budget ${result.budgetMs} ms, avg uses ${(result.budgetUsedAvg * 100).toFixed(2)}%, ${result.ticksOverBudget} ticks over)\n  snapshot: avg ${result.snapshotBytes.avg} bytes, max ${result.snapshotBytes.max}  -> ${result.kbpsPerClient} kbit/s per client at ${CONFIG.snapshotRate} Hz\n  ${events} events, ${kills} kills\n  ${result.machine.cpu} (${result.machine.cores} cores), node ${result.machine.node}`);
const out = arg('out', ''); if (out) { mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); writeFileSync(out, JSON.stringify(result, null, 1)); }
