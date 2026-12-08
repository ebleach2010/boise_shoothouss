/**
 * Prediction of my own movement and its reconciliation with the server. v1 predicts with the shared step functions
 * the server runs (stepPlayer on foot, stepVehicle in the taxi), replayed on top of each snapshot. A system that owns
 * the local player's prediction takes over through the `reconcile` and `predict` hooks; what surrounds them (which
 * commands are still unacknowledged, the blend of the correction, the cover and rampage wishes) stays here.
 */
import { CONFIG, World, Snapshot, PSnap, InputCmd, MoveState, VehState, F, VF, stepPlayer, stepVehicle, DT, lerp, lerpAngle, clamp } from '@dr/shared';

/** The most real time one frame turns into fixed ticks (s), and the most ticks one frame runs. */
export const MAX_CATCHUP_S = 0.25, MAX_STEPS = 8;

export class Prediction {
  me: MoveState = { x: 0, z: 0, yaw: 0, h: CONFIG.growth.startHeight, cover: null, rampage: false, peek: 0, moving: 0 };
  veh: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true }; myVeh = -1;
  pending: InputCmd[] = []; seq = 0; acc = 0; errX = 0; errZ = 0;
  wantCover = false; wantRampage = false;
  /**
   * The socket is down: no command is built, sent or predicted until the match is (re)started by the server's `start`,
   * which numbers commands from 1 again (the server forgot the old numbering at the rejoin). Commands built while
   * offline would reach the new socket before that `start` with the OLD numbers and push the server's count past the
   * restarted one: every later command would then be stale and the player frozen.
   */
  paused = false;
  /**
   * Render interpolation. The fixed 30 Hz steps happen in whole ticks; a frame falls somewhere between two of them. The
   * figure, the taxi and the camera are drawn between the state before the last step (px, pz, pyaw) and the state after
   * it, at the fraction of the tick that has passed (view). The step and its command still happen the moment the tick
   * is due, so nothing waits longer for input: the movement of a tick is shown while that tick runs instead of all at
   * its start.
   */
  private px = 0; private pz = 0; private pyaw = 0;
  /** Where I am drawn this frame (correction included): set by `view`. */
  vx = 0; vz = 0; vyaw = 0;

  /** A match starts. */
  reset() { this.pending = []; this.seq = 0; this.acc = 0; this.paused = false; this.errX = this.errZ = 0; this.wantCover = this.wantRampage = false; this.myVeh = -1; this.me.cover = null; this.me.h = CONFIG.growth.startHeight; }

  /**
   * My own PSnap arrived: note walking / driving and my height, and drop the commands the server has dealt with
   * (those it processed, and `owed` more it stepped me through without input). Returns whether the mode changed.
   */
  ack(ps: PSnap, owed: number): boolean {
    const modeChanged = ps.vh !== this.myVeh; this.myVeh = ps.vh; this.me.h = ps.h;
    while (this.pending.length && this.pending[0].seq <= ps.sq) this.pending.shift();
    if (modeChanged) this.pending.length = 0;
    void owed; // MeSnap.ow is NOT a count of pending commands to drop: a command the server discards to pay its debt advances sq (dropped above), and with steady latency the server re-runs that command in the same tick's idle step, so dropping `ow` more would throw away commands the server will simulate (Build 2 fix, applied by the gate when move2 went on)
    return modeChanged;
  }
  /** v1: rewind to the server's authoritative state and replay the inputs it has not processed yet. */
  replay(ps: PSnap, s: Snapshot, w: World, destroyed: Set<number>) {
    if (ps.vh >= 0) {
      const vs = s.v.find((v) => v.i === ps.vh)!; this.veh = { x: vs.x, z: vs.z, yaw: vs.yw, speed: vs.sp, engine: !!(vs.f & VF.engine) };
      for (const inp of this.pending) stepVehicle(this.veh, inp, DT, w, destroyed);
      this.me.x = this.veh.x; this.me.z = this.veh.z; this.me.cover = null;
    } else {
      this.me.x = ps.x; this.me.z = ps.z; this.me.cover = ps.cv ? { b: ps.cv[0], e: ps.cv[1], s: ps.cv[2] } : null; this.me.rampage = !!(ps.f & F.rampage);
      if (ps.f & F.alive) for (const inp of this.pending) stepPlayer(this.me, inp, DT, w, destroyed);
    }
  }
  /** After a reconciliation moved me from (oldX, oldZ): small errors are blended out over the next frames, big ones snap. */
  settle(oldX: number, oldZ: number, modeChanged: boolean, oldYaw = this.veh.yaw) {
    const ex = oldX - this.me.x + this.errX, ez = oldZ - this.me.z + this.errZ; const lim = Math.max(1.5, this.me.h * 2) + (this.myVeh >= 0 ? 6 : 0);
    if (modeChanged || Math.hypot(ex, ez) > lim) { this.errX = this.errZ = 0; this.mark(); return; }
    this.errX = ex; this.errZ = ez;
    // the state before the last step moves with the state after it: the correction is drawn by err alone, never twice
    this.px += this.me.x - oldX; this.pz += this.me.z - oldZ; this.pyaw += this.veh.yaw - oldYaw;
  }
  /**
   * How many fixed ticks this frame runs: one per 1/30 s of REAL time since the last frame, so a low frame rate never
   * slows the player down (the server steps a player per command it receives). After a stall longer than
   * MAX_CATCHUP_S (a tab in the background) the rest is dropped, not replayed; at most MAX_STEPS run in one frame
   * (the server keeps 10 commands queued). What is left over (under one tick) is the interpolation fraction: acc / DT.
   */
  due(realDt: number): number {
    this.acc += Math.min(Math.max(0, realDt), MAX_CATCHUP_S);
    const n = Math.min(MAX_STEPS, Math.floor(this.acc / DT)); this.acc -= n * DT;
    if (this.acc >= DT) this.acc = DT * 0.999; else if (this.acc < 0) this.acc = 0;
    return n;
  }
  /** A fixed tick begins: what is now the newest state becomes the one interpolated from. */
  mark() { this.px = this.me.x; this.pz = this.me.z; this.pyaw = this.veh.yaw; }
  /** Place the drawn position `alpha` (0..1) of the way from the state before the last step to the state after it. */
  view(alpha: number) {
    const a = clamp(alpha, 0, 1);
    this.vx = lerp(this.px, this.me.x, a) + this.errX; this.vz = lerp(this.pz, this.me.z, a) + this.errZ; this.vyaw = lerpAngle(this.pyaw, this.veh.yaw, a);
  }
  /** v1: one command forward. */
  step(inp: InputCmd, w: World, destroyed: Set<number>) {
    if (this.myVeh >= 0) { stepVehicle(this.veh, inp, DT, w, destroyed); this.me.x = this.veh.x; this.me.z = this.veh.z; }
    else stepPlayer(this.me, inp, DT, w, destroyed);
  }
  /** The connection dropped: forget what the server has not acknowledged and build no command until `reset`. */
  pause() { this.paused = true; this.pending.length = 0; }
  /** A wish the world did not grant is dropped: no wall to take cover at, too small to rampage. */
  dropWishes() { if (this.wantCover && !this.me.cover) this.wantCover = false; if (this.me.h < CONFIG.rampage.minHeight) this.wantRampage = false; }
  /** I respawned somewhere else: nothing predicted so far applies. */
  respawn(x: number, z: number) { this.me.x = x; this.me.z = z; this.me.cover = null; this.errX = this.errZ = 0; this.pending.length = 0; this.mark(); }
}
