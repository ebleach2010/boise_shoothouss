/**
 * Build 2, client half: the movement system (prediction from MeSnap.mv, sprint / roll input, figure states, knockdown
 * feedback, stamina HUD). CONFIG.features.move2 is switched on inside these tests only and put back after each.
 * Sizes: every rule that depends on size is checked at h = 0.1524, 2.4, 39 and 392 m.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CONFIG, DT, F, KNOCK_CAUSES, MM, MODE, World, makeMoveState, packMove, stepPlayer2, ensureMoveV2, type InputCmd, type MapData, type MoveState2, type PSnap, type Snapshot, type GameEvent } from '@dr/shared';
import { Prediction } from '../src/game/predict';
import { hudPanels, type GameCtx, type HudSlices, type Pose } from '../src/game/system';
import { Movement, sampleMode } from '../src/game/systems/movement';
import { FigureAnim, LEAN, modeTicks, type FigureIn, type FigureOut } from '../src/player/moveanim';
import { Character } from '../src/player/Character';
import { ACTION_INFO } from '../src/player/rig/actions';
import { timeScale } from '../src/player/rig/animator';
import type { ControlId } from '../src/config/controls';
import '../src/ui/panels/movement';

const SIZES = [0.1524, 2.4, 39, 392];
const w = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const none = new Set<number>();
const cmd = (seq: number, o: Partial<InputCmd> = {}): InputCmd => ({ seq, mx: 0, my: 1, yaw: 0.3, pitch: 0, sneak: false, cover: false, rampage: false, throttle: 0, steer: 0, brake: false, sprint: false, roll: false, ...o });
function open(): [number, number] {
  for (let gx = -400; gx < 400; gx += 9) for (let gz = -400; gz < 400; gz += 9) {
    if (w.buildingAt(gx, gz)) continue;
    if ([0, 1, 2, 3, 4, 5, 6, 7].every((k) => w.raycast(gx, 0.5, gz, Math.cos(k * 0.785), 0, Math.sin(k * 0.785), 40, none).kind === 'none')) return [gx, gz];
  }
  throw new Error('no open spot');
}
const [OX, OZ] = open();

let saved = false;
beforeEach(() => { saved = CONFIG.features.move2; CONFIG.features.move2 = true; });
afterEach(() => { CONFIG.features.move2 = saved; });

/** A GameCtx as far as the movement system uses it, with Game's own Prediction behind `me`. */
function ctx(you = 0) {
  const pred = new Prediction(); const keys = new Set<ControlId>(), down = new Set<ControlId>();
  const chars = new Map<number, Character>(), held = new Set<number>(), poses = new Map<number, Pose>();
  const camera = new THREE.PerspectiveCamera();
  const st = { latest: null as Snapshot | null, rt: 0 };
  const g = {
    you, get me() { return pred.me; }, world: w, destroyed: none, camera,
    latest: () => st.latest, renderTime: () => st.rt,
    playerPose: (id: number, out: Pose) => { const p = poses.get(id); if (!p) return false; Object.assign(out, p); return true; },
    character: (id: number) => chars.get(id) ?? null,
    holdPlayer: (id: number, h: boolean) => { if (h) held.add(id); else held.delete(id); },
    pressed: (a: ControlId) => down.has(a), held: (a: ControlId) => keys.has(a),
  } as unknown as GameCtx;
  return { g, pred, keys, down, chars, held, poses, camera, st };
}
const psnap = (i: number, o: Partial<PSnap> = {}): PSnap => ({ i, x: 0, z: 0, yw: 0.3, pt: 0, h: 2.4, hp: 100, mh: 100, k: 0, lk: 0, d: 0, f: F.alive | F.connected, w: 0, vh: -1, sq: 0, mg: 0, rs: 0, gr: 0, hk: 0, inv: 1, rl: 0, ...o });
const snapOf = (p: PSnap[], me?: Snapshot['me'], time = 0): Snapshot => ({ t: 'snap', time, p, v: [], pr: [], tk: 1, ...(me ? { me } : {}) });
const same = (a: MoveState2, b: MoveState2) => { for (const k of ['x', 'z', 'vx', 'vz', 'mode', 'mt', 'dirQ', 'stam', 'stamT', 'rollBuf', 'rollCd', 'sprintT', 'spd', 'mods', 'ph'] as const) expect(a[k], k).toBe(b[k]); };
/** A command list that sprints, rolls, sprints long enough to dive, and dives: every timed mode the step has. */
const script = (n: number) => Array.from({ length: n }, (_, i) => cmd(i + 1, { sprint: i < 30 || i > 42, roll: i === 8 || i === 58, yaw: 0.3 + (i % 7) * 0.01, mx: i > 20 && i < 26 ? 0.6 : 0 }));

describe('prediction: exact replay from MeSnap.mv', () => {
  for (const h of SIZES) it(`server state after a snapshot + replay of the pending commands is bit-identical to the server's own steps (h = ${h} m)`, () => {
    const cmds = script(80);
    for (const k of [5, 12, 33, 61]) { // the snapshot lands before, in, and after the roll and the dive
      const server = makeMoveState(h); server.x = OX; server.z = OZ;
      for (let i = 0; i < k; i++) stepPlayer2(server, cmds[i], DT, w, none);
      const mv = packMove(server);
      const sq = k; const yw = server.yaw;
      for (let i = k; i < cmds.length; i++) stepPlayer2(server, cmds[i], DT, w, none); // what the server will do with the rest

      const { g, pred } = ctx(); const m = new Movement(); pred.me.h = h;
      pred.pending = cmds.map((c) => ({ ...c }));
      const ps = psnap(0, { x: +mv[0].toFixed(2), z: +mv[1].toFixed(2), yw, sq, h, m: mv[4] || undefined, mt: mv[5] || undefined });
      pred.ack(ps, 0);
      expect(m.reconcile(g, snapOf([ps], { mv }), pred.pending)).toBe(true);
      same(ensureMoveV2(pred.me), server);
    }
  });
  it('commands the server discarded to pay a debt are acknowledged by sq: the replay lands on the server state', () => {
    // Written so that it holds whether or not Game also drops MeSnap.ow commands (the integrator is asked to stop that:
    // with steady latency the debt never clears and the drop throws away commands the server does simulate).
    for (const h of SIZES) {
      const cmds = script(50); const server = makeMoveState(h); server.x = OX; server.z = OZ;
      for (let i = 0; i < 10; i++) stepPlayer2(server, cmds[i], DT, w, none);
      const synth = { ...cmds[9], roll: false }; stepPlayer2(server, synth, DT, w, none); stepPlayer2(server, synth, DT, w, none); // two ticks without input: owed = 2
      // commands 11 to 14 arrive together: 11 and 12 pay the debt (sq moves past them), 13 and 14 run
      stepPlayer2(server, cmds[12], DT, w, none); stepPlayer2(server, cmds[13], DT, w, none);
      const mv = packMove(server);
      for (let i = 14; i < cmds.length; i++) stepPlayer2(server, cmds[i], DT, w, none);
      const { g, pred } = ctx(); const m = new Movement(); pred.me.h = h; pred.pending = cmds.map((c) => ({ ...c }));
      const ps = psnap(0, { sq: 14, h }); pred.ack(ps, 0);
      expect(pred.pending[0].seq).toBe(15);
      expect(m.reconcile(g, snapOf([ps], { mv }), pred.pending)).toBe(true);
      same(ensureMoveV2(pred.me), server);
    }
  });
  it('predict steps each new command with stepPlayer2, so the drawn state is the server state with no tick of delay', () => {
    for (const h of SIZES) {
      const cmds = script(70); const server = makeMoveState(h); server.x = OX; server.z = OZ;
      const { g, pred } = ctx(); const m = new Movement(); pred.me.h = h;
      const ps = psnap(0, { h }); pred.ack(ps, 0); m.reconcile(g, snapOf([ps], { mv: packMove(server) }), []);
      const modes = new Set<number>();
      for (const c of cmds) { stepPlayer2(server, c, DT, w, none); modes.add(server.mode); expect(m.predict(g, c)).toBe(true); same(ensureMoveV2(pred.me), server); }
      expect(modes.has(MODE.roll) && [MODE.dive, MODE.stun, MODE.ko, MODE.down].some((x) => modes.has(x))).toBe(true); // the script really rolled and dived (or dived into a wall)
    }
  });
  it('the exact cover state comes from MeSnap.cv, never from the rounded PSnap.cv', () => {
    const { g, pred } = ctx(); const m = new Movement(); const s = makeMoveState(1.8); s.x = OX; s.z = OZ;
    const ps = psnap(0, { cv: [3, 1, 0.12] }); pred.ack(ps, 0);
    m.reconcile(g, snapOf([ps], { mv: packMove(s), cv: [3, 1, 0.123456789] }), []);
    expect(pred.me.cover).toEqual({ b: 3, e: 1, s: 0.123456789 });
    m.reconcile(g, snapOf([psnap(0)], { mv: packMove(s) }), []); expect(pred.me.cover).toBeNull();
  });
  it('declines (v1 replay and v1 step) with the switch off, in a vehicle, and without a valid mv', () => {
    const s = makeMoveState(1.8); const mv = packMove(s);
    const { g } = ctx(); const m = new Movement();
    CONFIG.features.move2 = false; expect(m.reconcile(g, snapOf([psnap(0)], { mv }), [])).toBe(false); expect(m.predict(g, cmd(1))).toBe(false);
    CONFIG.features.move2 = true;
    expect(m.reconcile(g, snapOf([psnap(0, { vh: 2 })], { mv }), [])).toBe(false); expect(m.predict(g, cmd(1))).toBe(false);
    expect(m.reconcile(g, snapOf([psnap(0)]), [])).toBe(false);
    expect(m.reconcile(g, snapOf([psnap(0)], { mv: mv.slice(0, 14) }), [])).toBe(false); expect(m.predict(g, cmd(1))).toBe(false);
    expect(m.reconcile(g, snapOf([psnap(0)], { mv }), [])).toBe(true); expect(m.predict(g, cmd(1))).toBe(true);
  });
});

describe('input: B.sprint held, B.roll in exactly one command per press', () => {
  /** Frames as Game.frame runs them: poll (the keys of this frame), `ticks` commands through `input`, then `update`. */
  function frames(m: Movement, c: ReturnType<typeof ctx>, plan: { press?: boolean; ticks: number; sprint?: boolean }[]) {
    const sent: InputCmd[] = []; let seq = 0;
    for (const f of plan) {
      c.down.clear(); if (f.press) c.down.add('roll'); c.keys.clear(); if (f.sprint) c.keys.add('sprint');
      for (let n = 0; n < f.ticks; n++) { const k = cmd(++seq); m.input(c.g, k); sent.push(k); }
      m.update(c.g, 1 / 60);
    }
    return sent;
  }
  const onFoot = () => { const c = ctx(); const m = new Movement(); m.reconcile(c.g, snapOf([psnap(0)], { mv: packMove(makeMoveState(1.8)) }), []); return { c, m }; };
  it('a press in a frame with one tick, with two ticks, and with none (it goes into the next tick) gives one roll command each', () => {
    for (const plan of [[{ press: true, ticks: 1 }, { ticks: 1 }], [{ press: true, ticks: 2 }, { ticks: 1 }], [{ press: true, ticks: 0 }, { ticks: 0 }, { ticks: 1 }, { ticks: 1 }]]) {
      const { c, m } = onFoot(); const sent = frames(m, c, plan);
      expect(sent.filter((k) => k.roll).length).toBe(1);
    }
    const { c, m } = onFoot(); const sent = frames(m, c, [{ press: true, ticks: 1 }]); expect(sent[0].roll).toBe(true); // in the very tick of the press: no added latency
  });
  it('two presses are two rolls; holding sprint sets the bit in every command and only while held', () => {
    const { c, m } = onFoot(); const sent = frames(m, c, [{ press: true, ticks: 1, sprint: true }, { ticks: 2, sprint: true }, { press: true, ticks: 1 }, { ticks: 1 }]);
    expect(sent.map((k) => !!k.roll)).toEqual([true, false, false, true, false]);
    expect(sent.map((k) => !!k.sprint)).toEqual([true, true, true, false, false]);
  });
  it('nothing is added with the switch off or in a vehicle', () => {
    const { c, m } = onFoot(); CONFIG.features.move2 = false; c.keys.add('sprint'); c.down.add('roll'); let k = cmd(1); m.input(c.g, k); expect(k.sprint || k.roll).toBe(false);
    CONFIG.features.move2 = true; m.reconcile(c.g, snapOf([psnap(0, { vh: 1 })], { mv: packMove(makeMoveState(1.8)) }), []); k = cmd(2); m.input(c.g, k); expect(k.sprint || k.roll).toBe(false);
  });
});

describe('figure states (moveanim.ts)', () => {
  const fin = (o: Partial<FigureIn>): FigureIn => ({ mode: 0, mt: 0, sprint: false, yaw: 0, vx: 0, vz: 0, dirQ: null, h: 1.8, ...o });
  const out = (): FigureOut => ({ action: null, t: 0, yaw: 0, hold: false });
  it('normal: the sprint lean only while sprinting, nothing held', () => {
    const a = new FigureAnim(); const o = out();
    expect(a.update(0.016, fin({ sprint: true }), o)).toMatchObject({ action: LEAN, hold: false });
    expect(a.update(0.016, fin({}), o)).toMatchObject({ action: null, hold: false });
    expect(ACTION_INFO[LEAN]).toBeDefined();
  });
  it('roll: the clip by heading relative to facing, held at the facing; progress follows the server ticks at every size', () => {
    for (const h of SIZES) {
      const cases: [number, string][] = [[0, 'roll_f'], [-Math.PI / 2, 'roll_r'], [Math.PI, 'roll_b'], [Math.PI / 2, 'roll_l']];
      for (const [rel, clip] of cases) {
        const a = new FigureAnim(); const o = out(); const yaw = 0.7;
        a.update(0.016, fin({ mode: MODE.roll, mt: modeTicks(MODE.roll), yaw, dirQ: Math.round((yaw + rel) * 1024), h }), o);
        expect(o.action).toBe(clip); expect(o.hold).toBe(true); expect(o.yaw).toBe(yaw); expect(o.t).toBeCloseTo(0, 6);
        a.update(modeTicks(MODE.roll) * DT / 2, fin({ mode: MODE.roll, mt: modeTicks(MODE.roll) / 2, yaw: yaw + 2, h }), o); // the mouse turned: the body does not
        expect(o.t).toBeCloseTo(0.5, 6); expect(o.yaw).toBe(yaw);
      }
      // a remote figure (no dirQ) rolling to its right, by its velocity
      const a = new FigureAnim(); const o = out(); a.update(0.016, fin({ mode: MODE.roll, mt: 16, yaw: 0, vx: 5, vz: 0, h }), o); expect(o.action).toBe('roll_r');
      // seen half-way through: drawn half-way through
      const b = new FigureAnim(); b.update(0.016, fin({ mode: MODE.roll, mt: 8, h }), o); expect(o.t).toBeCloseTo(0.5, 6);
    }
  });
  it('dive turns the body along the dive; down after it is a trip; then the get-up from the face', () => {
    const a = new FigureAnim(); const o = out();
    a.update(0.016, fin({ mode: MODE.dive, mt: 26, yaw: 0, dirQ: Math.round(1.2 * 1024) }), o); expect(o).toMatchObject({ action: 'dive', hold: true }); expect(o.yaw).toBeCloseTo(1.2, 3);
    a.update(0.016, fin({ mode: MODE.down, mt: 40, yaw: 3 }), o); expect(o.action).toBe('trip'); expect(o.yaw).toBeCloseTo(1.2, 3);
    a.update(0.016, fin({ mode: MODE.getup, mt: 21, yaw: 3 }), o); expect(o.action).toBe('getup_front');
    a.update(0.016, fin({ mode: MODE.normal, yaw: 3 }), o); expect(o).toMatchObject({ action: null, hold: false, yaw: 3 });
  });
  it('down: the kd cause and direction pick the fall, and the get-up matches the way it lies', () => {
    const C = (n: string) => KNOCK_CAUSES.indexOf(n as (typeof KNOCK_CAUSES)[number]);
    const fall = (c: number, vx: number, vz: number, yaw = 0) => { const a = new FigureAnim(); const o = out(); a.knock(c, vx, vz); a.update(0.016, fin({ mode: MODE.down, mt: 40, yaw }), o); const f = o.action; a.update(0.016, fin({ mode: MODE.getup, mt: 21, yaw }), o); return [f, o.action]; };
    expect(fall(C('trip'), 0, -3)).toEqual(['trip', 'getup_front']);
    expect(fall(C('vehicle'), 0, -6)).toEqual(['knock_front', 'getup_front']);   // facing -Z, thrown along it: from behind, onto its face
    expect(fall(C('vehicle'), 0, 6)).toEqual(['knock_back', 'getup_back']);      // thrown against its facing: onto its back
    expect(fall(C('blast'), -6, 0, Math.PI / 2)).toEqual(['knock_front', 'getup_front']); // facing -X (yaw pi/2), pushed to -X
    // the event arriving a few frames after the snapshot still picks the fall
    const a = new FigureAnim(); const o = out(); a.update(0.016, fin({ mode: MODE.down, mt: 40 }), o); expect(o.action).toBe('knock_back');
    a.knock(C('trip'), 0, -2); a.update(0.05, fin({ mode: MODE.down, mt: 38 }), o); expect(o.action).toBe('trip');
  });
  it('stun stands and reels; ko falls off the wall, lies breathing, then gets up from its back', () => {
    const a = new FigureAnim(); const o = out();
    a.update(0.016, fin({ mode: MODE.dive, mt: 26 }), o); a.update(0.016, fin({ mode: MODE.stun, mt: 33 }), o); expect(o).toMatchObject({ action: 'wallhit', hold: true });
    const b = new FigureAnim(); b.update(0.016, fin({ mode: MODE.dive, mt: 26 }), o); b.update(0.016, fin({ mode: MODE.ko, mt: 84 }), o); expect(o.action).toBe('wallhit_ko');
    for (let i = 0; i < 60; i++) b.update(0.033, fin({ mode: MODE.ko, mt: 84 - i }), o); expect(o.action).toBe('ko_back');
    b.update(0.016, fin({ mode: MODE.getup, mt: 21 }), o); expect(o.action).toBe('getup_back');
  });
  it('ko seen without its dive (it fell between two frames) still falls off the wall; first seen late, it is already lying (four sizes)', () => {
    for (const h of SIZES) {
      const KO = CONFIG.move.dive.koTicks;
      // browser, 150 ms frames: sprinting in one frame, out cold in the next
      const a = new FigureAnim(); const o = out();
      a.update(0.15, fin({ sprint: true, h }), o); a.update(0.15, fin({ mode: MODE.ko, mt: KO - 4, h }), o);
      expect(o).toMatchObject({ action: 'wallhit_ko', hold: true }); expect(a.face).toBe('back');
      // first seen with a tenth of it left (the fall takes at most 80 % of it at any size): lying, breathing
      const b = new FigureAnim(); b.update(0.016, fin({ mode: MODE.ko, mt: KO / 10, h }), o); expect(o.action).toBe('ko_back');
      b.update(0.016, fin({ mode: MODE.getup, mt: 21, h }), o); expect(o.action).toBe('getup_back');
    }
  });
  it('a fall plays at its own length for the size, and is always over before the knockdown is (four sizes)', () => {
    const lens: number[] = [];
    for (const h of SIZES) for (const mt of [18, 40, 120]) {
      const a = new FigureAnim(); const o = out(); a.knock(0, 0, 6); a.update(0, fin({ mode: MODE.down, mt, h }), o);
      let t = 0, n = 0; while (o.t < 1 && n < 10000) { a.update(0.01, fin({ mode: MODE.down, mt: Math.max(1, mt - t / DT), h }), o); t += 0.01; n++; }
      expect(t).toBeLessThanOrEqual(mt * DT); // lying still before getting up
      expect(t).toBeLessThanOrEqual(ACTION_INFO.knock_back.seconds * timeScale(h) + 0.02);
      if (mt === 120) lens.push(t);
    }
    expect(lens[0]).toBeLessThan(lens[1]); expect(lens[1]).toBeLessThanOrEqual(lens[3]); // a giant falls slower, a six-inch body faster
  });
  it('sampleMode: a remote figure\'s mode at its render time, its count run on since the sample', () => {
    const buf = [{ t: 1000, m: 0, mt: 0, sp: true }, { t: 1050, m: 1, mt: 16, sp: false }, { t: 1100, m: 1, mt: 14, sp: false }];
    const o = { m: -1, mt: -1, sp: false };
    sampleMode(buf, 1040, o); expect(o).toEqual({ m: 0, mt: 0, sp: true });
    sampleMode(buf, 1050 + 1000 / 30, o); expect(o.m).toBe(1); expect(o.mt).toBeCloseTo(15, 9);
    sampleMode(buf, 900, o); expect(o.m).toBe(0);
    expect(sampleMode([], 0, o)).toBe(false);
  });
});

describe('figures in the game: held while in a mode, let go after', () => {
  it('a remote figure knocked down keeps the heading it fell in while its owner turns, and is given back standing', () => {
    for (const h of SIZES) {
      const c = ctx(0); const m = new Movement(); const ch = new Character(0xff0000); c.chars.set(1, ch); c.chars.set(0, new Character(0x00ff00));
      c.poses.set(0, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }); c.poses.set(1, { x: 5, y: 0, z: 5, yaw: 0.4, pitch: 0 });
      m.reconcile(c.g, snapOf([psnap(0, { h }), psnap(1, { h })], { mv: packMove(makeMoveState(h)) }), []);
      m.event(c.g, { k: 'kd', i: 1, by: 0, c: 0, v: [0, 0, 6], t: 40 } as GameEvent);
      for (let i = 0; i < 4; i++) { const s = snapOf([psnap(0, { h }), psnap(1, { h, m: MODE.down, mt: 40 - i * 2 })], undefined, 1000 + i * 50); m.snapshot(c.g, s); c.st.latest = s; }
      for (let i = 0; i < 20; i++) { c.st.rt = 1050 + i * 5; c.poses.get(1)!.yaw = 0.4 + i * 0.3; m.update(c.g, 1 / 60); }
      expect(c.held.has(1)).toBe(true); expect(ch.group.rotation.y).toBeCloseTo(0.4, 9); expect(ch.action).toBe('knock_back');
      expect(c.held.has(0)).toBe(false); // I am standing: Game poses me
      const s = snapOf([psnap(0, { h }), psnap(1, { h })], undefined, 3000); m.snapshot(c.g, s); c.st.latest = s; c.st.rt = 3000; m.update(c.g, 1 / 60);
      expect(c.held.has(1)).toBe(false); expect(ch.action).toBeNull();
    }
  });
  it('the sprint lean goes on a sprinting figure and comes off, and never replaces another system\'s action', () => {
    const c = ctx(0); const m = new Movement(); const ch = new Character(0xff0000); c.chars.set(1, ch); c.poses.set(1, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
    const run = (f: number, t: number) => { const s = snapOf([psnap(1, { f: F.alive | f })], undefined, t); m.snapshot(c.g, s); c.st.latest = s; c.st.rt = t; m.update(c.g, 1 / 60); };
    run(F.sprint, 1000); expect(ch.action).toBe(LEAN); run(0, 1100); expect(ch.action).toBeNull();
    ch.setAction('drink', 0.3); run(F.sprint, 1200); expect(ch.action).toBe('drink'); run(0, 1300); expect(ch.action).toBe('drink');
  });
});

describe('knockdown feedback and the HUD', () => {
  it('a kd for me shakes the camera by the same share of my height at every size; a trip less than a car; nobody else\'s kd shakes me', () => {
    const shakeOf = (h: number, c: number, victim = 0) => {
      const k = ctx(0); const m = new Movement(); k.pred.me.h = h; m.event(k.g, { k: 'kd', i: victim, by: 1, c, v: [0, 0, 5], t: 30 } as GameEvent);
      let most = 0; for (let i = 0; i < 20; i++) { k.camera.position.set(0, 0, 0); m.lateUpdate(k.g, 1 / 60); most = Math.max(most, k.camera.position.length()); }
      return most / h;
    };
    const car = SIZES.map((h) => shakeOf(h, 0));
    for (const r of car) { expect(r).toBeGreaterThan(0.01); expect(r).toBeCloseTo(car[0], 3); }
    expect(shakeOf(2.4, KNOCK_CAUSES.indexOf('trip'))).toBeLessThan(car[1]);
    expect(shakeOf(2.4, 0, 1)).toBe(0);
    CONFIG.features.move2 = false; expect(shakeOf(2.4, 0)).toBe(0);
  });
  it('a respawn puts my predicted figure back on its feet, rested, until the next snapshot says otherwise', () => {
    const c = ctx(0); const m = new Movement(); const me = ensureMoveV2(c.pred.me); me.mode = MODE.ko; me.mt = 50; me.stam = 0.1; me.vx = 4; me.mods = MM.noSprint;
    m.event(c.g, { k: 'spawn', i: 1, x: 0, z: 0 } as GameEvent); expect(me.mode).toBe(MODE.ko); // somebody else
    m.event(c.g, { k: 'spawn', i: 0, x: 0, z: 0 } as GameEvent);
    expect([me.mode, me.mt, me.stam, me.vx, me.mods]).toEqual([MODE.normal, 0, 1, 0, 0]);
  });
  it('stamina while alive on foot with the switch on; the label for down, stun, ko only', () => {
    const c = ctx(0); const m = new Movement(); const me = ensureMoveV2(c.pred.me);
    const hud = () => { const h: HudSlices = {}; m.hud(c.g, h); return h; };
    c.st.latest = snapOf([psnap(0)]); me.stam = 0.456; me.mods = MM.noSprint;
    expect(hud().stamina).toEqual({ v: 0.46, out: true, boost: false, held: false }); expect(hud().knock).toBeUndefined();
    const labels = [MODE.down, MODE.stun, MODE.ko, MODE.getup, MODE.roll].map((md) => { me.mode = md; return hud().knock?.text; });
    expect(labels).toEqual(['KNOCKED DOWN', 'STUNNED', 'OUT', undefined, undefined]);
    const held = [MODE.down, MODE.stun, MODE.ko, MODE.getup, MODE.roll, MODE.dive, MODE.normal].map((md) => { me.mode = md; return hud().stamina!.held; });
    expect(held).toEqual([true, true, true, true, false, false, false]);                       // no roll is possible in the helpless modes
    me.mode = MODE.down; c.st.latest = snapOf([psnap(0, { vh: 1 })]); expect(hud()).toEqual({ stamina: undefined, knock: undefined });
    c.st.latest = snapOf([psnap(0, { f: F.connected })]); expect(hud()).toEqual({ stamina: undefined, knock: undefined });
    c.st.latest = snapOf([psnap(0)]); CONFIG.features.move2 = false; expect(hud()).toEqual({ stamina: undefined, knock: undefined });
  });
  it('the panel draws the stamina bar and the label from those fields, and nothing without them', () => {
    const p = hudPanels('left').find((q) => q.id === 'movement')!; expect(p.reads).toEqual(['stamina', 'knock']);
    expect(renderToStaticMarkup(createElement(p.view, { hud: {} }))).toBe('');
    const html = renderToStaticMarkup(createElement(p.view, { hud: { stamina: { v: 0.1, out: false, boost: false, held: true }, knock: { text: 'STUNNED', seq: 1 } } }));
    expect(html).toContain('hk-stam'); expect(html).toContain('NO ROLL'); expect(html).toContain('STUNNED');
    expect(renderToStaticMarkup(createElement(p.view, { hud: { stamina: { v: 0.8, out: false, boost: false, held: false } } }))).not.toContain('mv-knock');
  });
  it('while I am helpless the bar shows no roll tag and no roll share (the label says why)', () => {
    const p = hudPanels('left').find((q) => q.id === 'movement')!;
    const up = renderToStaticMarkup(createElement(p.view, { hud: { stamina: { v: 0.8, out: false, boost: false, held: false } } }));
    const down = renderToStaticMarkup(createElement(p.view, { hud: { stamina: { v: 0.8, out: false, boost: false, held: true }, knock: { text: 'KNOCKED DOWN', seq: 1 } } }));
    expect(up).toContain('class="mv"'); expect(down).toContain('class="mv is-held"');
    const css = readFileSync(path.resolve(__dirname, '../src/ui/panels/movement.css'), 'utf8');
    expect(css).toMatch(/\.mv\.is-held \.hk-stam-tag b:first-child, \.mv\.is-held \.hk-stam-cost \{ display: none; \}/);
  });
});
