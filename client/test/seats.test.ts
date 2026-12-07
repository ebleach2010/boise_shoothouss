/**
 * Build 3, client half: the seats system (who rides in which seat of the drawn model, the seat prompt on foot, the seat
 * list and seat key inside, the server's refusals in words). CONFIG.features.chassis is switched on inside these tests
 * only and put back after each. Sizes: the prompt is checked at h = 0.1524, 2.4, 39 and 392 m.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CONFIG, F, VF, DENY, VEHICLE_KINDS, World, pickInteraction, type InteractTarget, type MapData, type PSnap, type Snapshot, type VSnap, type GroundKind } from '@dr/shared';
import { hudPanels, type GameCtx, type HudSlices } from '../src/game/system';
import { Seats, seatTarget } from '../src/game/systems/seats';
import { DIMS } from '../src/vehicles/dims';
import type { ControlId } from '../src/config/controls';
import '../src/ui/panels/seats';

const SIZES = [0.1524, 2.4, 39, 392];
const w = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const none = new Set<number>();
function open(): [number, number] {
  for (let gx = -400; gx < 400; gx += 9) for (let gz = -400; gz < 400; gz += 9) {
    if (w.buildingAt(gx, gz)) continue;
    if ([0, 1, 2, 3, 4, 5, 6, 7].every((k) => w.raycast(gx, 0.5, gz, Math.cos(k * 0.785), 0, Math.sin(k * 0.785), 40, none).kind === 'none')) return [gx, gz];
  }
  throw new Error('no open spot');
}
const [OX, OZ] = open();

let saved = false;
beforeEach(() => { saved = CONFIG.features.chassis; CONFIG.features.chassis = true; });
afterEach(() => { CONFIG.features.chassis = saved; });

const psnap = (i: number, o: Partial<PSnap> = {}): PSnap => ({ i, x: OX, z: OZ, yw: 0, pt: 0, h: 0.1524, hp: 100, mh: 100, k: 0, lk: 0, d: 0, f: F.alive | F.connected, w: 0, vh: -1, sq: 0, mg: 0, rs: 0, gr: 0, hk: 0, inv: 1, rl: 0, ...o });
/** A level ground vehicle facing -Z (yaw 0) with its centre at (x, z). */
const veh = (i: number, kind: GroundKind, x: number, z: number, o: Partial<VSnap> = {}): VSnap => ({ i, x, z, yw: 0, sp: 0, f: VF.engine, dr: -1, y: 0.5, q: [0, 0, 0, 1], ...(kind === 'taxi' ? {} : { k: VEHICLE_KINDS.indexOf(kind) }), ...o });
/** The world point of a seat of a level vehicle facing -Z, as the drawn model's seat anchor would give it. */
const seatAt = (v: VSnap, i: number, out: THREE.Vector3) => { const k = VEHICLE_KINDS[v.k ?? 0] as GroundKind, s = DIMS[k].seats[i]; if (!s) return false; out.set(v.x + s.x, (v.y ?? 0) + s.y + 0.3, v.z + s.z); return true; };
const T: InteractTarget = { kind: 'seat', id: -1, sub: 0, x: 0, y: 0, z: 0, dist: 0 };
const pick = (h: number, x = OX, z = OZ, yaw = 0) => (c: Parameters<typeof pickInteraction>[5]) => (pickInteraction(x, 0, z, h, yaw, c, w, none, T) ? { ...T } : null);
const target = (vs: VSnap[], h: number, yaw = 0) => seatTarget(vs, OX, OZ, h, yaw, seatAt, pick(h, OX, OZ, yaw));
/** A car parked so that its driver seat is 1.2 m to my right (+X), and me looking at it: yaw -PI/2 looks along +X. */
const RIGHT = -Math.PI / 2;
const besideDriver = (i: number, kind: GroundKind, o: Partial<VSnap> = {}) => { const s0 = DIMS[kind].seats[0]; return veh(i, kind, OX + 1.2 - s0.x, OZ - s0.z, o); };

describe('seatTarget: the prompt on foot', () => {
  for (const h of SIZES) it(`a car right in front: "DRIVE CAR" for a small player, greyed "YOU ARE TOO BIG" above maxOccupantHeight (h = ${h} m)`, () => {
    const t = target([besideDriver(1, 'car')], h, RIGHT)!;
    expect(t).not.toBeNull(); expect(t.vid).toBe(1);
    if (h <= CONFIG.vehicles.car.maxOccupantHeight) { expect(t.ok).toBe(true); expect(t.text).toBe('DRIVE CAR'); expect(t.seat).toBe(0); }
    else { expect(t.ok).toBe(false); expect(t.text).toBe('YOU ARE TOO BIG'); expect(t.seat).toBe(-1); }
  });
  for (const h of SIZES) it(`nothing in reach (reach.seat x max(1, sizeScale)) and nothing behind me is offered (h = ${h} m)`, () => {
    const behind = target([veh(1, 'car', OX, OZ + 2.2)], h);
    expect(behind === null || behind.vid !== 1 || h > 2.4).toBe(true); // a giant stands over the car: it is under its own feet
    if (h <= 2.4) { expect(behind).toBeNull(); expect(target([veh(1, 'car', OX, OZ - 30)], h)).toBeNull(); }
  });
  it('the driver seat taken: the nearest free seat in reach with its name; every seat taken: greyed "CAR IS FULL"', () => {
    const t = target([veh(1, 'car', OX, OZ - 2.2, { dr: 7, se: [7, -1, -1, -1] })], 0.1524)!;
    expect(t.ok).toBe(true); expect(t.seat).toBeGreaterThan(0); expect(t.text).toBe(`GET IN CAR (${DIMS.car.seats[t.seat].name.toUpperCase()})`);
    const f = target([veh(1, 'car', OX, OZ - 2.2, { dr: 7, se: [7, 8, 9, 10] })], 0.1524)!;
    expect(f.ok).toBe(false); expect(f.text).toBe('CAR IS FULL');
  });
  it('moving faster than boardMaxSpeed: greyed "CAR IS MOVING"; a wreck: greyed "CAR IS WRECKED"; a motorcycle is ridden; a helicopter is not this prompt', () => {
    expect(target([veh(1, 'car', OX, OZ - 2.2, { sp: CONFIG.vehicles.boardMaxSpeed + 1 })], 0.1524)).toMatchObject({ ok: false, text: 'CAR IS MOVING' });
    expect(target([veh(1, 'car', OX, OZ - 2.2, { sp: CONFIG.vehicles.boardMaxSpeed - 1 })], 0.1524)).toMatchObject({ ok: true });
    expect(target([veh(1, 'car', OX, OZ - 2.2, { f: VF.wreck })], 0.1524)).toMatchObject({ ok: false, text: 'CAR IS WRECKED' });
    expect(target([veh(2, 'moto', OX, OZ - 1.6)], 0.1524)).toMatchObject({ ok: true, text: 'RIDE MOTORCYCLE' });
    expect(target([{ ...veh(3, 'car', OX, OZ - 2.2), k: VEHICLE_KINDS.indexOf('heli') }], 0.1524)).toBeNull();
  });
  it('a free seat of another vehicle in reach wins over a full one', () => {
    const full = besideDriver(1, 'car', { dr: 7, se: [7, 8, 9, 10] }); // its seats are nearer than the taxi's
    const t = target([full, veh(2, 'taxi', OX + 1.5 - DIMS.taxi.seats[0].x, OZ - 1.5 - DIMS.taxi.seats[0].z)], 0.1524, RIGHT)!;
    expect(t.vid).toBe(2); expect(t.ok).toBe(true);
  });
});

/** A drawn vehicle as far as Seats uses it: anchors and setSeat. */
function fakeView(kind: GroundKind, v: VSnap) {
  const anchors: Record<string, THREE.Object3D> = {}; const P = new THREE.Vector3();
  DIMS[kind].seats.forEach((_, i) => { const o = new THREE.Object3D(); seatAt(v, i, P); o.position.set(P.x, P.y - 0.3, P.z); anchors[`seat_${i}`] = o; });
  const seated: (unknown | null)[] = DIMS[kind].seats.map(() => null);
  return { kind, anchors, seated, setSeat: (i: number, c: unknown) => { seated[i] = c; } };
}
function ctx(you = 0) {
  const down = new Set<ControlId>(), sent: Record<string, unknown>[] = [], views = new Map<number, ReturnType<typeof fakeView>>(), chars = new Map<number, { id: number }>();
  const st = { latest: null as Snapshot | null }; const me = { x: OX, z: OZ };
  const g = {
    you, me, world: w, destroyed: none, latest: () => st.latest, vehicleView: (id: number) => views.get(id) ?? null,
    character: (id: number) => { let c = chars.get(id); if (!c) { c = { id }; chars.set(id, c); } return c; },
    send: (m: Record<string, unknown>) => sent.push(m), pressed: (a: ControlId) => down.has(a), held: () => false,
  } as unknown as GameCtx;
  return { g, down, sent, views, st, me };
}
const snap = (p: PSnap[], v: VSnap[]): Snapshot => ({ t: 'snap', time: 0, p, v, pr: [], tk: 1 });
const tick = (s: Seats, g: GameCtx) => { (s as unknown as { at: number }).at = 0; s.update(g); };

describe('Seats system', () => {
  it('riders: each seat of the drawn model holds the character the server puts there, a dead or departed rider is taken out', () => {
    const c = ctx(); const s = new Seats(); s.start(c.g);
    const v = veh(1, 'car', OX, OZ - 2.2, { dr: 4, se: [4, -1, 5, -1] }); c.views.set(1, fakeView('car', v));
    c.st.latest = snap([psnap(0), psnap(4, { vh: 1 }), psnap(5, { vh: 1, se: 2 })], [v]); tick(s, c.g);
    const seated = c.views.get(1)!.seated as ({ id: number } | null)[];
    expect(seated.map((x) => x?.id ?? -1)).toEqual([4, -1, 5, -1]);
    c.st.latest = snap([psnap(0), psnap(4, { vh: 1 }), psnap(5, { vh: 1, se: 2, f: F.connected })], [v]); tick(s, c.g);
    expect(seated.map((x) => x?.id ?? -1)).toEqual([4, -1, -1, -1]);
    c.st.latest = snap([psnap(0), psnap(4, { vh: 1 })], [{ ...v, se: [-1, -1, -1, -1], dr: -1 }]); tick(s, c.g);
    expect(seated.every((x) => x === null)).toBe(true);
  });
  it('on foot the use key asks for the seat in the prompt (greyed ones too: the server answers with the reason); inside it asks to get out', () => {
    const c = ctx(); const s = new Seats(); s.start(c.g);
    const v = besideDriver(1, 'car'); c.views.set(1, fakeView('car', v)); s.input(c.g, { yaw: RIGHT });
    c.st.latest = snap([psnap(0)], [v]); tick(s, c.g);
    expect(s.usePrompt()).toMatchObject({ text: 'DRIVE CAR', ok: true });
    expect(s.use(c.g)).toBe(true); expect(c.sent.pop()).toEqual({ t: 'act', a: 'seat', v: 1, w: 0 });
    c.st.latest = snap([psnap(0, { h: 2.4 })], [v]); tick(s, c.g);
    expect(s.usePrompt()).toMatchObject({ text: 'YOU ARE TOO BIG', ok: false }); s.use(c.g); expect(c.sent.pop()).toEqual({ t: 'act', a: 'seat', v: 1, w: -1 });
    c.st.latest = snap([psnap(0, { vh: 1 })], [{ ...v, dr: 0 }]); tick(s, c.g);
    expect(s.usePrompt()).toBeNull(); expect(s.use(c.g)).toBe(true); expect(c.sent.pop()).toEqual({ t: 'act', a: 'exit' });
  });
  it('inside: the seat list shows mine, taken and free seats; the seat key asks for the next free seat, and is not offered when none is free', () => {
    const c = ctx(); const s = new Seats(); s.start(c.g);
    const v = veh(1, 'car', OX, OZ - 2.2, { dr: 4, se: [4, 0, -1, 6] }); c.views.set(1, fakeView('car', v));
    c.st.latest = snap([psnap(0, { vh: 1, se: 1 }), psnap(4, { vh: 1 }), psnap(6, { vh: 1, se: 3 })], [v]);
    const h: HudSlices = {}; s.hud(c.g, h);
    expect(h.seatList).toMatchObject({ kind: 'CAR', who: ['taken', 'you', 'free', 'taken'], canSwitch: true });
    c.down.add('seatNext'); tick(s, c.g); expect(c.sent.pop()).toEqual({ t: 'act', a: 'seat', v: 1, w: 2 });
    const full = { ...v, se: [4, 0, 5, 6] }; c.st.latest = snap([psnap(0, { vh: 1, se: 1 })], [full]); tick(s, c.g); expect(c.sent.length).toBe(0);
    const h2: HudSlices = {}; s.hud(c.g, h2); expect(h2.seatList?.canSwitch).toBe(false);
    const markup = renderToStaticMarkup(createElement(hudPanels('center').find((p) => p.id === 'seats')!.view, { hud: h }));
    expect(markup).toContain('seat-list'); expect(markup).toContain('SWITCH SEAT');
    // a one-seat motorcycle has no list
    const m = veh(2, 'moto', OX, OZ - 1.6, { dr: 0 }); c.st.latest = snap([psnap(0, { vh: 2 })], [m]); const h3: HudSlices = {}; s.hud(c.g, h3); expect(h3.seatList).toBeUndefined();
  });
  it('a refusal for seat / enter / exit is shown in words for a while; other refusals are not mine', () => {
    const c = ctx(); const s = new Seats(); s.start(c.g); c.st.latest = snap([psnap(0)], []);
    s.event(c.g, { k: 'deny', a: 'seat', r: DENY.indexOf('tooBig') }); const h: HudSlices = {}; s.hud(c.g, h); expect(h.seatDeny).toBe('YOU ARE TOO BIG');
    s.event(c.g, { k: 'deny', a: 'exit', r: DENY.indexOf('blocked') }); s.hud(c.g, h); expect(h.seatDeny).toBe('NO WAY OUT HERE');
    const c2 = ctx(); const s2 = new Seats(); s2.start(c2.g); c2.st.latest = snap([psnap(0)], []);
    s2.event(c2.g, { k: 'deny', a: 'buy', r: DENY.indexOf('broke') }); const h2: HudSlices = {}; s2.hud(c2.g, h2); expect(h2.seatDeny).toBeUndefined();
    expect(renderToStaticMarkup(createElement(hudPanels('center').find((p) => p.id === 'seats')!.view, { hud: h }))).toContain('NO WAY OUT HERE');
  });
  it('switch off: no prompt, no list, no use, nothing drawn in seats', () => {
    CONFIG.features.chassis = false;
    const c = ctx(); const s = new Seats(); s.start(c.g); const v = veh(1, 'car', OX, OZ - 2.2, { dr: 4 }); c.views.set(1, fakeView('car', v));
    c.st.latest = snap([psnap(0), psnap(4, { vh: 1 })], [v]); tick(s, c.g);
    expect(s.usePrompt()).toBeNull(); expect(s.use(c.g)).toBe(false); expect(c.views.get(1)!.seated.every((x) => x === null)).toBe(true);
    const h: HudSlices = { seatDeny: 'x' }; s.hud(c.g, h); expect(h.seatPrompt ?? h.seatList ?? h.seatDeny).toBeUndefined();
  });
});
