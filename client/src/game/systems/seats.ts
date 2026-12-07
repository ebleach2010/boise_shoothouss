/**
 * Seats, client half (Build 3). Everything here does nothing while CONFIG.features.chassis is off: then the v1 "ENTER
 * TAXI" of Game applies.
 *
 *   riders       every seat of every ground vehicle the server sends with a body is filled from VSnap.se (or VSnap.dr
 *                for seat 0 when se is absent): the rider's character is put in that seat of the drawn model, so a
 *                passenger rides along, leans with a motorcycle and turns with a car. A character whose seat empties
 *                is handed back to Game.
 *   prompt       on foot, the nearest seat I could take, in reach and in front of me (pickInteraction: the server's
 *                reach and line of sight): "[E] DRIVE CAR", "[E] RIDE IN CAR". Shown greyed with the reason when the
 *                server would refuse it for a rule the client knows: too big for the vehicle, a wreck, moving too
 *                fast, no free seat. The use key sends `act seat` with that vehicle and seat; the server decides.
 *   inside       the seat list of my vehicle (panels/seats.tsx) and the seat key (seatNext): `act seat` with the next
 *                free seat, offered only when one is free. The use key while seated sends `act exit`.
 *   refusals     `deny` for seat / enter / exit is shown for VEH_VIEW.denySeconds, in words.
 */
import {
  CONFIG, F, VF, DENY, VEHICLE_KINDS, pickInteraction,
  type GameEvent, type GroundKind, type InteractCandidate, type InteractTarget, type Snapshot, type VSnap,
} from '@dr/shared';
import * as THREE from 'three';
import type { GameCtx, GameSystem, HudSlices, UsePrompt } from '../system';
import { DIMS } from '../../vehicles/dims';
import { seatOccupant, nextFreeSeat } from '../../vehicles/pose';
import { VEH_VIEW, DENY_WORDS, KIND_WORDS } from '../../config/vehicles';
import { keyLabel } from '../../config/controls';

/** The seat prompt on foot: words, and false = greyed (the server would refuse, and this says why). */
export interface SeatPromptHud { text: string; ok: boolean; key: string }
/** My vehicle's seats while I sit in one: a name per seat, who is there ('you' | 'taken' | 'free'), and whether the seat key has somewhere to go. */
export interface SeatListHud { kind: string; names: string[]; who: string[]; key: string; canSwitch: boolean }
declare module '../system' { interface HudSlices { seatPrompt?: SeatPromptHud; seatList?: SeatListHud; seatDeny?: string } }

const on = () => CONFIG.features.chassis;
const groundKind = (v: VSnap): GroundKind | null => { const k = VEHICLE_KINDS[v.k ?? 0]; return v.q && k !== 'heli' ? (k as GroundKind) : null; };
const V = new THREE.Vector3();
const TARGET: InteractTarget = { kind: 'seat', id: -1, sub: 0, x: 0, y: 0, z: 0, dist: 0 };

/** What the prompt is about: a vehicle and seat, its words, and whether the server would take me. */
export interface SeatTarget { vid: number; seat: number; text: string; ok: boolean; x: number; y: number; z: number }

/**
 * The seat the use key would take for a character of height h at (x, z) looking along yaw, among the replicated
 * vehicles (`seatAt` gives the world point of a seat of a vehicle, false when it is not drawn). Free seats of vehicles I
 * could board come first; if there are none in reach, the nearest seat of any vehicle in reach is named with the reason
 * the server would give. Null when no vehicle is in reach.
 */
export function seatTarget(vs: readonly VSnap[], x: number, z: number, h: number, yaw: number, seatAt: (v: VSnap, i: number, out: THREE.Vector3) => boolean,
  pick: (cands: InteractCandidate[]) => InteractTarget | null): SeatTarget | null {
  const free: InteractCandidate[] = [], any: InteractCandidate[] = [];
  for (const v of vs) {
    const kind = groundKind(v); if (!kind) continue;
    const t = CONFIG.vehicles[kind], n = t.seats.length;
    const fast = Math.abs(v.sp) > CONFIG.vehicles.boardMaxSpeed, wreck = (v.f & VF.wreck) !== 0, big = h > t.maxOccupantHeight;
    for (let i = 0; i < n; i++) {
      if (!seatAt(v, i, V)) continue;
      const c: InteractCandidate = { kind: 'seat', id: v.i, sub: i, x: V.x, y: V.y, z: V.z };
      any.push(c); if (!big && !wreck && !fast && seatOccupant(v, i) < 0) free.push(c);
    }
  }
  const words = (v: VSnap, i: number) => { const k = KIND_WORDS[groundKind(v)!]; return i === 0 ? (groundKind(v) === 'moto' ? `RIDE ${k}` : `DRIVE ${k}`) : `GET IN ${k} (${DIMS[groundKind(v)!].seats[i]?.name.toUpperCase() ?? 'SEAT ' + i})`; };
  const f = free.length ? pick(free) : null;
  if (f) { const v = vs.find((q) => q.i === f.id)!; return { vid: f.id, seat: f.sub, text: words(v, f.sub), ok: true, x: f.x, y: f.y, z: f.z }; }
  const a = any.length ? pick(any) : null; if (!a) return null;
  const v = vs.find((q) => q.i === a.id)!, kind = groundKind(v)!, k = KIND_WORDS[kind];
  const why = h > CONFIG.vehicles[kind].maxOccupantHeight ? DENY_WORDS.tooBig : (v.f & VF.wreck) ? `${k} IS WRECKED` : Math.abs(v.sp) > CONFIG.vehicles.boardMaxSpeed ? `${k} IS MOVING` : `${k} IS FULL`;
  return { vid: a.id, seat: -1, text: why, ok: false, x: a.x, y: a.y, z: a.z };
}

export class Seats implements GameSystem {
  readonly id = 'seats';
  private target: SeatTarget | null = null; private at = 0; private yaw = 0;
  private denyText = ''; private denyUntil = 0;
  private filled = new Map<number, number[]>();   // vehicle id -> player id drawn in each seat

  private g: GameCtx | null = null;
  start(g: GameCtx) { this.reset(); this.g = g; }
  dispose() { this.reset(); this.g = null; }
  private reset() { this.target = null; this.denyText = ''; this.denyUntil = 0; this.filled.clear(); }
  input(_g: GameCtx, cmd: { yaw: number }) { this.yaw = cmd.yaw; }

  private me(g: GameCtx) { return g.latest()?.p.find((p) => p.i === g.you); }
  /** The ground vehicle I sit in, or undefined. */
  private mine(g: GameCtx): VSnap | undefined {
    const s = g.latest(), me = this.me(g); if (!s || !me || me.vh < 0) return undefined;
    const v = s.v.find((q) => q.i === me.vh); return v && groundKind(v) ? v : undefined;
  }

  update(g: GameCtx) {
    if (!on()) return;
    const s = g.latest(); if (!s) return;
    // riders: every seat of every drawn ground vehicle
    const present = new Set<number>();
    for (const v of s.v) {
      const kind = groundKind(v); const view = kind ? g.vehicleView(v.i) : null; if (!kind || !view || view.kind !== kind) continue;
      present.add(v.i); const n = DIMS[kind].seats.length; let was = this.filled.get(v.i); if (!was) { was = new Array(n).fill(-1); this.filled.set(v.i, was); }
      for (let i = 0; i < n; i++) {
        const id = seatOccupant(v, i), ch = id >= 0 ? g.character(id) : null, alive = id >= 0 && ((s.p.find((p) => p.i === id)?.f ?? 0) & F.alive) !== 0;
        if (was[i] !== id || !alive) { view.setSeat(i, alive ? ch : null); was[i] = alive ? id : -1; }
        else if (ch) view.setSeat(i, ch); // re-fit (the rider may have grown)
      }
    }
    for (const id of [...this.filled.keys()]) if (!present.has(id)) this.filled.delete(id);
    // the seat key while seated
    const mine = this.mine(g), me = this.me(g);
    if (mine && me && g.pressed('seatNext')) { const k = groundKind(mine)!, nx = nextFreeSeat(mine, DIMS[k].seats.length, me.se ?? 0); if (nx >= 0) g.send({ t: 'act', a: 'seat', v: mine.i, w: nx }); }
    // the prompt on foot, a few times a second (pickInteraction casts a ray per candidate it accepts)
    const now = performance.now(); if (now - this.at < 100) return; this.at = now;
    if (!me || !(me.f & F.alive) || me.vh >= 0 || !g.world) { this.target = null; return; }
    const w = g.world, x = g.me.x, z = g.me.z, h = me.h;
    this.target = seatTarget(s.v, x, z, h, this.yaw, (v, i, out) => {
      const view = g.vehicleView(v.i), a = view?.anchors[`seat_${i}`]; if (!a) return false;
      a.getWorldPosition(out); out.y += 0.3; return true;
    }, (cands) => (pickInteraction(x, 0, z, h, this.yaw, cands, w, g.destroyed, TARGET) ? TARGET : null));
  }
  usePrompt(): UsePrompt | null { const t = this.target; return on() && t ? { text: t.text, x: t.x, y: t.y, z: t.z, ok: t.ok } : null; }
  use(g: GameCtx): boolean {
    if (!on()) return false;
    const mine = this.mine(g); if (mine) { g.send({ t: 'act', a: 'exit' }); return true; }
    const t = this.target; if (!t) return false;
    g.send({ t: 'act', a: 'seat', v: t.vid, w: t.seat }); // a greyed prompt is asked too: the server answers with the reason
    return true;
  }
  event(g: GameCtx, e: GameEvent): boolean | void {
    if (!on() || e.k !== 'deny' || (e.a !== 'seat' && e.a !== 'enter' && e.a !== 'exit')) return;
    const why = DENY[e.r]; this.denyText = e.a === 'exit' ? (why === 'blocked' ? 'NO WAY OUT HERE' : DENY_WORDS[why] ?? 'NO') : DENY_WORDS[why] ?? 'NO';
    this.denyUntil = performance.now() + VEH_VIEW.denySeconds * 1000; void g;
  }
  hud(g: GameCtx, h: HudSlices) {
    if (!on()) { h.seatPrompt = h.seatList = h.seatDeny = undefined; return; }
    const t = this.target; h.seatPrompt = t ? { text: t.text, ok: t.ok, key: keyLabel('use') } : undefined;
    const mine = this.mine(g), me = this.me(g);
    if (mine && me && me.f & F.alive) {
      const kind = groundKind(mine)!, d = DIMS[kind], my = me.se ?? 0;
      const who = d.seats.map((_, i) => (i === my ? 'you' : seatOccupant(mine, i) >= 0 ? 'taken' : 'free'));
      h.seatList = d.seats.length > 1 ? { kind: KIND_WORDS[kind], names: d.seats.map((q) => q.name.toUpperCase()), who, key: keyLabel('seatNext'), canSwitch: nextFreeSeat(mine, d.seats.length, my) >= 0 } : undefined;
    } else h.seatList = undefined;
    h.seatDeny = performance.now() < this.denyUntil ? this.denyText : undefined;
  }
  debug(g: GameCtx, out: Record<string, unknown>) {
    if (!on()) return;
    const t = this.target; if (t) out.seatTarget = `${t.vid}/${t.seat} ${t.ok ? 'ok' : 'no'} ${t.text}`;
    out.seatsDrawn = [...this.filled].map(([v, a]) => `${v}:${a.join(',')}`).join(' ');
    void g;
  }
  /** A tap on a free seat in the seat list (touch, or a click): ask for it. */
  take(seat: number) { const g = this.g, m = g ? this.mine(g) : undefined; if (g && m) g.send({ t: 'act', a: 'seat', v: m.i, w: seat }); }
}
export const seats = new Seats();
