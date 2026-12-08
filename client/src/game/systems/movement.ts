/**
 * Movement v2, client half (Build 2). Everything here does nothing while CONFIG.features.move2 is off.
 *
 *   prediction   my own figure on foot is stepped with the shared stepPlayer2, the very function the server runs, from
 *                the exact state in MeSnap.mv (and MeSnap.cv in cover). On every snapshot: Game has dropped the acknowledged
 *                commands and the MeSnap.ow commands the server stepped me through without input; `reconcile` unpacks
 *                mv and replays what is left. Every 30 Hz tick: `predict` steps the command just sent. So a sprint, a
 *                roll or a dive starts on screen in the same tick the key is sent, with nothing added in between.
 *                Knockdowns are never predicted (they are the server's): they arrive in mv.
 *   input        B.sprint while the sprint row is held; B.roll in exactly ONE command per press, also when the press
 *                falls in a frame that runs no tick (it goes into the next one).
 *   figures      every figure on foot plays its state (moveanim.ts): sprint lean, roll, dive, falls, lying, stun, out
 *                cold, getting up. Others from PSnap.m / mt at their render time; mine from the prediction. While a
 *                figure is in a mode other than normal this system holds it and poses it, so the body keeps the
 *                heading it fell or rolled in instead of spinning with its owner's mouse.
 *   knockdown    `kd` for me: a camera shake scaled to my height, and the HUD label KNOCKED DOWN / STUNNED / OUT while
 *                the mode lasts.
 *   HUD          the stamina bar above the health bar while I am alive and on foot (panels/movement.tsx).
 *
 * The server decides everything: this file never changes health, never knocks anyone down and never moves anybody but
 * my own predicted figure, which the next snapshot corrects.
 */
import { CONFIG, DT, F, KNOCK_CAUSES, MM, MODE, ensureMoveV2, newMoveOut, stepPlayer2, unpackMove, type GameEvent, type InputCmd, type MoveState, type Snapshot } from '@dr/shared';
import type { GameCtx, GameSystem, HudSlices, Pose } from '../system';
import { FigureAnim, MOVE_ACTIONS, type FigureIn, type FigureOut } from '../../player/moveanim';
import { MOVE_VIEW } from '../../config/movement';

/** The stamina bar's data: stamina 0..1, out of breath (MM.noSprint), energy drink running (MM.energy), helpless (down, stun, ko, getup: no roll is possible, so the bar shows no roll tag). Absent: no bar. */
export interface StaminaHud { v: number; out: boolean; boost: boolean; held: boolean }
/** The knockdown label while I am helpless; `seq` counts my knockdowns, so the label pops again for a new one. Absent: no label. */
export interface KnockHud { text: string; seq: number }
declare module '../system' { interface HudSlices { stamina?: StaminaHud; knock?: KnockHud } }

/** One remote figure's movement state as a snapshot said it: server time, mode, ticks left, sprinting. */
interface ModeSample { t: number; m: number; mt: number; sp: boolean }
interface Fig { anim: FigureAnim; held: boolean; lx: number; lz: number; vx: number; vz: number; seen: boolean; buf: ModeSample[] }

const on = () => CONFIG.features.move2;
const TICK_MS = 1000 / CONFIG.tickRate;
const OUT_STEP = newMoveOut();
const POSE: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
const IN: FigureIn = { mode: 0, mt: 0, sprint: false, yaw: 0, vx: 0, vz: 0, dirQ: null, h: 1 };
const OUT: FigureOut = { action: null, t: 0, yaw: 0, hold: false };

/** Puts the v2 block of a state back to standing, at rest, rested (a respawn: the server's onSpawn does the same). */
function standUp(p: MoveState) { const q = ensureMoveV2(p); q.vx = q.vz = 0; q.mode = MODE.normal; q.mt = 0; q.stam = 1; q.stamT = 0; q.rollBuf = 0; q.rollCd = 0; q.sprintT = 0; q.mods = 0; q.spd = 1; }

/** Where a remote figure's mode is at render time `rt`: the newest sample at or before it, its count run on by the time since. */
export function sampleMode(buf: readonly ModeSample[], rt: number, out: { m: number; mt: number; sp: boolean }): boolean {
  if (!buf.length) return false;
  let k = 0; for (let i = 0; i < buf.length; i++) if (buf[i].t <= rt) k = i;
  const s = buf[k], run = s.t <= rt ? (rt - s.t) / TICK_MS : 0;
  out.m = s.m; out.mt = Math.max(0, s.mt - run); out.sp = s.sp; return true;
}
const SAMPLE = { m: 0, mt: 0, sp: false };

export class Movement implements GameSystem {
  readonly id = 'movement';
  private figs = new Map<number, Fig>();
  /** the last snapshot said I am on foot, and carried mv: prediction is mine */
  private onFoot = false; private exact = false;
  /** whether my last predicted step was a sprint (MoveV2.sprintT counts sprinting steps, 0 otherwise) */
  private sprinting = false;
  /** a roll press seen in a frame that ran no tick waits for the next one; `rollUsed`: this frame's press already went out */
  private rollQueued = false; private rollUsed = false;
  private shake = 0; private shakeT = 0; private knockSeq = 0;

  start() { this.reset(); }
  dispose() { this.reset(); }
  private reset() { this.figs.clear(); this.onFoot = this.exact = this.sprinting = this.rollQueued = this.rollUsed = false; this.shake = 0; this.knockSeq = 0; }
  private fig(id: number): Fig {
    let f = this.figs.get(id);
    if (!f) { f = { anim: new FigureAnim(), held: false, lx: 0, lz: 0, vx: 0, vz: 0, seen: false, buf: [] }; this.figs.set(id, f); }
    return f;
  }

  // ------------------------------------------------------------------ prediction
  reconcile(g: GameCtx, s: Snapshot, pending: readonly InputCmd[]): boolean {
    if (!on()) return false;
    const ps = s.p.find((p) => p.i === g.you); if (!ps) return false;
    this.onFoot = ps.vh < 0; const mv = s.me?.mv; const me = g.me;
    this.exact = this.onFoot && Array.isArray(mv) && unpackMove(ensureMoveV2(me), mv);
    if (!this.exact) return false; // in a vehicle (or a server without mv): Game's v1 replay, and `predict` declines too
    const cv = s.me?.cv; me.cover = cv ? { b: cv[0], e: cv[1], s: cv[2] } : null;
    me.rampage = !!(ps.f & F.rampage); me.yaw = ps.yw;
    const p2 = ensureMoveV2(me);
    if (ps.f & F.alive) for (let i = 0; i < pending.length; i++) stepPlayer2(p2, pending[i], DT, g.world!, g.destroyed, undefined, OUT_STEP);
    this.sprinting = p2.sprintT > 0;
    return true;
  }
  predict(g: GameCtx, cmd: InputCmd): boolean {
    if (!on() || !this.exact || !this.onFoot) return false;
    const p2 = ensureMoveV2(g.me); stepPlayer2(p2, cmd, DT, g.world!, g.destroyed, undefined, OUT_STEP);
    this.sprinting = p2.sprintT > 0;
    return true;
  }
  input(g: GameCtx, cmd: InputCmd) {
    if (!on() || !this.onFoot) return;
    cmd.sprint = g.held('sprint');
    if (this.rollQueued || (g.pressed('roll') && !this.rollUsed)) { cmd.roll = true; this.rollQueued = false; this.rollUsed = true; }
  }

  // ------------------------------------------------------------------ network
  snapshot(g: GameCtx, s: Snapshot) {
    if (!on()) return;
    for (const ps of s.p) {
      if (ps.i === g.you) continue;
      const b = this.fig(ps.i).buf; b.push({ t: s.time, m: ps.m ?? 0, mt: ps.mt ?? 0, sp: !!(ps.f & F.sprint) }); if (b.length > 12) b.shift();
    }
  }
  event(g: GameCtx, e: GameEvent) {
    if (!on()) return;
    if (e.k === 'kd') {
      this.fig(e.i).anim.knock(e.c, e.v?.[0] ?? 0, e.v?.[2] ?? 0);
      if (e.i === g.you) {
        const name = KNOCK_CAUSES[e.c] ?? ''; let k = MOVE_VIEW.shake.byCause[name] ?? 0.8;
        if (name === 'slam' && (g.me.mode ?? 0) === MODE.ko) k = MOVE_VIEW.shake.ko;
        this.shake = Math.max(this.shake, k); this.knockSeq++;
      }
    } else if (e.k === 'spawn') {
      const f = this.figs.get(e.i); if (f) { f.anim.reset(); f.buf.length = 0; f.seen = false; }
      if (e.i === g.you) { standUp(g.me); this.sprinting = false; }
    }
  }

  // ------------------------------------------------------------------ frame
  update(g: GameCtx, dt: number) {
    if (!on()) return;
    if (g.pressed('roll') && !this.rollUsed) this.rollQueued = true; // pressed in a frame that ran no tick
    this.rollUsed = false;
    const s = g.latest(); if (!s) return;
    const rt = g.renderTime();
    for (const ps of s.p) {
      const ch = g.character(ps.i), f = this.fig(ps.i);
      if (!ch || !g.playerPose(ps.i, POSE)) continue;
      const alive = !!(ps.f & F.alive);
      if (!alive || ps.vh >= 0) { this.release(g, ps.i, f); f.anim.reset(); f.seen = false; continue; }
      const mine = ps.i === g.you, me = g.me;
      if (f.seen && dt > 0) { const k = Math.min(1, dt * 12); f.vx += ((POSE.x - f.lx) / dt - f.vx) * k; f.vz += ((POSE.z - f.lz) / dt - f.vz) * k; }
      else { f.vx = f.vz = 0; }
      f.lx = POSE.x; f.lz = POSE.z; f.seen = true;
      if (mine) { IN.mode = me.mode ?? 0; IN.mt = me.mt ?? 0; IN.sprint = this.sprinting && IN.mode === MODE.normal; IN.vx = me.vx ?? 0; IN.vz = me.vz ?? 0; IN.dirQ = me.dirQ ?? null; }
      else { if (!sampleMode(f.buf, rt, SAMPLE)) { SAMPLE.m = ps.m ?? 0; SAMPLE.mt = ps.mt ?? 0; SAMPLE.sp = !!(ps.f & F.sprint); } IN.mode = SAMPLE.m; IN.mt = SAMPLE.mt; IN.sprint = SAMPLE.sp && SAMPLE.m === MODE.normal; IN.vx = f.vx; IN.vz = f.vz; IN.dirQ = null; }
      IN.yaw = POSE.yaw; IN.h = ps.h;
      f.anim.update(dt, IN, OUT);
      if (OUT.hold) {
        const first = !f.held; if (first) { g.holdPlayer(ps.i, true); f.held = true; }
        ch.group.position.set(POSE.x, 0, POSE.z); ch.group.rotation.y = OUT.yaw;
        // Game posed it already this frame when the hold starts: do not run its clock twice
        ch.update(first ? 0 : dt, { h: ps.h, speed01: 0, pitch: 0, cover: false, peek: false, alive, protectedNow: !!(ps.f & F.protected), weapon: ps.w, hidden: false, action: OUT.action, actionT: OUT.t });
      } else {
        this.release(g, ps.i, f);
        const cur = ch.action; // the lean is laid over the run only when no other system is playing something on this figure
        if (OUT.action) { if (cur === null || cur === OUT.action || MOVE_ACTIONS.has(cur)) ch.setAction(OUT.action, OUT.t); }
        else if (cur !== null && MOVE_ACTIONS.has(cur)) ch.setAction(null);
      }
    }
    for (const [id, f] of this.figs) if (f.held && !s.p.some((p) => p.i === id)) this.release(g, id, f); // left the match
  }
  /** Give a figure back to Game, letting go of the clip it was held in (Game would keep it playing otherwise). */
  private release(g: GameCtx, id: number, f: Fig) {
    if (!f.held) return;
    f.held = false; g.holdPlayer(id, false);
    const ch = g.character(id); if (ch && ch.action !== null && MOVE_ACTIONS.has(ch.action)) ch.setAction(null);
  }
  lateUpdate(g: GameCtx, dt: number) {
    if (!on() || this.shake < 0.002) { this.shake = 0; return; }
    this.shakeT += dt; const a = this.shake * MOVE_VIEW.shake.frac * Math.max(0.02, g.me.h), t = this.shakeT * 60;
    const c = g.camera.position; c.x += a * Math.sin(t * 1.13); c.y += a * 0.7 * Math.sin(t * 1.71 + 1); c.z += a * Math.sin(t * 0.97 + 2);
    this.shake *= Math.exp(-dt * MOVE_VIEW.shake.decay); // Game places the camera from scratch every frame: nothing to undo
  }

  // ------------------------------------------------------------------ HUD and debug
  hud(g: GameCtx, h: HudSlices) {
    const ps = on() ? g.latest()?.p.find((p) => p.i === g.you) : undefined;
    const live = !!ps && !!(ps.f & F.alive) && ps.vh < 0; const me = g.me;
    const md = me.mode ?? 0, held = md === MODE.down || md === MODE.stun || md === MODE.ko || md === MODE.getup;
    h.stamina = live ? { v: Math.round((me.stam ?? 1) * 100) / 100, out: ((me.mods ?? 0) & MM.noSprint) !== 0, boost: ((me.mods ?? 0) & MM.energy) !== 0, held } : undefined;
    const text = live ? MOVE_VIEW.label[me.mode ?? 0] : undefined;
    h.knock = text ? { text, seq: this.knockSeq } : undefined;
  }
  debug(g: GameCtx, out: Record<string, unknown>) {
    if (!on()) return;
    const me = g.me; out.mvMode = me.mode ?? 0; out.mvMt = me.mt ?? 0; out.mvStam = Math.round((me.stam ?? 1) * 1000) / 1000; out.mvSprint = this.sprinting; out.mvExact = this.exact;
    out.mvClips = [...this.figs].filter(([, f]) => f.seen).map(([id, f]) => `${id}:${g.character(id)?.action ?? '-'}${f.held ? '*' : ''}`).join(' ');
  }
}
export const movement = new Movement();
