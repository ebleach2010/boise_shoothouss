/**
 * Audit 08 (browser client): no render interpolation of the 30 Hz step (own figure, taxi and camera judder), the
 * player running in slow motion below 10 fps, and the freeze after a reconnect (client half: nothing built or sent
 * between the drop and the server's new `start`). Prediction is driven the way Game.frame drives it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { World, type MapData, type InputCmd, DT } from '@dr/shared';
import { Prediction, MAX_CATCHUP_S } from '../src/game/predict';

const w = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const none = new Set<number>();
const cmd = (seq: number, o: Partial<InputCmd> = {}): InputCmd => ({ seq, mx: 0, my: 1, yaw: 0.3, pitch: 0, sneak: false, cover: false, rampage: false, throttle: 0, steer: 0, brake: false, ...o });
/** An open spot: no solid within 40 m in eight directions. */
function open(): [number, number] {
  for (let gx = -400; gx < 400; gx += 9) for (let gz = -400; gz < 400; gz += 9) {
    if (w.buildingAt(gx, gz)) continue;
    if ([0, 1, 2, 3, 4, 5, 6, 7].every((k) => w.raycast(gx, 0.5, gz, Math.cos(k * 0.785), 0, Math.sin(k * 0.785), 40, none).kind === 'none')) return [gx, gz];
  }
  throw new Error('no open spot');
}
/**
 * Runs Game.frame's fixed-step part for `seconds` of frames `frameMs` apart, walking (or driving) forward the whole time,
 * and returns the per-frame displacement of the drawn position: interpolated (view) and raw (the post-tick state v1 drew).
 */
function run(frameMs: number, seconds: number, drive = false) {
  const p = new Prediction(); const [x, z] = open(); p.me.x = x; p.me.z = z; p.me.h = 1.8; p.mark();
  if (drive) { p.myVeh = 0; p.veh = { x, z, yaw: 0.3, speed: 9, engine: true }; p.me.x = x; p.me.z = z; p.mark(); }
  const drawn: number[] = [], raw: number[] = []; let lx = NaN, lz = NaN, rx = NaN, rz = NaN, seq = 0, ticks = 0;
  for (let t = 0; t < seconds * 1000; t += frameMs) {
    for (let n = p.due(frameMs / 1000); n > 0; n--) { p.mark(); p.step(cmd(++seq, drive ? { my: 0, throttle: 1 } : {}), w, none); ticks++; }
    p.view(p.acc / DT);
    if (!Number.isNaN(lx)) { drawn.push(Math.hypot(p.vx - lx, p.vz - lz)); raw.push(Math.hypot(p.me.x - rx, p.me.z - rz)); }
    lx = p.vx; lz = p.vz; rx = p.me.x; rz = p.me.z;
  }
  const still = (a: number[]) => a.filter((d) => d < 1e-9).length / a.length;
  return { drawn: still(drawn), raw: still(raw), ticks, p, steps: drawn };
}

describe('render interpolation of my own figure, taxi and camera', () => {
  it('walking at 56 fps: no frame stands still (v1 drew the post-tick state: about half the frames did)', () => {
    const r = run(1000 / 56, 3); expect(r.raw).toBeGreaterThan(0.4); expect(r.drawn).toBe(0);
  });
  it('driving at 42 fps: no frame stands still, and no frame jumps two ticks at once', () => {
    const r = run(1000 / 42, 3, true); expect(r.raw).toBeGreaterThan(0.2); expect(r.drawn).toBe(0);
    const mid = r.steps.slice(30).sort((a, b) => a - b); const med = mid[mid.length >> 1];
    expect(Math.max(...r.steps.slice(30)) / med).toBeLessThan(2);
  });
  it('never ahead of the newest predicted state, never behind the one before it', () => {
    const p = new Prediction(); const [x, z] = open(); p.me.x = x; p.me.z = z; p.me.h = 1.8; p.mark(); p.step(cmd(1), w, none);
    p.view(0); expect([p.vx, p.vz]).toEqual([x, z]); p.view(1); expect([p.vx, p.vz]).toEqual([p.me.x, p.me.z]);
    p.view(0.5); expect(p.vx).toBeCloseTo((x + p.me.x) / 2, 9); p.view(7); expect(p.vx).toBe(p.me.x); // clamped
  });
  it('a small server correction moves nothing on screen at once; a big one snaps and stops interpolating across it', () => {
    const p = new Prediction(); const [x, z] = open(); p.me.x = x; p.me.z = z; p.me.h = 1.8; p.mark(); p.step(cmd(1), w, none);
    p.view(0.4); const before = [p.vx, p.vz];
    const oldX = p.me.x, oldZ = p.me.z; p.me.x += 0.3; p.me.z -= 0.2; p.settle(oldX, oldZ, false); // the replay put me 36 cm elsewhere
    p.view(0.4); expect(p.vx).toBeCloseTo(before[0], 9); expect(p.vz).toBeCloseTo(before[1], 9);
    const ox = p.me.x, oz = p.me.z; p.me.x += 50; p.settle(ox, oz, false); p.view(0.4); expect([p.vx, p.vz]).toEqual([p.me.x, p.me.z]);
  });
});

describe('the fixed step follows real time', () => {
  it('at 5.7 fps the client still builds 30 commands a second (v1 built 17)', () => {
    const r = run(1000 / 5.7, 6); expect(r.ticks / 6).toBeGreaterThan(29); expect(r.ticks / 6).toBeLessThan(31);
  });
  it('at 60, 144 and 30 fps it is 30 a second as well', () => {
    for (const fps of [60, 144, 30]) { const r = run(1000 / fps, 4); expect(Math.abs(r.ticks / 4 - 30)).toBeLessThan(1); }
  });
  it('a stall (tab in the background for 3 s) catches up at most MAX_CATCHUP_S, in one frame', () => {
    const p = new Prediction(); expect(p.due(3)).toBe(Math.floor(MAX_CATCHUP_S / DT)); expect(p.acc).toBeLessThan(DT);
  });
});

describe('reconnect: nothing is built while the socket is down', () => {
  it('pause drops what the old socket never acknowledged; the server start (reset) numbers commands from 1 again', () => {
    const p = new Prediction(); p.seq = 601; p.pending.push(cmd(600), cmd(601)); p.pause();
    expect(p.paused).toBe(true); expect(p.pending).toEqual([]);
    p.reset(); expect([p.paused, p.seq]).toEqual([false, 0]);
  });
});
