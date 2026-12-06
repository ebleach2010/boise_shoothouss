import { describe, it, expect } from 'vitest';
import {
  CONFIG, fwdX, fwdZ, emptyInput, playerSpeed,
  v3, quat, vadd, vsub, vscale, vaddScaled, vdot, vcross, vlen, vnorm, qfromYaw, qfromAxisAngle, qmul, qnorm, qrot, qrotInv, qintegrate, qright, qup, qfwd, qyaw,
  newBody, copyBody, packBody, unpackBody, BODY_N, boxInertia, bodyToWorld, worldToBody, pointVel, applyImpulse, applyAngularImpulse, integrateBody, forwardSpeed, kineticEnergy,
  type BodyDef, type ChassisState, type HeliState,
  CHASSIS_N, packChassis, unpackChassis, driveInput, HELI_N, packHeli, unpackHeli, heliInput, itemDef, newItemBody, newItemHit, newContact, newStepOut,
  vehicleStrike, newStrike, itemStrike, stepChassis, stepHeli, stepItem, chassisDef, heliDef, collideBodyWorld, boxClear, resolveBodyPair, wheelTelemetry, WHEEL_STRIDE,
  type PhysEnv, type ActorCyl, type ItemTarget,
} from '@dr/shared';

const HEIGHTS = [0.1524, 2.4, 39, 392];
const near = (a: number, b: number, eps = 1e-12) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('vec / quat', () => {
  it('vector basics', () => {
    const a = v3(1, 2, 3), b = v3(-2, 0.5, 4), o = v3();
    expect(vadd(o, a, b)).toEqual({ x: -1, y: 2.5, z: 7 }); expect(vsub(o, a, b)).toEqual({ x: 3, y: 1.5, z: -1 });
    expect(vscale(o, a, 2)).toEqual({ x: 2, y: 4, z: 6 }); expect(vaddScaled(o, a, b, 2)).toEqual({ x: -3, y: 3, z: 11 });
    expect(vdot(a, b)).toBe(11); vcross(o, a, b); expect(vdot(o, a)).toBe(0); expect(vdot(o, b)).toBe(0);
    expect(vcross(o, v3(1, 0, 0), v3(0, 1, 0))).toEqual({ x: 0, y: 0, z: 1 });
    near(vlen(vnorm(o, a)), 1); expect(vnorm(o, v3())).toEqual({ x: 0, y: 0, z: 0 });
    vadd(a, a, a); expect(a).toEqual({ x: 2, y: 4, z: 6 }); // outputs may alias inputs
  });
  it('yaw 0 faces -Z and the forward axis matches fwdX / fwdZ of sim.ts', () => {
    const q = quat(), f = v3(), r = v3(), u = v3();
    for (const yaw of [0, 0.4, -1.2, 2.9, -3.1, 7.5]) {
      qfromYaw(q, yaw); qfwd(f, q); qright(r, q); qup(u, q);
      near(f.x, fwdX(yaw), 1e-15); near(f.z, fwdZ(yaw), 1e-15); near(f.y, 0); near(u.y, 1);
      near(r.x, Math.cos(yaw), 1e-15); near(r.z, -Math.sin(yaw), 1e-15); // the "right" of stepPlayer's wish direction
      near(Math.cos(qyaw(q)), Math.cos(yaw), 1e-14); near(Math.sin(qyaw(q)), Math.sin(yaw), 1e-14);
    }
  });
  it('rotation, inverse and composition', () => {
    const q = qfromAxisAngle(quat(), 0.6, 0, 0.8, 1.1), p = qfromYaw(quat(), -0.7), v = v3(0.3, -2, 5), o = v3(), o2 = v3(), pq = quat();
    qrot(o, q, v); near(vlen(o), vlen(v)); qrotInv(o, q, o); near(o.x, v.x); near(o.y, v.y); near(o.z, v.z);
    qmul(pq, p, q); qrot(o, pq, v); qrot(o2, q, v); qrot(o2, p, o2); near(o.x, o2.x); near(o.y, o2.y); near(o.z, o2.z); // p * q = q first, then p
    expect(qnorm(quat(0, 0, 0, 0))).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });
  it('qintegrate turns at the given rate and keeps unit length', () => {
    const q = quat(); for (let i = 0; i < 1200; i++) qintegrate(q, 0, 0.5, 0, 1 / 120); // 0.5 rad/s for 10 s
    near(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w, 1, 1e-14); near(qyaw(q), 5 - 2 * Math.PI, 1e-4);
  });
});

describe('rigid body core', () => {
  const def: BodyDef = boxInertia(1500, 0.95, 0.55, 2.3, { mass: 0, ix: 0, iy: 0, iz: 0 });
  it('box inertia', () => { near(def.ix, 500 * (0.55 * 0.55 + 2.3 * 2.3)); near(def.iy, 500 * (0.95 * 0.95 + 2.3 * 2.3)); near(def.iz, 500 * (0.95 * 0.95 + 0.55 * 0.55)); expect(def.mass).toBe(1500); });
  it('pack / unpack round trip is exact', () => {
    const b = newBody(1.5, 2.25, -3.125, 0.7); b.vx = 0.1; b.vy = -9.3; b.vz = 1 / 3; b.wx = 0.01; b.wy = -2; b.wz = Math.PI;
    const a: number[] = []; expect(packBody(b, a)).toBe(BODY_N); expect(a.length).toBe(13);
    const c = newBody(); expect(unpackBody(c, a)).toBe(BODY_N); expect(c).toEqual(b); expect(copyBody(newBody(), b)).toEqual(b);
    const off: number[] = [9, 9]; expect(packBody(b, off, 2)).toBe(15); const d = newBody(); unpackBody(d, off, 2); expect(d).toEqual(b);
  });
  it('free fall follows semi-implicit Euler exactly and conserves horizontal momentum', () => {
    const b = newBody(0, 100, 0); b.vx = 3; const g = CONFIG.physics.gravity, dt = 1 / 120, n = 240;
    for (let i = 0; i < n; i++) integrateBody(b, def, 0, -def.mass * g, 0, 0, 0, 0, dt);
    near(b.vy, -g * n * dt, 1e-9); near(b.py, 100 - g * dt * dt * (n * (n + 1)) / 2, 1e-9); near(b.px, 3 * n * dt, 1e-9); expect(b.vx).toBe(3);
  });
  it('torque-free spin keeps its energy and a unit quaternion', () => {
    const b = newBody(0, 0, 0, 0.3); b.wy = 2; const e0 = kineticEnergy(b, def);
    for (let i = 0; i < 600; i++) integrateBody(b, def, 0, 0, 0, 0, 0, 0, 1 / 120);
    near(kineticEnergy(b, def), e0, 1e-9); near(b.qx * b.qx + b.qy * b.qy + b.qz * b.qz + b.qw * b.qw, 1, 1e-14); expect(b.wy).toBe(2);
  });
  it('clamps linear and angular speed', () => {
    const b = newBody(); b.vx = 500; b.wz = 100; integrateBody(b, def, 0, 0, 0, 0, 0, 0, 1 / 120);
    near(Math.hypot(b.vx, b.vy, b.vz), CONFIG.physics.maxLinVel, 1e-9); near(Math.hypot(b.wx, b.wy, b.wz), CONFIG.physics.maxAngVel, 1e-9);
  });
  it('impulses: linear through the centre, angular off centre, in any orientation', () => {
    const b = newBody(0, 0, 0, 1.1); applyImpulse(b, def, 1500, 0, 0, 0, 0, 0); near(b.vx, 1); expect(b.wx).toBe(0); expect(b.wy).toBe(0);
    const c = newBody(); applyImpulse(c, def, 100, 0, 0, 0, 0, 2); near(c.wy, (2 * 100) / def.iy); near(c.vx, 100 / 1500); // r x J = (0, 0, 2) x (100, 0, 0) = (0, 200, 0)
    const d = newBody(0, 0, 0, 0.9); applyAngularImpulse(d, def, 0, 50, 0); near(d.wy, 50 / def.iy); near(d.wx, 0); near(d.wz, 0); // yaw axis is unaffected by yaw
    const pv = pointVel(c, 0, 0, 2, v3()); near(pv.x, c.vx + c.wy * 2);
  });
  it('frames and forward speed', () => {
    const b = newBody(0, 0, 0, 0.5), o = v3(); bodyToWorld(b, 0, 0, -1, o); near(o.x, fwdX(0.5), 1e-15); near(o.z, fwdZ(0.5), 1e-15);
    worldToBody(b, o.x, o.y, o.z, o); near(o.x, 0); near(o.z, -1);
    b.vx = fwdX(0.5) * 12; b.vz = fwdZ(0.5) * 12; near(forwardSpeed(b), 12, 1e-13);
  });
});

describe('vehicle state on the wire', () => {
  it('chassis pack / unpack and drive input', () => {
    const s: ChassisState = { ...newBody(4, 0.6, -9, 2), steer: 0.21, w0: 1, w1: 2, w2: 3, w3: 4, still: 7, flip: 2, engine: true };
    const a: number[] = []; expect(packChassis(s, a)).toBe(CHASSIS_N); expect(CHASSIS_N).toBe(21); expect(a[20]).toBe(1);
    const t: ChassisState = { ...newBody(), steer: 0, w0: 0, w1: 0, w2: 0, w3: 0, still: 0, flip: 0, engine: false };
    expect(unpackChassis(t, a)).toBe(CHASSIS_N); expect(t).toEqual(s);
    const d = driveInput({ ...emptyInput(), throttle: 3, steer: -0.4, brake: true }, { throttle: 0, steer: 0, hand: false });
    expect(d).toEqual({ throttle: 1, steer: -0.4, hand: true });
  });
  it('helicopter pack / unpack and input mapping', () => {
    const s: HeliState = { ...newBody(1, 50, 2, -1), rotor: 0.8, col: 0.53, engine: true };
    const a: number[] = []; expect(packHeli(s, a)).toBe(HELI_N); expect(HELI_N).toBe(16);
    const t: HeliState = { ...newBody(), rotor: 0, col: 0, engine: false }; unpackHeli(t, a); expect(t).toEqual(s);
    const h = heliInput({ ...emptyInput(), mx: 0.5, my: -2, throttle: 0.25, steer: 1 }, true, { collective: 0, pitch: 0, roll: 0, yaw: 0, assist: false });
    expect(h).toEqual({ collective: 0.25, pitch: -1, roll: 0.5, yaw: 1, assist: true });
  });
  it('item definitions scale with the thrower only when the tuning says so', () => {
    const o = { r: 0, mass: 0, bounce: 0, friction: 0, drag: 0, stick: false };
    const k = CONFIG.items.defs.knife; itemDef(k, 10, o); near(o.r, k.r * 10); near(o.mass, k.mass * 1000); expect(o.stick).toBe(true);
    const c = CONFIG.items.defs.cash; itemDef(c, 10, o); expect(o.r).toBe(c.r); expect(o.mass).toBe(c.mass);
    expect(newItemBody().rest).toBe(false); expect(newItemHit().target).toBe(-1); expect(newContact().ny).toBe(1); expect(newStepOut().hitSpeed).toBe(0);
  });
});

describe('vehicleStrike: being run over is never an automatic kill', () => {
  const taxi = CONFIG.vehicles.taxi.mass, s = newStrike();
  it('does nothing below the minimum closing speed or when moving away', () => {
    expect(vehicleStrike(taxi, 0, -(CONFIG.strike.minSpeed - 0.01), 0, -1, 1.7, false, s)).toBe(false); expect(s.damageFrac).toBe(0); expect(s.knock).toBe(false);
    expect(vehicleStrike(taxi, 0, 30, 0, -1, 1.7, false, s)).toBe(false);
  });
  it('at every size one strike takes at most strike.maxDamageFrac of max health, at any speed', () => {
    for (const h of HEIGHTS) for (const v of [3, 10, 30, 53.64, 90]) {
      vehicleStrike(taxi, 0, -v, 0, -1, h, false, s);
      expect(s.damageFrac).toBeGreaterThanOrEqual(0); expect(s.damageFrac).toBeLessThanOrEqual(CONFIG.strike.maxDamageFrac); expect(s.damageFrac).toBeLessThan(1);
      expect(Math.hypot(s.vx, s.vz)).toBeLessThanOrEqual(CONFIG.strike.maxDvFrac * playerSpeed(h) + 1e-9);
    }
  });
  it('small and human-sized characters are knocked down and hurt; giants shrug a taxi off', () => {
    expect(vehicleStrike(taxi, 0, -20, 0, -1, 0.1524, false, s)).toBe(true);
    expect(s.knock).toBe(true); expect(s.damageFrac).toBe(0.6); expect(s.vz).toBeLessThan(0); near(s.vz, -4 * playerSpeed(0.1524), 1e-9); expect(s.wound).toBe(2);
    vehicleStrike(taxi, 0, -20, 0, -1, 2.4, false, s);
    expect(s.knock).toBe(true); near(s.felt, 22.098299424985427, 1e-9); near(s.damageFrac, 0.534752383899592, 1e-9); expect(s.downTicks).toBe(90); near(s.slow, 2.901700575014571, 1e-9);
    for (const h of [39, 392]) { vehicleStrike(taxi, 0, -20, 0, -1, h, false, s); expect(s.knock).toBe(false); expect(s.damageFrac).toBe(0); expect(s.wound).toBe(0); expect(s.felt).toBeLessThan(0.1); near(s.slow, 25, 0.05); }
  });
  it('a glancing hit is weaker, a downed victim takes half, and down time is bounded', () => {
    vehicleStrike(taxi, 0, -20, 0, -1, 1.7, false, s); const square = s.felt, dmg = s.damageFrac;
    vehicleStrike(taxi, 20, -20, 0, -1, 1.7, false, s); expect(s.felt).toBeLessThan(square); expect(s.felt).toBeGreaterThan(square * 0.5);
    vehicleStrike(taxi, 0, -20, 0, -1, 1.7, true, s); near(s.damageFrac, dmg * CONFIG.strike.downedDamageMult);
    for (const v of [3, 8, 20, 60, 90]) { vehicleStrike(taxi, 0, -v, 0, -1, 1.7, false, s); if (s.knock) { expect(s.downTicks).toBeGreaterThanOrEqual(CONFIG.move.down.minTicks); expect(s.downTicks).toBeLessThanOrEqual(CONFIG.move.down.maxTicks); } }
  });
});

describe('contract stubs', () => {
  it('throw "not implemented: <name>" until their build lands', () => {
    expect(() => chassisDef('taxi')).toThrow('not implemented: chassisDef');
    expect(() => heliDef()).toThrow('not implemented: heliDef');
    expect(() => stepChassis(null as never, null as never, null as never, null as never)).toThrow('not implemented: stepChassis');
    expect(() => stepHeli(null as never, null as never, null as never, null as never)).toThrow('not implemented: stepHeli');
    expect(() => stepItem(null as never, null as never, null as never, [], -1, newItemHit())).toThrow('not implemented: stepItem');
    expect(() => collideBodyWorld(newBody(), 1, 1, 1, 0, null as never, [], 0)).toThrow('not implemented: collideBodyWorld');
    expect(() => boxClear(0, 0, 0, 1, 1, 0, 1, null as never)).toThrow('not implemented: boxClear');
    expect(() => boxClear(0, 0, 0, 1, 1, 0, 1, null as never, true)).toThrow('not implemented: boxClear'); // indoor mode: a crate inside a venue
    const def: BodyDef = { mass: 1500, ix: 1, iy: 1, iz: 1 };
    expect(() => resolveBodyPair(newBody(), def, 1, 1, 2, 0, newBody(), { ...def, mass: 220 }, 0.4, 0.6, 1, 0, 0.1, 0.6)).toThrow('not implemented: resolveBodyPair');
    expect(() => wheelTelemetry(null as never, null as never, null as never, null as never, new Float32Array(4 * WHEEL_STRIDE))).toThrow('not implemented: wheelTelemetry');
    expect(() => itemStrike(0, 1, 1, 1, 1, s0)).toThrow('not implemented: itemStrike');
  });
  const s0 = newStrike();
  it('the step environment carries what a step may collide with: sleeping vehicles and heavy characters, both with a height', () => {
    const giant: ActorCyl = { id: 3, x: 0, y: 0, z: 40, r: 60, h: 392 }; const rider: ItemTarget = { id: 1, x: 0, y: 55, z: 0, r: 0.3, h: 1.7 };
    const env: PhysEnv = { world: null as never, destroyed: new Set(), others: [], actors: [giant] };
    expect(env.actors[0].h).toBe(392); expect(rider.y).toBe(55); expect(WHEEL_STRIDE).toBe(12); // 12 numbers per wheel: what client/src/vehicles/VehicleDebug.ts draws
    expect(CONFIG.strike.solidMassRatio).toBeGreaterThan(1);
  });
});
