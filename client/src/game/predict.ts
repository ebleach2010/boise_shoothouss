/**
 * Prediction of my own movement and its reconciliation with the server. v1 predicts with the shared step functions
 * the server runs (stepPlayer on foot, stepVehicle in the taxi), replayed on top of each snapshot. A system that owns
 * the local player's prediction takes over through the `reconcile` and `predict` hooks; what surrounds them (which
 * commands are still unacknowledged, the blend of the correction, the cover and rampage wishes) stays here.
 */
import { CONFIG, World, Snapshot, PSnap, InputCmd, MoveState, VehState, F, VF, stepPlayer, stepVehicle, DT } from '@dr/shared';

export class Prediction {
  me: MoveState = { x: 0, z: 0, yaw: 0, h: CONFIG.growth.startHeight, cover: null, rampage: false, peek: 0, moving: 0 };
  veh: VehState = { x: 0, z: 0, yaw: 0, speed: 0, engine: true }; myVeh = -1;
  pending: InputCmd[] = []; seq = 0; acc = 0; errX = 0; errZ = 0;
  wantCover = false; wantRampage = false;

  /** A match starts. */
  reset() { this.pending = []; this.seq = 0; this.acc = 0; this.wantCover = this.wantRampage = false; this.myVeh = -1; this.me.cover = null; this.me.h = CONFIG.growth.startHeight; }

  /**
   * My own PSnap arrived: note walking / driving and my height, and drop the commands the server has dealt with
   * (those it processed, and `owed` more it stepped me through without input). Returns whether the mode changed.
   */
  ack(ps: PSnap, owed: number): boolean {
    const modeChanged = ps.vh !== this.myVeh; this.myVeh = ps.vh; this.me.h = ps.h;
    while (this.pending.length && this.pending[0].seq <= ps.sq) this.pending.shift();
    if (modeChanged) this.pending.length = 0; else if (owed > 0) this.pending.splice(0, owed);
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
  settle(oldX: number, oldZ: number, modeChanged: boolean) {
    const ex = oldX - this.me.x + this.errX, ez = oldZ - this.me.z + this.errZ; const lim = Math.max(1.5, this.me.h * 2) + (this.myVeh >= 0 ? 6 : 0);
    if (modeChanged || Math.hypot(ex, ez) > lim) { this.errX = this.errZ = 0; } else { this.errX = ex; this.errZ = ez; }
  }
  /** v1: one command forward. */
  step(inp: InputCmd, w: World, destroyed: Set<number>) {
    if (this.myVeh >= 0) { stepVehicle(this.veh, inp, DT, w, destroyed); this.me.x = this.veh.x; this.me.z = this.veh.z; }
    else stepPlayer(this.me, inp, DT, w, destroyed);
  }
  /** A wish the world did not grant is dropped: no wall to take cover at, too small to rampage. */
  dropWishes() { if (this.wantCover && !this.me.cover) this.wantCover = false; if (this.me.h < CONFIG.rampage.minHeight) this.wantRampage = false; }
  /** I respawned somewhere else: nothing predicted so far applies. */
  respawn(x: number, z: number) { this.me.x = x; this.me.z = z; this.me.cover = null; this.errX = this.errZ = 0; this.pending.length = 0; }
}
