import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, World, type MapData, buildProvingGround, newBody, bodyAxes, solidFor, charMass, newStepOut, actorCyl,
  type HeliState, type HeliInput, type PhysEnv, heliDef, buildHeliDef, makeHeli, stepHeli, packHeli, unpackHeli, turretAim, heliGrounded, heliAtRest, heliSeatPosition,
} from '../src';

/**
 * Unit tests of the shared helicopter (shared/src/physics/heli.ts): the derived description, the resting pose, the
 * contract's invariants and the turret. The flight course (tools/physics/heli-course.ts) is run as assertions by
 * heliCourse.test.ts.
 */
const H = CONFIG.heli, G = CONFIG.physics.gravity, DT = 1 / CONFIG.tickRate;
const proving = new World(buildProvingGround());
const flat = new World({ ...buildProvingGround(), meta: { ...buildProvingGround().meta, radius: 4000 }, buildings: [], roads: [], areas: [], cars: [], trees: [], spawns: [], surf: [] });
const env = (w: World): PhysEnv => ({ world: w, destroyed: new Set(), others: [], actors: [] });
const input = (o: Partial<HeliInput> = {}): HeliInput => ({ collective: 0, pitch: 0, roll: 0, yaw: 0, assist: false, ...o });
const M = new Float64Array(9);
const tilt = (s: HeliState) => { bodyAxes(s, M); return Math.acos(Math.min(1, M[4])); };
function airborne(w: World, y: number): HeliState { const d = heliDef(), s = makeHeli(d, 0, 1e4, 0, 0, env(w)); s.py = y; s.rotor = 1; s.engine = true; s.col = d.hov; return s; }
const run = (s: HeliState, inp: HeliInput, ticks: number, e = env(flat)) => { const d = heliDef(), out = newStepOut(); let crashed = false; for (let i = 0; i < ticks; i++) { stepHeli(s, d, inp, e, out); crashed ||= out.crashed; } return crashed; };

describe('helicopter description', () => {
  it('is derived from CONFIG.heli in the centre-of-mass frame', () => {
    const d = heliDef(), cy = H.half[1] - H.comY;
    expect(d.hov).toBe(1 / H.thrustG); expect(H.hoverCollective).toBe(d.hov);   // the documentary key kept in step
    expect(d.mass).toBe(H.mass); expect(d.cy).toBeCloseTo(cy, 12); expect(d.rotorY).toBeCloseTo(H.rotorY + cy, 12);
    expect(d.hov).toBe(1 / H.thrustG);                                      // the collective that hovers is not a second number to keep in step
    expect(d.skids).toHaveLength(4);
    for (const k of d.skids) { expect(k[1]).toBeCloseTo(-H.comY - H.skid[1], 12); expect(Math.abs(k[0])).toBe(H.skid[0]); expect(Math.abs(k[2])).toBe(H.skid[2]); }
    expect(d.ix).toBeCloseTo((H.mass / 3) * (H.half[1] ** 2 + H.half[2] ** 2), 6);
    expect(heliDef()).toBe(d); expect(buildHeliDef()).not.toBe(d); expect(buildHeliDef()).toEqual(d);
  });
  it('makeHeli stands on its skids on the ground, the pad and a roof, rotor stopped, engine off', () => {
    const d = heliDef(), sag = (H.mass * G) / (4 * H.skidK);
    for (const [x, z, top] of [[0, 250, 0], [160, 110, 0.2], [160, 0, 12]] as [number, number, number][]) {
      const s = makeHeli(d, x, 100, z, 0.4, env(proving));
      expect(s.py + d.skids[0][1]).toBeCloseTo(top - sag, 9); expect([s.rotor, s.col, s.engine]).toEqual([0, 0, false]);
      expect(run(s, input(), 60, env(proving))).toBe(false);                   // and stays there
      expect(Math.abs(s.py + d.skids[0][1] - (top - sag))).toBeLessThan(1e-3); expect(heliGrounded(s, d, env(proving))).toBe(true);
    }
    // under y: the ground below a roof is not found from below it
    expect(makeHeli(d, 160, 5, 0, 0, env(proving)).py).toBeLessThan(2);
  });
  it('seat positions follow the body; the gunner sits right of the pilot', () => {
    const d = heliDef(), s = { ...newBody(5, 20, -3, 0), rotor: 0, col: 0, engine: false } as HeliState, p = { x: 0, y: 0, z: 0 }, g = { x: 0, y: 0, z: 0 };
    heliSeatPosition(s, d, 0, p); heliSeatPosition(s, d, 1, g);
    expect(p.x).toBeCloseTo(5 + H.seats[0][1], 12); expect(p.y).toBeCloseTo(20 + H.seats[0][2] + d.cy, 12); expect(p.z).toBeCloseTo(-3 + H.seats[0][3], 12); expect(g.x).toBeGreaterThan(p.x);
    const t = { ...s, ...newBody(5, 20, -3, Math.PI / 2) }; heliSeatPosition(t, d, 1, g); expect(g.z).toBeCloseTo(-3 - H.seats[1][1], 9);   // facing west: right is north (-z)
  });
});

describe('helicopter invariants (contract)', () => {
  it('is bit-identical for equal inputs, also after packHeli / unpackHeli', () => {
    const go = () => { const s = airborne(flat, 80), a: number[][] = []; for (let k = 0; k < 400; k++) { run(s, input({ collective: (k >> 5) & 1 ? 0.6 : -0.4, pitch: Math.sin(k / 17), roll: Math.cos(k / 23), yaw: 0.3, assist: k > 200 }), 1); const b: number[] = []; packHeli(s, b); a.push(b); } return a; };
    expect(go()).toEqual(go());
    const s = airborne(flat, 80); run(s, input({ pitch: 0.7, roll: -0.3 }), 50); const a: number[] = []; packHeli(s, a);
    const t = airborne(flat, 1); unpackHeli(t, a); run(s, input({ collective: 1 }), 30); run(t, input({ collective: 1 }), 30);
    const x: number[] = [], y: number[] = []; packHeli(s, x); packHeli(t, y); expect(y).toEqual(x);
  });
  it('stays finite for any finite input, however large', () => {
    for (const v of [1e9, -1e9, 1e-300]) {
      const s = airborne(flat, 50); run(s, { collective: v, pitch: v, roll: -v, yaw: v, assist: v > 0 }, 300);
      const a: number[] = []; packHeli(s, a); expect(a.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(s.vx, s.vy, s.vz)).toBeLessThanOrEqual(CONFIG.physics.maxLinVel + 1e-9);
    }
  });
  it('assist on, no input, from any attitude up to 0.5 rad: |v| < 0.5 m/s within 6 s', () => {
    for (const [p, b] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.35, -0.35]]) {
      const s = airborne(flat, 60), qa = { x: Math.sin(p / 2), w: Math.cos(p / 2) }, qb = { z: Math.sin(b / 2), w: Math.cos(b / 2) };
      s.qx = qa.x * qb.w; s.qy = qa.x * qb.z; s.qz = qa.w * qb.z; s.qw = qa.w * qb.w;
      run(s, input({ assist: true }), Math.round(6 / DT)); expect(Math.hypot(s.vx, s.vy, s.vz)).toBeLessThan(0.5); expect(tilt(s)).toBeLessThan(0.02);
    }
  });
  it('hands off at hover collective (assist off, level, out of ground effect): |vy| <= 0.2 m/s', () => {
    const s = airborne(flat, 100); let vy = 0; for (let k = 0; k < 600; k++) { run(s, input(), 1); vy = Math.max(vy, Math.abs(s.vy)); } expect(vy).toBeLessThanOrEqual(0.2);
  });
  it('full collective cannot climb above ceiling[1]; above it the most it gives is less than hover', () => {
    const s = airborne(flat, H.ceiling[1] - 20); let top = 0; for (let k = 0; k < 3000; k++) { run(s, input({ collective: 1 }), 1); top = Math.max(top, s.py); }
    expect(top).toBeLessThanOrEqual(H.ceiling[1]);
    const t = airborne(flat, 1000); run(t, input({ collective: 1 }), 30); expect(t.vy).toBeLessThan(-1);
  });
  it('a rotor at rest gives no lift, a rotor below liftRotor none either, and the cyclic does nothing without lift', () => {
    for (const r of [0, H.liftRotor]) {
      const s = airborne(flat, 200); s.rotor = r; s.engine = false; run(s, input({ collective: 1, pitch: 1, roll: 1, yaw: 1 }), 30);
      const k = H.dragLin[1], h = DT / CONFIG.physics.heliSubsteps; expect(s.vy).toBeCloseTo(-(G / k) * (1 - (1 - k * h) ** (30 * CONFIG.physics.heliSubsteps)), 9);   // gravity and the vertical drag alone, stepped as the integrator steps them
      expect(tilt(s)).toBe(0);
    }
  });
  it('lift goes with the square of the rotor speed above liftRotor', () => {
    // one tick, engine on, collective already at full: the thrust impulse (dv + g dt) at rotor r over that at rotor 1
    const imp = (r: number) => { const s = airborne(flat, 200); s.rotor = r; s.col = 1; run(s, input({ collective: 1 }), 1); return s.vy + G * DT; };
    const spool = DT / H.spoolUp / 2;   // mean rotor gain over the tick's sub-steps, about
    for (const r of [0.9, 0.95]) expect(imp(r) / imp(1)).toBeCloseTo(((r + spool) / 1) ** 2, 2);
  });
  it('on the skids, engine on, collective at zero or down: it does not lift off, assist or not', () => {
    for (const assist of [false, true]) for (const c of [0, -1]) {
      const d = heliDef(), s = makeHeli(d, 160, 5, 110, 0, env(proving)), y = s.py; s.engine = true; expect(run(s, input({ collective: c, assist }), 600, env(proving))).toBe(false);
      expect(Math.abs(s.py - y)).toBeLessThan(1e-3);
    }
  });
});

describe('landing, crashes, sleep', () => {
  it('a touchdown faster than landing.maxVSpeed or more tilted than landing.maxTilt is a crash; a gentle one is not', () => {
    const d = heliDef(), e = env(proving);
    const drop = (v: number, bank: number) => {
      const s = makeHeli(d, 160, 5, 110, 0, e); s.qz = Math.sin(-bank / 2); s.qw = Math.cos(-bank / 2); s.py = 0.2 + 1.2 * Math.cos(bank) + Math.sin(bank) + 0.02; s.vy = -v; s.rotor = 0.5;
      return run(s, input(), 90, e);
    };
    expect(drop(H.landing.maxVSpeed * 0.9, 0)).toBe(false); expect(drop(H.landing.maxVSpeed * 1.15, 0)).toBe(true);
    expect(drop(1, H.landing.maxTilt * 0.8)).toBe(false); expect(drop(1, H.landing.maxTilt * 1.2)).toBe(true);
  });
  it('landed with the engine off it is at rest (heliAtRest), and not while the rotor turns or in the air', () => {
    const d = heliDef(), e = env(proving), s = makeHeli(d, 160, 5, 110, 0, e);
    expect(heliAtRest(s, d, e)).toBe(true); s.rotor = 1; expect(heliAtRest(s, d, e)).toBe(false); s.rotor = 0; s.py += 3; expect(heliAtRest(s, d, e)).toBe(false);
  });
  it('a turning rotor touching a wall is a rotor strike; a stopped one is not', () => {
    const d = heliDef(), e = env(proving);
    const edge = 0.886 * H.rotorR - 0.3;   // the disc is tested as the square of the same area: half side 0.886 rotorR
    const s = airborne(proving, 2.5); s.px = 40; s.pz = -120 + edge; expect(run(s, input(), 1, e)).toBe(true);
    const t = makeHeli(d, 40, 5, -120 + edge, 0, e); expect(run(t, input(), 1, e)).toBe(false);
    const u = airborne(proving, 2.5); u.px = 40; u.pz = -120 + edge + 0.6; expect(run(u, input(), 1, e)).toBe(false);
  });
  it('skids: a sideways slide on the ground stops within the distance skidFriction x g allows; with no skid friction it slides on (review minor)', () => {
    const d = heliDef(), e = env(flat), slide = () => { const s = makeHeli(d, 0, 0, 0, 0, e), out = newStepOut(); s.vx = 3; for (let i = 0; i < 60; i++) stepHeli(s, d, input(), e, out); return s; };
    const s = slide(); expect(Math.abs(s.vx)).toBeLessThan(0.02); expect(s.px).toBeLessThan((3 * 3) / (2 * H.skidFriction * G));   // measured 0.38 m against 0.57 m
    const mu = H.skidFriction; try { (H as { skidFriction: number }).skidFriction = 0; expect(slide().px).toBeGreaterThan(4 * s.px); } finally { (H as { skidFriction: number }).skidFriction = mu; }   // 2.93 m: only the air drag slows it
  });
  it('assist: the collective commands a climb or sink rate: +0.5 climbs at assist.climb / 2, -0.5 sinks at assist.sink / 2 (within 5 %, after 3 s)', () => {
    for (const [c, want] of [[0.5, H.assist.climb / 2], [-0.5, -H.assist.sink / 2]]) { const s = airborne(flat, 100); run(s, input({ collective: c, assist: true }), 90); expect(Math.abs(s.vy - want)).toBeLessThan(0.05 * Math.abs(want)); }
  });
  it('the rotor disc reaching past the world edge is not a strike (an invisible wall); the fuselage is still stopped by it', () => {
    const R = flat.radius, half = 0.886 * H.rotorR, s = airborne(flat, 30); s.pz = R - H.half[2] - 0.3 - (half - H.half[2]) / 2;   // disc 1 m or so past the edge, fuselage inside it
    expect(s.pz + half).toBeGreaterThan(R); const out = newStepOut(), d = heliDef(), e = env(flat);
    for (let i = 0; i < 30; i++) { stepHeli(s, d, input({ collective: d.hov }), e, out); expect(out.crashed).toBe(false); }
    s.vz = 20; let maxZ = 0; for (let i = 0; i < 30; i++) { stepHeli(s, d, input({ collective: d.hov }), e, out); maxZ = Math.max(maxZ, s.pz); expect(out.crashed).toBe(false); }
    expect(maxZ + H.half[2]).toBeLessThan(R + 0.5);
  });
  it('characters: from 39 m up a character is a solid cylinder for the helicopter; smaller ones are not', () => {
    const m = heliDef().mass; expect([0.1524, 2.4, 39, 392].map((h) => solidFor(h, m))).toEqual([false, false, true, true]);
    expect(charMass(39)).toBeGreaterThan(CONFIG.strike.solidMassRatio * m);
    const a = actorCyl(1, 0, 0, 0, 392), e: PhysEnv = { ...env(flat), actors: [a] }, s = airborne(flat, 200); s.pz = a.r + 30; s.vz = -40;
    run(s, input(), 90, e); expect(Math.hypot(s.px, s.pz)).toBeGreaterThan(a.r);
  });
  it('the skid test asks World.groundBelow only where something may be under a skid, and agrees with it everywhere', () => {
    const map = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData, w = new World(map), e = env(w), d = heliDef();
    let n = 0, agree = 0, rnd = 12345; const r = () => ((rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (const b of w.buildings.slice(0, 400)) {
      for (let k = 0; k < 3; k++) {
        const x = b.minX - 4 + r() * (b.maxX - b.minX + 8), z = b.minZ - 4 + r() * (b.maxZ - b.minZ + 8), yaw = r() * 6.28, y = (r() < 0.5 ? b.h : 0) + 1.2 + (r() - 0.5) * 0.4;
        const s = { ...newBody(x, y, z, yaw), rotor: 0, col: 0, engine: false } as HeliState; bodyAxes(s, M);
        let want = false; for (const q of d.skids) { const px = x + M[0] * q[0] + M[3] * q[1] + M[6] * q[2], py = y + M[1] * q[0] + M[4] * q[1] + M[7] * q[2], pz = z + M[2] * q[0] + M[5] * q[1] + M[8] * q[2]; if (w.groundBelow(px, py + H.skidProbe, pz) > py) want = true; }
        n++; if (heliGrounded(s, d, e) === want) agree++;
      }
    }
    expect(agree).toBe(n);
  });
});

describe('gunner turret', () => {
  const d = heliDef(), o = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0 }, T = H.turret;
  const level = { ...newBody(0, 50, 0, 0), rotor: 1, col: 0.5, engine: true } as HeliState;
  it('inside the limits it fires exactly along the look; the muzzle is the turret mount', () => {
    expect(turretAim(level, d, 0.3, -0.2, o)).toBe(true);
    expect(o.dx).toBeCloseTo(-Math.sin(0.3) * Math.cos(-0.2), 12); expect(o.dy).toBeCloseTo(Math.sin(-0.2), 12); expect(o.dz).toBeCloseTo(-Math.cos(0.3) * Math.cos(-0.2), 12);
    expect([o.ox, o.oy, o.oz].map((v) => +v.toFixed(9))).toEqual([T.x, +(50 + T.y + d.cy).toFixed(9), T.z]);
  });
  it('outside: refused, and clamped to the nearest limit in yaw and pitch, relative to the fuselage', () => {
    expect(turretAim(level, d, Math.PI, 0, o)).toBe(false);
    expect(Math.abs(Math.atan2(-o.dx, -o.dz))).toBeCloseTo(T.yawLimit, 9);
    expect(turretAim(level, d, 0, -1.5, o)).toBe(false); expect(Math.asin(o.dy)).toBeCloseTo(T.pitchMin, 9); expect(Math.atan2(-o.dx, -o.dz)).toBeCloseTo(0, 9);
    expect(turretAim(level, d, 0, 1.0, o)).toBe(false); expect(Math.asin(o.dy)).toBeCloseTo(T.pitchMax, 9);
    // nose down 0.5 rad: a look straight ahead and level is 0.5 rad ABOVE the fuselage's forward axis, past pitchMax
    const down = { ...level, qx: Math.sin(-0.25), qw: Math.cos(-0.25) } as HeliState; expect(turretAim(down, d, 0, 0, o)).toBe(0.5 <= T.pitchMax);
    expect(Math.asin(o.dy)).toBeCloseTo(T.pitchMax - 0.5, 9);
  });
  it('depends on the pose and the look only (the pilot\'s inputs reach it only by moving the aircraft)', () => {
    const a = { ...level }, b = { ...level, rotor: 0.2, col: 1, engine: false } as HeliState, oa = { ...o }, ob = { ...o };
    turretAim(a, d, 1.1, -0.4, oa); turretAim(b, d, 1.1, -0.4, ob); expect(ob).toEqual(oa);
  });
});
