import { describe, it, expect, vi, afterEach } from 'vitest';
import { CLIENT_SYSTEMS, GameSystems, type GameSystem } from '../src/game/system';

/**
 * THE SWITCH. client/src/main.tsx registers every export of client/src/game/systems/*.ts that has a known id. With
 * CONFIG.features.lighting false the lighting file exports null: nothing is registered, so no hook of the system can
 * run, nothing is constructed and no material is touched. This file imports the real module both ways.
 */
const isSystem = (x: unknown): x is GameSystem => !!x && typeof x === 'object' && typeof (x as GameSystem).id === 'string' && (CLIENT_SYSTEMS as readonly string[]).includes((x as GameSystem).id);   // main.tsx's rule
const register = (mod: Record<string, unknown>) => { const r = new GameSystems(); for (const x of Object.values(mod)) if (isSystem(x)) r.add(x); return r; };
async function load(on: boolean) {
  vi.resetModules();
  vi.doMock('@dr/shared', async (orig) => { const m = await orig<typeof import('@dr/shared')>(); return { ...m, CONFIG: { ...m.CONFIG, features: { ...m.CONFIG.features, lighting: on } } }; });
  return (await import('../src/game/systems/lighting')) as unknown as Record<string, unknown>;
}
afterEach(() => { vi.doUnmock('@dr/shared'); vi.resetModules(); });

describe('CONFIG.features.lighting', () => {
  it('off: the module exports no system and nothing is registered', async () => {
    const mod = await load(false);
    expect(mod.lighting).toBeNull(); expect(Object.values(mod).filter(isSystem)).toEqual([]); expect(register(mod).ids()).toEqual([]);
  });
  it('on: exactly one system, id "lighting", which does nothing until a match starts and survives a dispose without one', async () => {
    const mod = await load(true); const r = register(mod);
    expect(r.ids()).toEqual(['lighting']); const sys = r.get('lighting') as GameSystem & { settle(): boolean; setView(v: string): void; tune(p: object): object };
    for (const hook of ['start', 'lateUpdate', 'event', 'snapshot', 'hud', 'debug', 'quality', 'dispose'] as const) expect(typeof sys[hook], hook).toBe('function');
    const out: Record<string, unknown> = {};
    sys.debug!({} as never, out); sys.dispose!({} as never); sys.lateUpdate!({} as never, 0.016); sys.quality!({} as never, 'low'); sys.event!({} as never, { k: 'destroy', b: 1 } as never);
    expect(out).toEqual({}); expect(sys.settle()).toBe(true); sys.setView('heat');
    sys.start!({ world: null } as never, {} as never); sys.debug!({} as never, out); expect(out).toEqual({});   // no world: no match
  });
  it('the HUD panel is registered only with the switch on, in the top region, reading only the exposure field', async () => {
    for (const on of [false, true]) {
      await load(on);
      const sys = await import('../src/game/system'); await import('../src/ui/panels/lighting');
      const p = sys.hudPanels('top').filter((x) => x.id === 'lighting');
      if (on) { expect(p.length).toBe(1); expect(p[0].reads).toEqual(['exposure']); } else expect(p).toEqual([]);
    }
  });
});
