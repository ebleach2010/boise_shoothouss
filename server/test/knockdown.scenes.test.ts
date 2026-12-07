import { describe, it, expect, afterEach } from 'vitest';
import {
  CONFIG, World, CAUSE, KNOCK_CAUSES, MODE, DT, buildProvingGround, heightForKills, makeMoveState, packMove, stepPlayer2, emptyInput,
  type GameEvent, type InputCmd, type SceneDef, type SceneStep,
} from '@dr/shared';
import { runScene } from '../src/gameplay/runScene';
import { movement } from '../src/gameplay/systems/movement';
import { knockdown } from '../src/gameplay/systems/knockdown';

/**
 * Build 2 in headless scenes (runScene: a real Match on the proving ground, the script driving every slot through the
 * same entry points a client uses). The contract sizes as the growth ladder reaches them: kills 0 (0.1524 m), 4
 * (2.44 m), 8 (39 m) and 11 (312 m, the largest a Boise match reaches; exactly 392 m is covered in movement.test.ts
 * and knockdown.test.ts). The definitions are built here; they borrow the id of an existing scene because SceneDef.id
 * is a SceneId, and are not added to the lobby list. CONFIG.features.move2 is switched on in each test and restored.
 */
const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); });

const LADDER = [0, 4, 8, 11];
const sys = () => [movement(), knockdown()];
const kd = (ev: GameEvent[], i: number) => ev.filter((e): e is Extract<GameEvent, { k: 'kd' }> => e.k === 'kd' && e.i === i);
const dmg = (ev: GameEvent[], i: number) => ev.filter((e): e is Extract<GameEvent, { k: 'dmg' }> => e.k === 'dmg' && e.i === i);

/** Slot 0 drives a taxi up the clean lane of Main Straight at full throttle into slot 1 (an idle bot of `kills`), 60 m ahead, then brakes. */
function runOver(kills: number): SceneDef {
  return {
    id: 'phys-bench', title: `Build 2: run over (kills ${kills})`, map: 'proving', seed: 0xb2001 + kills,
    players: [{ x: -4, z: 120, yaw: 0, seat: [0, 0] }, { x: -4, z: 60, yaw: Math.PI, kills, bot: 1 }],
    vehicles: [{ kind: 0, x: -4, z: 120, yaw: 0 }], items: [],
    steps: [
      { at: 10, who: 0, inp: { throttle: 1 }, ticks: 110 }, { at: 120, who: 0, inp: { brake: true }, ticks: 120 },
      { at: 239, who: 1, expect: { x: -4, z: 60, r: 400, alive: 1 } },
    ],
    ticks: 240,
  };
}

describe('headless scene: run over at the ladder sizes', () => {
  for (const k of LADDER) it(`kills ${k} (h = ${heightForKills(k).toFixed(4)} m): the taxi knocks the small down and hurts them (at most 60 %, alive); a giant is not knocked`, () => {
    CONFIG.features.move2 = true;
    const r = runScene(runOver(k), { systems: sys() });
    expect(r.failed).toEqual([]); expect(r.ok).toBe(true);
    const v = r.match.players.get(1)!;
    const k1 = kd(r.events, 1), d1 = dmg(r.events, 1);
    if (heightForKills(k) < 3) {
      expect(k1.length).toBeGreaterThanOrEqual(1); expect(k1[0]).toMatchObject({ by: 0, c: KNOCK_CAUSES.indexOf('vehicle') });
      expect(d1.length).toBeGreaterThanOrEqual(1); for (const d of d1) expect(d).toMatchObject({ by: 0, w: CAUSE.ram });
      expect(d1[0].a).toBeLessThanOrEqual(Math.round(CONFIG.strike.maxDamageFrac * v.maxHp));
    } else { expect(k1).toEqual([]); expect(v.hp).toBeGreaterThan(v.maxHp * 0.99); }
    expect(v.alive).toBe(true);
  });
});

/**
 * Slot 0 alone in the open arena: walk, sprint, roll, sprint long enough to dive, dive. The expects are where the
 * SHARED step puts a character given the same commands (computed below with stepPlayer2 on a fresh proving ground):
 * what the owner's client predicts is what the server does, through the scene, the queue and "who steps when".
 */
function moveScene(kills: number): { def: SceneDef; mv: number[] } {
  const script: { at: number; ticks: number; inp: Partial<InputCmd> }[] = [
    { at: 0, ticks: 20, inp: { my: 1, yaw: Math.PI } },
    { at: 20, ticks: 30, inp: { my: 1, sprint: true, yaw: Math.PI } },
    { at: 50, ticks: 1, inp: { my: 1, roll: true, yaw: Math.PI } },
    { at: 51, ticks: 40, inp: { my: 1, mx: 0.4, sprint: true, yaw: Math.PI } },
    { at: 91, ticks: 1, inp: { my: 1, sprint: true, roll: true, yaw: Math.PI } },
    { at: 92, ticks: 60, inp: { yaw: Math.PI } },
  ];
  const T = 152, h = heightForKills(kills), w = new World(buildProvingGround());
  const p = makeMoveState(h); p.x = 0; p.z = -270; p.yaw = Math.PI;
  const at: { t: number; x: number; z: number }[] = [];
  for (let t = 0; t < T; t++) {
    const s = [...script].reverse().find((q) => q.at <= t && t < q.at + q.ticks);
    p.spd = 1; p.mods &= 1;
    stepPlayer2(p, { ...emptyInput(), yaw: p.yaw, ...(s ? s.inp : {}) }, DT, w, new Set());
    if (t === 49 || t === 90 || t === T - 1) at.push({ t: t + 1, x: p.x, z: p.z });
  }
  const steps: SceneStep[] = script.map((s) => ({ at: s.at, who: 0, inp: s.inp, ticks: s.ticks }));
  for (const a of at) steps.push({ at: a.t, who: 0, expect: { x: a.x, z: a.z, r: 1e-9 } });
  steps.sort((a, b) => a.at - b.at);
  return {
    def: { id: 'phys-bench', title: `Build 2: moves (kills ${kills})`, map: 'proving', seed: 0xb2100 + kills, players: [{ x: 0, z: -270, yaw: Math.PI, kills }], vehicles: [], items: [], steps, ticks: T },
    mv: packMove(p),
  };
}

describe('headless scene: walk, sprint, roll and dive at the ladder sizes, exactly as the shared step predicts', () => {
  for (const k of LADDER) it(`kills ${k} (h = ${heightForKills(k).toFixed(4)} m)`, () => {
    CONFIG.features.move2 = true;
    const { def, mv } = moveScene(k);
    const modes = new Set<number>();
    const r = runScene(def, { systems: [...sys(), { id: 'wounds', postTick: (m) => { modes.add(m.players.get(0)!.mode); } }] });
    expect(r.failed).toEqual([]); expect(r.ok).toBe(true);
    expect(packMove(r.match.players.get(0)!)).toEqual(mv);                                         // bit for bit
    expect(modes.has(MODE.roll)).toBe(true); expect(modes.has(MODE.dive)).toBe(true);
  });
});

/** Slot 0 sprints north along the feature lane into the 0.15 m kerb pad (z 95..105), which is between step and knee height for kills 2 (0.61 m) and 3 (1.22 m). */
function kerb(kills: number): SceneDef {
  return {
    id: 'phys-bench', title: `Build 2: trip on the kerb (kills ${kills})`, map: 'proving', seed: 0xb2200 + kills,
    players: [{ x: 4, z: 112, yaw: 0, kills }], vehicles: [], items: [],
    steps: [{ at: 0, who: 0, inp: { my: 1, sprint: true }, ticks: 90 }, { at: 120, who: 0, expect: { x: 4, z: 103, r: 6, alive: 1 } }],
    ticks: 121,
  };
}

describe('headless scene: a trip on the proving ground kerb', () => {
  for (const k of [2, 3]) it(`kills ${k}: sprinting onto the kerb pad trips: kd (trip) and the trip damage`, () => {
    CONFIG.features.move2 = true;
    const r = runScene(kerb(k), { systems: sys() });
    expect(r.failed).toEqual([]);
    const k0 = kd(r.events, 0); expect(k0.length).toBe(1); expect(k0[0].c).toBe(KNOCK_CAUSES.indexOf('trip'));
    expect(dmg(r.events, 0)).toEqual([expect.objectContaining({ w: CAUSE.slam })]);
  });
  it('the same run with the switch off: nobody trips, nothing is hurt (v1 walks over everything)', () => {
    CONFIG.features.move2 = false; // the shipped tree has it on; afterEach restores
    const r = runScene(kerb(2), { systems: sys() });
    expect(kd(r.events, 0)).toEqual([]); expect(dmg(r.events, 0)).toEqual([]);
  });
});
