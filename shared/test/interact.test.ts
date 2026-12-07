import { describe, it, expect } from 'vitest';
import {
  World, CONFIG, buildProvingGround, DENY, VEHICLE_KINDS, type PhysEnv, type InteractCandidate, type InteractTarget, deployPose, pickInteraction, reachFor,
  actorCyl, chassisBox, chassisDef, makeChassis, mulberry32,
} from '@dr/shared';

/**
 * The use key and the deploy rules of shared/src/interact.ts on the proving ground (shared/src/scenes.ts): the Pylon
 * Block (x 145..175, z -125..-95, 40 m), the Crash Wall (x 20..60, z -121..-120, 6 m), the parked cars (z -60, x 25..55),
 * the slalom trees (x -40), open asphalt around (0, 250). Course stage 18 adds 2000 random Boise spots checked by an
 * independent overlap test.
 */
const w = new World(buildProvingGround());
const env = (others = [] as ReturnType<typeof chassisBox>[], actors = [] as ReturnType<typeof actorCyl>[]): PhysEnv => ({ world: w, destroyed: new Set(), others, actors });
const out = { x: 0, y: 0, z: 0, yaw: 0 };
const K = (n: string) => VEHICLE_KINDS.indexOf(n as never), name = (r: number) => (r < 0 ? 'ok' : DENY[r]);
const D = CONFIG.deploy.distance;

describe('deployPose', () => {
  it('uses the DENY indices of the protocol table', () => {
    expect(['tooBig', 'blocked', 'indoors', 'cap', 'occupied'].map((n) => DENY.indexOf(n as never))).toEqual([6, 7, 8, 9, 13]);
  });
  it('places the vehicle deploy.distance ahead, on the ground, facing the same way', () => {
    for (const [kind, dist] of [['car', D.car], ['taxi', D.car], ['moto', D.moto], ['heli', D.heli]] as [string, number][]) {
      expect(name(deployPose(K(kind), 0, 250, 1.4, 0, 0, env(), out))).toBe('ok'); expect(out.x + 0).toBe(0); expect([out.y, out.z, out.yaw]).toEqual([0, 250 - dist, 0]);
      expect(name(deployPose(K(kind), 0, 250, 1.4, Math.PI / 2, 0, env(), out))).toBe('ok'); expect(out.x).toBeCloseTo(-dist, 12); expect(out.z).toBeCloseTo(250, 12);
    }
  });
  it("refuses 'tooBig', 'cap', 'indoors', 'blocked', 'occupied', each on its own", () => {
    const k = K('car');
    expect(name(deployPose(k, 0, 250, 1.5, 0, 0, env(), out))).toBe('tooBig'); expect(name(deployPose(k, 0, 250, 1.4, 0, 0, env(), out))).toBe('ok');
    expect(name(deployPose(k, 0, 250, 1.4, 0, CONFIG.vehicles.maxLive, env(), out))).toBe('cap'); expect(name(deployPose(k, 0, 250, 1.4, 0, CONFIG.vehicles.maxLive - 1, env(), out))).toBe('ok');
    expect(name(deployPose(k, 160, -110 + D.car, 1.4, 0, 0, env(), out))).toBe('indoors');
    expect(name(deployPose(k, 40, -120.5 + D.car, 1.4, 0, 0, env(), out))).toBe('indoors');   // straddling a 1 m wall
    expect(name(deployPose(k, 40, -60 + D.car, 1.4, 0, 0, env(), out))).toBe('blocked');      // the parked cars
    expect(name(deployPose(k, -40, 81 + D.car, 1.4, 0, 0, env(), out))).toBe('blocked');      // a slalom tree
    expect(name(deployPose(k, 0, -400 + D.car, 1.4, 0, 0, env(), out))).toBe('blocked');      // over the edge of the map
    const taxi = chassisBox(3, makeChassis(chassisDef('taxi'), 0, 250 - D.car, 0.4, env()), chassisDef('taxi'));
    expect(name(deployPose(k, 0, 250, 1.4, 0, 0, env([taxi]), out))).toBe('occupied');
  });
  it('never onto a character of any size, light or heavy (every living character is listed for this test)', () => {
    for (const h of [0.1524, 2.4, 39, 392]) for (const kind of ['car', 'moto', 'heli']) {
      expect(name(deployPose(K(kind), 0, 250, 1.4, 0, 0, env([], [actorCyl(1, 0, 0, 250 - D[kind as 'car'], h)]), out)), `${kind} on a ${h} m character`).toBe('occupied');
    }
    // just clear of a 2.4 m character's side: accepted; 2 cm closer: refused (footprint grown by deploy.clearance)
    const a = actorCyl(1, 0, 0, 0, 2.4), d = chassisDef('car'), side = d.hx * (1 + CONFIG.deploy.clearance) + a.r;
    expect(name(deployPose(K('car'), 0, 250, 1.4, 0, 0, env([], [{ ...a, x: side + 0.01, z: 250 - D.car }]), out))).toBe('ok');
    expect(name(deployPose(K('car'), 0, 250, 1.4, 0, 0, env([], [{ ...a, x: side - 0.02, z: 250 - D.car }]), out))).toBe('occupied');
  });
  it('checks in the order tooBig, cap, indoors, blocked, occupied', () => {
    const k = K('car'), all = env([chassisBox(3, makeChassis(chassisDef('taxi'), 160, -110, 0, env()), chassisDef('taxi'))], [actorCyl(1, 160, 0, -110, 2.4)]);
    expect(name(deployPose(k, 160, -110 + D.car, 39, 0, 99, all, out))).toBe('tooBig');
    expect(name(deployPose(k, 160, -110 + D.car, 1.4, 0, 99, all, out))).toBe('cap');
    expect(name(deployPose(k, 160, -110 + D.car, 1.4, 0, 0, all, out))).toBe('indoors');
    expect(name(deployPose(k, 40, -60 + D.car, 1.4, 0, 0, env([], [actorCyl(1, 40, 0, -60, 2.4)]), out))).toBe('blocked');
  });
  it('500 random spots on the proving ground: an accepted footprint is free of every building, car, tree and character (checked by sampling it every 5 cm)', () => {
    const rnd = mulberry32(7), people = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => actorCyl(i, -100 + 25 * i, 0, 200 + 10 * (i % 3), [0.1524, 2.4, 39, 392][i % 4]));
    let ok = 0;
    for (let i = 0; i < 500; i++) {
      const x = (rnd() - 0.5) * 500, z = (rnd() - 0.5) * 700, yaw = (rnd() - 0.5) * 6.28, r = deployPose(K('car'), x, z, 1.4, yaw, 0, env([], people), out);
      if (r !== -1) continue; ok++;
      const d = chassisDef('car'), hl = d.hz, hw = d.hx, fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
      // only what could reach the footprint is sampled against (the footprint's circle plus the obstacle's own): the same verdicts, without
      // 2,000 samples x every car and tree on the map through expect (review minor 7: this test took most of a minute)
      const reach = Math.hypot(hl, hw), near = (x: number, z: number, r: number) => Math.hypot(x - out.x, z - out.z) <= reach + r;
      const cars = w.cars.filter((c) => near(c.x, c.z, Math.hypot(c.hu, c.hv))), trees = w.trees.filter((t) => near(t.x, t.z, 0.3)), folk = people.filter((p) => near(p.x, p.z, p.r));
      let bad = '';
      for (let u = -hl; u <= hl + 1e-9; u += 0.05) for (let v = -hw; v <= hw + 1e-9; v += 0.05) {
        const px = out.x + fx * u + rx * v, pz = out.z + fz * u + rz * v;
        if (w.buildingAt(px, pz)) bad ||= `building at ${px}, ${pz}`;
        for (const c of cars) if (Math.abs((px - c.x) * c.ux + (pz - c.z) * c.uz) < c.hu && Math.abs(-(px - c.x) * c.uz + (pz - c.z) * c.ux) < c.hv) bad ||= `car at ${px}, ${pz}`;
        for (const t of trees) if (Math.hypot(px - t.x, pz - t.z) < 0.3) bad ||= `tree at ${px}, ${pz}`;
        for (const p of folk) if (Math.hypot(px - p.x, pz - p.z) < p.r) bad ||= `character at ${px}, ${pz}`;
      }
      expect(bad).toBe('');
    }
    expect(ok).toBeGreaterThan(200);
  });
});

describe('pickInteraction', () => {
  const none = new Set<number>(), t: InteractTarget = { kind: 'item', id: -1, sub: 0, x: 0, y: 0, z: 0, dist: 0 };
  const cand = (kind: InteractCandidate['kind'], id: number, x: number, z: number, sub = 0, y = 1): InteractCandidate => ({ kind, id, sub, x, y, z });
  const pick = (cs: InteractCandidate[], h = 1.7, x = 0, z = 250, yaw = 0, y = 0) => (pickInteraction(x, y, z, h, yaw, cs, w, none, t) ? `${t.kind} ${t.id}.${t.sub}` : 'none');
  it('nearest in reach and in the facing cone; ties by kind, id, sub; the order of the list does not matter', () => {
    expect(pick([])).toBe('none'); expect(pick([cand('seat', 4, 0, 248)])).toBe('seat 4.0'); expect(t.dist).toBeCloseTo(2, 12);
    expect(pick([cand('seat', 4, 0, 248), cand('item', 9, 0, 249)])).toBe('item 9.0');
    const tie = [cand('item', 2, 0, 249), cand('crate', 8, 0, 249), cand('counter', 6, 0, 249), cand('seat', 5, 0, 249, 1), cand('seat', 5, 0, 249, 0), cand('seat', 3, 0, 249, 2)];
    expect(pick(tie)).toBe('seat 3.2'); expect(pick([...tie].reverse())).toBe('seat 3.2'); expect(pick(tie.slice(0, 3))).toBe('counter 6.0'); expect(pick(tie.slice(3, 5))).toBe('seat 5.0');
    expect(pick([cand('seat', 4, 0, 252)])).toBe('none');   // behind
    const c = CONFIG.interact.faceCos, s = Math.sqrt(1 - c * c);
    expect(pick([cand('seat', 4, s * 1.02, 250 - c * 0.98)])).toBe('none'); expect(pick([cand('seat', 4, s * 0.98, 250 - c * 1.02)])).toBe('seat 4.0');
  });
  it('reach grows with size: just inside and just outside reachFor at 0.1524, 2.4, 39 and 392 m', () => {
    for (const h of [0.1524, 2.4, 39, 392]) { const r = reachFor('seat', h); expect(pick([cand('seat', 4, 0, 250 - r * 0.99, 0, h * 0.5)], h)).toBe('seat 4.0'); expect(pick([cand('seat', 4, 0, 250 - r * 1.01, 0, h * 0.5)], h)).toBe('none'); }
  });
  it('line of sight from the chest: a wall in between hides a seat, the nearer hidden one loses to a farther visible one, a giant reaches over', () => {
    expect(pick([cand('seat', 4, 40, -121.8)], 1.7, 40, -119.4)).toBe('none');
    expect(pick([cand('seat', 4, 40, -121.8), cand('item', 7, 41.5, -119.9, 0, 0.5)], 1.7, 40, -119.4, -1.2)).toBe('item 7.0');
    expect(pick([cand('seat', 4, 40, -125, 0, 1)], 39, 40, -110)).toBe('seat 4.0');
    expect(pick([cand('seat', 4, 160, -19.5, 0, 13)], 1.7, 160, -21, Math.PI, 0)).toBe('none'); expect(pick([cand('seat', 4, 160, -19.5, 0, 13)], 1.7, 160, -21, Math.PI, 12)).toBe('seat 4.0');
  });
});
