import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  World, type MapData, CONFIG, type Body, type BodyDef, type Contact, type PhysEnv, type ObstacleBox, newBody, boxInertia, kineticEnergy, newStepOut,
  integrateBody, collideBodyWorld, collideBodyWorldB, BOX, resolveContacts, resolveBodyPair, sweepGuard, sweepGuardF, SWEEP, boxClear, boxInBuilding, actorCyl, bodyAxes, mulberry32,
} from '@dr/shared';

/**
 * The narrow phase, the impulse solver and the clearance test of shared/src/physics/contact.ts on a small map built here, so every
 * expected number can be worked out by hand:
 *   building 0  the Wall: x -20..20, z -1..0, 6 m high (1 m thick)
 *   building 1  a 10 m block: x 30..40, z 30..40, 10 m high
 *   tree 0      at (0, 20), 5 m tall (trunk radius 0.3 up to 3 m)
 *   car 0       at (20, 20), long axis along x
 */
const map: MapData = {
  meta: { name: 't', radius: 200, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings: [{ h: 6, c: 'office', p: [-20, -1, 20, -1, 20, 0, -20, 0] }, { h: 10, c: 'office', p: [30, 30, 40, 30, 40, 40, 30, 40] }],
  roads: [], areas: [], waterways: [], cars: [[20, 20, 0, 0]], trees: [[0, 20, 5]], spawns: [[0, 50, 0]],
};
const w = new World(map);
const env = (others: ObstacleBox[] = [], actors = [] as ReturnType<typeof actorCyl>[]): PhysEnv => ({ world: w, destroyed: new Set(), others, actors });
const HX = 0.95, HY = 0.55, HZ = 2.3, CY = 0.25;   // a taxi's box: centre 0.25 m above the centre of mass
const def: BodyDef = boxInertia(1500, HX, HY, HZ, { mass: 0, ix: 0, iy: 0, iz: 0 });
const cs: Contact[] = [];
/** A body whose BOX centre is at (x, y, z), turned by yaw about +y. */
const at = (x: number, y: number, z: number, yaw = 0): Body => newBody(x, y - CY, z, yaw);
const collide = (b: Body, e = env()) => collideBodyWorld(b, HX, HY, HZ, CY, e, cs, 48);
const list = (n: number) => cs.slice(0, n);

describe('collideBodyWorld, pass A: body points against the ground, buildings, other boxes and the edge', () => {
  it('sunk 5 cm into flat ground: the 4 bottom corners and the 4 bottom edge middles, straight up, 5 cm deep', () => {
    const n = collide(at(0, 50 + 0 * 0, 50)); expect(n).toBe(0);
    const m = collide(at(0, HY - 0.05, 50)); expect(m).toBe(8);
    for (const c of list(m)) { expect(c.kind).toBe('ground'); expect(c.id).toBe(-1); expect([c.nx, c.ny, c.nz]).toEqual([0, 1, 0]); expect(c.depth).toBeCloseTo(0.05, 12); }
  });
  it('a nose 0.7 m deep in a 1 m wall leaves through the face it came in by, not the nearer far face', () => {
    const m = collide(at(0, 3, HZ - 0.7));   // front face at z = -0.7: inside the wall (z -1..0), 0.3 m from its far face
    const wall = list(m).filter((c) => c.kind === 'building');
    expect(wall.length).toBeGreaterThanOrEqual(4);
    for (const c of wall) { expect(c.id).toBe(0); expect(c.nz).toBeCloseTo(1, 12); expect(c.depth).toBeCloseTo(0.7, 9); }
  });
  it('a corner that has gone clean through the 1 m wall still comes back the way it came', () => {
    const m = collide(at(0, 3, HZ - 1.2));  // front face at z = -1.2: beyond the wall altogether
    const wall = list(m).filter((c) => c.kind === 'building');
    expect(wall.length).toBeGreaterThanOrEqual(4);
    for (const c of wall) { expect(c.nz).toBeCloseTo(1, 12); expect(c.depth).toBeCloseTo(1.2, 9); }
  });
  it('a body that came down onto the roof stands on it', () => {
    const m = collide(at(35, 10 + HY - 0.1, 35));
    const roof = list(m).filter((c) => c.kind === 'building');
    expect(roof.length).toBe(8); for (const c of roof) { expect(c.id).toBe(1); expect(c.ny).toBe(1); expect(c.depth).toBeCloseTo(0.1, 9); }
  });
  it('a point inside another vehicle box leaves through the face the line from that box centre entered by', () => {
    const o: ObstacleBox = { id: 7, x: 0, y: 3, z: 100 - 2 * HZ + 0.4, qx: 0, qy: 0, qz: 0, qw: 1, hx: HX, hy: HY, hz: HZ };   // the same box 0.4 m into our nose
    const m = collide(at(0, 3, 100), env([o]));
    const v = list(m).filter((c) => c.kind === 'vehicle');
    expect(v.length).toBeGreaterThan(0); for (const c of v) { expect(c.id).toBe(7); expect(c.nz).toBeCloseTo(1, 12); expect(c.depth).toBeCloseTo(0.4, 9); }
  });
  it('the edge of the world pushes inwards', () => {
    const m = collide(at(0, 3, 200 - HZ + 0.3));
    const e = list(m).filter((c) => c.kind === 'edge'); expect(e.length).toBeGreaterThan(0);
    for (const c of e) { expect(c.nz).toBeLessThan(-0.99); expect(c.depth).toBeGreaterThan(0); expect(c.depth).toBeLessThan(0.31); }
  });
  it('writes at most `max` contacts and reuses the objects it made', () => {
    const b = at(0, HY - 0.05, 50), n = collideBodyWorld(b, HX, HY, HZ, CY, env(), cs, 3); expect(n).toBe(3);
    const first = cs[0]; collide(b); expect(cs[0]).toBe(first);
  });
  it('collideBodyWorldB with the box in BOX gives the same contacts', () => {
    const b = at(0, 3, HZ - 0.7, 0.2), n = collide(b), a = list(n).map((c) => ({ ...c }));
    BOX[0] = HX; BOX[1] = HY; BOX[2] = HZ; BOX[3] = CY; expect(collideBodyWorldB(b, env(), cs, 48)).toBe(n); expect(list(n).map((c) => ({ ...c }))).toEqual(a);
  });
});

describe('collideBodyWorld, pass B: obstacle features against the body box', () => {
  it('a trunk between two sample points of the bumper is found, at every lateral offset', () => {
    for (let x = -HX; x <= HX + 1e-9; x += 0.05) {   // the trunk axis anywhere across the bumper (past its ends a corner meets the round trunk, tested by course stage 12)
      const m = collide(at(x, CY + HY, 20 + 0.3 + HZ - 0.1));   // the bumper 0.1 m into the trunk's radius, wherever along it the trunk is
      const t = list(m).filter((c) => c.kind === 'tree');
      expect(t.length, `offset ${x.toFixed(2)}`).toBeGreaterThan(0);
      for (const c of t) { expect(c.id).toBe(0); expect(c.nz).toBeGreaterThan(0.5); expect(c.depth).toBeGreaterThan(0); expect(c.depth).toBeLessThan(0.41); }
    }
    expect(list(collide(at(HX + 0.35, CY + HY, 20 + HZ - 0.5))).filter((c) => c.kind === 'tree').length).toBe(0);   // beside it: nothing
  });
  it('a parked car corner in the flank, between sample points, pushes the body sideways', () => {
    // body pointing north (along -z) with its right flank 0.2 m into the car's west end (x 17.75..22.25): the car's corners are inside, our points are not
    const m = collide(at(17.75 - HX + 0.2, 0.8, 20 + 0.5));
    const c = list(m).filter((k) => k.kind === 'car'); expect(c.length).toBeGreaterThan(0);
    for (const k of c) { expect(k.id).toBe(0); expect(k.nx).toBeLessThan(-0.99); expect(k.depth).toBeCloseTo(0.2, 9); }
  });
  it('a building corner entering the flank between sample points pushes the body away from the building', () => {
    // body pointing north, its right flank 0.15 m past the block's south-west corner (30, 30): the corner edge sits in the flank's middle
    const m = collide(at(30 - HX + 0.15, 3, 30 + 0.5 - HZ + 0.5));
    const b = list(m).filter((k) => k.kind === 'building'); expect(b.length).toBeGreaterThan(0);
    const v = b.find((k) => Math.abs(k.nx) > 0.5 && Math.abs(k.nz) > 0.5)!;   // the corner's push: along the mean of the two wall normals (-x and -z)
    expect(v).toBeDefined(); expect(v.nx).toBeCloseTo(-Math.SQRT1_2, 9); expect(v.nz).toBeCloseTo(-Math.SQRT1_2, 9);
  });
  it('a heavy character is a cylinder: contact on its side, kind actor and its id', () => {
    const a = actorCyl(5, 0, 0, 120, 39);   // radius playerRadius(39)
    const m = collide(at(0, 1, 120 + a.r + HZ - 0.2), env([], [a]));
    const k = list(m).filter((c) => c.kind === 'actor'); expect(k.length).toBeGreaterThan(0);
    for (const c of k) { expect(c.id).toBe(5); expect(c.nz).toBeGreaterThan(0.9); expect(c.depth).toBeGreaterThan(0); expect(c.depth).toBeLessThan(0.21); }
  });
});

describe('resolveContacts', () => {
  const drop = (vy: number) => { const b = at(0, HY - 0.02, 50); b.vy = vy; const n = collide(b), out = newStepOut(); resolveContacts(b, def, cs, n, CONFIG.physics.restitution, CONFIG.physics.friction, out); return { b, out }; };
  it('a landing at 4 m/s bounces back with at most the restitution, and reports the closing speed', () => {
    const { b, out } = drop(-4); expect(b.vy).toBeGreaterThan(0); expect(b.vy).toBeLessThanOrEqual(4 * CONFIG.physics.restitution * (1 + 1e-4));   // eight contacts solved in turn land within 1e-4 of it
    expect(out.hitSpeed).toBeCloseTo(4, 9); expect(out.hitKind).toBe('ground');
  });
  it('slower than restSpeed it does not bounce: a body lying on the ground lies still', () => {
    const { b } = drop(-0.3); expect(Math.abs(b.vy)).toBeLessThan(1e-5); expect(Math.hypot(b.wx, b.wy, b.wz)).toBeLessThan(1e-5);
  });
  it('moves the body out by correction x the deepest penetration', () => {
    const { b } = drop(0); expect(b.py - (HY - 0.02 - CY)).toBeCloseTo(0.02 * CONFIG.physics.correction, 12);
  });
  it('never raises kinetic energy: 3000 random poses and velocities against the wall, the trunk, the car, the ground and a corner', () => {
    const rnd = mulberry32(5); let worst = -Infinity, tested = 0;
    const spots: [number, number, number][] = [[0, 2, HZ - 0.4], [0.4, 1, 20 + HZ], [17.2, 0.8, 20.5], [0, 0.3, 50], [29.5, 2, 29]];
    for (let i = 0; i < 3000; i++) {
      const [x, y, z] = spots[i % spots.length], b = at(x + (rnd() - 0.5) * 0.4, y + (rnd() - 0.5) * 0.2, z + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 1.2);
      const q = Math.hypot(b.qy, b.qw); b.qx = (rnd() - 0.5) * 0.2; b.qz = (rnd() - 0.5) * 0.2; const k = 1 / Math.hypot(b.qx, b.qy, b.qz, b.qw); b.qx *= k; b.qy *= k; b.qz *= k; b.qw *= k; void q;
      b.vx = (rnd() - 0.5) * 40; b.vy = (rnd() - 0.5) * 10; b.vz = (rnd() - 0.5) * 40; b.wx = (rnd() - 0.5) * 4; b.wy = (rnd() - 0.5) * 4; b.wz = (rnd() - 0.5) * 4;
      const n = collide(b); if (n === 0) continue; tested++;
      const e0 = kineticEnergy(b, def); resolveContacts(b, def, cs, n, CONFIG.physics.restitution, CONFIG.physics.friction); worst = Math.max(worst, (kineticEnergy(b, def) - e0) / e0);
    }
    expect(tested).toBeGreaterThan(2500); expect(worst).toBeLessThanOrEqual(1e-12);
  });
  it('two corners against a wall at once: the car stops square instead of spinning', () => {
    const b = at(0, 3, HZ - 0.05); b.vz = -20; const n = collide(b); expect(n).toBeGreaterThanOrEqual(2); const e0 = kineticEnergy(b, def);
    resolveContacts(b, def, cs, n, CONFIG.physics.restitution, CONFIG.physics.friction);
    // restitution holds at the contact points; the face's top and bottom corners also pitch the body, so its centre comes back a little faster
    expect(b.vz).toBeGreaterThan(0); expect(b.vz).toBeLessThanOrEqual(20 * 0.2); expect(Math.abs(b.wy)).toBeLessThan(0.01); expect(Math.abs(b.vx)).toBeLessThan(0.01);   // at 4 passes: 0.26 rad/s, 0.6 m/s expect(kineticEnergy(b, def)).toBeLessThan(0.05 * e0);
  });
});

describe('collideBodyWorld, pass A1b: the top edges of a surface feature', () => {
  it('a box lying across the lip of a 1 m ledge rests ON the lip line (not on its nearest sample point), so it can pivot there and tip off', () => {
    // review: a car high-centred on a ramp's top edge balanced on the sample under its centre of mass for good. The ledge: x -3..3, z 119.7..120.3, 1 m high
    const e: PhysEnv = { world: new World({ ...map, surf: [[0, 0, 120, 0, 3, 0.3, 1]] }), destroyed: new Set(), others: [], actors: [] };
    const b = at(0.17, 1 + HY - 0.01, 120.3 + 0.37), n = collide(b, e);   // box bottom 1 cm into the ledge top, its centre beyond the far edge
    const lip = list(n).filter((c) => c.kind === 'ground' && Math.abs(c.pz - 120.3) < 1e-9 && Math.abs(c.py - 1) < 1e-9);
    expect(lip.length).toBe(1); expect(lip[0].ny).toBe(1); expect(lip[0].depth).toBeCloseTo(0.01, 9);
  });
});

describe('resolveContacts: Coulomb friction', () => {
  it('a box sliding flat on the ground at 10 m/s decelerates at friction x g (the friction impulse is capped at friction x the normal one)', () => {
    // review minor 3: the cap was a mutation survivor. Gravity, integration and the contacts each 120 Hz sub-step, as a vehicle body does
    const P = CONFIG.physics, h = 1 / (CONFIG.tickRate * P.substeps), b = at(0, HY, 120); b.vx = 10; let t = 0;
    for (; t < 30 && b.vx > 5; t++) {
      integrateBody(b, def, 0, -def.mass * P.gravity, 0, 0, 0, 0, h); const n = collide(b); resolveContacts(b, def, cs, n, P.restitution, P.friction);
    }
    const a = (10 - b.vx) / (t * h); expect(Math.abs(a - P.friction * P.gravity)).toBeLessThan(0.05 * P.friction * P.gravity);
    expect(Math.abs(b.wx) + Math.abs(b.wy) + Math.abs(b.wz)).toBeLessThan(0.05);   // it slides, it does not tip
  });
});

describe('resolveBodyPair', () => {
  const taxi = def, moto: BodyDef = boxInertia(220, 0.3, 0.5, 1.05, { mass: 0, ix: 0, iy: 0, iz: 0 });
  const momentum = (a: Body, da: BodyDef, b: Body, db: BodyDef) => [da.mass * a.vx + db.mass * b.vx, da.mass * a.vy + db.mass * b.vy, da.mass * a.vz + db.mass * b.vz];
  it('conserves momentum, never adds energy, and the light one is thrown: 2000 random overlapping pairs', () => {
    const rnd = mulberry32(9); let calls = 0, worstP = 0, worstE = -Infinity;
    for (let i = 0; i < 2000; i++) {
      const light = i % 2 === 0, db = light ? moto : taxi, h = light ? [0.3, 0.5, 1.05] : [HX, HY, HZ];
      const a = at(0, 1, 0, 0), b = at((rnd() - 0.5) * 3, 1 + (rnd() - 0.5) * 0.3, -HZ - h[2] + 0.3 + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 6.28);
      a.vz = -5 - rnd() * 25; a.vx = (rnd() - 0.5) * 4; a.wy = (rnd() - 0.5); b.vx = (rnd() - 0.5) * 4; b.wy = (rnd() - 0.5);
      const p0 = momentum(a, taxi, b, db), e0 = kineticEnergy(a, taxi) + kineticEnergy(b, db), va = a.vz;
      const hit = resolveBodyPair(a, taxi, HX, HY, HZ, CY, b, db, h[0], h[1], h[2], 0, CONFIG.physics.restitution, CONFIG.physics.friction);
      if (hit === 0) continue; calls++;
      const p1 = momentum(a, taxi, b, db); worstP = Math.max(worstP, Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) / Math.hypot(...p0));
      worstE = Math.max(worstE, (kineticEnergy(a, taxi) + kineticEnergy(b, db) - e0) / e0);
      if (light) expect(a.vz - va).toBeLessThan(-0.0 + Math.abs(b.vz) * moto.mass / taxi.mass + 1e-9);   // the taxi's speed change is the moto's times 220 / 1500
    }
    expect(calls).toBeGreaterThan(1000); expect(worstP).toBeLessThan(1e-9); expect(worstE).toBeLessThanOrEqual(1e-12);
  });
  const mH = [0.3, 0.5, 1.05];
  it('crossed like a plus sign, one lying on the other: no corner of either is inside the other, and it is still a contact', () => {
    const a = at(0, 1, 0), b = at(0, 1 + 2 * HY - 0.1, 0, Math.PI / 2); b.vy = -3;   // b's corners stick out past a's flanks, a's past b's
    const p0 = momentum(a, taxi, b, taxi), hit = resolveBodyPair(a, taxi, HX, HY, HZ, CY, b, taxi, HX, HY, HZ, CY, 0.15, 0.7), p1 = momentum(a, taxi, b, taxi);
    expect(hit).toBeCloseTo(3, 9); expect(b.vy).toBeGreaterThanOrEqual(a.vy); expect(Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])).toBeLessThan(1e-9);
    expect(b.py - a.py).toBeGreaterThan(2 * HY - 0.1);   // pushed apart along the vertical, the axis of least overlap
  });
  it('a taxi nose into a motorcycle flank at 30 m/s throws it at about (1 + e) ma / (ma + mb) x 30: the whole flank pushes, not two corners that roll it over', () => {
    const a = at(0, 0.8, 0), b = newBody(0, 0.86, -HZ - 0.3 + 0.2, Math.PI / 2); a.vz = -30;   // the moto's box (centre of mass at its centre here): 0.36..1.36, the taxi's 0.25..1.35
    const hit = resolveBodyPair(a, taxi, HX, HY, HZ, CY, b, moto, mH[0], mH[1], mH[2], 0, CONFIG.physics.restitution, CONFIG.physics.friction);
    const want = (1 + CONFIG.physics.restitution) * taxi.mass / (taxi.mass + moto.mass) * 30;
    expect(hit).toBeCloseTo(30, 9); expect(-b.vz).toBeGreaterThan(0.95 * want); expect(-b.vz).toBeLessThan(1.05 * want); expect(Math.hypot(b.wx, b.wy, b.wz)).toBeLessThan(1);
  });
  it('no tunnelling: a motorcycle crossing a taxi at 90 m/s, apart at both ends of the tick, is caught in the middle and does not come out the far side', () => {
    const a = at(0, 1, 0), b = newBody(1.25 + 0.15, 1, 0, 0); b.vx = 90;   // end of the tick: 0.15 m past the far flank; 3 m earlier, 1.6 m short of the near one
    const hit = resolveBodyPair(a, taxi, HX, HY, HZ, CY, b, moto, mH[0], mH[1], mH[2], 0, CONFIG.physics.restitution, CONFIG.physics.friction);
    expect(hit).toBeCloseTo(90, 6); expect(b.vx).toBeLessThan(a.vx); expect(b.px).toBeLessThan(a.px - HX);   // it bounced back: it ends on the side it came from
  });
  it('the push-apart is split by inverse mass: the motorcycle moves ma / mb times as far as the taxi', () => {
    const a = at(0, 1, 0), b = newBody(HX + mH[0] - 0.1, 1, 0, 0);   // flank to flank, 10 cm inside each other, at rest
    const ax = a.px, bx = b.px; expect(resolveBodyPair(a, taxi, HX, HY, HZ, CY, b, moto, mH[0], mH[1], mH[2], 0, 0.15, 0.7)).toBe(0);   // touching without closing: no hit
    const da = ax - a.px, db = b.px - bx; expect(da).toBeGreaterThan(0); expect(db / da).toBeCloseTo(taxi.mass / moto.mass, 9);
    expect(da + db).toBeGreaterThan(0.1 * CONFIG.physics.correction - 1e-12); expect(da + db).toBeLessThanOrEqual(0.1 + 1e-12);
  });
  it('returns 0 and touches nothing when the boxes are apart', () => {
    const a = at(0, 1, 0), b = at(0, 1, -2 * HZ - 0.01); a.vz = -10; const a0 = { ...a }, b0 = { ...b };
    expect(resolveBodyPair(a, taxi, HX, HY, HZ, CY, b, taxi, HX, HY, HZ, CY, 0.15, 0.7)).toBe(0); expect(a).toEqual(a0); expect(b).toEqual(b0);
  });
});

describe('sweepGuard', () => {
  it('a centre that crossed the 1 m wall in one sub-step is put back short of it, its velocity into the wall removed', () => {
    const b = newBody(0, 2, -2.5, 0); b.vz = -90; b.vx = 3;
    expect(sweepGuard(b, 0, 2, 1.5, 0.95, env())).toBe(true);
    expect(b.pz).toBeCloseTo(0.95, 9); expect(b.vz).toBe(0); expect(b.vx).toBe(3);
  });
  it('down through a roof: put back above it', () => {
    const b = newBody(35, 8, 35, 0); b.vy = -30; expect(sweepGuard(b, 35, 11, 35, 0.5, env())).toBe(true); expect(b.py).toBeCloseTo(10.5, 9); expect(b.vy).toBe(0);
  });
  it('a move that crosses nothing, or leaves a building, is left alone; sweepGuardF is the same function', () => {
    const b = newBody(0, 2, 5, 0); expect(sweepGuard(b, 0, 2, 8, 0.95, env())).toBe(false); expect(b.pz).toBe(5);
    const c = newBody(0, 2, 1, 0); expect(sweepGuard(c, 0, 2, -0.5, 0.95, env())).toBe(false);   // from inside the wall outwards
    const d = newBody(0, 2, -2.5, 0); SWEEP[0] = 0; SWEEP[1] = 2; SWEEP[2] = 1.5; SWEEP[3] = 0.95; expect(sweepGuardF(d, env())).toBe(true); expect(d.pz).toBeCloseTo(0.95, 9);
  });
});

describe('boxClear', () => {
  it('open ground is clear; a footprint touching the wall face is not an overlap; one 1 cm into it is', () => {
    expect(boxClear(0, 50, 0, 2.3, 0.95, 0, 1.5, env())).toBe(true);
    expect(boxClear(0, 2.3, 0, 2.3, 0.95, 0, 1.5, env())).toBe(true);
    expect(boxClear(0, 2.29, 0, 2.3, 0.95, 0, 1.5, env())).toBe(false);
  });
  it('blocks on a roof (in plan, whatever the heights), a trunk, a parked car, another vehicle, a character, the world edge', () => {
    expect(boxClear(35, 35, 0, 1, 1, 10, 11, env())).toBe(false);
    expect(boxInBuilding(35, 35, 0, 1, 1, env())).toBe(true); expect(boxInBuilding(35, 45, 0, 1, 1, env())).toBe(false);
    expect(boxClear(0, 20 + 0.3 + 2.29, 0, 2.3, 0.95, 0, 1.5, env())).toBe(false); expect(boxClear(0, 20 + 0.3 + 2.31, 0, 2.3, 0.95, 0, 1.5, env())).toBe(true);
    expect(boxClear(20, 23.1, 0, 2.3, 0.95, 0, 1.5, env())).toBe(false); expect(boxClear(20, 23.2, Math.PI / 2, 0.95, 0.95, 0, 1.5, env())).toBe(true);
    expect(boxClear(20, 23.1, 0, 2.3, 0.95, 1.5, 3, env())).toBe(true);   // above the parked car's roof (1.45 m): free
    // the 5 m tree is solid up to 0.6 x 5 = 3 m (review minor 3: the height condition was a mutation survivor)
    expect(boxClear(0, 20 + 0.3 + 2.29, 0, 2.3, 0.95, 2.99, 4, env())).toBe(false); expect(boxClear(0, 20 + 0.3 + 2.29, 0, 2.3, 0.95, 3.01, 4, env())).toBe(true);
    const o: ObstacleBox = { id: 1, x: 0, y: 1, z: 60, qx: 0, qy: 0, qz: 0, qw: 1, hx: 0.95, hy: 0.55, hz: 2.3 };
    expect(boxClear(0, 64.5, 0, 2.3, 0.95, 0, 1.5, env([o]))).toBe(false); expect(boxClear(0, 64.7, 0, 2.3, 0.95, 0, 1.5, env([o]))).toBe(true);
    for (const h of [0.1524, 2.4, 39, 392]) { const a = actorCyl(2, 0, 0, 80, h); expect(boxClear(0, 80 + a.r + 0.94, Math.PI / 2, 2.3, 0.95, 0, 1.5, env([], [a])), `h ${h}`).toBe(false); expect(boxClear(0, 80 + a.r + 0.96, Math.PI / 2, 2.3, 0.95, 0, 1.5, env([], [a])), `h ${h}`).toBe(true); }
    expect(boxClear(0, 199, 0, 2.3, 0.95, 0, 1.5, env())).toBe(false);
  });
  it('indoor mode: a crate on the floor of an enterable Boise building is clear, the same box in vehicle mode is not', () => {
    const boise = new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData), e: PhysEnv = { world: boise, destroyed: new Set(), others: [], actors: [] };
    let tried = 0, indoorOk = 0;
    for (const b of boise.buildings) {
      if (!b.doorEdges || tried >= 20) continue; const it_ = boise.getInterior(b); if (!it_.spots.length) continue; tried++;
      const [x, z] = it_.spots[0];
      if (boxClear(x, z, 0, 0.3, 0.3, 0, 0.6, e, true)) indoorOk++;
      expect(boxClear(x, z, 0, 0.3, 0.3, 0, 0.6, e, false)).toBe(false);
      expect(boxClear(x, z, 0, 0.3, 0.3, 0, CONFIG.interior.ceiling + 1, e, true)).toBe(false);   // through the ceiling
    }
    expect(tried).toBe(20); expect(indoorOk).toBeGreaterThanOrEqual(18);
  });
  it('writes nothing and gives the same answer twice', () => {
    const e = env(); const before = JSON.stringify({ others: e.others, actors: e.actors });
    const r1 = boxClear(19, 22.5, 0.3, 2.3, 0.95, 0, 1.5, e), r2 = boxClear(19, 22.5, 0.3, 2.3, 0.95, 0, 1.5, e);
    expect(r1).toBe(r2); expect(JSON.stringify({ others: e.others, actors: e.actors })).toBe(before);
  });
});

describe('bodyAxes', () => {
  it('rows are the right, up and back axes', () => {
    const M = bodyAxes(newBody(0, 0, 0, Math.PI / 2), new Float64Array(9));   // yaw 90 degrees: facing -x
    expect(M[6]).toBeCloseTo(1, 12); expect(M[4]).toBeCloseTo(1, 12); expect(M[2]).toBeCloseTo(-1, 12);   // back = +x, up = +y, right = -z
  });
});
