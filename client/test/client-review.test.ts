/**
 * The Game.ts review leftovers (C1): publishSlices must survive a bad field and a throwing subscriber, and the hook
 * dispatch must not build an argument array per call (run / first / any run many times every frame).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { slices, publishSlices, watchSlices, readSlices } from '../src/game/store';
import { GameSystems, type GameCtx, type GameSystem } from '../src/game/system';

afterEach(() => { vi.restoreAllMocks(); for (const k of Object.keys(slices)) delete (slices as Record<string, unknown>)[k]; publishSlices(); });

describe('publishSlices never throws', () => {
  it('a field that is not plain data (a cycle) is left out and reported once; the other fields are published', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad: Record<string, unknown> = { a: 1 }; bad.self = bad;
    const s = slices as Record<string, unknown>; s.money = { n: 5 }; s.cyc = bad;
    let changed: string[] = []; expect(() => { changed = publishSlices(); }).not.toThrow();
    expect(changed).toContain('money'); expect(readSlices(['money' as never])).toEqual({ money: { n: 5 } }); expect('cyc' in readSlices()).toBe(false);
    s.cyc = bad; expect(() => publishSlices()).not.toThrow(); expect(err).toHaveBeenCalledTimes(1); // reported once per field
  });
  it('a subscriber that throws does not keep the others from hearing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const heard: string[] = []; const s = slices as Record<string, unknown>;
    const u1 = watchSlices(undefined, () => { throw new Error('panel bug'); }); const u2 = watchSlices(undefined, () => heard.push('second'));
    s.money = { n: 7 }; expect(() => publishSlices()).not.toThrow(); expect(heard).toEqual(['second']); u1(); u2();
  });
});

describe('hook dispatch', () => {
  it('passes the arguments one by one: no rest parameter, no apply', () => {
    for (const f of ['run', 'first', 'any'] as const) expect(String(GameSystems.prototype[f])).not.toMatch(/\.\.\.|apply\(/);
    expect(String((GameSystems.prototype as unknown as { call: () => void }).call)).not.toMatch(/\.\.\.|apply\(/);
  });
  it('every hook still gets exactly its arguments, render its four', () => {
    const got: unknown[][] = []; const g = {} as GameCtx;
    const s = { id: 'bag', render(...a: unknown[]) { got.push(a.slice(0, 4)); return true; }, update(...a: unknown[]) { got.push(a.slice(0, 2)); } } as unknown as GameSystem;
    const r = new GameSystems().add(s); const R = {}, S = {}, C = {};
    expect(r.first('render', g, R as never, S as never, C as never)).toBe(true); r.run('update', g, 0.5);
    expect(got[0][0]).toBe(g); expect(got[0][1]).toBe(R); expect(got[0][2]).toBe(S); expect(got[0][3]).toBe(C); expect(got[1]).toEqual([g, 0.5]);
  });
});
