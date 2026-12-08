/**
 * Migration step C3, the parts that run without a browser: the `debug` row of the controls table, the frames the
 * overlay's graph reads from perf, the scenes system's rows, and the key names prompts print. The overlay itself and
 * the scene picker are React on a real page: the C3 browser run covers them.
 */
import { describe, it, expect } from 'vitest';
import type { GameEvent, MatchInit } from '@dr/shared';
import { Perf } from '../src/game/perf';
import { scenes } from '../src/game/systems/scenes';
import { GameSystems, type GameCtx } from '../src/game/system';
import { CONTROLS, keyLabel, resolveKey, type ControlId, type ControlMode } from '../src/config/controls';

const g = {} as GameCtx;
const rows = () => { const out: Record<string, unknown> = {}; scenes.debug!(g, out); return out; };

describe('debug overlay: its key and its graph data', () => {
  it('the `debug` row is live in every mode, on a key nothing else uses, with or without the v2 switches', () => {
    for (const features of [{}, { move2: true, chassis: true, heli: true, items: true, economy: true, wounds: true, lighting: true }])
      for (const mode of ['foot', 'drive', 'fly', 'ride'] as ControlMode[]) expect(resolveKey('Backquote', mode, features)).toEqual(['debug']);
    expect(CONTROLS.debug.build).toBe(0); expect('touch' in CONTROLS.debug).toBe(false); // no on-screen button: a phone opens it from the settings panel
  });
  it('perf.recent hands out the newest frames, oldest first, and no more than fit', () => {
    const p = new Perf(); const fr = new Float32Array(4), cpu = new Float32Array(4);
    expect(p.recent(fr, cpu)).toBe(0);
    p.frame(10, 1); p.frame(20, 2); expect(p.recent(fr, cpu)).toBe(2); expect([...fr.slice(0, 2)]).toEqual([10, 20]); expect([...cpu.slice(0, 2)]).toEqual([1, 2]);
    for (let i = 3; i <= 9; i++) p.frame(i * 10, i); expect(p.recent(fr, cpu)).toBe(4); expect([...fr]).toEqual([60, 70, 80, 90]); expect([...cpu]).toEqual([6, 7, 8, 9]);
    p.frame(0, 5); expect(p.recent(fr, cpu)).toBe(4); expect([...fr]).toEqual([60, 70, 80, 90]); // the first frame after a pause has no interval and is not recorded
    p.reset(); expect(p.recent(fr, cpu)).toBe(0);
  });
  it('perf.recent is right across the wrap of the ring buffer', () => {
    const p = new Perf(); const fr = new Float32Array(3), cpu = new Float32Array(3);
    for (let i = 1; i <= 3601; i++) p.frame(i, i / 2); // one more than the buffer holds
    expect(p.recent(fr, cpu)).toBe(3); expect([...fr]).toEqual([3599, 3600, 3601]); expect([...cpu]).toEqual([1799.5, 1800, 1800.5]);
    expect(p.stats(3).frameMs.max).toBe(3601);
  });
  it('prompts print the first key of a row the way a player names it', () => {
    const want: Partial<Record<ControlId, string>> = { bagUse: 'B', bagNext: '.', bagPrev: ',', debug: '`', use: 'E', scores: 'TAB', sneak: 'SHIFT', brake: 'SPACE', cancel: 'BACKSPACE', freeLook: 'ALT', fire: '' };
    for (const [id, label] of Object.entries(want)) expect(keyLabel(id as ControlId)).toBe(label);
    for (const id of Object.keys(CONTROLS) as ControlId[]) expect(keyLabel(id)).toBe(keyLabel(id).toUpperCase());
  });
});

describe('scenes system: which scene runs, as debug rows', () => {
  it('a normal match reports nothing', () => {
    scenes.start!(g, { t: 'start', you: 0 } as MatchInit); expect(rows()).toEqual({});
  });
  it('reports the scene the match started with and the last step its script reached', () => {
    scenes.start!(g, { t: 'start', you: 0, scene: 'veh-course' } as MatchInit); expect(rows()).toEqual({ scene: 'veh-course', sceneStep: 0 });
    scenes.event!(g, { k: 'scn', id: 'veh-course', st: 4 }); expect(rows()).toEqual({ scene: 'veh-course', sceneStep: 4 });
    scenes.event!(g, { k: 'kill', v: 1, by: 0, w: 0, h: 1, streak: 1 }); expect(rows()).toEqual({ scene: 'veh-course', sceneStep: 4 }); // other events are not its business
  });
  it('a failed check arrives as a negative step and is spelled out', () => {
    scenes.start!(g, { t: 'start', you: 0, scene: 'slice' } as MatchInit); scenes.event!(g, { k: 'scn', id: 'slice', st: -3 });
    expect(rows()).toEqual({ scene: 'slice', sceneStep: -3, sceneCheck: 'FAILED at step 2' });
  });
  it('forgets the scene when the match ends, and never claims an event as its own', () => {
    scenes.start!(g, { t: 'start', you: 0, scene: 'slice' } as MatchInit); scenes.dispose!(g); expect(rows()).toEqual({});
    const e: GameEvent = { k: 'scn', id: 'slice', st: 1 }; const r = new GameSystems().add(scenes); r.begin(g, { t: 'start', you: 0 } as MatchInit);
    expect(r.any('event', g, e)).toBe(false); expect(rows()).toEqual({ scene: 'slice', sceneStep: 1 }); // a rejoin in the middle of a scene: the next step names it
    r.end(g); expect(rows()).toEqual({});
  });
});
