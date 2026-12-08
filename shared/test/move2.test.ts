import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, World, type MapData, type MapBuilding, type InputCmd, type MoveState2, MODE, MM, DT, makeMoveState, emptyInput, newMoveOut, newMoveContact,
  stepPlayer2, probeCircle, applyKnock, knockBraced, packMove, inertiaScale, playerSpeed, playerRadius, sprintSpeed, kneeHeight, stepHeight, mulberry32, dsin, dcos, SURFACE_KINDS,
} from '@dr/shared';

/**
 * Movement v2 (Build 2), the rules: every transition of the state diagram in sim.ts and every refusal, each at the
 * four contract sizes. The worlds are built here and scaled to the character, so "a wall" is a wall at six inches and
 * at 392 m. The real maps, the fuzzing and determinism are in move2world.test.ts.
 */
const HEIGHTS = [0.1524, 2.4, 39, 392];
const M = CONFIG.move, R = M.roll, DV = M.dive, T = M.trip, D = M.down, S = M.stamina, K = M.knock;
/** The longest knockdown: down and the get-up after it together fill at most knock.maxDownInWindow states. */
const CAP = Math.min(D.maxTicks, K.maxDownInWindow - M.getupTicks), BRACE = M.getupTicks + Math.max(K.bracedTicks, K.windowTicks - K.maxDownInWindow);
const NONE = new Set<number>();
const rect = (x0: number, z0: number, x1: number, z1: number): number[] => [x0, z0, x1, z0, x1, z1, x0, z1];
const mapOf = (buildings: MapBuilding[]): MapData => ({
  meta: { name: 't', radius: 100000, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings, roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[0, 0, 0]],
});
const OPEN = new World(mapOf([]));
/** Length unit of a test world for a character of height h: big next to its radius and to what it runs in a second. */
const unit = (h: number) => Math.max(playerSpeed(h), 4 * playerRadius(h));
/** One block of the given height north of the line z = 0 (its south face IS z = 0), wide and deep enough for every test at that size. */
const wallWorld = (h: number, top: number) => new World(mapOf([{ h: top, c: 'office', p: rect(-20 * unit(h), -4 * unit(h), 20 * unit(h), 0) }]));
const TALL = (h: number) => 10 * h, LOW = (h: number) => 0.2 * h;   // a wall; a top between stepHeight (0.12 h) and kneeHeight (0.28 h)

const out = newMoveOut();
const step = (p: MoveState2, w: World, i: Partial<InputCmd> = {}) => { stepPlayer2(p, { ...emptyInput(), ...i }, DT, w, NONE, undefined, out); return out; };
const steps = (p: MoveState2, w: World, n: number, i: Partial<InputCmd> = {}) => { for (let k = 0; k < n; k++) step(p, w, i); };
const at = (h: number, x = 0, z = 0): MoveState2 => { const p = makeMoveState(h); p.x = x; p.z = z; return p; };
const speed = (p: MoveState2) => Math.sqrt(p.vx * p.vx + p.vz * p.vz);
const FWD = { my: 1 }, SPRINT = { my: 1, sprint: true };
/** Time to reach the run and to stop from it at this size, s; steps that take a standing body to k x playerSpeed, and a few more. */
const AT = (h: number) => M.accelTime * inertiaScale(h), BT = (h: number) => M.brakeTime * inertiaScale(h);
const UP = (h: number, k = 1) => Math.ceil((k * AT(h)) / DT) + 3;
/** A character that has been sprinting north long enough to dive (run up in the open), put `gap` metres short of touching the line z = 0. */
function sprinter(h: number, gap: number): MoveState2 {
  const p = at(h); steps(p, OPEN, Math.max(30, UP(h, M.sprintMult)), SPRINT);
  p.x = 0; p.z = playerRadius(h) + gap; return p;
}
const each = (name: string, fn: (h: number, ps: number, r: number) => void) => { for (const h of HEIGHTS) it(`${name} [h = ${h}]`, () => fn(h, playerSpeed(h), playerRadius(h))); };

describe('walking: weight and inertia', () => {
  each('stands still when nothing is asked', (h) => {
    const p = at(h, 3, 4); steps(p, OPEN, 100);
    expect([p.x, p.z, p.vx, p.vz, p.moving, p.stam, p.mode, p.mt]).toEqual([3, 4, 0, 0, 0, 1, MODE.normal, 0]); expect(p.ph).toBe(100 & 63); expect(out.started).toBe(-1); expect(out.hit.kind).toBe('none');
  });
  each('reaches playerSpeed in accelTime x inertiaScale, in a straight line, and never overshoots', (h, ps) => {
    const p = at(h); const n = Math.ceil(AT(h) / DT - 1e-9);
    for (let k = 1; k <= n + 5; k++) {
      step(p, OPEN, FWD);
      expect(speed(p) / ps).toBeCloseTo(Math.min(1, (k * DT) / AT(h)), 12); expect(p.vx).toBeCloseTo(0, 12); expect(p.vz).toBeLessThan(0); // yaw 0 faces -z
    }
    expect(speed(p)).toBe(ps); expect(p.moving).toBeCloseTo(1, 12); expect(n).toBe({ 0.1524: 3, 2.4: 7, 39: 20, 392: 48 }[h]);
  });
  it('inertiaScale: speeding up and stopping take the same number of body lengths at every size', () => {
    const P = CONFIG.player;
    for (const h of HEIGHTS) {
      expect(inertiaScale(h)).toBeCloseTo(Math.pow(h / P.refHeight, 1 - P.speedExponent), 12);                    // below player.maxSpeed
      expect((playerSpeed(h) * AT(h)) / h).toBeCloseTo((P.runSpeed * M.accelTime) / P.refHeight, 12);              // the distance of a linear speed-up, in body lengths
      const p = at(h); steps(p, OPEN, UP(h), FWD); const z0 = p.z; while (speed(p) > 0) step(p, OPEN);
      expect((z0 - p.z) / h).toBeGreaterThan(0.2 * (P.runSpeed * M.brakeTime) / P.refHeight); expect((z0 - p.z) / h).toBeLessThan(0.5 * (P.runSpeed * M.brakeTime) / P.refHeight); // a stop from a run: the same few tenths of a body length (give or take a tick at six inches)
    }
    expect(inertiaScale(1000)).toBeGreaterThan(Math.pow(1000 / P.refHeight, 1 - P.speedExponent));               // past player.maxSpeed the speed stops growing, the mass does not
  });
  each('stops dead in brakeTime once the stick is released, a little further on', (h, ps) => {
    const p = at(h); steps(p, OPEN, UP(h), FWD); const z0 = p.z; let n = 0;
    while (speed(p) > 0) { step(p, OPEN); n++; expect(n).toBeLessThan(UP(h)); }
    expect(n).toBe(Math.ceil(BT(h) / DT - 1e-9)); expect(p.vx === 0 && p.vz === 0).toBe(true);
    const slid = z0 - p.z; expect(slid).toBeGreaterThan(0); expect(slid).toBeLessThan(ps * BT(h) * 0.5); // less than the triangle under a linear stop
    const zRest = p.z; steps(p, OPEN, 10); expect(p.z).toBe(zRest);
  });
  each('the wish direction is the stick turned by the look yaw, as in v1', (h, ps) => {
    for (const [yaw, mx, my] of [[0, 0, 1], [0.7, 0, 1], [2.1, 1, 0], [-1.3, -1, 0], [3.9, 0.6, -0.8], [1.2, 1, 1]]) {
      const p = at(h); steps(p, OPEN, UP(h, 2), { yaw, mx, my }); const k = Math.min(1, 1 / Math.hypot(mx, my));
      expect(p.vx / ps).toBeCloseTo((Math.cos(yaw) * mx - Math.sin(yaw) * my) * k, 12); expect(p.vz / ps).toBeCloseTo((-Math.sin(yaw) * mx - Math.cos(yaw) * my) * k, 12); expect(p.yaw).toBe(yaw);
    }
  });
  each('a quarter turn and a reversal take time: the body carries its momentum', (h, ps) => {
    const p = at(h); steps(p, OPEN, UP(h), FWD); step(p, OPEN, { mx: 1 });
    expect(p.vz).toBeLessThan(-0.5 * ps); expect(p.vx).toBeGreaterThan(0); expect(p.vx).toBeLessThan(0.5 * ps); // still mostly going north one tick later
    let n = 1; while (!(p.vx === ps && p.vz === 0)) { step(p, OPEN, { mx: 1 }); n++; expect(n).toBeLessThan(UP(h, 2)); }
    expect(n).toBe(Math.ceil((Math.SQRT2 * AT(h)) / DT - 1e-9));                // the velocity change is sqrt(2) x playerSpeed
    n = 0; while (!(p.vx === -ps)) { step(p, OPEN, { mx: -1 }); n++; expect(n).toBeLessThan(UP(h, 3)); }
    expect(n).toBe(Math.ceil((2 * AT(h)) / DT - 1e-9));
  });
  each('sneak, the speed multiplier and MM.rooted', (h, ps) => {
    let p = at(h); steps(p, OPEN, UP(h), { my: 1, sneak: true }); expect(speed(p)).toBeCloseTo(ps * CONFIG.player.sneakFactor, 12);
    p = at(h); p.spd = 0.5; steps(p, OPEN, UP(h), FWD); expect(speed(p)).toBeCloseTo(ps * 0.5, 12);
    p.mods |= MM.rooted; steps(p, OPEN, UP(h), SPRINT); expect(speed(p)).toBe(0); const z = p.z; steps(p, OPEN, 10, SPRINT); expect(p.z).toBe(z); expect(p.sprintT).toBe(0);
    p.mods = 0; p.spd = 1; steps(p, OPEN, UP(h), FWD); expect(speed(p)).toBe(ps);
  });
  each('a body wading up a slot too narrow for it to the world edge stops one radius inside the edge (the wade is clamped like any move)', (h, ps, r) => {
    const R = 60 * r, w = new World({ ...mapOf([{ h: TALL(h), c: 'office', p: rect(-6 * r, R - 10 * r, -0.3 * r, R + 2 * r) }, { h: TALL(h), c: 'office', p: rect(0.3 * r, R - 10 * r, 6 * r, R + 2 * r) }]), meta: { ...mapOf([]).meta, radius: R } });
    const p = at(h, 0, R - 9 * r); let worst = -Infinity;
    for (let t = 0; t < 400; t++) { step(p, w, { ...SPRINT, yaw: Math.PI }); worst = Math.max(worst, Math.hypot(p.x, p.z) - (R - r)); }
    expect(worst).toBeLessThanOrEqual(1e-9 * r); expect(p.z).toBeCloseTo(R - r, 6); // it got there: the slot (0.6 r wide) let it wade all the way
  });
  each('walks up to a wall and stays outside it; a wall met at an angle is slid along', (h, ps, r) => {
    const w = wallWorld(h, TALL(h)); let p = at(h, 0, r + ps * 0.5); steps(p, w, 30 + UP(h), FWD);
    expect(p.z).toBeGreaterThanOrEqual(r - 1e-9); expect(p.z).toBeLessThan(r + 0.03 * h); expect(out.hit.kind).toBe('building'); expect(out.hit.id).toBe(0); expect(out.hit.nz).toBeCloseTo(1, 12); expect(out.hit.top).toBe(TALL(h));
    expect(out.trip).toBe(false); expect(out.slam).toBe(0); expect(p.mode).toBe(MODE.normal); // walking into a wall is no event
    p = at(h, 0, r + ps * 0.5); steps(p, w, 60 + 16 * UP(h), { my: 1, yaw: 0.8 }); // the part of the wish along the wall converges geometrically: the push into it takes most of each tick's change
    expect(p.z).toBeGreaterThanOrEqual(r - 1e-9); expect(p.x).toBeLessThan(-ps); expect(p.vx).toBeCloseTo(-Math.sin(0.8) * ps, 9); expect(Math.abs(p.vz)).toBeLessThan(0.3 * ps);
  });
});

describe('sprint and stamina', () => {
  each('sprint is sprintMult x playerSpeed, drains stamina and counts sprintT', (h, ps) => {
    const n = UP(h, M.sprintMult), p = at(h); steps(p, OPEN, n, SPRINT);
    expect(speed(p)).toBeCloseTo(sprintSpeed(h), 9); expect(speed(p) / ps).toBeCloseTo(Math.min(M.sprintMult, CONFIG.player.maxSpeed / ps), 9);
    expect(p.stam).toBeCloseTo(1 - n * S.sprintPerSec * DT, 12); expect(p.sprintT).toBe(n); expect(p.stamT).toBe(S.regenDelayTicks);
    steps(p, OPEN, 300, SPRINT); expect(p.sprintT).toBeLessThanOrEqual(255);
  });
  each('refusals: no sprint without the forward stick, while sneaking, rooted, exhausted or latched', (h, ps) => {
    const no = (i: Partial<InputCmd>, prep?: (p: MoveState2) => void) => { const p = at(h); prep?.(p); const s0 = p.stam; steps(p, OPEN, 20, { sprint: true, ...i }); expect(speed(p)).toBeLessThanOrEqual(ps * (1 + 1e-12)); expect(p.sprintT).toBe(0); expect(p.stam).toBeGreaterThanOrEqual(s0); };
    no({ mx: 1 }); no({ my: -1 }); no({ mx: 1, my: 0.4 }); no({ my: 1, sneak: true }); no({ my: 1 }, (p) => { p.mods |= MM.rooted; });
    no({ my: 1 }, (p) => { p.stam = 0; p.mods |= MM.noSprint; }); no({ my: 1 }, (p) => { p.stam = 0.05; p.mods |= MM.noSprint; }); no({}); // empty is always latched: the step that empties it sets the bit
    const n = UP(h, M.sprintMult), p = at(h); steps(p, OPEN, n, { mx: 1, my: 1, sprint: true }); expect(p.sprintT).toBe(n); expect(speed(p)).toBeCloseTo(sprintSpeed(h), 9); // the forward diagonal sprints
  });
  each('stamina regenerates exactly regenDelayTicks after the last drain, up to 1', (h) => {
    const p = at(h); steps(p, OPEN, 60, SPRINT); const s0 = p.stam;
    for (let k = 1; k < S.regenDelayTicks; k++) { step(p, OPEN, FWD); expect(p.stam).toBe(s0); }
    step(p, OPEN, FWD); expect(p.stam).toBeCloseTo(s0 + S.regenPerSec * DT, 12);
    steps(p, OPEN, 400, FWD); expect(p.stam).toBe(1);
  });
  each('running dry latches noSprint until stamina is back above exhaustedUntil', (h, ps) => {
    const p = at(h); let n = 0; while (!(p.mods & MM.noSprint)) { step(p, OPEN, SPRINT); n++; expect(n).toBeLessThan(400); }
    expect(n).toBe(Math.ceil(1 / (S.sprintPerSec * DT) - 1e-9)); expect(p.stam).toBe(0);
    let latched = 0;
    while (p.mods & MM.noSprint) { step(p, OPEN, SPRINT); latched++; expect(p.sprintT).toBe(0); if (p.mods & MM.noSprint) expect(p.stam).toBeLessThanOrEqual(S.exhaustedUntil); expect(latched).toBeLessThan(200); }
    expect(p.stam).toBeGreaterThan(S.exhaustedUntil); expect(p.stam).toBeLessThan(S.exhaustedUntil + S.regenPerSec * DT + 1e-12);
    expect(latched).toBe(S.regenDelayTicks + Math.floor(S.exhaustedUntil / (S.regenPerSec * DT))); // the delay (its last step already regenerates), then up past exhaustedUntil expect(speed(p)).toBe(ps); // it slowed to a run meanwhile
    step(p, OPEN, SPRINT); expect(p.sprintT).toBe(1);                              // and may sprint again
  });
  each('the energy drink bit: faster sprint, half the drain', (h, ps) => {
    const E = CONFIG.effects.energy, n = UP(h, M.sprintMult * E.sprintMult), p = at(h); p.mods |= MM.energy; steps(p, OPEN, n, SPRINT);
    expect(speed(p)).toBeCloseTo(Math.min(CONFIG.player.maxSpeed, ps * M.sprintMult * E.sprintMult), 9); expect(p.stam).toBeCloseTo(1 - n * S.sprintPerSec * E.staminaDrainMult * DT, 12);
  });
});

describe('dodge roll', () => {
  each('lasts exactly roll.ticks, along the stick or straight ahead, at speedFrac, and costs stamina', (h, ps) => {
    for (const [mx, my, yaw] of [[0, 0, 0], [1, 0, 0], [-1, 0, 0.9], [0, -1, 2.2], [0.2, 0.1, 1.1]]) {
      const p = at(h); step(p, OPEN, { roll: true, mx, my, yaw });
      expect(p.mode).toBe(MODE.roll); expect(out.started).toBe(MODE.roll); expect(p.mt).toBe(R.ticks); expect(p.stam).toBeCloseTo(1 - R.cost, 12); expect(p.stamT).toBe(S.regenDelayTicks); expect(p.rollBuf).toBe(0);
      const lean = Math.hypot(mx, my) >= R.stickMin; const wx = lean ? (Math.cos(yaw) * mx - Math.sin(yaw) * my) / Math.hypot(mx, my) : -Math.sin(yaw), wz = lean ? (-Math.sin(yaw) * mx - Math.cos(yaw) * my) / Math.hypot(mx, my) : -Math.cos(yaw);
      expect(Number.isInteger(p.dirQ)).toBe(true); expect(speed(p)).toBeCloseTo(ps * R.speedFrac, 9);
      expect(p.vx / speed(p)).toBeCloseTo(wx, 2); expect(p.vz / speed(p)).toBeCloseTo(wz, 2);                 // within the 1/1024 rad the heading is rounded to
      expect(p.vx / speed(p)).toBeCloseTo(-dsin(p.dirQ / 1024), 12); expect(p.vz / speed(p)).toBeCloseTo(-dcos(p.dirQ / 1024), 12);
      const vx = p.vx, vz = p.vz, x0 = p.x - p.vx * DT, z0 = p.z - p.vz * DT; let states = 1;
      for (;;) { step(p, OPEN, { mx: -my, my: mx, yaw: yaw + 2, sprint: true }); if (p.mode !== MODE.roll) break; states++; expect(p.vx).toBe(vx); expect(p.vz).toBe(vz); expect(out.started).toBe(-1); } // steering does nothing: the heading is locked
      expect(states).toBe(R.ticks); expect(out.started).toBe(MODE.normal); expect(p.rollCd).toBe(R.cooldownTicks);
      expect(Math.hypot(p.x - x0, p.z - z0)).toBeGreaterThan(R.ticks * DT * ps * R.speedFrac * 0.999);
    }
  });
  it('covers about two body lengths at 2.4 m', () => {
    const p = at(2.4); step(p, OPEN, { roll: true }); while (p.mode === MODE.roll) step(p, OPEN, FWD);
    expect(-p.z / 2.4).toBeGreaterThan(1.8); expect(-p.z / 2.4).toBeLessThan(2.3);
  });
  each('carries its momentum out: back to a run over several ticks, and no sprint during the recovery', (h, ps) => {
    const p = at(h); step(p, OPEN, { roll: true }); while (p.mode === MODE.roll) step(p, OPEN, SPRINT);
    const dec = (ps * DT) / AT(h); expect(speed(p)).toBeCloseTo(Math.max(ps, ps * R.speedFrac - dec), 9); expect(speed(p)).toBeGreaterThan(ps); // first normal step: still faster than a run, slowing at the body's rate
    for (let k = 1; k < R.recoveryTicks; k++) { step(p, OPEN, SPRINT); expect(p.sprintT).toBe(0); expect(speed(p)).toBeCloseTo(Math.max(ps, ps * R.speedFrac - (k + 1) * dec), 9); } // no sprint during the recovery
    step(p, OPEN, SPRINT); expect(p.sprintT).toBe(1);
  });
  each('a roll or a dive started faster than its speedFrac keeps the speed it already carries along its heading (energy-drink sprint)', (h, ps) => {
    const E = CONFIG.effects.energy, v = Math.min(CONFIG.player.maxSpeed, ps * M.sprintMult * E.sprintMult);
    for (const dive of [false, true]) {
      const p = at(h); p.mods = MM.energy; steps(p, OPEN, Math.max(DV.minSprintTicks + 1, UP(h, M.sprintMult * E.sprintMult)), SPRINT); expect(speed(p)).toBeCloseTo(v, 9);
      if (!dive) p.sprintT = 0;
      step(p, OPEN, { ...SPRINT, roll: true }); expect(p.mode).toBe(dive ? MODE.dive : MODE.roll);
      expect(speed(p) / v).toBeCloseTo(1, 5); if (v < CONFIG.player.maxSpeed) expect(speed(p)).toBeGreaterThan(ps * (dive ? DV.speedFrac : R.speedFrac) * 1.1); // the heading is rounded to 1/1024 rad
    }
  });
  each('cooldown: the next roll starts exactly cooldownTicks after the last one ended', (h) => {
    const p = at(h); step(p, OPEN, { roll: true }); while (p.mode === MODE.roll) step(p, OPEN, { roll: true });
    let n = 0; do { step(p, OPEN, { roll: true }); n++; expect(n).toBeLessThan(50); } while (p.mode !== MODE.roll);
    expect(n).toBe(R.cooldownTicks);
  });
  each('input buffer: a press up to bufferTicks early still rolls, an earlier one does not', (h) => {
    for (let early = 0; early <= R.bufferTicks + 2; early++) {
      const p = at(h); step(p, OPEN, { roll: true }); while (p.mode === MODE.roll) step(p, OPEN);   // now in the first normal step; a roll may start cooldownTicks steps on
      for (let j = 1; j <= R.cooldownTicks + 3; j++) {
        step(p, OPEN, { roll: j === R.cooldownTicks - early });
        if (early <= R.bufferTicks) expect(p.mode === MODE.roll, `early ${early} step ${j}`).toBe(j >= R.cooldownTicks);
        else expect(p.mode).toBe(MODE.normal);
        if (p.mode === MODE.roll && j === R.cooldownTicks) expect(p.mt).toBe(R.ticks);
        if (p.mode === MODE.roll && j > R.cooldownTicks + 2) break;
      }
    }
  });
  each('refusals: no stamina, rooted, rampaging; the request stays buffered and expires', (h) => {
    const regen = S.regenPerSec * DT;
    let p = at(h); p.stam = R.cost - 20 * regen; step(p, OPEN, { roll: true }); expect(p.mode).toBe(MODE.normal); expect(p.rollBuf).toBe(R.bufferTicks + 1); expect(p.stam).toBeCloseTo(R.cost - 19 * regen, 12); // nothing was paid
    steps(p, OPEN, R.bufferTicks); expect(p.mode).toBe(MODE.normal); expect(p.rollBuf).toBe(1); step(p, OPEN); expect(p.rollBuf).toBe(0);
    p.stam = 1; steps(p, OPEN, 5); expect(p.mode).toBe(MODE.normal);                                                                              // expired: stamina coming back later starts nothing
    p = at(h); p.stam = R.cost - 2.5 * regen; step(p, OPEN, { roll: true }); steps(p, OPEN, 2); expect(p.mode).toBe(MODE.normal);                  // still short in the third step (stamina is checked before it regenerates)
    step(p, OPEN); expect(p.mode).toBe(MODE.roll); expect(p.stam).toBeCloseTo(0.5 * regen, 12);                                                   // the buffered press goes through as soon as the stamina is there
    p = at(h); p.stam = R.cost; step(p, OPEN, { roll: true }); expect(p.mode).toBe(MODE.roll); expect(p.stam).toBe(0); expect(p.mods & MM.noSprint).toBe(MM.noSprint); // the last of it: allowed, and now exhausted
    p = at(h); p.mods |= MM.rooted; step(p, OPEN, { roll: true }); expect(p.mode).toBe(MODE.normal);
    p.mods = 0; step(p, OPEN); expect(p.mode).toBe(MODE.roll);                                                                                     // rooted for one step only: the buffered press goes through
    p = at(h); step(p, OPEN, { roll: true, rampage: true });
    if (h >= CONFIG.rampage.minHeight) { expect(p.mode).toBe(MODE.normal); expect(p.rampage).toBe(true); } else { expect(p.mode).toBe(MODE.roll); expect(p.rampage).toBe(false); }
  });
  each('refused in cover: the press waits in the buffer and goes through once the character has left the wall', (h, _, r) => {
    const w = wallWorld(h, TALL(h)), p = at(h, 0, r + 0.1 * h); step(p, w, { cover: true }); expect(p.cover).not.toBe(null);
    step(p, w, { cover: true, roll: true }); expect(p.mode).toBe(MODE.normal); expect(p.cover).not.toBe(null); expect(p.stam).toBe(1); expect(p.rollBuf).toBe(R.bufferTicks + 1);
    step(p, w, { cover: true }); expect(p.mode).toBe(MODE.normal);
    step(p, w); expect(p.mode).toBe(MODE.normal); expect(p.cover).toBe(null);               // the step that lets go of the wall: transitions come before cover
    step(p, w); expect(p.mode).toBe(MODE.roll); expect(out.started).toBe(MODE.roll);
  });
  each('a wall stops it: rollBlocked once, with the closing speed, and never through', (h, ps, r) => {
    const w = wallWorld(h, TALL(h)); const p = at(h, 0, r + ps * R.speedFrac * DT * 5.5); let blocked = 0, slam = 0;
    step(p, w, { roll: true }); if (out.rollBlocked) blocked++;
    while (p.mode === MODE.roll) { step(p, w); if (out.rollBlocked) { blocked++; slam = out.slam; expect(out.hit.kind).toBe('building'); } expect(p.z).toBeGreaterThanOrEqual(r - 1e-9); }
    expect(blocked).toBe(1); expect(slam).toBeCloseTo(ps * R.speedFrac, 9); expect(p.z).toBeLessThan(r + 0.03 * h); expect(speed(p)).toBe(0); expect(p.mode).toBe(MODE.normal);
    // a glancing one is not "blocked": it slides along and keeps the speed along the wall
    const q = at(h, 0, r + ps * R.speedFrac * DT * 2); step(q, w, { roll: true, yaw: 1.2 }); let any = false; while (q.mode === MODE.roll) { step(q, w); any ||= out.rollBlocked; expect(q.z).toBeGreaterThanOrEqual(r - 1e-9); }
    expect(any).toBe(false); expect(Math.cos(1.2) * R.speedFrac).toBeLessThan(R.blockedFrac); expect(-q.x).toBeGreaterThan(R.ticks * DT * ps * R.speedFrac * Math.sin(1.2) * 0.95);
  });
});

describe('dive', () => {
  each('needs a sprint of minSprintTicks and dive.cost; airTicks ballistic, slideTicks under friction, then the get-up', (h, ps) => {
    const p = at(h); steps(p, OPEN, DV.minSprintTicks - 1, SPRINT); const q = { ...p };
    step(p, OPEN, { ...SPRINT, roll: true }); expect(p.mode).toBe(MODE.roll);                              // one tick short of a dive: it rolls
    steps(q, OPEN, 1, SPRINT); const s0 = q.stam - S.sprintPerSec * 0; step(q, OPEN, { ...SPRINT, roll: true });
    expect(q.mode).toBe(MODE.dive); expect(out.started).toBe(MODE.dive); expect(q.mt).toBe(DV.airTicks + DV.slideTicks); expect(q.stam).toBeCloseTo(s0 - DV.cost, 12); expect(q.sprintT).toBe(0);
    const v0 = speed(q); expect(v0).toBeCloseTo(Math.min(CONFIG.player.maxSpeed, ps * DV.speedFrac), 9); expect(q.vx).toBeCloseTo(0, 9); expect(q.vz).toBeLessThan(0);
    for (let k = 1; k < DV.airTicks; k++) { step(q, OPEN, { mx: 1 }); expect(q.mode).toBe(MODE.dive); expect(speed(q)).toBe(v0); }
    for (let k = 1; k <= DV.slideTicks; k++) { step(q, OPEN); expect(q.mode).toBe(MODE.dive); expect(speed(q)).toBeCloseTo(Math.max(0, v0 - k * D.frictionFrac * ps * DT), 9); }
    step(q, OPEN); expect(q.mode).toBe(MODE.getup); expect(out.started).toBe(MODE.getup); expect(q.mt).toBe(M.getupTicks); expect(q.rollCd).toBe(R.cooldownTicks); expect(knockBraced(q)).toBe(false);
    for (let k = 1; k < M.getupTicks; k++) { step(q, OPEN, SPRINT); expect(q.mode).toBe(MODE.getup); }
    expect(speed(q)).toBe(0); step(q, OPEN, SPRINT); expect(q.mode).toBe(MODE.normal); expect(out.started).toBe(MODE.normal);
  });
  each('without the stamina for a dive it rolls instead', (h) => {
    const p = at(h); steps(p, OPEN, DV.minSprintTicks + 2, SPRINT); p.stam = DV.cost - 0.01; step(p, OPEN, { ...SPRINT, roll: true }); expect(p.mode).toBe(MODE.roll);
  });
  each('slam thresholds: below stunFrac nothing, then stun, then knocked out; MoveOut.slam carries the closing speed', (h, ps, r) => {
    const w = wallWorld(h, TALL(h));
    const hitAt = (frac: number) => { const p = at(h, 0, r + 0.001 * h); p.mode = MODE.dive; p.mt = DV.airTicks + DV.slideTicks - 2; p.vz = -frac * ps; step(p, w); return p; };
    let p = hitAt(DV.stunFrac - 0.02); expect(p.mode).toBe(MODE.dive); expect(out.slam).toBeCloseTo((DV.stunFrac - 0.02) * ps, 9); expect(out.started).toBe(-1); expect(p.vz).toBeCloseTo(0, 9);
    p = hitAt(M.impactFrac - 0.02); expect(out.slam).toBe(0); expect(out.hit.kind).toBe('building');                         // a touch, not an impact
    p = hitAt(DV.stunFrac + 0.02); expect(p.mode).toBe(MODE.stun); expect(out.started).toBe(MODE.stun); expect(p.mt).toBe(DV.stunTicks); expect(out.slam).toBeCloseTo((DV.stunFrac + 0.02) * ps, 9);
    expect(p.vz).toBeCloseTo(DV.bounce * (DV.stunFrac + 0.02) * ps, 9);                                                       // thrown back off the wall
    let n = 1; for (;;) { step(p, w, SPRINT); if (p.mode !== MODE.stun) break; n++; expect(out.started).toBe(-1); }
    expect(n).toBe(DV.stunTicks); expect(p.mode).toBe(MODE.normal); expect(p.z).toBeGreaterThanOrEqual(r - 1e-9);
    p = hitAt(DV.koFrac - 0.02); expect(p.mode).toBe(MODE.stun);
    p = hitAt(DV.koFrac + 0.02); expect(p.mode).toBe(MODE.ko); expect(out.started).toBe(MODE.ko); expect(p.mt).toBe(DV.koTicks); expect(out.slam).toBeCloseTo((DV.koFrac + 0.02) * ps, 9);
    expect(applyKnock(p, ps, 0, 60)).toBe(false);                                                                             // already knocked out
    n = 1; for (;;) { step(p, w, { ...SPRINT, roll: true }); if (p.mode !== MODE.ko) break; n++; }
    expect(n).toBe(DV.koTicks); expect(p.mode).toBe(MODE.getup); expect(knockBraced(p)).toBe(false); steps(p, w, M.getupTicks); expect(p.mode).toBe(MODE.normal);
  });
  each('a real running dive: square into a wall knocks out, at 45 degrees stuns, at 70 glances off; never through', (h, ps, r) => {
    const w = wallWorld(h, TALL(h)); const vDive = Math.min(CONFIG.player.maxSpeed, ps * DV.speedFrac);
    const run = (yaw: number) => {
      const p = sprinter(h, vDive * Math.cos(yaw) * DT * 6); let slam = 0, mode = -1; // six ticks of flight from the wall whatever the angle
      step(p, w, { ...SPRINT, yaw, roll: true }); expect(p.mode).toBe(MODE.dive);
      for (let k = 0; k < 80; k++) { step(p, w, { yaw }); if (out.slam > slam) slam = out.slam; if (out.started === MODE.stun || out.started === MODE.ko) mode = out.started; expect(p.z).toBeGreaterThanOrEqual(r - 1e-9); }
      return { slam, mode, p };
    };
    let a = run(0); expect(a.mode).toBe(MODE.ko); expect(a.slam).toBeCloseTo(vDive, 6); expect(vDive / ps).toBeGreaterThan(DV.koFrac);
    a = run(Math.PI / 4); expect(a.mode).toBe(MODE.stun); expect(a.slam / (vDive * Math.cos(Math.PI / 4))).toBeCloseTo(1, 2); // the heading is rounded to 1/1024 rad
    a = run(1.22); expect(a.mode).toBe(-1); expect(a.slam / (vDive * Math.cos(1.22))).toBeCloseTo(1, 2); expect(a.slam).toBeGreaterThan(M.impactFrac * ps); expect(a.p.x).toBeLessThan(-vDive * DT * 10);
  });
});

describe('tripping', () => {
  each('only an obstacle between step and knee height trips, only at speed; it keeps keepFrac of the velocity', (h, ps, r) => {
    const tripAt = (top: number, i: Partial<InputCmd>, prep?: (p: MoveState2) => void) => {
      const w = wallWorld(h, top); const p = sprinter(h, ps * DT * 3); prep?.(p); let tripped = false;
      for (let k = 0; k < 12 && !tripped; k++) { const v = speed(p); step(p, w, i); tripped = out.trip; if (tripped) { expect(out.started).toBe(MODE.down); expect(speed(p)).toBeLessThanOrEqual(v * T.keepFrac + 1e-9); } if (!i.rampage) expect(p.z).toBeGreaterThanOrEqual(r - 1e-9); }
      return { tripped, p };
    };
    expect(tripAt(LOW(h), SPRINT).tripped).toBe(true);
    expect(tripAt(stepHeight(h), SPRINT).tripped).toBe(true); expect(tripAt(kneeHeight(h), SPRINT).tripped).toBe(true);           // both ends count
    expect(tripAt(stepHeight(h) * 0.99, SPRINT).tripped).toBe(false); expect(tripAt(kneeHeight(h) * 1.01, SPRINT).tripped).toBe(false); expect(tripAt(TALL(h), SPRINT).tripped).toBe(false);
    expect(tripAt(LOW(h), FWD, (p) => { p.vz = -ps; }).tripped).toBe(false);                                                    // at a run: it just stops there
    const slow = (frac: number) => tripAt(LOW(h), SPRINT, (p) => { p.spd = frac / (sprintSpeed(h) / ps); p.vz = -frac * ps; }).tripped;
    expect(slow(T.minSpeedFrac - 0.01)).toBe(false); expect(slow(T.minSpeedFrac + 0.01)).toBe(true);
    if (h >= CONFIG.rampage.minHeight) { const g = tripAt(LOW(h), { ...SPRINT, rampage: true }); expect(g.tripped).toBe(false); expect(g.p.z).toBeLessThan(r * 0.9); expect(g.p.rampage).toBe(true); } // a rampaging giant walks through it (the block is lower than it is)
    const a = tripAt(LOW(h), SPRINT).p; expect(a.mode).toBe(MODE.down); expect(a.mt).toBe(T.downTicks); expect(speed(a)).toBe(0); // square on: it lies at the foot of the obstacle
  });
  each('clipping it at an angle: the body slides on along the obstacle with keepFrac of its speed, and gets up after downTicks', (h, ps, r) => {
    const w = wallWorld(h, LOW(h)); const yaw = 1.0; const p = sprinter(h, ps * DT * 2); p.vx = -Math.sin(yaw) * sprintSpeed(h); p.vz = -Math.cos(yaw) * sprintSpeed(h);
    let n = 0; do { step(p, w, { ...SPRINT, yaw }); n++; expect(n).toBeLessThan(12); } while (!out.trip);
    expect(p.vx).toBeCloseTo(-Math.sin(yaw) * sprintSpeed(h) * T.keepFrac, 9); expect(p.vz).toBeCloseTo(0, 9); expect(p.mt).toBe(T.downTicks);
    let states = 1; const x0 = p.x; for (;;) { step(p, w, { ...SPRINT, yaw }); if (p.mode !== MODE.down) break; states++; expect(out.trip).toBe(false); }
    expect(states).toBe(T.downTicks); expect(p.mode).toBe(MODE.getup); expect(p.x).toBeLessThan(x0); expect(speed(p)).toBe(0); expect(p.z).toBeGreaterThanOrEqual(r - 1e-9);
    // too shallow an angle is sliding along, not clipping
    const q = sprinter(h, ps * DT * 0.5); const y2 = Math.PI / 2 - 0.08; q.vx = -Math.sin(y2) * sprintSpeed(h); q.vz = -Math.cos(y2) * sprintSpeed(h);
    for (let k = 0; k < 20; k++) { step(q, w, { mx: -1, my: 0.0802, yaw: 0 }); expect(out.trip).toBe(false); }
    expect(Math.sin(0.08) * M.sprintMult).toBeLessThan(M.impactFrac);
  });
  each('a roll and a dive trip over it too', (h, ps, r) => {
    const w = wallWorld(h, LOW(h)); let p = at(h, 0, r + ps * R.speedFrac * DT * 3.5); step(p, w, { roll: true }); let n = 0; while (!out.trip) { step(p, w); n++; expect(n).toBeLessThan(10); }
    expect(p.mode).toBe(MODE.down); expect(out.rollBlocked).toBe(false);
    p = sprinter(h, ps * DV.speedFrac * DT * 3.5); step(p, w, { ...SPRINT, roll: true }); expect(p.mode).toBe(MODE.dive); n = 0; while (!out.trip) { step(p, w); n++; expect(n).toBeLessThan(10); }
    expect(p.mode).toBe(MODE.down); expect(out.slam).toBe(0);
  });
});

describe('raised surfaces (kerbs, bumps, ramps): walked over, only their edge trips', () => {
  /** One feature [kind, x, z, angle, hu, hv, top] north of the line z = 0: its south edge IS z = 0, 8 units wide and 4 deep. */
  const surfWorld = (h: number, kind: number, top: number, angle = 0) => {
    const u = unit(h); const m = mapOf([]); m.surf = [[kind, 0, -2 * u, angle, angle ? 2 * u : 4 * u, angle ? 4 * u : 2 * u, top]]; return new World(m);
  };
  const across = (w: World, p: MoveState2, i: Partial<InputCmd>, n = 40) => { let trips = 0; for (let k = 0; k < n; k++) { step(p, w, i); if (out.trip) trips++; expect(out.hit.kind).toBe('none'); } return trips; };
  each('a sprint onto a kerb between step and knee height trips once; nothing is ever pushed back or stopped by one', (h, ps, r) => {
    const pad = (top: number, i: Partial<InputCmd>, prep?: (p: MoveState2) => void) => { const w = surfWorld(h, 0, top), p = sprinter(h, ps * DT * 3); prep?.(p); const z0 = p.z, trips = across(w, p, i); return { trips, p, ran: z0 - p.z }; };
    let a = pad(LOW(h), SPRINT); expect(a.trips).toBe(1); expect(a.p.z).toBeLessThan(r); expect(a.p.mode).not.toBe(MODE.normal); // down and slid on: its body lies across the edge
    expect(pad(stepHeight(h), SPRINT).trips).toBe(1); expect(pad(kneeHeight(h), SPRINT).trips).toBe(1);
    for (const top of [stepHeight(h) * 0.99, kneeHeight(h) * 1.01, TALL(h)]) { a = pad(top, SPRINT); expect(a.trips).toBe(0); expect(a.ran).toBeCloseTo(40 * sprintSpeed(h) * DT, 9); expect(a.p.mode).toBe(MODE.normal); } // over it at full speed: no height yet
    a = pad(LOW(h), FWD, (p) => { p.vz = -ps; }); expect(a.trips).toBe(0); expect(a.ran).toBeCloseTo(40 * ps * DT, 9);           // at a run: stepped up
    a = pad(LOW(h), SPRINT, (p) => { p.z = -2 * unit(h); }); expect(a.trips).toBe(0);                                             // already on it: running across and off the far side is nothing
    a = pad(LOW(h), { roll: true }, (p) => { p.vx = 0; p.vz = 0; p.sprintT = 0; p.z = r + ps * R.speedFrac * DT * 2; }); expect(a.trips).toBe(1); // a roll trips on it too
  });
  each('a ramp trips only where its edge is high enough: never at its low end', (h, ps) => {
    const ramp = (angle: number) => { const w = surfWorld(h, SURFACE_KINDS.indexOf('ramp'), LOW(h) * 1.2, angle), p = sprinter(h, ps * DT * 3); return across(w, p, SPRINT); };
    expect(ramp(-Math.PI / 2)).toBe(0);                    // long axis pointing north: the south edge is its foot, height 0
    expect(ramp(Math.PI / 2)).toBe(1);                     // pointing south: the south edge is its top, 1.2 x LOW: in the trip range
    expect(LOW(h) * 1.2).toBeLessThan(kneeHeight(h));
  });
  each('a rampaging character never trips, not even on a raised edge (the only low obstacle a rampage does not walk through)', (h, ps) => {
    if (h < CONFIG.rampage.minHeight) return;
    const w = surfWorld(h, 0, LOW(h)); let p = sprinter(h, ps * DT * 3); expect(across(w, p, { ...SPRINT, rampage: true })).toBe(0); expect(p.rampage).toBe(true); expect(p.mode).toBe(MODE.normal);
    p = sprinter(h, ps * DT * 3); expect(across(w, p, SPRINT)).toBe(1);                                        // the same run without the rampage trips
  });
  each('a speed bump counts by its crest', (h, ps) => {
    const w = surfWorld(h, SURFACE_KINDS.indexOf('bump'), LOW(h)), p = sprinter(h, ps * DT * 3); expect(across(w, p, SPRINT)).toBe(1);
  });
});

describe('applyKnock and lying on the ground', () => {
  each('knocks down with the launch velocity; slides under friction, stops, gets up exactly on time', (h, ps) => {
    for (const ticks of [1, D.minTicks, 45, D.maxTicks, 999]) {
      const p = at(h); steps(p, OPEN, UP(h), FWD); const want = Math.min(CAP, Math.max(D.minTicks, Math.min(D.maxTicks, ticks)));
      expect(applyKnock(p, 1.5 * ps, 0, ticks)).toBe(true); expect(p.mode).toBe(MODE.down); expect(p.mt).toBe(want); expect([p.vx, p.vz]).toEqual([1.5 * ps, 0]); expect(p.sprintT).toBe(0);
      let states = 1, x = p.x;
      for (;;) {
        step(p, OPEN, { ...SPRINT, roll: true, mx: 1 }); if (p.mode !== MODE.down) break;
        expect(p.vx).toBeCloseTo(Math.max(0, 1.5 * ps - states * D.frictionFrac * ps * DT), 9); expect(p.vz).toBe(0); expect(p.x).toBeGreaterThanOrEqual(x); x = p.x; states++; // input does nothing
      }
      expect(states).toBe(want); expect(p.mode).toBe(MODE.getup); expect(out.started).toBe(MODE.getup); expect(speed(p)).toBe(0);
      expect(p.x).toBeCloseTo((1.5 * ps) ** 2 / (2 * D.frictionFrac * ps), -Math.log10(ps) + 0.5);                              // v^2 / 2a, give or take the time step
      steps(p, OPEN, M.getupTicks - 1); expect(p.mode).toBe(MODE.getup); step(p, OPEN); expect(p.mode).toBe(MODE.normal);
    }
  });
  each('a hard launch stretches the time on the ground to the end of the slide; the launch speed is capped', (h, ps) => {
    const v = Math.min(CONFIG.player.maxSpeed, 4 * ps), p = at(h); expect(applyKnock(p, 0, v, D.minTicks)).toBe(true);
    const stop = Math.ceil(v / (D.frictionFrac * ps * DT)); if (v === 4 * ps) expect(stop).toBeGreaterThan(D.minTicks); expect(p.mt).toBe(Math.max(D.minTicks, stop)); // at 392 m player.maxSpeed caps the launch below that
    while (p.mode === MODE.down) step(p, OPEN); expect(speed(p)).toBeLessThanOrEqual(D.frictionFrac * ps * DT);                    // nobody stands up while still sliding
    const q = at(h); applyKnock(q, 1000 * ps, 0, 30); expect(speed(q)).toBeCloseTo(Math.min(CONFIG.player.maxSpeed, K.maxSpeedFrac * ps), 9); expect(q.mt).toBeLessThanOrEqual(CAP);
  });
  each('refused: MM.braced, knocked out, rampaging, not a number; a refusal changes nothing', (h, ps) => {
    const refused = (prep: (p: MoveState2) => void, vx = ps, ticks = 40) => { const p = at(h); steps(p, OPEN, 5, FWD); prep(p); const before = JSON.stringify(p); expect(applyKnock(p, vx, 0, ticks)).toBe(false); expect(JSON.stringify(p)).toBe(before); };
    refused((p) => { p.mods |= MM.braced; }); refused((p) => { p.mode = MODE.ko; p.mt = 20; }); refused((p) => { p.rampage = true; }); refused((p) => { p.braceT = 3; });
    refused(() => {}, NaN); refused(() => {}, Infinity); refused(() => {}, ps, NaN);
    for (const mode of [MODE.roll, MODE.dive, MODE.stun, MODE.getup, MODE.normal]) { const p = at(h); p.mode = mode; p.mt = mode ? 9 : 0; expect(applyKnock(p, ps, 0, 40)).toBe(true); expect(p.mode).toBe(MODE.down); expect(p.mt).toBe(40); }
  });
  each('after a knockdown the character is braced through the get-up and max(bracedTicks, windowTicks - maxDownInWindow) more', (h, ps) => {
    const p = at(h); applyKnock(p, ps, 0, D.minTicks); let n = 0; while (p.mode === MODE.down) { expect(knockBraced(p)).toBe(false); step(p, OPEN); n++; }
    let braced = 0; while (knockBraced(p)) { expect(applyKnock(p, ps, 0, 60)).toBe(false); step(p, OPEN, braced % 3 ? SPRINT : { roll: true }); braced++; expect(braced).toBeLessThan(400); } // rolling or sprinting does not shed the brace
    expect(braced).toBe(BRACE); expect(BRACE - M.getupTicks).toBeGreaterThanOrEqual(K.windowTicks - K.maxDownInWindow); // standing for at least the rest of a window
    expect(applyKnock(p, ps, 0, 60)).toBe(true);
  });
  each('a knock on a character that is down pushes it and may lengthen the knockdown, never past the cap from its first step', (h, ps) => {
    const p = at(h); applyKnock(p, ps, 0, 30); steps(p, OPEN, 10); expect(p.mt).toBe(20);
    expect(applyKnock(p, 0, -1.5 * ps, 20)).toBe(true); expect([p.vx, p.vz]).toEqual([0, -1.5 * ps]); expect(p.mt).toBe(20);    // pushed; no shorter than it was
    expect(applyKnock(p, 0, -ps, 60)).toBe(true); expect(p.mt).toBe(60);                                                         // longer
    expect(applyKnock(p, 0, -ps, 999)).toBe(true); expect(p.mt).toBe(CAP - 10);                                                     // but the cap counts from the first step
    let states = 0; while (p.mode === MODE.down) { expect(applyKnock(p, ps, 0, 999)).toBe(true); step(p, OPEN); states++; expect(states).toBeLessThan(500); }
    expect(10 + states).toBe(CAP);
  });
  each('leaves cover, cancels a roll, and a slide into a wall is reported as a slam', (h, ps, r) => {
    const w = wallWorld(h, TALL(h)); const p = at(h, 0, r + ps * DT * 4); step(p, w, { roll: true, mx: 1 }); p.cover = { b: 0, e: 0, s: 1 }; p.peek = 1; p.rollBuf = 3;
    expect(applyKnock(p, 0, -1.6 * ps, 30)).toBe(true); expect(p.cover).toBe(null); expect(p.peek).toBe(0); expect(p.rollBuf).toBe(0); expect(p.mode).toBe(MODE.down);
    let slam = 0; while (p.mode === MODE.down) { step(p, w); if (out.slam > slam) slam = out.slam; expect(p.z).toBeGreaterThanOrEqual(r - 1e-9); }
    expect(slam).toBeGreaterThan(1.1 * ps); expect(slam).toBeLessThan(1.6 * ps);
  });
});

describe('anti-lock: repeated knocks cannot keep a character down', () => {
  /** An attacker that knocks as hard and as long as it can at the end of EVERY tick, for 3000 ticks. Returns the per-tick record. */
  function siege(h: number, victim: (t: number, rnd: () => number) => Partial<InputCmd>, w = OPEN, when: (t: number, p: MoveState2) => boolean = () => true) {
    const ps = playerSpeed(h), p = at(h), rnd = mulberry32(77 + Math.round(h * 1000)); const down: boolean[] = [], helpless: boolean[] = [], control: boolean[] = []; let accepted = 0;
    for (let t = 0; t < 3000; t++) {
      step(p, w, victim(t, rnd));
      if (when(t, p) && applyKnock(p, (t & 1 ? -4 : 4) * ps, 0, D.maxTicks)) accepted++;
      down.push(p.mode === MODE.down); helpless.push(p.mode === MODE.down || p.mode === MODE.getup); control.push(p.mode === MODE.normal || p.mode === MODE.roll || p.mode === MODE.dive);
    }
    let worst = 0, run = 0, longest = 0, inWin = 0;
    for (let t = 0; t < down.length; t++) {
      inWin += +helpless[t] - (t >= K.windowTicks ? +helpless[t - K.windowTicks] : 0); if (inWin > worst) worst = inWin;
      run = down[t] ? run + 1 : 0; if (run > longest) longest = run;
    }
    return { down, worst, longest, accepted, controlShare: control.filter(Boolean).length / control.length };
  }
  each('a passive victim: at most maxDownInWindow of any windowTicks helpless (down or getting up), and the attack really is as bad as that allows', (h) => {
    const a = siege(h, () => ({}));
    expect(a.worst).toBeLessThanOrEqual(K.maxDownInWindow); expect(a.longest).toBeLessThanOrEqual(CAP);
    expect(a.worst).toBe(K.maxDownInWindow); expect(a.accepted).toBeGreaterThan(1000);                    // the attacker gets its knocks in: the bound is what stops it
    // the whole record is one cycle repeated: down for the cap, then the brace (get-up, then standing) during which every knock is refused
    const cycle = CAP + BRACE; expect(cycle).toBeGreaterThanOrEqual(K.windowTicks);
    for (let t = 0; t < a.down.length; t++) expect(a.down[t], `tick ${t}`).toBe(t % cycle < CAP);
    expect(a.controlShare).toBeCloseTo((cycle - CAP - M.getupTicks) / cycle, 2);
  });
  each('a victim doing anything at all (sprinting, rolling, diving, standing): the same bound', (h) => {
    const a = siege(h, (t, rnd) => ({ my: rnd() < 0.8 ? 1 : -1, mx: rnd() * 2 - 1, yaw: Math.floor(t / 40) * 1.7, sprint: rnd() < 0.7, roll: rnd() < 0.15, sneak: rnd() < 0.05 }));
    expect(a.worst).toBeLessThanOrEqual(K.maxDownInWindow); expect(a.longest).toBeLessThanOrEqual(CAP); expect(a.accepted).toBeGreaterThan(1000); expect(a.controlShare).toBeGreaterThan(0.15);
  });
  each('whatever the attacker\'s timing (every tick, every second tick, the first tick the brace allows, a burst every 7): never more than maxDownInWindow helpless in a window', (h) => {
    const timings: ((t: number, p: MoveState2) => boolean)[] = [() => true, (t) => t % 2 === 0, (_, p) => !knockBraced(p), (t) => t % 7 < 2];
    for (const when of timings) { const a = siege(h, () => ({ my: 1 }), OPEN, when); expect(a.worst).toBeLessThanOrEqual(K.maxDownInWindow); expect(a.longest).toBeLessThanOrEqual(CAP); expect(a.controlShare).toBeGreaterThanOrEqual((K.windowTicks - K.maxDownInWindow) / (CAP + BRACE) - 1e-9); }
  });
  it('the numbers in CONFIG.move.knock are what the code guarantees', () => {
    expect(K.maxDownInWindow).toBeLessThan(K.windowTicks); expect(D.minTicks).toBeLessThanOrEqual(CAP); expect(T.downTicks).toBeLessThanOrEqual(CAP); expect(R.recoveryTicks).toBeLessThanOrEqual(R.cooldownTicks);
    expect(DV.koFrac * playerSpeed(392)).toBeLessThan(CONFIG.player.maxSpeed); expect(DV.stunFrac).toBeLessThan(DV.koFrac); expect(DV.koFrac).toBeLessThan(DV.speedFrac); expect(T.minSpeedFrac).toBeLessThan(M.sprintMult); expect(T.minSpeedFrac).toBeGreaterThan(1);
  });
});

describe('drunk drift', () => {
  each('weaves with the integer phase: nothing sober, more per level, and the same from the same phase', (h, ps) => {
    const walk = (mods: number, ph: number, n = 64) => { const p = at(h); p.mods = mods; p.ph = ph; p.vz = -ps; let side = 0, sum = 0; for (let k = 0; k < n; k++) { step(p, OPEN, FWD); side = Math.max(side, Math.abs(p.vx)); sum += p.vx; } return { side, sum, p }; };
    expect(walk(0, 0).side).toBe(0);
    const a = walk(MM.drunk1, 0), b = walk(MM.drunk2, 0), c = walk(MM.drunk1 | MM.drunk2, 0); const F = CONFIG.effects.alcohol.driftFrac;
    expect(a.side / ps).toBeCloseTo(F[1], 2); expect(b.side / ps).toBeCloseTo(F[2], 2); expect(c.side / ps).toBeCloseTo(F[3], 2); expect(Math.abs(a.sum) / ps).toBeLessThan(0.2); // it comes back: no net drift over a period
    expect(packMove(walk(MM.drunk2, 17, 40).p)).toEqual(packMove(walk(MM.drunk2, 17, 40).p)); expect(walk(MM.drunk2, 17, 40).p.x).not.toBe(walk(MM.drunk2, 40, 40).p.x);
    expect(a.p.ph).toBe(0); const q = at(h); q.ph = 63; step(q, OPEN); expect(q.ph).toBe(0);
  });
  each('the side it drifts to: at phase 0 the triangle wave is -1 (to the left of the heading), at 32 it is +1 (to the right)', (h, ps) => {
    const F = CONFIG.effects.alcohol.driftFrac[2], first = (ph: number, yaw: number) => { const p = at(h); p.mods = MM.drunk2; p.ph = ph; p.vx = -Math.sin(yaw) * ps; p.vz = -Math.cos(yaw) * ps; step(p, OPEN, { my: 1, yaw }); return p; };
    for (const yaw of [0, 1.1]) {
      const rx = Math.cos(yaw), rz = -Math.sin(yaw), side = Math.min(F * ps, (ps * DT) / AT(h));          // the body's right; the most one step can turn it
      let p = first(0, yaw); expect(p.vx * rx + p.vz * rz).toBeCloseTo(-side, 9);
      p = first(32, yaw); expect(p.vx * rx + p.vz * rz).toBeCloseTo(side, 9);
    }
  });
});

describe('probeCircle', () => {
  const c = newMoveContact(); const boise = new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
  it('reports the deepest contact with its normal, depth and top, and resets the result when there is none', () => {
    const w = new World({ ...mapOf([{ h: 7, c: 'office', p: rect(-10, -5, 10, 0) }, { h: 3, c: 'office', p: rect(2, 0.5, 10, 6) }]), cars: [[0, 20, 0, 1]], trees: [[30, 30, 5]] });
    expect(probeCircle(w, 0, 0.6, 1, 2.4, NONE, c)).toBe(true); expect(c).toEqual({ kind: 'building', id: 0, nx: 0, nz: 1, depth: 0.4, top: 7 });
    expect(probeCircle(w, 1.5, 0.6, 1, 2.4, NONE, c)).toBe(true); expect(c.id).toBe(1); expect(c.depth).toBeCloseTo(0.5, 12); expect(c.nx).toBeCloseTo(-1, 12); expect(c.top).toBe(3);   // two in reach: the deeper one
    expect(probeCircle(w, 0, -1, 1, 2.4, NONE, c)).toBe(true); expect(c.depth).toBeCloseTo(2, 12); expect(c.nz).toBe(1);                                                              // centre inside: out through the nearest wall
    expect(probeCircle(w, 0, -1, 1, 2.4, new Set([0]), c)).toBe(false); expect(c).toEqual(newMoveContact());                                                                         // destroyed
    expect(probeCircle(w, 0, 0.6, 1, 8, NONE, c, true)).toBe(false); expect(probeCircle(w, 0, 0.6, 1, 7, NONE, c, true)).toBe(true);                                                // a rampaging 8 m character walks through a 7 m building
    expect(probeCircle(w, 0, 21.5, 1, 2.4, NONE, c)).toBe(true); expect(c).toMatchObject({ kind: 'car', id: 0, top: 1.45 }); expect(c.depth).toBeCloseTo(1 - (1.5 - 0.92), 12); expect(c.nz).toBeCloseTo(1, 12);
    expect(probeCircle(w, 0, 21.5, 1, 0.1524, NONE, c)).toBe(false); expect(probeCircle(w, 0, 21.5, 1, 6, NONE, c)).toBe(false);                                                     // under it, over it
    expect(probeCircle(w, 31, 30, 1, 2.4, NONE, c)).toBe(true); expect(c).toMatchObject({ kind: 'tree', id: 0, nx: 1, nz: 0, top: 3 }); expect(c.depth).toBeCloseTo(0.3, 12);
    expect(probeCircle(w, 31, 30, 1, 9, NONE, c)).toBe(false);
    expect(probeCircle(w, 99999.5, 0, 1, 2.4, NONE, c)).toBe(true); expect(c).toMatchObject({ kind: 'edge', id: -1, nx: -1, top: Infinity }); expect(c.depth).toBeCloseTo(0.5, 6);
  });
  it('inside an enterable building it finds walls and furniture, and a short character walks under a table', () => {
    const b = boise.buildings.find((q) => q.doorEdges && q.cat === 'restaurant' && boise.getInterior(q).boxes.some((x) => x.kind === 'table'))!; const it = boise.getInterior(b);
    const table = it.boxes.find((x) => x.kind === 'table')!;
    expect(probeCircle(boise, table.x, table.z, 0.3, 1.7, NONE, c)).toBe(true); expect(c.kind).toBe('furniture'); expect(c.id).toBe(b.id); expect(c.top).toBe(table.h);
    probeCircle(boise, table.x, table.z, 0.05, 0.1524, NONE, c); expect(c.kind).not.toBe('furniture');
    const wl = it.walls[0]; expect(probeCircle(boise, (wl.ax + wl.bx) / 2, (wl.az + wl.bz) / 2, 0.3, 1.7, NONE, c)).toBe(true); expect(c.kind).toBe('building'); expect(c.id).toBe(b.id); expect(c.top).toBe(b.h);
    expect(probeCircle(boise, b.cx, b.cz, 0.3, 5, NONE, c)).toBe(true); expect(c.depth).toBeGreaterThan(0.3);                            // too tall to enter: the building is a solid block again
  });
  it('agrees with World.collideCircle on WHETHER a circle touches something, at every size, on Boise', () => {
    const rnd = mulberry32(5); let touching = 0;
    for (const h of HEIGHTS) for (let i = 0; i < 1500; i++) {
      const x = (rnd() - 0.5) * 900, z = (rnd() - 0.5) * 900, r = playerRadius(h); const pos = { x, z };
      const moved = boise.collideCircle(pos, r, h, {}); const hitNow = probeCircle(boise, x, z, r, h, NONE, c);
      expect(hitNow, `h ${h} at ${x}, ${z}`).toBe(moved); if (moved) { touching++; expect(c.depth).toBeGreaterThan(0); expect(Math.hypot(c.nx, c.nz)).toBeCloseTo(1, 9); }
    }
    expect(touching).toBeGreaterThan(1000);
  });
});

describe('the v2 step keeps the determinism rule although sim.ts is outside the scanned folders', () => {
  it('uses exact operations only, and nothing of v1 that does not', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/sim.ts'), 'utf8'); const from = src.indexOf('// MOVEMENT v2 (Build 2'); expect(from).toBeGreaterThan(0);
    const code = src.slice(from).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); expect(code).toContain('export function stepPlayer2');
    const allowed = new Set(['sqrt', 'abs', 'min', 'max', 'floor', 'ceil', 'round', 'trunc', 'sign', 'imul', 'fround']); const bad: string[] = [];
    for (const m of code.matchAll(/Math\.(\w+)/g)) if (!allowed.has(m[1])) bad.push(m[0]);
    // v1's inexact helpers, clocks, the power operator, the World calls that allocate, and anything that makes an array or a closure per call
    const body = code.slice(code.indexOf('function contact')).replace(/number\[\]/g, 'numbers'); expect(body).toContain('export function applyKnock');
    for (const re of [/\bfwd[XZ]\b/, /\bDate\b/, /\bperformance\b/, /\*\*/, /world\.edge\(/, /world\.nearestWall\(/, /\bnew /, /\[\]/, /=>\s*\{/, /\.(map|filter|slice|concat|push|sort)\(/]) if (re.test(body)) bad.push(String(re));
    expect(bad).toEqual([]);
    expect(body.match(/= \{ b: WALL\.b/g)?.length).toBe(1);                       // the one object the step may make: the CoverState on entering cover
  });
});
