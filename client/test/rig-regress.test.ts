// Regressions from the adversarial review of the rig: one test per fault it found, each measured the way the review
// measured it (high-rate single-step scans, the DRAWN mesh skinned on the CPU, the drawn weapon's own vertices), so a
// fault that comes back fails here with the number that shows it. Runs in node; three.js is a maths library only.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { playerSpeed, WEAPON_ORDER } from '@dr/shared';
import * as S from '../src/player/rig/skeleton';
import { Animator, AnimInput, timeScale } from '../src/player/rig/animator';
import { WEAPON_RIGS } from '../src/player/rig/weaponrig';
import { ACTION_INFO } from '../src/player/rig/actions';
import { KEY_POSES, lowest } from '../src/player/rig/fullbody';
import { makeBodyGeometry } from '../src/player/body';
import { weaponGeometry } from '../src/player/weapons';
import { Character, CharPose } from '../src/player/Character';

const { N, J, BONES } = S;
let seed = 2468; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const input = (o: Partial<AnimInput> = {}): AnimInput => ({ dt: 1 / 60, h: 1.7, moveX: 0, moveZ: 0, turn: 0, pitch: 0, cover: false, peek: 0, sneak: -1, weapon: WEAPON_RIGS.rifle, seat: null, steer: 0, block: 0, ...o });
const pose = (o: Partial<CharPose> = {}): CharPose => ({ h: 1.7, speed01: 0, pitch: 0, cover: false, peek: false, alive: true, protectedNow: false, weapon: 3, hidden: false, ...o });
const t3 = new Float64Array(3), BODY = Object.keys(ACTION_INFO).filter((n) => ACTION_INFO[n].body);

// the drawn body, skinned here exactly as the vertex shader does it
const geo = makeBodyGeometry(0x3d9bff), GP = geo.attributes.position, GI = geo.attributes.skinIndex, GW = geo.attributes.skinWeight, M = new Float64Array(N * 16);
const FEET: number[] = []; for (let v = 0; v < GP.count; v++) for (let k = 0; k < 4; k++) if (GW.getComponent(v, k) > 0 && (GI.getComponent(v, k) === J.foot_l || GI.getComponent(v, k) === J.foot_r)) { FEET.push(v); break; }
/** height of the lowest drawn vertex (model space, body heights); `only` = a list of vertices to look at */
function meshLow(wp: Float64Array, wq: Float64Array, only?: number[]): number {
  S.skinMatrices(wp, wq, M); let lo = 9; const n = only ? only.length : GP.count;
  for (let j = 0; j < n; j++) { const v = only ? only[j] : j, x = GP.getX(v), y = GP.getY(v), z = GP.getZ(v); let yy = 0; for (let k = 0; k < 4; k++) { const w = GW.getComponent(v, k); if (w > 0) { const o = GI.getComponent(v, k) * 16; yy += w * (M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13]); } } if (yy < lo) lo = yy; }
  return lo;
}
const WGEO: Record<string, THREE.BufferAttribute> = {}; for (const id of WEAPON_ORDER) WGEO[id] = weaponGeometry(id).attributes.position as THREE.BufferAttribute;
/** lowest and highest drawn vertex of the weapon where the animator has it */
function weaponSpan(a: Animator, id: string, out: Float64Array) { const p = WGEO[id]; let lo = 9, hi = -9; for (let i = 0; i < p.count; i++) { S.qrot(t3, 0, a.weaponQ, 0, p.getX(i), p.getY(i), p.getZ(i)); const y = t3[1] + a.weaponP[1]; if (y < lo) lo = y; if (y > hi) hi = y; } out[0] = lo; out[1] = hi; }
const step = (a: Animator, prev: Float64Array) => { let d = 0, who = 0; for (let i = 0; i < N; i++) { const e = Math.hypot(a.wp[i * 3] - prev[i * 3], a.wp[i * 3 + 1] - prev[i * 3 + 1], a.wp[i * 3 + 2] - prev[i * 3 + 2]); if (e > d) { d = e; who = i; } } prev.set(a.wp); return [d, who]; };

describe('review: gait', () => {
  // was: back-pedalling threw a knee and an ankle 12 to 20 cm in one step, 42 of 288 direction x speed cases had a jump
  it('no joint jumps in one step of a 480 Hz clock: 24 directions, creep to sprint, three sizes', () => {
    let worst = 0, at = '';
    for (const [h, speeds] of [[1.7, [0.2, 0.5, 1, 1.45]], [0.1524, [1]], [19.5, [1]]] as const) for (const s of speeds) for (let deg = 0; deg < 360; deg += 15) {
      const hz = 480, a = new Animator(), dt = timeScale(h) / hz, inp = input({ h, dt }), v = playerSpeed(h) * s * dt, th = (deg * Math.PI) / 180, prev = new Float64Array(N * 3);
      for (let k = 0; k < 3.5 * hz; k++) { inp.moveX = Math.sin(th) * v; inp.moveZ = -Math.cos(th) * v; a.update(inp); const [d, who] = step(a, prev); if (k > hz && d > worst) { worst = d; at = `${BONES[who].name}, ${h} m, ${s} x run, ${deg} deg`; } }
    }
    expect(worst, at).toBeLessThan(0.03); // a real stride moves a joint about 0.012 heights a step
  }, 60000);
  it('back-pedalling at 60 Hz the knees never teleport', () => {
    const a = new Animator(), inp = input(), v = playerSpeed(1.7) / 60, prev = new Float64Array(N * 3); let worst = 0;
    for (let k = 0; k < 1200; k++) { inp.moveZ = v; a.update(inp); const kl = J.shin_l * 3, kr = J.shin_r * 3; if (k > 60) worst = Math.max(worst, Math.hypot(a.wp[kl] - prev[kl], a.wp[kl + 1] - prev[kl + 1], a.wp[kl + 2] - prev[kl + 2]), Math.hypot(a.wp[kr] - prev[kr], a.wp[kr + 1] - prev[kr + 1], a.wp[kr + 2] - prev[kr + 2])); prev.set(a.wp); }
    expect(worst).toBeLessThan(0.07);
  });
  // was: toes 3 to 5% of the height under the floor in every gait (the foot pivoted about a point inside the sole)
  it('the DRAWN feet stay on the floor in every gait', () => {
    for (const [label, s, dx, dz, sneak] of [['walk', 0.5, 0, -1, -1], ['run', 1, 0, -1, -1], ['sprint', 1.45, 0, -1, -1], ['strafe', 1, 1, 0, -1], ['back-pedal', 1, 0, 1, -1], ['diagonal', 1, 0.7, -0.7, -1], ['sneak', 0.45, 0, -1, 1], ['slow walk', 0.2, 0, -1, -1]] as const) {
      const a = new Animator(), inp = input({ sneak }), v = (playerSpeed(1.7) * s) / 60; let lo = 9;
      for (let k = 0; k < 240; k++) { inp.moveX = dx * v; inp.moveZ = dz * v; a.update(inp); if (k > 20) lo = Math.min(lo, meshLow(a.wp, a.wq, FEET)); }
      expect(lo, label).toBeGreaterThan(-0.002); expect(lo, label + ': and they do reach it').toBeLessThan(0.004);
    }
  });
});

describe('review: marks', () => {
  // was: 151 of 651 runs lost or doubled a mark at 10 Hz, 4 Hz, with jitter or after a hitch (a tiny body's clip is over in a frame)
  it('every mark exactly once through play(), at any frame rate, with jitter, through a one-second hitch, at any size', () => {
    const rates: [string, () => number][] = [['60 Hz', () => 1 / 60], ['10 Hz', () => 0.1], ['4 Hz', () => 0.25], ['jitter 5..200 ms', () => 0.005 + rnd() * 0.195], ['a 1 s hitch', () => 1]]; const bad: string[] = [];
    for (const h of [0.1524, 1.7, 19.5]) for (const name of Object.keys(ACTION_INFO)) {
      const info = ACTION_INFO[name]; if (!info.marks.length || info.after === 'loop') continue;
      for (const [label, f] of rates) {
        const c = new Character(0x3d9bff), got: string[] = []; for (let k = 0; k < 10; k++) c.update(1 / 60, pose({ h })); c.onEvent = (_a, m) => got.push(m);
        c.play(name); const len = info.seconds * (info.scaled ? timeScale(h) : 1); for (let t = 0; t < len + 1.5;) { const dt = f(); c.update(dt, pose({ h })); t += dt; }
        const want = info.marks.map((m) => m.name).join(','); if (got.join(',') !== want) bad.push(`${name} at ${h} m, ${label}: wanted [${want}] got [${got.join(',')}]`); c.dispose();
      }
    }
    expect(bad).toEqual([]);
  }, 60000);
  it('and when the game drives the clock itself: setAction(name, t) at 4 Hz, a clip that starts late, a loop that wraps', () => {
    for (const name of ['throw', 'inject', 'drink_can', 'roll_f', 'trip']) {
      const info = ACTION_INFO[name], a = new Animator(), inp = input({ dt: 0.25 }), got: string[] = []; for (let k = 0; k < 4; k++) a.update(inp);
      for (let t = 0.3; ; t += 0.25 / info.seconds) { a.setAction(name, Math.min(1, t)); a.update(inp); for (let i = 0; i < a.evN; i++) got.push(a.events[i]); if (t >= 1) break; } // first seen 0.3 of the way in: what it missed is reported then
      expect(got.join(','), name).toBe(info.marks.map((m) => m.name).join(','));
    }
    // an explicit `from` is the truth: (from, t] and nothing else, and from > t means the loop went round
    const a = new Animator(), inp = input(), got: string[] = []; const run = (t: number, from: number) => { a.setAction('roll_f', t, from); a.update(inp); for (let i = 0; i < a.evN; i++) got.push(a.events[i]); };
    run(0.1, -1); expect(got).toEqual([]); run(0.5, 0.1); expect(got).toEqual(['thud']); run(0.5, 0.5); run(0.6, 0.5); expect(got).toEqual(['thud']); run(0.2, 0.6); expect(got).toEqual(['thud', 'feet']); run(0.9, 0.2); expect(got).toEqual(['thud', 'feet', 'thud', 'feet']);
  });
});

describe('review: actions', () => {
  // was: inject on the move threw the hands 30 to 52 cm in one step (its target rode the swinging thigh); a hand still turned to aim a weapon
  // that had been put away flipped at the wrist's limit and the support hand followed the hidden weapon; 45 action x gait cases over 85 mm
  it('no joint jumps in one step and no hand flips, coming into every action from 13 gaits and aims and going out again (480 Hz)', () => {
    const starts: [string, Partial<AnimInput>, number][] = [['standing', {}, 0], ['walking', {}, 0.5], ['running', {}, 1], ['sprinting', {}, 1.45], ['strafing', {}, -1], ['sneaking', { sneak: 1 }, 0.45], ['backpedal', {}, -2], ['pistol run', { weapon: WEAPON_RIGS.pistol }, 1],
      ['rocket run', { weapon: WEAPON_RIGS.rocket }, 1], ['blade run', { weapon: WEAPON_RIGS.blade }, 1], ['cover', { cover: true }, 0], ['aim down', { pitch: -1.1 }, 0], ['aim up', { pitch: 1.1 }, 0]];
    let worst = 0, at = '', turn = 0, tat = '', arms = 0, aat = ''; const hs = [J.hand_l, J.hand_r], q = new Float64Array(8), prev = new Float64Array(N * 3);
    for (const name of Object.keys(ACTION_INFO)) for (const [label, o, mv] of starts) {
      const hz = 480, a = new Animator(), dt = 1 / hz, inp = input({ dt, ...o }), v = playerSpeed(1.7) * dt, info = ACTION_INFO[name], n = Math.round(info.seconds * hz);
      const move = () => { inp.moveZ = mv === -2 ? v : mv > 0 ? -v * mv : 0; inp.moveX = mv === -1 ? v : 0; };
      for (let k = 0; k < hz / 2; k++) { move(); a.update(inp); } prev.set(a.wp);
      for (let k = 0; k <= n + hz / 2; k++) {
        if (k <= n) a.setAction(name, k / n); else a.setAction(null, 0); if (info.body) inp.moveX = inp.moveZ = 0; else move(); for (let j = 0; j < 2; j++) for (let c = 0; c < 4; c++) q[j * 4 + c] = a.wq[hs[j] * 4 + c]; a.update(inp);
        const [d, who] = step(a, prev); if (d > worst) { worst = d; at = `${name} from ${label}: ${BONES[who].name} at ${k <= n ? (k / n).toFixed(3) : 'the end'}`; }
        if (!info.body && d > arms) { arms = d; aat = `${name} from ${label}: ${BONES[who].name} at ${k <= n ? (k / n).toFixed(3) : 'the end'}`; }
        for (let j = 0; j < 2; j++) { let dot = 0; for (let c = 0; c < 4; c++) dot += q[j * 4 + c] * a.wq[hs[j] * 4 + c]; const ang = 2 * Math.acos(Math.min(1, Math.abs(dot))); if (ang > turn) { turn = ang; tat = `${name} from ${label}: ${BONES[hs[j]].name}`; } }
      }
    }
    expect(worst, at).toBeLessThan(0.05); // 85 mm at 1.7 m: the review's bar. The fastest are knock-downs coming in over 90 ms
    expect(arms, aat).toBeLessThan(0.045); expect(turn, tat).toBeLessThan(0.4);
  }, 120000);
  it('inject: the fist rides the thigh it jabs, on the move too', () => {
    for (const mv of [0, 1, 1.45]) {
      const a = new Animator(), inp = input(), v = (playerSpeed(1.7) * mv) / 60; let far = 0; for (let k = 0; k < 60; k++) { inp.moveZ = -v; a.update(inp); }
      for (let k = 0; k <= 60; k++) { a.setAction('inject', k / 60); inp.moveZ = -v; a.update(inp); if (k < 26 || k > 44) continue; // needle in: 0.42 .. 0.74
        const th = J.thigh_r; S.qrot(t3, 0, a.wq, th * 4, 0.012, -0.085, -0.062); const hx = a.wp[J.hand_r * 3] - a.wp[th * 3] - t3[0], hy = a.wp[J.hand_r * 3 + 1] - a.wp[th * 3 + 1] - t3[1], hz = a.wp[J.hand_r * 3 + 2] - a.wp[th * 3 + 2] - t3[2]; far = Math.max(far, Math.hypot(hx, hy, hz)); }
      expect(far, `speed ${mv}`).toBeLessThan(0.2); expect(far, `speed ${mv}`).toBeGreaterThan(0.05); // a syringe-length off the spot, not through the leg and not waving about
    }
  });
  it('blend-in and blend-out of a body move stretch with the scale law like the move itself', () => {
    for (const h of [0.1524, 1.7, 312]) for (const name of ['roll_f', 'inject']) {
      const info = ACTION_INFO[name], a = new Animator(), inp = input({ h, dt: timeScale(h) / 60 }); for (let k = 0; k < 30; k++) a.update(inp); a.setAction(name, 0.01); a.update(inp);
      expect((a as unknown as { fadeLen: number }).fadeLen, `${name} at ${h} m`).toBeCloseTo(info.blendIn * (info.scaled ? timeScale(h) : 1), 9);
    }
    expect(ACTION_INFO.roll_f.scaled).toBe(true); expect(ACTION_INFO.inject.scaled).toBe(false);
  });
  it('throw: the grenade is in the hand until the release', () => {
    const c = new Character(0x3d9bff), g = () => c.group.getObjectByName('prop_grenade')!.visible; for (let k = 0; k < 20; k++) c.update(1 / 60, pose({ weapon: WEAPON_ORDER.indexOf('grenade') }));
    for (let k = 0; k <= 60; k++) { c.update(1 / 60, pose({ action: 'throw', actionT: k / 60, weapon: WEAPON_ORDER.indexOf('grenade') })); if (k >= 6 && k < 28) expect(g(), `t=${k / 60}`).toBe(true); if (k > 34) expect(g(), `t=${k / 60}`).toBe(false); }
    c.dispose();
  });
});

describe('review: the floor', () => {
  const clips = (each: (name: string, a: Animator, phase: string, k: number) => void, o: Partial<AnimInput> = {}) => {
    for (const name of BODY) for (const mv of [0, 1]) {
      const a = new Animator(), inp = input(o), v = (playerSpeed(1.7) * mv) / 60; for (let k = 0; k < 45; k++) { inp.moveZ = -v; a.update(inp); } inp.moveZ = 0;
      for (let k = 0; k <= 60; k++) { a.setAction(name, k / 60); a.update(inp); each(name, a, k < 8 ? 'coming in' : 'inside', k); }
      for (let k = 0; k < 30; k++) { a.setAction(null, 0); a.update(inp); each(name, a, 'letting go', k); }
    }
  };
  // was: cross-fades into and out of whole-body clips sank the body up to 9% of its height (two poses that each lie on the floor do not blend into one that does)
  it('nothing DRAWN goes under it in a whole-body clip, coming into it, or letting go of it', () => {
    let clay = 0, cat = '', mesh = 0, mat = '';
    clips((name, a, phase, k) => { const c = lowest(a.wp, a.wq); if (c < clay) { clay = c; cat = `${name}, ${phase}`; } if (k % 3 === 0) { const m = meshLow(a.wp, a.wq); if (m < mesh) { mesh = m; mat = `${name}, ${phase}`; } } });
    expect(clay, cat).toBeGreaterThan(-1e-6); expect(mesh, mat).toBeGreaterThan(-0.003);
  }, 60000);
  // was: a respawn after dying knocked out rose out of the floor over a third of a second
  it('a respawn stands at once, wherever it died', () => {
    for (const how of ['ko_front', 'ko_back', 'roll_f']) {
      const c = new Character(0x3d9bff), a = c.animator; for (let k = 0; k < 30; k++) c.update(1 / 60, pose()); for (let k = 0; k < 40; k++) c.update(1 / 60, pose({ action: how, actionT: 0.5 }));
      for (let k = 0; k < 5; k++) c.update(1 / 60, pose({ alive: false })); c.update(1 / 60, pose());
      expect(a.wp[J.pelvis * 3 + 1], how).toBeGreaterThan(0.36); expect(a.wp[J.head * 3 + 1], how).toBeGreaterThan(0.62); expect(lowest(a.wp, a.wq), how).toBeGreaterThan(-0.002); c.dispose();
    }
  });
  // was: rifle, sniper and rocket up to 215 mm through the floor in get-ups, rolls and knock-downs
  it('the DRAWN weapon stays out of it in every whole-body clip: pistol, rifle, sniper, rocket', () => {
    const span = new Float64Array(2);
    for (const id of ['pistol', 'rifle', 'sniper', 'rocket'] as const) { let lo = 0, at = ''; clips((name, a, phase) => { if (!a.weaponShown) return; weaponSpan(a, id, span); if (span[0] < lo) { lo = span[0]; at = `${name}, ${phase}`; } }, { weapon: WEAPON_RIGS[id] }); expect(lo, `${id}: ${at}`).toBeGreaterThan(-0.004); }
  }, 60000);
  it('each weapon\'s hull boxes (what the floor test uses) hold its drawn mesh, and are not much bigger', () => {
    for (const id of WEAPON_ORDER) {
      const p = WGEO[id], hull = WEAPON_RIGS[id].hull, nb = hull.length / 6; expect(nb, id).toBeGreaterThan(0); let out = 0; const bb = [9, -9, 9, -9, 9, -9], hb = [9, -9, 9, -9, 9, -9];
      for (let i = 0; i < p.count; i++) { const v = [p.getX(i), p.getY(i), p.getZ(i)]; let d = 9; for (let b = 0; b < nb; b++) { let e = 0; for (let c = 0; c < 3; c++) e = Math.max(e, hull[b * 6 + c * 2] - v[c], v[c] - hull[b * 6 + c * 2 + 1]); d = Math.min(d, e); } out = Math.max(out, d); for (let c = 0; c < 3; c++) { bb[c * 2] = Math.min(bb[c * 2], v[c]); bb[c * 2 + 1] = Math.max(bb[c * 2 + 1], v[c]); } }
      for (let b = 0; b < nb; b++) for (let c = 0; c < 3; c++) { hb[c * 2] = Math.min(hb[c * 2], hull[b * 6 + c * 2]); hb[c * 2 + 1] = Math.max(hb[c * 2 + 1], hull[b * 6 + c * 2 + 1]); }
      expect(out, `${id}: a vertex outside every box`).toBeLessThan(0.0015); for (let c = 0; c < 3; c++) { expect(hb[c * 2], id).toBeGreaterThan(bb[c * 2] - 0.004); expect(hb[c * 2 + 1], id).toBeLessThan(bb[c * 2 + 1] + 0.004); }
    }
  });
  it('the clay stand-ins the floor test uses cover the drawn body: key poses as keyed, and tumbled every way up', () => {
    const tmp = S.makePose(), wp = new Float64Array(N * 3), wq = new Float64Array(N * 4), q = new Float64Array(4); let under = 0, over = 0, who = '';
    for (const [name, p] of Object.entries(KEY_POSES)) { S.fk(p, wp, wq); const d = meshLow(wp, wq) - lowest(wp, wq); expect(d, name + ' as keyed').toBeGreaterThan(-0.002);
      for (let k = 0; k < 12; k++) { S.copyPose(tmp, p); const u1 = rnd(), u2 = rnd() * 6.2832, u3 = rnd() * 6.2832; q[0] = Math.sqrt(1 - u1) * Math.sin(u2); q[1] = Math.sqrt(1 - u1) * Math.cos(u2); q[2] = Math.sqrt(u1) * Math.sin(u3); q[3] = Math.sqrt(u1) * Math.cos(u3);
        S.qmul(tmp.q, 0, q, 0, tmp.q, 0); S.fk(tmp, wp, wq); const e = meshLow(wp, wq) - lowest(wp, wq); if (e < under) { under = e; who = name; } over = Math.max(over, e); } }
    expect(under, who).toBeGreaterThan(-0.006); expect(over).toBeLessThan(0.035); // never much under the stand-ins, and they are not padding
  }, 60000);
});

describe('review: knocked out on its back', () => {
  // was: balanced on the hat and the pack with the legs horizontal in mid-air (ankles 38 to 41 cm up at 1.7 m) and the rifle held vertical
  it('lies on the floor: seat, pack, both heels and both hands down, head back, the weapon flat beside the hand', () => {
    const a = new Animator(), inp = input(), wp = a.wp, wq = a.wq, span = new Float64Array(2); for (let k = 0; k < 30; k++) a.update(inp); const low = (n: S.BoneName) => lowest(wp, wq, J[n]);
    for (let k = 0; k < 240; k++) { a.setAction('ko_back', (k % 180) / 180); a.update(inp); if (k < 60) continue; // it breathes: every frame of the loop
      for (const n of ['pelvis', 'chest', 'foot_l', 'foot_r', 'hand_l', 'hand_r'] as const) expect(low(n), n).toBeLessThan(0.015);
      for (const n of ['shin_l', 'forearm_l', 'forearm_r', 'head'] as const) expect(low(n), n).toBeLessThan(0.035);
      expect(Math.max(wp[J.foot_l * 3 + 1], wp[J.foot_r * 3 + 1]), 'ankles').toBeLessThan(0.1); expect(wp[J.shin_l * 3 + 1], 'the straight knee').toBeLessThan(0.1); expect(wp[J.shin_r * 3 + 1], 'the crooked knee').toBeLessThan(0.17);
      expect(wp[J.pelvis * 3 + 1], 'pelvis').toBeLessThan(0.12); expect(Math.max(wp[J.hand_l * 3 + 1], wp[J.hand_r * 3 + 1]), 'wrists').toBeLessThan(0.085);
      S.qrot(t3, 0, wq, J.chest * 4, 0, 0, -1); expect(t3[1], 'chest faces the sky').toBeGreaterThan(0.9); S.qrot(t3, 0, wq, J.head * 4, 0, 0, -1); expect(t3[1], 'so does the face').toBeGreaterThan(0.45);
      weaponSpan(a, 'rifle', span); expect(span[0], 'rifle').toBeGreaterThan(-0.004); expect(span[1], 'rifle lies flat').toBeLessThan(0.14);
    }
    expect(lowest(wp, wq)).toBeGreaterThan(-1e-6); expect(meshLow(wp, wq)).toBeGreaterThan(-0.002);
  });
  it('knock_back, wallhit_ko and getup_back pass through the same pose', () => {
    const a = new Animator(), inp = input(), b = new Animator(), end = new Float64Array(N * 3); for (let k = 0; k < 20; k++) { a.update(inp); b.update(inp); }
    for (let k = 0; k < 60; k++) { b.setAction('ko_back', 0); b.update(inp); } end.set(b.wp);
    for (const name of ['knock_back', 'wallhit_ko']) { const c = new Animator(); for (let k = 0; k < 20; k++) c.update(inp); for (let k = 0; k <= 80; k++) { c.setAction(name, Math.min(1, k / 60)); c.update(inp); } let d = 0; for (let i = 0; i < N * 3; i++) d = Math.max(d, Math.abs(c.wp[i] - end[i])); expect(d, name).toBeLessThan(0.02); }
  });
});

describe('review: bad input', () => {
  // was: one NaN or Infinity height (or NaN dt) made the figure invisible for good; a negative dt blew the growth spring up
  it('a height or a time step that is not a number costs nothing: the body stays at its last size', () => {
    const c = new Character(0x3d9bff), a = c.animator; for (let k = 0; k < 60; k++) c.update(1 / 60, pose({ h: 1.7 }));
    for (const [h, dt] of [[NaN, 1 / 60], [Infinity, 1 / 60], [-3, 1 / 60], [0, 1 / 60], [1.7, NaN], [1.7, -0.5], [1.7, Infinity], [1.7, -Infinity], [1e300, 1e300]] as const) {
      for (let k = 0; k < 3; k++) c.update(dt, pose({ h })); expect(c.group.visible, `${h}, ${dt}`).toBe(true); expect(c.displayHeight, `${h}, ${dt}`).toBeGreaterThan(0.02); if (h !== 1e300) expect(c.displayHeight, `${h}, ${dt}`).toBeLessThan(2.2);
      expect(Number.isFinite(c.group.scale.x) && c.group.scale.x > 0, `${h}, ${dt}`).toBe(true); for (let i = 0; i < N * 3; i++) expect(Number.isFinite(a.wp[i])).toBe(true);
      for (let k = 0; k < 90; k++) c.update(1 / 60, pose({ h: 1.7 }));
    }
    expect(c.displayHeight).toBeCloseTo(1.7, 2); expect(a.wp[J.head * 3 + 1]).toBeGreaterThan(0.65); c.dispose();
  });
  // was: a weapon index out of range drew a pistol while the game thought otherwise, and NaN re-armed a disarmed body
  it('a weapon index that is not one changes nothing, and does not hand a knocked-away weapon back', () => {
    const c = new Character(0x3d9bff), a = c.animator, name = () => (c.group.getObjectByName('clay_weapon') as THREE.Mesh).geometry; for (let k = 0; k < 30; k++) c.update(1 / 60, pose({ weapon: 3 })); const rifle = name();
    for (const w of [NaN, Infinity, -Infinity, undefined as unknown as number]) { c.update(1 / 60, pose({ weapon: w })); expect(name(), String(w)).toBe(rifle); }
    c.update(1 / 60, pose({ weapon: 99 })); expect(name()).toBe(weaponGeometry(WEAPON_ORDER[WEAPON_ORDER.length - 1])); c.update(1 / 60, pose({ weapon: -5 })); expect(name()).toBe(weaponGeometry(WEAPON_ORDER[0])); c.update(1 / 60, pose({ weapon: 2.4 })); expect(name()).toBe(weaponGeometry(WEAPON_ORDER[2]));
    c.update(1 / 60, pose({ weapon: 3 })); c.disarm(false); for (const w of [NaN, Infinity, 3, 3.2]) { for (let k = 0; k < 20; k++) c.update(1 / 60, pose({ weapon: w })); expect(a.armed, String(w)).toBe(false); expect(a.weaponShown, String(w)).toBe(false); }
    for (let k = 0; k < 30; k++) c.update(1 / 60, pose({ weapon: 0 })); expect(a.armed, 'picking another weapon up arms it').toBe(true); expect(a.weaponShown).toBe(true); c.dispose();
  });
  it('a ragdoll takes over without a pop even when it is not on this body\'s floor', () => {
    const c = new Character(0x3d9bff), a = c.animator, rag = S.makePose(); rag.root[1] = 0.05; S.qeuler(rag.q, 0, -1.5, 0, 0); for (let k = 0; k < 30; k++) c.update(1 / 60, pose());
    let last = 0, worst = 0; for (let k = 0; k <= 50; k++) { c.setRagdoll(rag, k / 50); c.update(1 / 60, pose()); if (k > 0) worst = Math.max(worst, Math.abs(a.pose.root[1] - last)); last = a.pose.root[1]; }
    expect(a.pose.root[1]).toBeCloseTo(0.05, 9); expect(worst).toBeLessThan(0.02); c.dispose();
  });
});
