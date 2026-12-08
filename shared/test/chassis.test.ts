import { describe, it, expect } from 'vitest';
import {
  World, CONFIG, buildProvingGround, type ChassisState, type DriveInput, type PhysEnv, type GroundKind, chassisDef, buildChassisDef, makeChassis, stepChassis,
  wheelTelemetry, seatPosition, packChassis, unpackChassis, chassisAsleep, chassisBox, newStepOut, WHEEL_STRIDE, CHASSIS_N, kineticEnergy, bodyAxes,
  newBody, boxInertia, integrateBody, integrateBodyF, BODY_F, mulberry32, type ChassisTuning, type ObstacleBox, motoThrownByHit, resolveBodyPair,
} from '@dr/shared';

/**
 * The chassis rules of shared/src/physics/chassis.ts that are not a driving manoeuvre (those are the course,
 * course.test.ts): the constant description, the state, purity and repeatability, the telemetry read-out sharing the
 * wheel code, seats, the motorcycle's thrown flag and the self-right timer.
 */
const w = new World(buildProvingGround());
const env: PhysEnv = { world: w, destroyed: new Set(), others: [], actors: [] };
const KINDS: GroundKind[] = ['taxi', 'car', 'moto'];
const bits = (s: ChassisState) => { const a: number[] = []; packChassis(s, a); return a; };
const input = (throttle = 0, steer = 0, hand = false): DriveInput => ({ throttle, steer, hand });
const settled = (kind: GroundKind, x = -4, z = 300, yaw = 0) => { const d = chassisDef(kind), s = makeChassis(d, x, z, yaw, env); for (let i = 0; i < 90; i++) stepChassis(s, d, input(), env); return { d, s }; };

describe('chassisDef and makeChassis', () => {
  it('wheels at +-track / 2 and -+wheelBase / 2 (front is -z), front steers, rear takes the handbrake, drive by kind', () => {
    for (const kind of KINDS) {
      const d = chassisDef(kind), t = CONFIG.vehicles[kind];
      expect(d).toBe(chassisDef(kind)); expect(d.mass).toBe(t.mass); expect(d.cy).toBe(t.half[1] - t.ride.comY); expect(d.wheels.length).toBe(t.wheels);
      for (const wh of d.wheels) { expect(Math.abs(wh.z)).toBe(t.wheelBase / 2); expect(wh.steer).toBe(wh.z < 0); expect(wh.hand).toBe(wh.z > 0); expect(wh.drive).toBe(t.drive === 'all' || (t.drive === 'front') === wh.z < 0); }
      if (t.wheels === 4) expect(d.wheels.map((wh) => wh.x)).toEqual([-t.track / 2, t.track / 2, -t.track / 2, t.track / 2]);
    }
    expect(chassisDef('taxi').nDrive).toBe(2); expect(chassisDef('car').wheels[0].drive).toBe(true); expect(chassisDef('taxi').wheels[0].drive).toBe(false);
  });
  it('buildChassisDef is not cached: other numbers give another vehicle', () => {
    const t = { ...CONFIG.vehicles.taxi, mass: 3000 }, d = buildChassisDef('taxi', t); expect(d.mass).toBe(3000); expect(chassisDef('taxi').mass).toBe(1500);
  });
  it('makeChassis: at rest on its wheels at the static ride height, engine off; it does not move when stepped', () => {
    for (const kind of KINDS) {
      const d = chassisDef(kind), s = makeChassis(d, 10, 250, 0.7, env), y0 = s.py;
      expect(s.py).toBe(d.ride); expect(s.engine).toBe(false); expect([s.vx, s.vy, s.vz, s.wx, s.wy, s.wz, s.steer, s.still, s.flip]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
      for (let i = 0; i < 60; i++) stepChassis(s, d, input(), env);
      expect(Math.abs(s.py - y0)).toBeLessThan(0.002); expect(Math.hypot(s.px - 10, s.pz - 250)).toBeLessThan(0.002);
    }
  });
});

describe('stepChassis: purity, repeatability and limits', () => {
  it('10 000 random ticks per kind on the proving ground, inputs anywhere in -1.5..1.5: the state stays finite', () => {
    for (const kind of KINDS) {
      const rnd = mulberry32(KINDS.indexOf(kind) + 1), d = chassisDef(kind), s = makeChassis(d, 0, 200, 0, env); s.engine = true; const inp = input(), out = newStepOut();
      for (let k = 0; k < 10000; k++) {
        if (k % 20 === 0) { inp.throttle = (rnd() - 0.5) * 3; inp.steer = (rnd() - 0.5) * 3; inp.hand = rnd() < 0.15; }
        stepChassis(s, d, inp, env, out);
        if (!bits(s).every(Number.isFinite)) throw new Error(`${kind}: not finite at tick ${k}`);
      }
    }
  });
  it('equal inputs give bit-identical states; unpackChassis(packChassis) then a step equals stepping the original', () => {
    for (const kind of KINDS) {
      const run = () => { const d = chassisDef(kind), s = makeChassis(d, 4, 130, 0, env), inp = input(0.8, 0.3); s.engine = true; const log: number[][] = []; for (let k = 0; k < 400; k++) { inp.steer = (k >> 5) & 1 ? 0.6 : -0.6; stepChassis(s, d, inp, env); log.push(bits(s)); } return log; };
      const a = run(), b = run(); expect(b).toEqual(a);
      const d = chassisDef(kind), s = makeChassis(d, 4, 130, 0, env), copy = makeChassis(d, 0, 0, 0, env), inp = input(1, 0.4); s.engine = true;
      for (let k = 0; k < 200; k++) {
        const p: number[] = []; expect(packChassis(s, p)).toBe(CHASSIS_N); unpackChassis(copy, p);
        stepChassis(s, d, inp, env); stepChassis(copy, d, inp, env); expect(bits(copy)).toEqual(bits(s));
      }
    }
  });
  it('reads only its arguments: the input and the environment are not written', () => {
    const { d, s } = settled('taxi'); s.engine = true; const inp = input(1, 0.5, true), e = { ...env, others: [], actors: [] };
    const before = JSON.stringify({ inp, others: e.others, actors: e.actors, dead: [...e.destroyed] });
    for (let k = 0; k < 60; k++) stepChassis(s, d, inp, e);
    expect(JSON.stringify({ inp, others: e.others, actors: e.actors, dead: [...e.destroyed] })).toBe(before);
  });
  it('throttle 0 on flat ground never raises the kinetic energy (coasting straight and turning)', () => {
    for (const kind of KINDS) for (const steer of [0, 0.3, -1]) {
      const { d, s } = settled(kind, -4, 340); s.engine = true; const inp = input(1);
      for (let k = 0; k < 120; k++) stepChassis(s, d, inp, env);   // about 20 m/s, settled into the run
      inp.throttle = 0; inp.steer = steer; let e = kineticEnergy(s, d), worst = -Infinity;
      for (let k = 0; k < 150; k++) { stepChassis(s, d, inp, env); const e1 = kineticEnergy(s, d); worst = Math.max(worst, e1 - e); e = e1; }
      expect(worst, `${kind} steer ${steer}`).toBeLessThanOrEqual(0);
    }
  });
  it('`still` counts ticks below the sleep speed with no throttle and the vehicle falls asleep; throttle wakes it', () => {
    const { d, s } = settled('car'); for (let k = 0; k < CONFIG.physics.sleepTicks; k++) stepChassis(s, d, input(), env);
    expect(chassisAsleep(s)).toBe(true); s.engine = true; stepChassis(s, d, input(0.5), env); expect(s.still).toBe(0);
  });
});

describe('wheelTelemetry', () => {
  const tel = new Float32Array(4 * WHEEL_STRIDE);
  it('at rest: every wheel on the ground, loads add up to the weight, compression between unloaded and the bump stop; nothing written to the state', () => {
    for (const kind of KINDS) {
      const { d, s } = settled(kind), before = bits(s), n = wheelTelemetry(s, d, input(), env, tel), S = d.t.ride;
      expect(n).toBe(d.wheels.length); expect(bits(s)).toEqual(before);
      let sum = 0; for (let i = 0; i < n; i++) { const o = i * WHEEL_STRIDE; expect(tel[o + 7]).toBe(1); sum += tel[o + 11]; expect(tel[o + 6]).toBeGreaterThan(S.droop / (S.bump + S.droop)); expect(tel[o + 6]).toBeLessThanOrEqual(1); expect(Math.abs(tel[o + 4] - 0)).toBeLessThan(0.01); }
      expect(sum / (d.mass * CONFIG.physics.gravity)).toBeCloseTo(1, 2);
    }
  });
  it('lifted 1 m: every wheel hangs at full droop under its hardpoint, no load, no slip', () => {
    const { d, s } = settled('taxi'); s.py += 1; wheelTelemetry(s, d, input(1), env, tel);
    for (let i = 0; i < 4; i++) { const o = i * WHEEL_STRIDE; expect([tel[o + 6], tel[o + 7], tel[o + 8], tel[o + 9], tel[o + 10], tel[o + 11]]).toEqual([0, 0, 0, 0, 0, 0]); expect(tel[o + 1] - tel[o + 4]).toBeCloseTo(d.t.ride.rest + d.t.wheelR + d.t.ride.droop, 5); }
  });
  it('the same wheel code as stepChassis: hard braking loads the front and compresses it more than the rear; full lock slides the front tyres', () => {
    const { d, s } = settled('taxi', -4, 340); s.engine = true; for (let k = 0; k < 120; k++) stepChassis(s, d, input(1), env);
    for (let k = 0; k < 20; k++) stepChassis(s, d, input(-1), env);
    wheelTelemetry(s, d, input(-1), env, tel); const L = (i: number) => tel[i * WHEEL_STRIDE + 11], C = (i: number) => tel[i * WHEEL_STRIDE + 6];
    expect(L(0) + L(1)).toBeGreaterThan(1.3 * (L(2) + L(3))); expect(C(0) + C(1)).toBeGreaterThan(C(2) + C(3));
    for (let k = 0; k < 10; k++) stepChassis(s, d, input(0.6, 1), env);
    wheelTelemetry(s, d, input(0.6, 1), env, tel); expect(Math.hypot(tel[8], tel[9], tel[10])).toBeGreaterThan(0.05);
  });
});

describe('seatPosition and chassisBox', () => {
  it('seat offsets are in the box-centre frame, raised by seatLift, and turn with the body', () => {
    const d = chassisDef('car'), o = { x: 0, y: 0, z: 0 };
    for (const yaw of [0, Math.PI / 2, 2]) {
      const s = newBody(10, 1, 20, yaw), M = bodyAxes(s, new Float64Array(9));
      d.t.seats.forEach((q, i) => {
        seatPosition(s, d, i, o); const x = q[1], y = q[2] + d.seatLift + d.cy, z = q[3];
        expect(o.x).toBeCloseTo(10 + M[0] * x + M[3] * y + M[6] * z, 12); expect(o.y).toBeCloseTo(1 + y, 12); expect(o.z).toBeCloseTo(20 + M[2] * x + M[5] * y + M[8] * z, 12);
        expect(Math.abs(x)).toBeLessThan(d.hx); expect(Math.abs(q[2] + d.seatLift)).toBeLessThan(d.hy); expect(Math.abs(z)).toBeLessThan(d.hz);   // inside the body box
      });
    }
    const s = newBody(0, 1, 0, 0); seatPosition(s, d, 0, o); expect(o.x).toBeLessThan(0); seatPosition(s, d, 1, o); expect(o.x).toBeGreaterThan(0);   // seat 0 (the driver) on the left
  });
  it('chassisBox is the box centre, cy above the centre of mass along the body up axis', () => {
    const d = chassisDef('taxi'), s = newBody(1, 2, 3, 0.4); s.qx = 0.1; const k = 1 / Math.hypot(s.qx, s.qy, s.qz, s.qw); s.qx *= k; s.qy *= k; s.qw *= k;
    const b = chassisBox(9, s, d), M = bodyAxes(s, new Float64Array(9));
    expect([b.id, b.hx, b.hy, b.hz]).toEqual([9, d.hx, d.hy, d.hz]); expect(b.x).toBeCloseTo(1 + M[3] * d.cy, 12); expect(b.y).toBeCloseTo(2 + M[4] * d.cy, 12); expect(b.z).toBeCloseTo(3 + M[5] * d.cy, 12);
  });
});

describe('motorcycle and self-righting', () => {
  it('a motorcycle laid past lean.fall sets StepOut.thrown every tick until the timer puts it back on its wheels (StepOut.flipped)', () => {
    const d = chassisDef('moto'), s = makeChassis(d, -4, 300, 0, env), out = newStepOut(); const a = 0.75;   // 86 degrees about the long axis
    s.qz = Math.sin(a); s.qw = Math.cos(a); s.py = 0.6; let thrownTicks = 0, at = -1;
    for (let k = 0; k < 120 && at < 0; k++) { stepChassis(s, d, input(), env, out); if (out.thrown) thrownTicks++; if (out.flipped) at = k + 1; }
    expect(at).toBeGreaterThan(0); expect(at).toBeLessThanOrEqual(Math.round(d.t.upright.selfRightSeconds * 30) + 30); expect(thrownTicks).toBeGreaterThanOrEqual(at - 1);
    const M = bodyAxes(s, new Float64Array(9)); expect(M[4]).toBeCloseTo(1, 9); expect([s.vx, s.vy, s.vz]).toEqual([0, 0, 0]);
  });
  it('a taxi on its roof is put back on its wheels after selfRightSeconds, keeping its heading', () => {
    const d = chassisDef('taxi'), s = makeChassis(d, -4, 300, 0.5, env), out = newStepOut(); const yaw = 0.5;
    s.qx = Math.sin(yaw / 2); s.qy = 0; s.qz = Math.cos(yaw / 2); s.qw = 0; s.py = 1;   // the yaw, then half a turn about the long axis: up is -y
    let flipped = -1; for (let k = 0; k < 150 && flipped < 0; k++) { stepChassis(s, d, input(), env, out); if (out.flipped) flipped = k + 1; }
    expect(flipped).toBe(Math.round(d.t.upright.selfRightSeconds * 30)); const M = bodyAxes(s, new Float64Array(9));
    expect(M[4]).toBeCloseTo(1, 9); expect(Math.atan2(M[6], M[8])).toBeCloseTo(yaw, 3); expect(s.py).toBeCloseTo(d.ride, 9);
  });
  it('beached: balanced on its belly across a narrow 1.2 m ledge, wheels in the air, it is set down on level ground clear of it after selfRightSeconds', () => {
    const ledge = new World({ ...buildProvingGround(), buildings: [], cars: [], trees: [], surf: [[0, 0, 0, Math.PI / 2, 0.3, 3, 1.2]] });   // 0.6 m deep, 6 m wide pad across the car
    const e: PhysEnv = { world: ledge, destroyed: new Set(), others: [], actors: [] }, tel = new Float32Array(4 * WHEEL_STRIDE);
    const d = chassisDef('taxi'), s = makeChassis(d, 0, 0, 0, e), out = newStepOut(); s.py = 1.2 + d.hy - d.cy + 0.05; s.engine = true;
    let at = -1; for (let k = 0; k < 150 && at < 0; k++) { stepChassis(s, d, input(k > 45 ? 1 : 0), e, out); if (out.flipped) at = k + 1; }   // full throttle does nothing up there
    expect(at).toBeGreaterThan(Math.round(d.t.upright.selfRightSeconds * 30)); expect(at).toBeLessThan(Math.round(d.t.upright.selfRightSeconds * 30) + 30);
    expect(Math.abs(s.pz)).toBeGreaterThan(d.hz + 0.3); expect(s.py).toBeCloseTo(d.ride, 9);   // off the ledge: ahead of it, on the road
    for (let k = 0; k < 30; k++) stepChassis(s, d, input(), e, out);
    wheelTelemetry(s, d, input(), e, tel); for (let i = 0; i < 4; i++) expect(tel[i * WHEEL_STRIDE + 7]).toBe(1); expect(s.flip).toBe(0);
  });
  it('parked on a slope it holds: the proving-ground 8.3 % ramp (no handbrake) and a 20 % ramp (handbrake) move it under 10 cm in 20 s and it ends at rest', () => {
    // review major 10: each wheel's resisting force only cancelled its own rolling speed, so the weight's pull along the
    // slope won a little every sub-step and a parked car crept 0.4 m (8.3 %) to 1 m (20 %) in 20 s at about 2 cm/s
    const steep = new World({ ...buildProvingGround(), surf: [[2, 4, -40, -Math.PI / 2, 10, 2.5, 4]] });   // rises 4 m over 20 m: 20 %
    for (const [world, hand] of [[w, false], [steep, true]] as const) for (const kind of ['taxi', 'moto'] as const) {
      const e: PhysEnv = { world, destroyed: new Set(), others: [], actors: [] }, d = chassisDef(kind), s = makeChassis(d, 4, -40, 0, e); s.engine = true;
      expect(world.surfaceHeight(4, -40)).toBeGreaterThan(0.3);   // on the slope, not beside it
      const z0 = s.pz; for (let k = 0; k < 600; k++) stepChassis(s, d, input(0, 0, hand), e);
      expect(Math.abs(s.pz - z0)).toBeLessThan(0.1); expect(Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz)).toBeLessThan(0.002);
    }
  });
});

describe('integrateBodyF (body.ts)', () => {
  it('is bit-identical to integrateBody', () => {
    const d = boxInertia(1500, 0.95, 0.55, 2.3, { mass: 0, ix: 0, iy: 0, iz: 0 }), rnd = mulberry32(3);
    for (let i = 0; i < 500; i++) {
      const a = newBody(rnd(), rnd(), rnd(), rnd() * 6); a.vx = rnd() * 30; a.wy = rnd() * 3; a.wx = rnd(); const b = { ...a };
      const f = [rnd() * 1e4, rnd() * 1e4, rnd() * 1e4, rnd() * 1e3, rnd() * 1e3, rnd() * 1e3, 1 / 120];
      integrateBody(a, d, f[0], f[1], f[2], f[3], f[4], f[5], f[6]); for (let k = 0; k < 7; k++) BODY_F[k] = f[k]; integrateBodyF(b, d);
      expect(b).toEqual(a);
    }
  });
});

describe('each tuning number does its job (review major 2: mutation survivors)', () => {
  // the same manoeuvre with the configured number and with another one; a step that ignored the number gives both the same
  const flat = new World({ ...buildProvingGround(), meta: { ...buildProvingGround().meta, radius: 4000 }, buildings: [], roads: [], areas: [], cars: [], trees: [], spawns: [], surf: [] });
  const A = new Float64Array(9), G = CONFIG.physics.gravity;
  const fwdOf = (s: ChassisState) => { bodyAxes(s, A); return -(s.vx * A[6] + s.vy * A[7] + s.vz * A[8]); };
  const sideOf = (s: ChassisState) => { bodyAxes(s, A); return s.vx * A[0] + s.vy * A[1] + s.vz * A[2]; };
  const rollOf = (s: ChassisState) => { bodyAxes(s, A); return Math.atan2(A[1], A[4]); };
  function drive(edit: (t: ChassisTuning) => void, v0: number, ticks: number, inp: (s: ChassisState) => DriveInput, engine = true, others: ObstacleBox[] = []) {
    const t = structuredClone(CONFIG.vehicles.taxi) as ChassisTuning; edit(t);
    const d = buildChassisDef('taxi', t), e: PhysEnv = { world: flat, destroyed: new Set(), others, actors: [] }, s = makeChassis(d, 0, 0, 0, e);
    s.engine = engine; s.vz = -v0; const vf: number[] = [], roll: number[] = [], still: number[] = [];
    for (let k = 0; k < ticks; k++) { stepChassis(s, d, inp(s), e); vf.push(fwdOf(s)); roll.push(rollOf(s)); still.push(s.still); }
    return { s, d, t, vf, roll, still };
  }
  const mean = (a: number[], from: number) => a.slice(from).reduce((x, y) => x + y, 0) / (a.length - from);
  it('susp.antiRoll: a steady 15 m/s turn rolls the body a third less than with no anti-roll bar', () => {
    const turn = (ar: number) => { const r = drive((t) => { t.susp.antiRoll = ar; }, 15, 120, (s) => input(Math.max(0, Math.min(1, 0.4 + 0.5 * (15 - fwdOf(s)))), 0.25)); return Math.abs(mean(r.roll, 90)); };
    const withBar = turn(CONFIG.vehicles.taxi.susp.antiRoll), without = turn(0);
    expect(withBar).toBeGreaterThan(0.01); expect(withBar).toBeLessThan(without * 0.8);   // measured 2.08 deg against 3.09
  });
  it('tyre.rearGrip: full lock at 25 m/s, the front lets go first (sideslip under 3 deg); with the grips swapped (rearGrip 1 / 1.08) the tail does (over 10 deg)', () => {
    const slip = (rg: number) => { const r = drive((t) => { t.tyre.rearGrip = rg; }, 25, 60, () => input(0, 1)); return Math.abs(Math.atan2(sideOf(r.s), fwdOf(r.s))); };
    const rg = CONFIG.vehicles.taxi.tyre.rearGrip; expect(rg).toBeGreaterThan(1);
    expect(slip(rg)).toBeLessThan(3 / 57.3); expect(slip(1 / rg)).toBeGreaterThan(10 / 57.3);   // measured 0.75 deg against 17 deg
  });
  it('engine.powerKw: above the crossover speed (force = power / v) full throttle accelerates at power / (v m), less drag and rolling resistance', () => {
    const t = CONFIG.vehicles.taxi, E = t.engine; expect((E.powerKw * 1000) / E.force).toBeLessThan(20);   // 25 m/s is above the crossover
    const r = drive(() => {}, 25, 15, () => input(1)), v = (r.vf[14] + r.vf[4]) / 2, a = (r.vf[14] - r.vf[4]) * 3;
    const want = (E.powerKw * 1000) / v / t.mass - (0.6 * t.cdA * v * v) / t.mass - t.tyre.rollRes * G;
    expect(Math.abs(a - want)).toBeLessThan(0.05 * want);   // measured 2.490 m/s^2 against 2.495; the force cap alone would give about 4.2
  });
  it('engine.reverseSpeed: full reverse from rest settles at -reverseSpeed', () => {
    for (const rv of [CONFIG.vehicles.taxi.engine.reverseSpeed, 5]) { const r = drive((t) => { t.engine.reverseSpeed = rv; }, 0, 450, () => input(-1)); expect(r.vf[449]).toBeCloseTo(-rv, 0); expect(Math.abs(r.vf[449] + rv)).toBeLessThan(0.1); }
  });
  it('still stays 0 while the throttle is held, even when a wall keeps the car from moving (it must not fall asleep under the driver)', () => {
    const wall: ObstacleBox = { id: 1, x: 0, y: 1, z: -2.3 - 0.55, qx: 0, qy: 0, qz: 0, qw: 1, hx: 3, hy: 1, hz: 0.5 };
    const r = drive(() => {}, 0, 120, () => input(1), true, [wall]);
    expect(Math.abs(r.vf[119])).toBeLessThan(0.01); expect(Math.max(...r.still)).toBe(0);
    const idle = drive(() => {}, 0, 120, () => input(0), true, [wall]); expect(idle.still[119]).toBeGreaterThan(60);   // the same car with no throttle does sleep
  });
  it('cdA: coasting at 30 m/s, doubling cdA adds 0.6 cdA v^2 / m to the deceleration', () => {
    const decel = (c: number) => { const r = drive((t) => { t.cdA = c; }, 30, 16, () => input(0), false); return { a: (r.vf[0] - r.vf[15]) * 2, v: (r.vf[0] + r.vf[15]) / 2 }; };
    const t = CONFIG.vehicles.taxi, one = decel(t.cdA), two = decel(2 * t.cdA), want = (0.6 * t.cdA * one.v * one.v) / t.mass;
    expect(Math.abs(two.a - one.a - want)).toBeLessThan(0.1 * want);   // measured 0.259 against 0.256 m/s^2
  });
});

describe('motoThrownByHit: a vehicle hit throws a motorcycle rider above vehicles.moto.throwHitSpeed', () => {
  it('the key sits between the 8 m/s save and the 20 m/s throw of course stage 16', () => {
    const v = CONFIG.vehicles.moto.throwHitSpeed!;
    expect(v).toBeGreaterThanOrEqual(8); expect(v).toBeLessThanOrEqual(20);
  });
  it('thrown strictly above the key, never at or below it; never for a taxi or a car', () => {
    const m = chassisDef('moto'), v = CONFIG.vehicles.moto.throwHitSpeed!;
    expect(motoThrownByHit(m, 0)).toBe(false); expect(motoThrownByHit(m, v)).toBe(false); expect(motoThrownByHit(m, v - 0.01)).toBe(false);
    expect(motoThrownByHit(m, v + 0.01)).toBe(true); expect(motoThrownByHit(m, 50)).toBe(true);
    for (const k of ['taxi', 'car'] as GroundKind[]) expect(motoThrownByHit(chassisDef(k), 50)).toBe(false);
  });
  it('a taxi into its side: 8 m/s saves the rider, 20 m/s throws him (the closing speed resolveBodyPair returns)', () => {
    const P = CONFIG.physics, out: boolean[] = [];
    for (const speed of [8, 20]) {
      const a = settled('taxi', -4, 300, 0), b = settled('moto', -4, 290, Math.PI / 2); a.s.vz = -speed; b.s.engine = false; let thrown = false, hit = 0;
      for (let k = 0; k < 90; k++) {
        stepChassis(a.s, a.d, input(), env); stepChassis(b.s, b.d, input(), env);
        const c = resolveBodyPair(a.s, a.d, a.d.hx, a.d.hy, a.d.hz, a.d.cy, b.s, b.d, b.d.hx, b.d.hy, b.d.hz, b.d.cy, P.restitution, P.friction);
        if (c > 0) { hit++; b.s.still = 0; if (motoThrownByHit(b.d, c)) thrown = true; }
      }
      expect(hit).toBeGreaterThan(0); out.push(thrown);
    }
    expect(out).toEqual([false, true]);
  });
});
