/**
 * tools/bench/sim.ts (npm run bench:sim) has to stay a measurement of the real game. These tests own the proof that
 * both of its loads run to the end against today's Match, that the combat load really is combat (people are hit, die
 * and come back, many times a minute) and that the send it times is one tailored snapshot per socket. How long
 * anything took is not judged here: that is the machine's business and the benchmark's own output.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { CONFIG } from '@dr/shared';

const root = path.resolve(__dirname, '../..');
/** Runs the benchmark with `args` and returns its exit, its text and the result file it wrote. */
function bench(...args: string[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dr-bench-')); const file = path.join(dir, 'out.json');
  const r = spawnSync(path.join(root, 'node_modules/.bin/tsx'), ['tools/bench/sim.ts', ...args, `--out=${file}`], { cwd: root, encoding: 'utf8', timeout: 110_000 });
  let result: Record<string, any> | null = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { result = JSON.parse(readFileSync(file, 'utf8')); } catch { /* no file: the run failed, and the caller sees that in status and stderr */ }
  rmSync(dir, { recursive: true });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, result };
}
const sendsIn = (ticks: number) => Math.floor(ticks / (CONFIG.tickRate / CONFIG.snapshotRate)); // a snapshot is due every 1.5 ticks

describe('tools/bench/sim.ts', () => {
  it('the default load: bots from a normal start, the tick timed over the whole run and then a send to every player as a socket', () => {
    const { status, stdout, stderr, result } = bench('--seconds=2');
    expect(status, stderr).toBe(0);
    expect(result).toMatchObject({ load: 'bots', players: 4, matches: 1, ticks: 60, roomSend: { sockets: 4, sends: sendsIn(60) } });
    expect(result!.tickMs.avg).toBeGreaterThan(0); expect(result!.snapshotBytes.avg).toBeGreaterThan(500);
    expect(result!.roomSend.bytesPerSocket).toBeGreaterThan(500); expect(result!.roomSend.avgMs).toBeGreaterThan(0);
    expect(stdout).toContain('1 match(es) x 4 bots, 2s simulated (60 ticks)'); expect(stdout).toMatch(/room send to 4 sockets .*: avg [\d.]+ ms/);
  }, 120_000);

  it('the combat load is a fight: in ten seconds of two matches people are hit and killed again and again', () => {
    const { status, stderr, stdout, result } = bench('--load=combat', '--seconds=10', '--matches=2');
    expect(status, stderr).toBe(0);
    expect(result).toMatchObject({ load: 'combat', matches: 2, ticks: 300, roomSend: { sockets: 4, sends: 2 * sendsIn(300) } });
    expect(result!.kills).toBeGreaterThanOrEqual(6);                                                   // measured: 22. A script that no longer reaches anybody would show 0
    expect(result!.events).toBeGreaterThanOrEqual(120);                                                // measured: 241 (shots, damage, deaths, respawns); the walking bots make 4 in a minute
    expect(stdout).toContain('2 match(es) x 4 scripted fighters');
  }, 120_000);

  it('a load it does not know is an error, not a silent run of the default', () => {
    const { status, stderr, result } = bench('--load=chaos', '--seconds=1');
    expect(status).toBe(2); expect(stderr).toContain('unknown load: chaos'); expect(result).toBeNull();
  }, 120_000);
});
