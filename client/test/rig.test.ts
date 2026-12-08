// The player rig, tested without a browser: the skeleton maths, the gait (planted feet, scale law), the weapon holds
// and the Character wrapper's public surface. Everything here runs in node; three.js is only used as a maths library.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import path from 'node:path';
import * as THREE from 'three';
import { CONFIG, WEAPON_ORDER, playerSpeed } from '@dr/shared';
import * as S from '../src/player/rig/skeleton';
import { Animator, AnimInput, timeScale, PALM } from '../src/player/rig/animator';
import { WEAPON_RIGS } from '../src/player/rig/weaponrig';
import { ACTIONS, ACTION_INFO, BANDAGE, bandageWrap, markTime } from '../src/player/rig/actions';
import { sunk, rollAction, KEY_POSES } from '../src/player/rig/fullbody';
import { bandageLength, bandageSegments, PROP_NAMES, propGeometry } from '../src/player/props';
import { Character, CharPose, makeWeaponModel } from '../src/player/Character';

const { N, J, BONES } = S;
let seed = 12345; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; const rr = (a: number, b: number) => a + (b - a) * rnd();
const randQuat = (o: Float64Array, i: number, maxAngle = Math.PI) => { let x = rr(-1, 1), y = rr(-1, 1), z = rr(-1, 1); const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l; S.qaxis(o, i, x, y, z, rr(-maxAngle, maxAngle)); };
const input = (o: Partial<AnimInput> = {}): AnimInput => ({ dt: 1 / 60, h: 1.7, moveX: 0, moveZ: 0, turn: 0, pitch: 0, cover: false, peek: 0, sneak: -1, weapon: WEAPON_RIGS.rifle, seat: null, steer: 0, block: 0, ...o });
const worstLimit = (a: Animator) => { let w = 0, who = ''; for (let i = 1; i < N; i++) { const e = S.limitError(i, a.pose.q, i * 4); if (e > w) { w = e; who = BONES[i].name; } } return { w, who }; };
const t3 = new Float64Array(3);

/** Walk a body of height h in a straight line (dir in its own axes) for `secs` scaled seconds and measure the feet. */
function walk(h: number, speed01: number, dirX: number, dirZ: number, o: Partial<AnimInput> = {}, secs = 5) {
  const a = new Animator(), inp = input({ h, ...o }), v = playerSpeed(h) * speed01, dt = timeScale(h) / 60; inp.dt = dt;
  const l = Math.hypot(dirX, dirZ) || 1; let X = 0, Z = 0, slide = 0, minY = 1, lim = 0, who = '', steps = 0, first = -1, last = 0, t = 0;
  const plant: (number[] | null)[] = [null, null];
  for (let k = 0; k < secs * 60; k++) {
    inp.moveX = (dirX / l) * v * dt; inp.moveZ = (dirZ / l) * v * dt; X += inp.moveX; Z += inp.moveZ; a.update(inp); t += dt;
    for (let i = 0; i < 2; i++) {
      a.contact(i, t3); const wx = X + t3[0] * h, wz = Z + t3[2] * h; minY = Math.min(minY, t3[1]);
      if (a.planted(i)) { const p = plant[i]; if (!p) plant[i] = [wx, wz]; else slide = Math.max(slide, Math.hypot(wx - p[0], wz - p[1]) / h); } else plant[i] = null;
      if (k > 60 && a.steps & (1 << i)) { steps++; if (first < 0) first = t; last = t; }
    }
    if (k > 30) { const e = worstLimit(a); if (e.w > lim) { lim = e.w; who = e.who; } }
    for (let i = 0; i < N * 4; i++) if (!Number.isFinite(a.pose.q[i])) throw new Error('NaN in pose');
  }
  return { slide, stride: a.stride, slidePct: (slide / a.stride) * 100, minY, lim, who, stepsPerSec: steps > 1 ? (steps - 1) / (last - first) : 0, speed01: a.speed01, crouch: a.crouch };
}

describe('skeleton table', () => {
  it('is plain data a solver can consume: parents first, unit mass, sane limits', () => {
    expect(N).toBe(19); let mass = 0;
    BONES.forEach((b, i) => {
      expect(b.parent).toBeLessThan(i); mass += b.mass; expect(b.radius).toBeGreaterThan(0); expect(S.LENGTH[i]).toBeGreaterThan(0.02);
      expect(b.limit.length).toBe(b.joint === 'free' ? 0 : b.joint === 'hinge' ? 2 : 6); if (b.joint === 'hinge') expect(Math.hypot(...b.axis!)).toBeCloseTo(1, 12);
      for (let k = 0; k < b.limit.length; k += 2) expect(b.limit[k]).toBeLessThanOrEqual(b.limit[k + 1]);
    });
    expect(mass).toBeCloseTo(1, 9); expect(JSON.parse(JSON.stringify(BONES))).toEqual(BONES); // nothing but numbers and strings
    // one unit tall, feet on the floor, left and right mirror each other
    expect(S.REST_WORLD[J.head * 3 + 1] + BONES[J.head].tail[1]).toBeCloseTo(1, 9); expect(S.REST_WORLD[J.foot_l * 3 + 1]).toBeGreaterThan(0);
    for (const [l, r] of [['upperarm_l', 'upperarm_r'], ['hand_l', 'hand_r'], ['thigh_l', 'thigh_r'], ['foot_l', 'foot_r']] as const) { expect(S.REST_WORLD[J[l] * 3]).toBeCloseTo(-S.REST_WORLD[J[r] * 3], 12); expect(S.REST_WORLD[J[l] * 3 + 1]).toBeCloseTo(S.REST_WORLD[J[r] * 3 + 1], 12); }
  });
  it('rest pose is the identity and sits inside every joint limit', () => {
    const p = S.makePose(), wp = new Float64Array(N * 3), wq = new Float64Array(N * 4); S.fk(p, wp, wq);
    for (let i = 0; i < N * 3; i++) expect(wp[i]).toBeCloseTo(S.REST_WORLD[i], 12);
    for (let i = 1; i < N; i++) expect(S.limitError(i, p.q, i * 4)).toBe(0);
    const m = new Float32Array(N * 16); S.skinMatrices(wp, wq, m); for (let i = 0; i < N; i++) for (let k = 0; k < 16; k++) expect(m[i * 16 + k]).toBeCloseTo(k % 5 === 0 ? 1 : 0, 6); // skinning matrices are the identity at rest
  });
});

describe('forward kinematics', () => {
  it('round trip: local pose -> model space -> local pose', () => {
    const p = S.makePose(), back = S.makePose(), wp = new Float64Array(N * 3), wq = new Float64Array(N * 4), wp2 = new Float64Array(N * 3), wq2 = new Float64Array(N * 4); let worst = 0;
    for (let n = 0; n < 300; n++) {
      p.root[0] = rr(-2, 2); p.root[1] = rr(0, 2); p.root[2] = rr(-2, 2); for (let i = 0; i < N; i++) randQuat(p.q, i * 4);
      S.fk(p, wp, wq); S.localFromWorld(wp, wq, back); S.fk(back, wp2, wq2);
      for (let i = 0; i < N * 3; i++) worst = Math.max(worst, Math.abs(wp[i] - wp2[i]));
      for (let i = 0; i < N; i++) { const d = Math.abs(p.q[i * 4] * back.q[i * 4] + p.q[i * 4 + 1] * back.q[i * 4 + 1] + p.q[i * 4 + 2] * back.q[i * 4 + 2] + p.q[i * 4 + 3] * back.q[i * 4 + 3]); worst = Math.max(worst, 1 - d); }
      // bone lengths survive any pose
      for (let i = 1; i < N; i++) { const par = S.PARENT[i]; expect(Math.hypot(wp[i * 3] - wp[par * 3], wp[i * 3 + 1] - wp[par * 3 + 1], wp[i * 3 + 2] - wp[par * 3 + 2])).toBeCloseTo(Math.hypot(S.REST[i * 3], S.REST[i * 3 + 1], S.REST[i * 3 + 2]), 10); }
    }
    expect(worst).toBeLessThan(1e-12);
  });
});

describe('two-bone IK', () => {
  const out = new Float64Array(8), v = new Float64Array(3), ang = new Float64Array(3);
  const end = (rx: number, ry: number, rz: number, l1: number, l2: number) => { S.qrot(v, 0, out, 0, 0, -l1, 0); const mx = rx + v[0], my = ry + v[1], mz = rz + v[2]; S.qrot(v, 0, out, 4, 0, -l2, 0); return [mx + v[0], my + v[1], mz + v[2], mx, my, mz]; };
  it('reaches every reachable target within 1e-4 and bends the right way', () => {
    let worst = 0;
    for (let n = 0; n < 5000; n++) {
      const knee = n % 2 === 0, l1 = rr(0.1, 0.3), l2 = rr(0.1, 0.3), rx = rr(-1, 1), ry = rr(-1, 1), rz = rr(-1, 1);
      const dMin = Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(2.5)), d = rr(dMin * 1.001, (l1 + l2) * 0.998); randQuat(out, 0); S.qrot(v, 0, out, 0, 0, 0, d);
      const tx = rx + v[0], ty = ry + v[1], tz = rz + v[2], used = S.ik2(out, 0, 4, rx, ry, rz, tx, ty, tz, rr(-1, 1), rr(-1, 1), rr(-1, 1), l1, l2, knee);
      const e = end(rx, ry, rz, l1, l2); worst = Math.max(worst, Math.hypot(e[0] - tx, e[1] - ty, e[2] - tz)); expect(used).toBeCloseTo(d, 9);
      // the lower bone relative to the upper one is a pure hinge about X, flexing the way that kind of joint flexes
      const rel = new Float64Array(4); S.qmulc(rel, 0, out, 0, out, 4); expect(Math.abs(rel[1]) + Math.abs(rel[2])).toBeLessThan(1e-9);
      const sg = (rel[3] < 0 ? -1 : 1) * (knee ? -1 : 1), flex = 2 * Math.atan2(rel[0] * sg, Math.abs(rel[3])); // q and -q are the same rotation expect(flex).toBeGreaterThan(-1e-9); expect(flex).toBeLessThan(2.5 + 1e-6);
    }
    expect(worst).toBeLessThan(1e-4);
  });
  it('clamps what it cannot reach, with no NaN', () => {
    for (const [tx, ty, tz] of [[50, 0, 0], [0, -1e9, 0], [0, 0, 0], [1e-12, 0, 0], [NaN, 0, 0], [Infinity, 1, 1], [0, 0.01, 0]]) for (const knee of [true, false]) for (const pole of [[0, 0, -1], [0, 0, 0], [NaN, 1, 0], [tx, ty, tz]]) {
      const used = S.ik2(out, 0, 4, 0, 0, 0, tx, ty, tz, pole[0], pole[1], pole[2], 0.17, 0.17, knee);
      for (let i = 0; i < 8; i++) expect(Number.isFinite(out[i])).toBe(true);
      expect(Math.hypot(out[0], out[1], out[2], out[3])).toBeCloseTo(1, 9); expect(Math.hypot(out[4], out[5], out[6], out[7])).toBeCloseTo(1, 9);
      expect(used).toBeLessThanOrEqual(0.34 * 0.999 + 1e-12); expect(used).toBeGreaterThan(0.1);
      const e = end(0, 0, 0, 0.17, 0.17); expect(Math.hypot(e[0], e[1], e[2])).toBeCloseTo(used, 9); // the limb really is that long
    }
    // out of reach: the limb points straight at the target, almost straight
    S.ik2(out, 0, 4, 0, 0, 0, 3, -4, 0, 0, 0, -1, 0.17, 0.17, true); const e = end(0, 0, 0, 0.17, 0.17); expect(e[0] / Math.hypot(e[0], e[1], e[2])).toBeCloseTo(0.6, 6); expect(e[1] / Math.hypot(e[0], e[1], e[2])).toBeCloseTo(-0.8, 6);
  });
  it('gives the identity for a limb hanging at rest', () => {
    S.ik2(out, 0, 4, 0, 0, 0, 0, -0.34 * 0.999, 0, 0, 0, -1, 0.17, 0.17, true); S.jointAngles(J.thigh_l, out, 0, ang); expect(Math.hypot(ang[1], ang[2])).toBeLessThan(1e-9); expect(Math.abs(ang[0])).toBeLessThan(0.05);
  });
});

describe('joint limits', () => {
  it('clampJoint puts any rotation inside the limits and leaves legal ones alone', () => {
    const q = new Float64Array(4), k = new Float64Array(4);
    for (let n = 0; n < 4000; n++) for (let i = 1; i < N; i++) {
      randQuat(q, 0, n % 3 ? Math.PI : 0.3); k.set(q); const before = S.limitError(i, q, 0), changed = S.clampJoint(i, q, 0);
      expect(S.limitError(i, q, 0)).toBeLessThan(1e-6); for (let c = 0; c < 4; c++) expect(Number.isFinite(q[c])).toBe(true);
      if (before === 0 && BONES[i].joint === 'ball') { expect(changed).toBe(false); expect(Array.from(q)).toEqual(Array.from(k)); }
    }
    const p = S.makePose(); for (let i = 0; i < N; i++) randQuat(p.q, i * 4); expect(S.clampPose(p)).toBeGreaterThan(0); for (let i = 1; i < N; i++) expect(S.limitError(i, p.q, i * 4)).toBeLessThan(1e-6);
  });
  it('locomotion stays inside the limits: every direction, creep to sprint, standing and sneaking', () => {
    const bad: string[] = [];
    for (const sneak of [-1, 0, 1]) for (const s of [0.2, 0.45, 0.7, 1, 1.45]) { if (sneak === 1 && s > 0.5) continue; for (let d = 0; d < 8; d++) {
      const r = walk(1.7, s, Math.sin((d * Math.PI) / 4), -Math.cos((d * Math.PI) / 4), { sneak }, 4);
      if (r.lim > 2e-3) bad.push(`sneak ${sneak} speed ${s} dir ${d * 45}: ${r.who} over by ${r.lim.toFixed(3)}`);
    } }
    expect(bad).toEqual([]);
  });
  it('every weapon at every aim pitch stays inside the limits, standing, running and in cover', () => {
    const bad: string[] = [];
    for (const id of WEAPON_ORDER) for (const pitch of [-1.25, -0.9, -0.5, 0, 0.5, 0.9, 1.25]) for (const mode of ['stand', 'run', 'cover', 'peek']) {
      const a = new Animator(), inp = input({ weapon: WEAPON_RIGS[id], pitch, cover: mode === 'cover' || mode === 'peek', peek: mode === 'peek' ? 1 : 0 }); let lim = 0, who = '';
      for (let k = 0; k < 200; k++) { inp.moveZ = mode === 'run' ? -playerSpeed(1.7) / 60 : 0; a.update(inp); if (k > 60) { const e = worstLimit(a); if (e.w > lim) { lim = e.w; who = e.who; } } }
      if (lim > 2e-3) bad.push(`${id} pitch ${pitch} ${mode}: ${who} over by ${lim.toFixed(3)}`);
    }
    expect(bad).toEqual([]);
  });
});

describe('gait', () => {
  const HEIGHTS = [0.15, 1.7, 19.5, 312];
  it('planted feet do not slide: under 2% of a stride at 0.15, 1.7, 19.5 and 312 m', () => {
    for (const h of HEIGHTS) for (const [s, o] of [[1, {}], [0.5, { sneak: 0 }], [0.45, { sneak: 1 }], [1.45, {}]] as [number, Partial<AnimInput>][]) {
      const r = walk(h, s, 0, -1, o); expect(r.stride).toBeGreaterThan(0.3); expect(r.slidePct, `h ${h} speed ${s}`).toBeLessThan(2); expect(r.minY, `h ${h} speed ${s}: foot under the floor`).toBeGreaterThan(-1e-3);
    }
  });
  it('nor when strafing, back-pedalling or going diagonally', () => {
    for (const s of [0.3, 0.45, 1, 1.45]) for (let d = 1; d < 8; d++) { const r = walk(1.7, s, Math.sin((d * Math.PI) / 4), -Math.cos((d * Math.PI) / 4)); expect(r.slidePct, `speed ${s} dir ${d * 45}`).toBeLessThan(2); expect(r.minY).toBeGreaterThan(-1e-3); }
  });
  it('nor through a turn, a stop and a start', () => {
    const a = new Animator(), inp = input(), v = playerSpeed(1.7) / 60; let X = 0, Z = 0, yaw = 0, slide = 0; const plant: (number[] | null)[] = [null, null];
    for (let k = 0; k < 900; k++) {
      const go = k < 250 || k > 420, turn = k > 120 && k < 240 ? 0.03 : k > 600 && k < 700 ? -0.05 : 0; yaw += turn;
      // the body turns, then moves along its new heading; the animator is told the move in the body's own axes
      inp.turn = turn; inp.moveX = 0; inp.moveZ = go ? -v : 0; X += -Math.sin(yaw) * (go ? v : 0); Z += -Math.cos(yaw) * (go ? v : 0); a.update(inp);
      for (let i = 0; i < 2; i++) {
        a.contact(i, t3); const c = Math.cos(yaw), s = Math.sin(yaw), wx = X + (t3[0] * c + t3[2] * s) * 1.7, wz = Z + (-t3[0] * s + t3[2] * c) * 1.7;
        if (a.planted(i)) { const p = plant[i]; if (!p) plant[i] = [wx, wz]; else slide = Math.max(slide, Math.hypot(wx - p[0], wz - p[1]) / 1.7); } else plant[i] = null;
      }
    }
    expect(slide / 1.46).toBeLessThan(0.02); // against a full-run stride of 1.46 heights
  });
  it('cadence follows the scale law: same steps per scaled second at every size, real cadence falls as h^-(1 - exponent)', () => {
    const r = HEIGHTS.map((h) => walk(h, 1, 0, -1, {}, 8)), k = 1 - CONFIG.player.speedExponent;
    for (let i = 0; i < HEIGHTS.length; i++) {
      expect(r[i].speed01).toBeCloseTo(1, 2); expect(r[i].stride).toBeCloseTo(r[1].stride, 6); // stride is the same number of body heights, so it grows with the body
      expect(r[i].stepsPerSec * timeScale(HEIGHTS[i])).toBeCloseTo(r[1].stepsPerSec, 1);
      expect(r[i].stepsPerSec / r[1].stepsPerSec).toBeCloseTo(Math.pow(HEIGHTS[i] / 1.7, -k), 1);
    }
    expect(r[0].stepsPerSec).toBeGreaterThan(r[1].stepsPerSec * 2); expect(r[3].stepsPerSec).toBeLessThan(r[1].stepsPerSec / 5); // six inches scurries, 312 m strides
    // phase advances with distance over stride length: two footfalls per stride, whatever the speed
    for (const s of [0.3, 0.6, 1]) { const w = walk(1.7, s, 0, -1, { sneak: 0 }, 8); expect(w.stepsPerSec).toBeCloseTo((2 * s * playerSpeed(1.7)) / (w.stride * 1.7), 1); }
  });
  it('sneaks when told to, or when it is moving at sneak speed', () => {
    expect(walk(1.7, CONFIG.player.sneakFactor, 0, -1).crouch).toBeGreaterThan(0.9); expect(walk(1.7, 1, 0, -1).crouch).toBeLessThan(0.05); expect(walk(1.7, 1, 0, -1, { sneak: 1 }).crouch).toBeGreaterThan(0.9); expect(walk(1.7, 0.45, 0, -1, { sneak: 0 }).crouch).toBeLessThan(0.05);
  });
});

describe('weapons', () => {
  const palm = (a: Animator, hand: number, out: Float64Array) => { S.qrot(out, 0, a.wq, hand * 4, 0, -PALM, 0); for (let i = 0; i < 3; i++) out[i] += a.wp[hand * 3 + i]; };
  const point = (a: Animator, p: readonly number[], out: Float64Array) => { S.qrot(out, 0, a.weaponQ, 0, p[0], p[1], p[2]); for (let i = 0; i < 3; i++) out[i] += a.weaponP[i]; };
  it('right hand on the grip and left hand on the support point at every pitch, standing and running', () => {
    const a3 = new Float64Array(3), b3 = new Float64Array(3);
    for (const id of WEAPON_ORDER) for (const pitch of [-1.25, -0.8, -0.4, 0, 0.4, 0.8, 1.25]) for (const run of [0, 1]) {
      const W = WEAPON_RIGS[id], a = new Animator(), inp = input({ weapon: W, pitch }); let gapR = 0, gapL = 0, aim = 0;
      for (let k = 0; k < 200; k++) { inp.moveZ = (-run * playerSpeed(1.7)) / 60; a.update(inp); if (k < 80) continue;
        palm(a, J.hand_r, a3); point(a, W.grip, b3); gapR = Math.max(gapR, Math.hypot(a3[0] - b3[0], a3[1] - b3[1], a3[2] - b3[2]));
        if (W.support) { palm(a, J.hand_l, a3); point(a, W.support, b3); gapL = Math.max(gapL, Math.hypot(a3[0] - b3[0], a3[1] - b3[1], a3[2] - b3[2])); }
        S.qrot(a3, 0, a.weaponQ, 0, 0, 0, -1); aim = Math.max(aim, Math.abs(Math.asin(a3[1]) - pitch * W.follow - W.rest));
      }
      expect(gapR, `${id} ${pitch} grip`).toBeLessThan(1e-6); expect(gapL, `${id} ${pitch} support`).toBeLessThan(2e-3);
      point(a, W.muzzle, b3); expect(b3[1], `${id} ${pitch} muzzle under the floor`).toBeGreaterThan(0.02);
      if (W.follow === 1 && pitch > -1 && b3[1] > 0.06) expect(aim, `${id} ${pitch} barrel pitch`).toBeLessThan(0.03); // guns point where the player aims (below -1 rad the wrist gives a little rather than fold past its limit, and a long barrel stops at the floor)
    }
  });
  it('loose weapon models carry their anchors and keep the old contract', () => {
    for (const id of WEAPON_ORDER) {
      const w = makeWeaponModel(id), W = WEAPON_RIGS[id]; expect(w.length).toBeCloseTo(-W.muzzle[2], 12); expect(w.anchors.muzzle.toArray()).toEqual([...W.muzzle]); expect(w.anchors.grip.toArray()).toEqual([...W.grip]); expect(w.anchors.support === null).toBe(W.support === null);
      const box = new THREE.Box3().setFromObject(w.group); let meshes = 0;
      w.group.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; meshes++; expect(Array.isArray(m.material)).toBe(false); expect((m.material as THREE.MeshStandardMaterial).emissive).toBeDefined(); expect(m.castShadow).toBe(true); });
      expect(meshes).toBeGreaterThan(1); expect(box.min.z).toBeLessThanOrEqual(W.muzzle[2] + 0.04); expect(box.min.z).toBeGreaterThan(W.muzzle[2] - 0.04); // the barrel ends at the muzzle
      expect(box.containsPoint(new THREE.Vector3(W.muzzle[0], W.muzzle[1], W.muzzle[2] + 0.02))).toBe(true);
    }
  });
});

describe('robustness', () => {
  it('no NaN after 10,000 random update() calls, garbage included', () => {
    const a = new Animator(), inp = input(), rag = S.makePose(), ids = WEAPON_ORDER, junk = [NaN, Infinity, -Infinity, 1e30, -1e30, 0, -0];
    const seats = [null, null, null, null, 'driver', 'passenger', 'rider', 'pilot', 'gunner'] as const, acts = [null, ...Object.keys(ACTIONS), 'no such action'];
    const any = (lo: number, hi: number) => (rnd() < 0.03 ? junk[Math.floor(rnd() * junk.length)] : rr(lo, hi));
    for (let n = 0; n < 10000; n++) {
      inp.dt = rnd() < 0.05 ? any(-1, 5) : rr(0, 0.05); inp.h = rnd() < 0.2 ? any(-1, 400) : [0.1524, 1.7, 19.5, 312][n % 4]; inp.moveX = any(-3, 3) * (rnd() < 0.5 ? 0.02 : 1); inp.moveZ = any(-3, 3) * (rnd() < 0.5 ? 0.02 : 1);
      inp.turn = any(-0.3, 0.3); inp.pitch = any(-2, 2); inp.cover = rnd() < 0.3; inp.peek = rnd() < 0.3 ? any(-1, 1) : 0; inp.sneak = rnd() < 0.3 ? -1 : any(0, 1); inp.weapon = WEAPON_RIGS[ids[Math.floor(rnd() * ids.length)]];
      inp.seat = seats[Math.floor(rnd() * seats.length)]; inp.steer = any(-2, 2); inp.block = any(-1, 2); inp.lean = any(-2, 2); inp.aimYaw = any(-4, 4); inp.stickX = any(-2, 2); inp.stickY = any(-2, 2); inp.collective = rnd() < 0.3 ? undefined : any(-1, 2);
      if (rnd() < 0.05) a.hit(any(-3, 3), any(-3, 3), any(-1, 4)); if (rnd() < 0.03) a.setArmed(rnd() < 0.5);
      if (rnd() < 0.05) a.kick(any(0, 1), rnd() < 0.3); if (rnd() < 0.03) a.slash(); if (rnd() < 0.03) a.bump(any(-9, 9), any(-9, 9)); if (rnd() < 0.02) a.reset();
      if (rnd() < 0.05) a.setAction(acts[Math.floor(rnd() * acts.length)], any(-0.5, 1.5));
      if (rnd() < 0.03) { if (rnd() < 0.5) a.setRagdoll(null, 0); else { for (let i = 0; i < N; i++) randQuat(rag.q, i * 4); rag.root[0] = rr(-1, 1); rag.root[1] = rr(0, 1); rag.root[2] = rr(-1, 1); a.setRagdoll(rag, any(0, 1)); } }
      if (rnd() < 0.03) a.setHand(rnd() < 0.5, any(-1, 1), any(0, 1), any(-1, 1), any(0, 1));
      a.update(inp);
      for (let i = 0; i < N * 4; i++) if (!Number.isFinite(a.pose.q[i]) || !Number.isFinite(a.wq[i])) throw new Error(`NaN rotation at update ${n}, bone ${BONES[i >> 2].name}`);
      for (let i = 0; i < N * 3; i++) if (!Number.isFinite(a.wp[i])) throw new Error(`NaN position at update ${n}, bone ${BONES[Math.floor(i / 3)].name}`);
      for (let i = 0; i < N; i++) expect(Math.hypot(a.wq[i * 4], a.wq[i * 4 + 1], a.wq[i * 4 + 2], a.wq[i * 4 + 3])).toBeCloseTo(1, 6);
      for (let i = 0; i < 3; i++) expect(Number.isFinite(a.weaponP[i]) && Number.isFinite(a.pose.root[i])).toBe(true);
      expect(Number.isFinite(a.phase) && Number.isFinite(a.stride) && a.stride > 0).toBe(true);
    }
    // and it recovers: sane input afterwards gives a sane standing pose
    a.setRagdoll(null, 0); a.setAction(null, 0); a.setHand(true, 0, 0, 0, 0); a.setHand(false, 0, 0, 0, 0); a.reset(); const calm = input(); for (let k = 0; k < 300; k++) a.update(calm);
    expect(a.wp[J.head * 3 + 1]).toBeGreaterThan(0.6); expect(a.wp[J.head * 3 + 1]).toBeLessThan(0.75); expect(worstLimit(a).w).toBeLessThan(2e-3);
  });
  it('update() allocates nothing: code review, enforced', () => {
    // No `new`, no closures, no array or string building anywhere in the per-frame path. (Scratch arrays are class fields made once.)
    const read = (f: string) => fs.readFileSync(path.join(__dirname, '../src/player', f), 'utf8'); const banned = /\bnew\s|=>|\.map\(|\.slice\(|\.concat\(|\.filter\(|Array\.|Object\.|`|\.\.\./;
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n'); // comments may say what they like
    const anim = read('rig/animator.ts'), hot = strip(anim.slice(anim.indexOf('  update(inp: AnimInput) {'))); expect(hot.length).toBeGreaterThan(5000); expect(hot.match(banned)).toBeNull();
    const sk = read('rig/skeleton.ts'); for (const fn of ['export function fk(', 'export function ik2(', 'export function clampJoint(', 'export function skinMatrices(', 'export function qslerp(', 'function swingTwist(']) {
      const at = sk.indexOf(fn); expect(at).toBeGreaterThan(0); const body = strip(sk.slice(at, sk.indexOf('\n}\n', at))); expect(body.match(banned), fn).toBeNull();
    }
    const ch = read('Character.ts'), from = ch.indexOf('  update(dt: number, p: CharPose) {'), upd = strip(ch.slice(from, ch.indexOf('  dispose()'))); expect(from).toBeGreaterThan(0); expect(upd.match(banned)).toBeNull();
    for (const [name, fn] of Object.entries(ACTIONS)) expect(strip(fn.toString()).match(/\bnew\s|\.map\(|\[\s*\]/), name).toBeNull();
    // What the engine does on its own account: V8 boxes numbers it passes to helpers it does not inline. Short-lived, and how much depends on
    // how the modules were loaded: about 0.7 kB an update as plain modules on node 22, about 2.8 kB through vitest's import wrappers. So measure
    // two things: nothing is kept, and the churn is still only that (a collection in the middle of a burst makes the burst read low, never high).
    v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc') as () => void;
    const a = new Animator(), inp = input({ moveZ: -playerSpeed(1.7) / 60, pitch: 0.2 }); for (let k = 0; k < 30000; k++) a.update(inp);
    gc(); const kept = process.memoryUsage().heapUsed; let churn = 0;
    for (let b = 0; b < 30; b++) { const h0 = process.memoryUsage().heapUsed; for (let k = 0; k < 2000; k++) a.update(inp); churn = Math.max(churn, (process.memoryUsage().heapUsed - h0) / 2000); }
    gc(); expect(process.memoryUsage().heapUsed - kept, 'bytes kept after 60,000 updates').toBeLessThan(100e3); expect(churn, 'bytes of garbage per update').toBeLessThan(8000);
  });
});

describe('Character', () => {
  const pose = (o: Partial<CharPose> = {}): CharPose => ({ h: 1.7, speed01: 0, pitch: 0, cover: false, peek: false, alive: true, protectedNow: false, weapon: 3, hidden: false, ...o });
  it('keeps the surface Game.ts and Taxi.ts use, in two draw calls', () => {
    const c = new Character(0xff4d5e); let steps = 0; c.onStep = () => { steps++; };
    expect(c.group).toBeInstanceOf(THREE.Group); expect(c.displayHeight).toBeCloseTo(0.1524, 6);
    for (const m of ['setWeapon', 'kick', 'slash', 'muzzle', 'update', 'dispose', 'setRagdoll', 'setAction', 'setSeated', 'bonePosition', 'socket', 'play', 'hit', 'disarm', 'rearm', 'mouth', 'heldPoint', 'setRoll', 'setBandage'] as const) expect(typeof c[m]).toBe('function');
    let meshes = 0; c.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { meshes++; expect(m.castShadow).toBe(true); expect(c.materials).toContain(m.material); } }); expect(meshes).toBe(2); // props are made the first time they are held
    expect(c.materials.length).toBe(4); for (const m of c.materials) expect(m).toBeInstanceOf(THREE.MeshStandardMaterial); // body, weapon, props, glow
    // walk it across the scene the way Game.ts does: set the group, call update
    const scene = new THREE.Scene(); scene.add(c.group); const yaw = 0.7, v = playerSpeed(1.7) / 60;
    for (let k = 0; k < 240; k++) { c.group.position.x += -Math.sin(yaw) * v; c.group.position.z += -Math.cos(yaw) * v; c.group.rotation.y = yaw; c.update(1 / 60, pose({ speed01: 1 })); }
    expect(c.displayHeight).toBeCloseTo(1.7, 2); expect(c.animator.speed01).toBeCloseTo(1, 1); expect(steps).toBeGreaterThan(10); expect(steps).toBeLessThan(18); // 3.7 steps a second for 4 s
    c.kick(0.05); c.slash(); c.setWeapon(6); c.update(1 / 60, pose({ weapon: 6, protectedNow: true })); expect(c.materials[0].transparent).toBe(true);
    c.update(1 / 60, pose({ hidden: true })); expect(c.group.visible).toBe(false); c.update(1 / 60, pose({ alive: false })); expect(c.group.visible).toBe(false);
    c.dispose();
  });
  it('muzzle() is the barrel tip of the weapon being drawn, at any size, place and pitch', () => {
    const scene = new THREE.Scene(), v = new THREE.Vector3(), w = new THREE.Vector3();
    for (const h of [0.1524, 1.7, 312]) for (let idx = 0; idx < WEAPON_ORDER.length; idx++) for (const pitch of [-1.25, -1, 0, 0.9]) {
      const c = new Character(0x3d9bff); scene.add(c.group); c.group.position.set(900, 0, -350); c.group.rotation.y = 2.1;
      for (let k = 0; k < 90; k++) c.update(1 / 30, pose({ h, weapon: idx, pitch }));
      const mesh = c.group.getObjectByName('clay_weapon')!, m = WEAPON_RIGS[WEAPON_ORDER[idx]].muzzle; scene.updateMatrixWorld(true);
      c.muzzle(v); mesh.localToWorld(w.set(m[0], m[1], m[2])); expect(v.distanceTo(w) / h, `${WEAPON_ORDER[idx]} h ${h}`).toBeLessThan(1e-6);
      // in front of the body and roughly at weapon height
      const fwd = new THREE.Vector3(-Math.sin(2.1), 0, -Math.cos(2.1)); expect(v.clone().sub(c.group.position).dot(fwd) / h).toBeGreaterThan(0.05); expect(v.y / h, `${WEAPON_ORDER[idx]} pitch ${pitch}: muzzle under the floor`).toBeGreaterThan(0.02); expect(v.y / h).toBeLessThan(1.3);
      c.bonePosition('head', w); expect(w.y / h).toBeGreaterThan(0.55); expect(Math.hypot(w.x - 900, w.z + 350) / h).toBeLessThan(0.4);
      c.dispose(); scene.remove(c.group);
    }
  });
  it('hooks work: seats, actions, ragdoll, sockets, hand targets', () => {
    const scene = new THREE.Scene(), c = new Character(0x4fe07a), v = new THREE.Vector3(), a = c.animator; scene.add(c.group);
    for (let k = 0; k < 60; k++) c.update(1 / 60, pose()); const standing = a.wp[1], handRest = c.bonePosition('hand_l', new THREE.Vector3());
    // an action moves the hands
    for (let k = 0; k < 60; k++) { c.setAction('bandage', 0.5); c.update(1 / 60, pose()); } expect(c.bonePosition('hand_l', v).distanceTo(handRest)).toBeGreaterThan(0.1); expect(a.weaponShown).toBe(false);
    c.setAction(null); for (let k = 0; k < 60; k++) c.update(1 / 60, pose()); expect(c.bonePosition('hand_l', v).distanceTo(handRest)).toBeLessThan(0.03); expect(a.weaponShown).toBe(true);
    // a ragdoll pose replaces the animation, then hands it back
    const rag = S.makePose(); rag.root[1] = 0.12; S.qeuler(rag.q, 0, -1.5, 0, 0); c.setRagdoll(rag, 1); c.update(1 / 60, pose());
    for (let i = 0; i < N * 4; i++) expect(a.pose.q[i]).toBeCloseTo(rag.q[i], 9); expect(a.pose.root[1]).toBeCloseTo(0.12, 9); expect(c.bonePosition('head', v).y).toBeLessThan(0.5);
    c.setRagdoll(rag, 0.5); c.update(1 / 60, pose()); expect(a.pose.root[1]).toBeGreaterThan(0.2); expect(a.pose.root[1]).toBeLessThan(0.35);
    c.setRagdoll(null); c.update(1 / 60, pose()); expect(a.pose.root[1]).toBeCloseTo(standing, 1);
    // sockets ride their bone
    const s = c.socket('hand_r'); c.update(1 / 60, pose()); scene.updateMatrixWorld(true); expect(s.getWorldPosition(new THREE.Vector3()).distanceTo(c.bonePosition('hand_r', v))).toBeLessThan(1e-6);
    // a hand target pulls the PALM (not the wrist, a palm's length short of it) to a world point within reach
    const target = c.bonePosition('upperarm_l', new THREE.Vector3()).add(new THREE.Vector3(-0.25, -0.2, -0.2)); c.setHandTarget('l', target);
    for (let k = 0; k < 5; k++) c.update(1 / 60, pose()); expect(c.heldPoint(v, 'l').distanceTo(target)).toBeLessThan(0.005); expect(c.bonePosition('hand_l', v).distanceTo(target)).toBeGreaterThan(0.06); c.setHandTarget('l', null);
    // seated under a vehicle seat node, the way vehicles/view.ts does it (boolean): sits, puts the weapon away, stops walking
    const seat = new THREE.Object3D(); seat.name = 'seat_0'; seat.position.set(5, 0.6, 5); scene.add(seat); c.group.position.set(0, 0, 0); seat.add(c.group); c.setSeated(true);
    for (let k = 0; k < 60; k++) { seat.position.x += 0.3; c.update(1 / 60, pose({ speed01: 1 })); }
    expect(a.pose.root[1]).toBeLessThan(0.12); expect(a.weaponShown).toBe(false); expect(a.speed01).toBeLessThan(0.01); expect(c.bonePosition('head', v).y).toBeGreaterThan(0.6 + 0.3 * 1.7);
    expect(c.muzzle(v).distanceTo(c.bonePosition('hand_r', new THREE.Vector3()))).toBeLessThan(1e-9); // weapon away: the hand stands in
    expect(a.wp[J.hand_l * 3 + 1]).toBeGreaterThan(0.2); // hands up on the wheel
    seat.remove(c.group); scene.add(c.group); c.setSeated(false); for (let k = 0; k < 90; k++) c.update(1 / 60, pose()); expect(a.pose.root[1]).toBeCloseTo(standing, 1); expect(a.weaponShown).toBe(true);
    c.dispose();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The action library (stage 2): everything in ACTION_INFO, through the real animator.
const NAMES = Object.keys(ACTION_INFO);
const finite = (a: Animator, what: string) => {
  for (let i = 0; i < N * 4; i++) if (!Number.isFinite(a.pose.q[i]) || !Number.isFinite(a.wq[i])) throw new Error(`${what}: rotation of ${BONES[i >> 2].name} is not finite`);
  for (let i = 0; i < N * 3; i++) if (!Number.isFinite(a.wp[i])) throw new Error(`${what}: position of ${BONES[Math.floor(i / 3)].name} is not finite`);
  for (let i = 0; i < 3; i++) if (!Number.isFinite(a.pose.root[i]) || !Number.isFinite(a.weaponP[i])) throw new Error(`${what}: root or weapon is not finite`);
};
/** Run an action from 0 to 1 in n updates on a settled animator; `each` sees every frame. A whole-body clip is held on its first frame first, so what is measured is the clip, not the cross-fade into it. */
function sweep(name: string, n: number, o: Partial<AnimInput>, each: (a: Animator, t: number, k: number) => void, a = new Animator()) {
  const info = ACTION_INFO[name], inp = input({ dt: Math.max(1 / 240, info.seconds / n), ...o }), calm = input({ ...o });
  for (let k = 0; k < 40; k++) a.update(calm); if (info.body) for (let k = 0; k < 40; k++) { a.setAction(name, 0); a.update(calm); }
  for (let k = 0; k < n; k++) { const t = k / (n - 1); a.setAction(name, t); a.update(inp); each(a, t, k); }
  return a;
}

describe('action library', () => {
  it('has every action the game asks for, each with a length, marks in order and props that exist', () => {
    for (const n of ['roll_f', 'roll_b', 'roll_l', 'roll_r', 'dive', 'wallhit', 'wallhit_ko', 'ko_front', 'ko_back', 'getup_front', 'getup_back', 'stumble', 'trip', 'bandage', 'drink', 'burp', 'throw_can', 'drink_can',
      'smoke', 'smoke_drag', 'smoke_hold', 'cough', 'throw_knife', 'throw', 'interact', 'buy', 'crate', 'inject', 'disarm']) expect(ACTION_INFO[n], n).toBeDefined();
    for (const n of NAMES) {
      const i = ACTION_INFO[n]; expect(i.seconds, n).toBeGreaterThan(0.2); expect(typeof ACTIONS[n]).toBe('function');
      for (let k = 0; k < i.marks.length; k++) { expect(i.marks[k].t).toBeGreaterThan(0); expect(i.marks[k].t).toBeLessThanOrEqual(1); if (k) expect(i.marks[k].t).toBeGreaterThanOrEqual(i.marks[k - 1].t); }
      for (const p of i.props) { expect(PROP_NAMES).toContain(p.prop); expect(p.from).toBeLessThan(p.to); expect(propGeometry(p.prop).attributes.position.count).toBeGreaterThan(20); }
    }
    // the game's own numbers: a 16-tick roll, a 3.0 s bandage, a 1.2 s get-up, a dive of 14 + 12 ticks, the can gulped, burped and thrown
    const tick = 1 / CONFIG.tickRate; expect(ACTION_INFO.roll_f.seconds).toBeCloseTo(CONFIG.move.roll.ticks * tick, 6); expect(ACTION_INFO.bandage.seconds).toBe(3); expect(ACTION_INFO.bandage.scaled).toBe(false);
    expect(ACTION_INFO.getup_front.seconds).toBeCloseTo(1.2, 6); expect(ACTION_INFO.dive.seconds).toBeCloseTo((CONFIG.move.dive.airTicks + CONFIG.move.dive.slideTicks) * tick, 6);
    expect(ACTION_INFO.cough.seconds).toBeCloseTo(1, 6); expect(ACTION_INFO.drink_can.parts.length).toBe(3);
    expect([0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.3, 2.9, -2.9, 7 * Math.PI / 2].map(rollAction)).toEqual(['roll_f', 'roll_r', 'roll_b', 'roll_l', 'roll_f', 'roll_b', 'roll_b', 'roll_l']);
  });
  it('every action at 50 sample times: finite bone transforms, inside the joint limits; standing, running, crouched, tiny and huge', () => {
    const cases: [string, Partial<AnimInput>][] = [['standing', {}], ['running', { moveZ: -playerSpeed(1.7) / 60 }], ['in cover', { cover: true }], ['sneaking with a pistol, aiming up', { sneak: 1, weapon: WEAPON_RIGS.pistol, pitch: 0.8 }],
      ['6 inches tall', { h: 0.1524 }], ['312 m tall, strafing', { h: 312, moveX: playerSpeed(312) / 60 }]];
    for (const name of NAMES) for (const [label, o] of cases) {
      let worst = 0, who = '', at = 0;
      sweep(name, 50, o, (a, t) => { finite(a, `${name} ${label} at ${t.toFixed(2)}`); const w = worstLimit(a); if (w.w > worst) { worst = w.w; who = w.who; at = t; } });
      expect(worst, `${name}, ${label}: ${who} at ${at.toFixed(2)}`).toBeLessThan(2e-3);
    }
    // and scrubbed in any order (a replay, a rewind): still finite, still inside the limits
    const a = new Animator(), inp = input();
    for (let n = 0; n < 4000; n++) { if (rnd() < 0.3) a.setAction(rnd() < 0.1 ? null : NAMES[Math.floor(rnd() * NAMES.length)], rr(-0.2, 1.2)); a.update(inp); finite(a, `scrub ${n}`); expect(worstLimit(a).w, `scrub ${n} ${a.action}`).toBeLessThan(2e-3); }
  });
  it('feet stay on the floor: no more than 1% of the height under it in standing actions, and no part of the body in the floor clips', () => {
    for (const name of NAMES) for (const h of [0.1524, 1.7, 312]) {
      const info = ACTION_INFO[name]; let low = 1, deep = 0, at = 0;
      sweep(name, 50, { h }, (a, t) => { for (let i = 0; i < 2; i++) { a.contact(i, t3); if (t3[1] < low) { low = t3[1]; at = t; } } deep = Math.max(deep, sunk(a.pose)); });
      expect(low, `${name} at ${h} m: a foot ${(-low * 100).toFixed(1)}% of the height under the floor at ${at.toFixed(2)}`).toBeGreaterThan(-0.01); // the task's number
      expect(deep, `${name} at ${h} m: clay under the floor`).toBeLessThan(info.body ? 0.004 : 0.03); // every lump of the body, not just the soles (a standing foot's toe lump dips a little when the heel lifts)
    }
    // the key poses the clips are made of are each stood on the floor by construction
    for (const [n, p] of Object.entries(KEY_POSES)) expect(Math.abs(sunk(p)), n).toBeLessThan(1e-9);
  });
  it('whole-body clips really move the body: the roll goes right over, a get-up ends standing, a knock-down ends lying', () => {
    const up = new Float64Array(3), headY = (a: Animator) => a.wp[J.head * 3 + 1];
    for (const name of ['roll_f', 'roll_b', 'roll_l', 'roll_r']) {
      let minUp = 1, minHead = 1; const a = sweep(name, 50, {}, (x) => { S.qrot(up, 0, x.wq, 0, 0, 1, 0); minUp = Math.min(minUp, up[1]); minHead = Math.min(minHead, headY(x)); });
      expect(minUp, name + ' goes upside down').toBeLessThan(-0.9); expect(minHead, name + ': head near the floor').toBeLessThan(0.3); S.qrot(up, 0, a.wq, 0, 0, 1, 0); expect(up[1], name + ' ends upright').toBeGreaterThan(0.9); expect(headY(a)).toBeGreaterThan(0.5);
    }
    for (const name of ['getup_front', 'getup_back']) { let first = 0; const a = sweep(name, 50, {}, (x, t, k) => { if (!k) first = headY(x); }); expect(first, name + ' starts on the floor').toBeLessThan(0.3); expect(headY(a), name + ' ends standing').toBeGreaterThan(0.68); }
    for (const name of ['trip', 'knock_front', 'knock_back', 'wallhit_ko', 'dive', 'ko_front', 'ko_back']) expect(headY(sweep(name, 50, {}, () => {})), name + ' ends lying').toBeLessThan(0.32);
    for (const name of ['stumble', 'wallhit']) expect(headY(sweep(name, 50, {}, () => {})), name + ' stays on its feet').toBeGreaterThan(0.55);
    // face down is face down, face up is face up
    const fwd = new Float64Array(3); S.qrot(fwd, 0, sweep('ko_front', 20, {}, () => {}).wq, J.chest * 4, 0, 0, -1); expect(fwd[1]).toBeLessThan(-0.8); S.qrot(fwd, 0, sweep('ko_back', 20, {}, () => {}).wq, J.chest * 4, 0, 0, -1); expect(fwd[1]).toBeGreaterThan(0.8);
  });
  it('bandage: the wrapped length only ever grows with progress, from nothing to four full turns', () => {
    let prevW = -1, prevL = -1, prevS = -1;
    for (let k = 0; k <= 3000; k++) { const t = k / 3000, w = bandageWrap(t), l = bandageLength(w), sgs = bandageSegments(w); expect(w).toBeGreaterThanOrEqual(prevW); expect(l).toBeGreaterThanOrEqual(prevL); expect(sgs).toBeGreaterThanOrEqual(prevS); prevW = w; prevL = l; prevS = sgs; }
    expect(bandageWrap(0)).toBe(0); expect(bandageLength(0)).toBe(0); expect(bandageWrap(1)).toBe(1); expect(bandageLength(1)).toBeGreaterThan(BANDAGE.turns * 2 * Math.PI * BANDAGE.radius); expect(bandageLength(0.5) / bandageLength(1)).toBeCloseTo(0.5, 1);
    // on a character, at the game's 30 Hz for its 90 ticks: the strip mesh only gains triangles, the progress the game shows and the cloth on the arm agree
    const pose: CharPose = { h: 1.7, speed01: 0, pitch: 0, cover: false, peek: false, alive: true, protectedNow: false, weapon: 3, hidden: false };
    const c = new Character(0x35e0c8), marks: string[] = []; c.onEvent = (a, m) => { expect(a).toBe('bandage'); marks.push(m); }; for (let k = 0; k < 30; k++) c.update(1 / 30, pose);
    let tris = -1, wrap = -1; const strip = () => c.group.getObjectByName('prop_bandage') as THREE.Mesh | undefined, roll = () => c.group.getObjectByName('prop_roll') as THREE.Mesh | undefined;
    for (let tick = 0; tick <= 90; tick++) {
      c.update(1 / 30, { ...pose, action: 'bandage', actionT: tick / 90 }); const n = strip()?.visible ? strip()!.geometry.drawRange.count : 0;
      expect(n, `tick ${tick}`).toBeGreaterThanOrEqual(tris); expect(c.bandage).toBeGreaterThanOrEqual(wrap); expect(c.bandage).toBeCloseTo(bandageWrap(tick / 90), 6); tris = n; wrap = c.bandage;
      if (tick > 6 && tick < 80) { expect(roll()?.visible, `roll in the hand at tick ${tick}`).toBe(true); expect(c.animator.weaponShown).toBe(false); }
    }
    expect(wrap).toBe(1); expect(tris).toBeGreaterThan(BANDAGE.turns * 18 * 6 - 1); expect(marks).toEqual(['wrap', 'wrap', 'wrap', 'wrap', 'done']);
    // done: the hands go back to the weapon, the roll is gone, the bandage stays on the arm
    for (let k = 0; k < 45; k++) c.update(1 / 30, { ...pose, action: null }); expect(c.bandage).toBe(1); expect(strip()!.visible).toBe(true); expect(roll()!.visible).toBe(false); expect(c.animator.weaponShown).toBe(true);
    c.setBandage(0); c.update(1 / 30, pose); expect(strip()!.visible).toBe(false); c.setBandage(null);
    // interrupted half way: what was wound on falls off again
    for (let tick = 0; tick <= 45; tick++) c.update(1 / 30, { ...pose, action: 'bandage', actionT: tick / 90 }); expect(c.bandage).toBeGreaterThan(0.4); expect(c.bandage).toBeLessThan(0.6);
    for (let k = 0; k < 30; k++) c.update(1 / 30, { ...pose, action: null }); expect(c.bandage).toBe(0); expect(strip()!.visible).toBe(false);
    // the winding hand goes round the forearm once per turn: its angle about the forearm, in the forearm's frame, sweeps turns * 2 pi
    const q = new Float64Array(4), v = new Float64Array(3); let swept = 0, last = NaN;
    sweep('bandage', 360, {}, (a, t) => {
      if (t < 0.12 || t > 0.9) return; const f = J.forearm_l, hnd = J.hand_r; S.qset(q, 0, -a.wq[f * 4], -a.wq[f * 4 + 1], -a.wq[f * 4 + 2], a.wq[f * 4 + 3]);
      S.qrot(v, 0, q, 0, a.wp[hnd * 3] - a.wp[f * 3], a.wp[hnd * 3 + 1] - a.wp[f * 3 + 1], a.wp[hnd * 3 + 2] - a.wp[f * 3 + 2]); const ang = Math.atan2(v[2], v[0]);
      if (!Number.isNaN(last)) { let d = ang - last; if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI; swept += d; } last = ang;
    });
    expect(Math.abs(swept) / (2 * Math.PI)).toBeGreaterThan(BANDAGE.turns * 0.85); expect(Math.abs(swept) / (2 * Math.PI)).toBeLessThan(BANDAGE.turns * 1.1);
    c.dispose();
  });
  it('release frames: reported exactly once per throw, on the frame the clock passes them, at any frame rate', () => {
    for (const name of ['throw', 'throw_knife', 'throw_can', 'drink_can']) {
      const rel = markTime(name, 'release'); expect(rel, name).toBeGreaterThan(0.3); expect(rel).toBeLessThan(0.95);
      for (const n of [7, 16, 33, 90, 400]) { // updates per throw: a 10 Hz hitch .. a 240 Hz monitor
        const a = new Animator(), inp = input({ dt: ACTION_INFO[name].seconds / n }), seen: number[] = []; for (let k = 0; k < 20; k++) a.update(inp);
        for (let rep = 0; rep < 3; rep++) { // three throws in a row
          let prev = -1; for (let k = 0; k <= n; k++) { const t = k / n; a.setAction(name, t); a.update(inp); for (let e = 0; e < a.evN; e++) if (a.events[e] === 'release') { seen.push(rep); expect(prev, `${name} at ${n} updates`).toBeLessThan(rel); expect(t).toBeGreaterThanOrEqual(rel); } prev = t; }
          a.setAction(null, 0); a.update(inp); expect(a.evN).toBe(0);
        }
        expect(seen, `${name} at ${n} updates a throw`).toEqual([0, 1, 2]);
      }
      // a clock that jitters backwards (network time): still once
      const a = new Animator(), inp = input(); let count = 0; for (let k = 0; k <= 200; k++) { a.setAction(name, Math.min(1, Math.max(0, k / 200 + (k % 3 === 0 ? -0.03 : 0.01)))); a.update(inp); for (let e = 0; e < a.evN; e++) if (a.events[e] === 'release') count++; }
      expect(count, name + ' with a jittery clock').toBe(1);
      // joined part-way (a player walks into view after the knife has left): nothing is reported late
      const b = new Animator(); let late = 0; for (let k = 0; k <= 40; k++) { b.setAction(name, Math.min(1, rel + 0.05 + k / 100)); b.update(inp); for (let e = 0; e < b.evN; e++) if (b.events[e] === 'release') late++; } expect(late).toBe(0);
    }
    // on a character that runs its own clock: one callback, the knife in the hand until then and gone from that frame on, and a point to spawn the real one at
    const pose: CharPose = { h: 1.7, speed01: 0, pitch: 0, cover: false, peek: false, alive: true, protectedNow: false, weapon: 3, hidden: false };
    const scene = new THREE.Scene(), c = new Character(0xb06bff), got: string[] = [], at = new THREE.Vector3(), chest = new THREE.Vector3(); scene.add(c.group); c.group.position.set(40, 0, -7); c.group.rotation.y = 1.1;
    let hadKnife = false, knifeAfter = false, released = false;
    c.onEvent = (a, m) => { got.push(a + ':' + m); if (m === 'release') { released = true; c.heldPoint(at); } };
    for (let k = 0; k < 30; k++) c.update(1 / 60, pose); c.play('throw_knife'); expect(c.action).toBe('throw_knife');
    for (let k = 0; k < 90; k++) { c.update(1 / 60, pose); const kn = c.group.getObjectByName('prop_knife') as THREE.Mesh | undefined; if (kn?.visible) { if (released) knifeAfter = true; else hadKnife = true; } }
    expect(got).toEqual(['throw_knife:release']); expect(hadKnife).toBe(true); expect(knifeAfter).toBe(false); expect(c.action).toBeNull();
    c.bonePosition('chest', chest); expect(at.distanceTo(chest)).toBeGreaterThan(0.2); expect(at.distanceTo(chest)).toBeLessThan(1.0); // within arm's reach of a 1.7 m body, in the world, not at the origin
    const fwd = new THREE.Vector3(-Math.sin(1.1), 0, -Math.cos(1.1)); expect(at.clone().sub(chest).dot(fwd), 'released in front of the chest').toBeGreaterThan(0.15);
    // the whole can: three gulps, a burp, one release, in that order
    got.length = 0; c.play('drink_can'); for (let k = 0; k < 200; k++) c.update(1 / 60, pose); expect(got).toEqual(['drink_can:gulp', 'drink_can:gulp', 'drink_can:gulp', 'drink_can:burp', 'drink_can:release']);
    c.dispose();
  });
});

describe('Character: actions, props, hits, seats', () => {
  const pose = (o: Partial<CharPose> = {}): CharPose => ({ h: 1.7, speed01: 0, pitch: 0, cover: false, peek: false, alive: true, protectedNow: false, weapon: 3, hidden: false, ...o });
  const shown = (c: Character) => { const out: string[] = []; c.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && m.name !== 'clay_body') out.push(m.name); }); return out.sort(); };
  it('props are in the hand only during their action, and no action costs more than five draw calls', () => {
    const c = new Character(0xff9f1c), want: Record<string, string[]> = { bandage: ['prop_roll', 'prop_bandage'], drink: ['prop_can'], drink_glass: ['prop_glass'], eat: ['prop_food'], smoke: ['prop_cigarette', 'prop_lighter', 'prop_ember', 'prop_flame'],
      smoke_hold: ['prop_cigarette', 'prop_ember'], cough: ['prop_cigarette', 'prop_ember'], throw_knife: ['prop_knife'], throw_can: ['prop_can'], drink_can: ['prop_can'], buy: ['prop_cash'], inject: ['prop_syringe'], interact: [], crate: [], disarm: [] };
    for (let k = 0; k < 30; k++) c.update(1 / 60, pose()); expect(shown(c)).toEqual(['clay_weapon']);
    for (const [name, props] of Object.entries(want)) {
      const seen = new Set<string>(); let most = 0; c.setBandage(0); c.setBandage(null);
      for (let k = 0; k <= 120; k++) { c.update(1 / 60, pose({ action: name, actionT: k / 120 })); const s = shown(c); most = Math.max(most, s.length + 1); for (const n of s) seen.add(n); if (k > 30 && k < 100) expect(s, `${name}: weapon put away`).not.toContain('clay_weapon'); }
      for (const p of props) expect([...seen], name).toContain(p); expect([...seen].filter((n) => n !== 'clay_weapon' && !props.includes(n)), name + ' shows only its own props').toEqual([]);
      expect(most, name + ' draw calls').toBeLessThanOrEqual(5);
      c.setBandage(0); c.setBandage(null); for (let k = 0; k < 40; k++) c.update(1 / 60, pose({ action: null })); expect(shown(c), 'after ' + name).toEqual(['clay_weapon']);
    }
    // a cigarette in the lips is at the mouth, and the ember is on its far end
    const v = new THREE.Vector3(), m = new THREE.Vector3(); for (let k = 0; k <= 60; k++) c.update(1 / 60, pose({ action: 'smoke', actionT: 0.45 })); c.group.updateMatrixWorld(true);
    c.mouth(m); c.group.getObjectByName('prop_cigarette')!.getWorldPosition(v); expect(v.distanceTo(m)).toBeLessThan(0.01 * 1.7); c.group.getObjectByName('prop_ember')!.getWorldPosition(v); expect(v.distanceTo(m) / 1.7).toBeGreaterThan(0.08); expect(v.distanceTo(m) / 1.7).toBeLessThan(0.11);
    c.bonePosition('head', v); expect(m.distanceTo(v) / 1.7).toBeLessThan(0.2); expect(c.mouthDir(v).length()).toBeCloseTo(1, 6); expect(v.z).toBeLessThan(-0.7); // it faces -Z here, head bowed a little over the flame
    // dead or hidden drops everything
    c.update(1 / 60, pose({ action: 'smoke', actionT: 0.5 })); c.update(1 / 60, pose({ alive: false })); c.update(1 / 60, pose()); c.update(1 / 60, pose()); expect(c.action).toBeNull();
    c.dispose();
  });
  it('play() runs the clock: ends, holds or loops as the action says, stretched by the scale law for body moves only', () => {
    const c = new Character(0x3d9bff); for (let k = 0; k < 30; k++) c.update(1 / 60, pose());
    const frames = (name: string, h: number) => { for (let k = 0; k < 60; k++) c.update(1 / 60, pose({ h })); c.play(name); let n = 0; while (c.action === name && n < 5000) { c.update(1 / 60, pose({ h })); n++; } return n; };
    expect(frames('roll_f', 1.7)).toBeGreaterThan(30); expect(frames('roll_f', 1.7)).toBeLessThan(35); // 16 ticks = 0.533 s
    c.displayHeight = 19.5; const big = frames('roll_f', 19.5); expect(big / 32).toBeGreaterThan(timeScale(19.5) * 0.9); expect(big / 32).toBeLessThan(timeScale(19.5) * 1.1); // a giant rolls slowly
    const band = frames('bandage', 19.5); expect(band).toBeGreaterThan(178); expect(band).toBeLessThan(184); // 3.0 s at every size
    c.play('trip'); for (let k = 0; k < 600; k++) c.update(1 / 60, pose({ h: 19.5 })); expect(c.action).toBe('trip'); expect(c.animator.playT).toBe(1); // a knock-down holds its last frame until told otherwise
    c.play('ko_front'); for (let k = 0; k < 600; k++) c.update(1 / 60, pose({ h: 19.5 })); expect(c.action).toBe('ko_front'); // loops
    c.play('getup_front', 0.5); let n = 0; while (c.action && n < 999) { c.update(1 / 60, pose({ h: 19.5 })); n++; } expect(n).toBeGreaterThan(28); expect(n).toBeLessThan(34); // an explicit length is taken as given
    c.play('no such thing'); expect(c.action).toBeNull(); c.play('cough'); c.setAction('drink', 0.2); c.update(1 / 60, pose()); expect(c.action).toBe('drink'); c.play(null); expect(c.action).toBeNull();
    c.setRoll(Math.PI / 2, 0.5); expect(c.action).toBe('roll_r'); c.setAction(null);
    c.dispose();
  });
  it('hit(): an additive flinch away from the blow from 8 directions, bigger for a harder hit, gone again in a second', () => {
    const scene = new THREE.Scene(), c = new Character(0xff6fb5), head = new THREE.Vector3(), rest = new THREE.Vector3(); scene.add(c.group); c.group.rotation.y = 0.9; c.group.position.set(12, 0, 3);
    for (let k = 0; k < 90; k++) c.update(1 / 60, pose()); c.bonePosition('head', rest);
    const moved = (deg: number, strength: number, o: Partial<CharPose> = {}) => { // how far the head goes along the blow, in body heights, 100 ms after it
      for (let k = 0; k < 120; k++) c.update(1 / 60, pose(o)); c.bonePosition('head', rest); const a = (deg * Math.PI) / 180, dx = Math.sin(a), dz = -Math.cos(a); c.hit(dx, dz, strength);
      for (let k = 0; k < 6; k++) c.update(1 / 60, pose(o)); c.bonePosition('head', head); expect(worstLimit(c.animator).w).toBeLessThan(2e-3); return ((head.x - rest.x) * dx + (head.z - rest.z) * dz) / 1.7;
    };
    for (let deg = 0; deg < 360; deg += 45) {
      const light = moved(deg, 0.4), mid = moved(deg, 1), hard = moved(deg, 2.5);
      expect(light, `${deg} deg, light`).toBeGreaterThan(0.004); expect(mid, `${deg} deg`).toBeGreaterThan(light * 1.5); expect(hard, `${deg} deg, hard`).toBeGreaterThan(mid * 1.05); expect(hard).toBeLessThan(0.4);
    }
    for (let k = 0; k < 90; k++) c.update(1 / 60, pose()); c.bonePosition('head', head); expect(head.distanceTo(rest) / 1.7).toBeLessThan(0.01); // and it is over
    // it rides on top of an action: a hit while bandaging neither stops the bandage nor breaks a joint
    for (let k = 0; k < 30; k++) c.update(1 / 60, pose({ action: 'bandage', actionT: 0.4 })); expect(moved(180, 1.5, { action: 'bandage', actionT: 0.4 })).toBeGreaterThan(0.01); expect(c.action).toBe('bandage');
    c.hit(0, 0, 1); c.hit(NaN, 1, NaN); c.update(1 / 60, pose()); expect(Number.isFinite(c.animator.wp[J.head * 3])).toBe(true);
    c.dispose();
  });
  it('disarm(): the weapon is gone at once, the hand is flung open, the fists stay up until it is armed again', () => {
    const c = new Character(0x3d9bff), a = c.animator, v = new THREE.Vector3(), w = new THREE.Vector3(), got: string[] = []; c.onEvent = (n, m) => got.push(n + ':' + m);
    for (let k = 0; k < 60; k++) c.update(1 / 60, pose()); expect(a.weaponShown).toBe(true); const armedHand = c.bonePosition('hand_l', new THREE.Vector3()).clone();
    c.disarm(); c.update(1 / 60, pose()); expect(a.weaponShown).toBe(false); expect(c.group.getObjectByName('clay_weapon')!.visible).toBe(false); expect(c.action).toBe('disarm'); expect(got).toEqual(['disarm:drop']);
    let out = 0; for (let k = 0; k < 20; k++) { c.update(1 / 60, pose()); out = Math.max(out, c.bonePosition('hand_r', v).x - c.bonePosition('upperarm_r', w).x); } expect(out / 1.7, 'gun hand flung out to its side').toBeGreaterThan(0.12);
    for (let k = 0; k < 120; k++) c.update(1 / 60, pose()); expect(c.action).toBeNull(); expect(a.weaponShown).toBe(false);
    expect(c.bonePosition('hand_r', v).y / 1.7, 'fists up').toBeGreaterThan(0.42); expect(c.bonePosition('hand_l', v).y / 1.7).toBeGreaterThan(0.42); expect(worstLimit(a).w).toBeLessThan(2e-3);
    c.kick(0.05); c.update(1 / 60, pose()); expect(a.weaponShown).toBe(false); // firing with nothing in the hand shows nothing
    c.rearm(); for (let k = 0; k < 60; k++) c.update(1 / 60, pose()); expect(a.weaponShown).toBe(true); expect(c.bonePosition('hand_l', v).distanceTo(armedHand)).toBeLessThan(0.02);
    // the same through the pose (what a networked view does), and picking up a different weapon re-arms
    for (let k = 0; k < 30; k++) c.update(1 / 60, pose({ armed: false })); expect(a.weaponShown).toBe(false); for (let k = 0; k < 30; k++) c.update(1 / 60, pose({ armed: true })); expect(a.weaponShown).toBe(true);
    c.disarm(false); c.update(1 / 60, pose()); expect(c.action).toBeNull(); expect(a.weaponShown).toBe(false); for (let k = 0; k < 30; k++) c.update(1 / 60, pose({ weapon: 0 })); expect(a.weaponShown).toBe(true);
    c.dispose();
  });
  it('seats: driver steers, rider leans (and is found from the vehicle), pilot holds both sticks, gunner swings the gun', () => {
    const c = new Character(0xffd23f), a = c.animator, L = new THREE.Vector3(), R = new THREE.Vector3(), v = new THREE.Vector3();
    const sit = (kind: 'driver' | 'passenger' | 'rider' | 'pilot' | 'gunner', o: Partial<CharPose> = {}) => { c.setSeated(kind); for (let k = 0; k < 90; k++) c.update(1 / 60, pose(o)); expect(worstLimit(a).w, kind).toBeLessThan(2e-3); expect(a.weaponShown).toBe(false); c.bonePosition('hand_l', L); c.bonePosition('hand_r', R); };
    sit('driver'); const y0 = L.y; expect(Math.abs(L.y - R.y)).toBeLessThan(0.02); expect(a.pose.root[1]).toBeLessThan(0.12);
    sit('driver', { steer: 1 }); expect(L.y - R.y, 'right lock: left hand over the top').toBeGreaterThan(0.1); sit('driver', { steer: -1 }); expect(R.y - L.y).toBeGreaterThan(0.1);
    for (const f of ['foot_l', 'foot_r'] as const) expect(c.bonePosition(f, v).z, 'feet out in front on the pedals').toBeLessThan(-0.25);
    sit('rider'); const headZ = c.bonePosition('head', v).z; expect(headZ, 'rider leans over the bars').toBeLessThan(-0.12); expect(c.bonePosition('foot_l', v).z, 'feet back on the pegs').toBeGreaterThan(-0.2); expect(L.x).toBeLessThan(-0.15); expect(R.x).toBeGreaterThan(0.15);
    sit('rider', { lean: 1 }); const hx = c.bonePosition('head', v).x; sit('rider', { lean: -1 }); expect(hx - c.bonePosition('head', v).x, 'lean moves the head across').toBeGreaterThan(0.1);
    sit('pilot', { collective: 0 }); const lo = L.y, cx = R.x, cz = R.z; expect(Math.abs(R.x)).toBeLessThan(0.12); expect(L.x, 'collective by the left hip').toBeLessThan(-0.2); sit('pilot', { collective: 1, stickX: 1, stickY: 1 });
    expect(L.y - lo).toBeGreaterThan(0.08); expect(R.x - cx).toBeGreaterThan(0.03); expect(cz - R.z).toBeGreaterThan(0.03);
    sit('gunner'); expect(L.y).toBeGreaterThan(y0 * 0.9); const gx = (L.x + R.x) / 2; sit('gunner', { aimYaw: 0.7 }); expect((L.x + R.x) / 2 - gx, 'gun swung left: grips go right').toBeGreaterThan(0.04);
    sit('gunner', { pitch: -0.5 }); const gy = (L.y + R.y) / 2; sit('gunner', { pitch: 0.4 }); expect(gy - (L.y + R.y) / 2, 'barrel up: grips down').toBeGreaterThan(0.03);
    // the vehicles call every front seat 'driver': on a motorcycle that is the rider
    const moto = new THREE.Group(), seat = new THREE.Object3D(); moto.name = 'vehicle:moto'; seat.name = 'seat_0'; moto.add(seat); seat.add(c.group); c.setSeated(true); for (let k = 0; k < 90; k++) c.update(1 / 60, pose());
    expect(c.bonePosition('head', v).z - c.group.getWorldPosition(new THREE.Vector3()).z, 'astride, over the bars').toBeLessThan(-0.12 * 1.0);
    seat.remove(c.group); c.setSeated(false); for (let k = 0; k < 90; k++) c.update(1 / 60, pose()); expect(a.weaponShown).toBe(true);
    c.dispose();
  });
});
