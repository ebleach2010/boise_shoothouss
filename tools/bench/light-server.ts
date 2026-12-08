/**
 * Build 1, server half: what the light system (server/src/gameplay/systems/light.ts) costs per tick. Headless, no
 * sockets. One match on Boise: `--humans` scripted players (default 4) who walk the streets, sweep their tactical
 * flashlights and fire now and then, plus `--bots` v1 bots (default 4), for `--seconds` of game time (default 60).
 * The same script runs twice, lighting off and on; the tick budget is 4 ms.
 *   npx tsx tools/bench/light-server.ts [--humans=4] [--bots=4] [--seconds=60] [--prefetchMs=1.0] [--out=file.json]
 * --prefetchMs overrides light.field.serverMsPerTick (the prefetch budget; 0.001 = practically none).
 * Reports per tick: the whole Match.tick (mean, p50, p95, p99, max), and with lighting on the light system's own share
 * (its postTick: evaluation or prefetch, plus every services.canSee the bots asked), rays cast, tiles baked.
 * The script's own work is outside the timed window.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { CONFIG, World, emptyInput, mulberry32, type LobbyPlayer, type MapData } from '@dr/shared';
import { Match } from '../../server/src/gameplay/match';
import { light, type LightSystem } from '../../server/src/gameplay/systems/light';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const prefetchMs = arg('prefetchMs', ''); if (prefetchMs) CONFIG.light.field.serverMsPerTick = Number(prefetchMs);
const humans = Number(arg('humans', '4')), bots = Number(arg('bots', '4')), seconds = Number(arg('seconds', '60')), out = arg('out', '');
const world = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const roster = (): LobbyPlayer[] => Array.from({ length: humans + bots }, (_, i) => ({ id: i, name: (i < humans ? 'P' : 'Bot') + i, color: i, ready: true, connected: true, bot: i >= humans }));

const stat = (xs: number[]) => {
  const s = xs.slice().sort((a, b) => a - b), q = (k: number) => s[Math.min(s.length - 1, Math.floor(k * s.length))];
  return { mean: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(4), p50: +q(0.5).toFixed(4), p95: +q(0.95).toFixed(4), p99: +q(0.99).toFixed(4), max: +s[s.length - 1].toFixed(4) };
};

function runOnce(on: boolean) {
  CONFIG.features.lighting = on;
  const m = new Match(world, roster(), { seed: 99, ws: 31337, winHeight: 1e9, systems: [light()] });
  m.onEvent = () => {};
  const L = m.systems.get<LightSystem>('light')!;
  let lightMs = 0;
  if (on) {
    const post = L.postTick!.bind(L); L.postTick = (mm) => { const t = performance.now(); post(mm); lightMs += performance.now() - t; };
    const see = m.services.canSee; m.services.canSee = (a, b) => { const t = performance.now(); const r = see(a, b); lightMs += performance.now() - t; return r; };
    (m.systems as unknown as { lists: object }).lists = {};   // the registry caches its per-hook lists: rebuild them with the timed postTick
  }
  const rng = mulberry32(7); const seq = new Map<number, number>();
  const hs = [...m.players.values()].filter((p) => !p.bot);
  for (const p of m.players.values()) m.action(p.id, 'exit');
  const ticks = Math.round(seconds * CONFIG.tickRate), tick: number[] = [], lit: number[] = [];
  const rays0 = L.field?.rays ?? 0;
  for (let i = 0; i < ticks; i++) {
    // the script (untimed): walk, turn, sweep the flashlight, shoot
    for (const p of hs) {
      if (!p.alive) continue;
      const s = (seq.get(p.id) ?? 0) + 1; seq.set(p.id, s); const c = emptyInput(s);
      c.yaw = p.yaw + (rng() - 0.5) * 0.3; c.pitch = (rng() - 0.5) * 0.2; c.my = 1; c.mx = rng() < 0.2 ? (rng() < 0.5 ? -1 : 1) : 0;
      m.queueInput(p.id, c);
      if (rng() < 0.02) m.action(p.id, 'flash');
      if (rng() < 0.05) { p.ammo.pistol && (p.ammo.pistol.mag = 8); m.fire(p.id, [-Math.sin(c.yaw), 0, -Math.cos(c.yaw)]); }
    }
    const before = lightMs, t0 = performance.now(); m.tick(); tick.push(performance.now() - t0); lit.push(lightMs - before);
    if (i % 3 === 0) for (const p of m.players.values()) m.snapshotFor(p.id);   // the per-recipient snapshots (writeMe) at 10 Hz, untimed
  }
  return { tick: stat(tick), light: on ? stat(lit) : null, rays: (L.field?.rays ?? 0) - rays0, ...L.stats, over4ms: tick.filter((x) => x > 4).length, ticks };
}

runOnce(false); runOnce(true);   // warm-up (JIT), discarded
const off = runOnce(false), onR = runOnce(true);
const res = { prefetchMs: CONFIG.light.field.serverMsPerTick, machine: `${os.cpus()[0]?.model} x${os.cpus().length}, node ${process.version}`, humans, bots, seconds, budgetMs: 4, off, on: onR };
console.log(JSON.stringify(res, null, 2));
if (out) writeFileSync(out, JSON.stringify(res, null, 2));
