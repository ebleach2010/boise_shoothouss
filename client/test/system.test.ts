import { describe, it, expect } from 'vitest';
import type { GameEvent } from '@dr/shared';
import { CLIENT_SYSTEMS, GameSystems, addPanel, hudPanels, type GameCtx, type GameSystem, type UsePrompt } from '../src/game/system';
import { CONTROLS, controlKeys, ctxOverlap, type ControlDef, type ControlId } from '../src/config/controls';

const g = {} as GameCtx;

describe('GameSystems', () => {
  it('the order table has no repeats', () => { expect(new Set(CLIENT_SYSTEMS).size).toBe(CLIENT_SYSTEMS.length); expect(CLIENT_SYSTEMS).toContain('lighting'); expect(CLIENT_SYSTEMS).toContain('replay'); });
  it('runs hooks in CLIENT_SYSTEMS order whatever the registration order', () => {
    const log: string[] = []; const mk = (id: GameSystem['id']): GameSystem => ({ id, update: (_g, dt) => { log.push(`${id}:${dt}`); } });
    const r = new GameSystems().add(mk('replay')).add(mk('items')).add(mk('lighting'));
    expect(r.ids()).toEqual(['lighting', 'items', 'replay']); r.run('update', g, 0.016); expect(log).toEqual(['lighting:0.016', 'items:0.016', 'replay:0.016']);
    r.run('lateUpdate', g, 0.016); expect(log.length).toBe(3); expect(r.get('items')?.id).toBe('items'); expect(r.get('heli')).toBeUndefined();
  });
  it('rejects duplicates and unknown ids', () => {
    const r = new GameSystems().add({ id: 'heli' });
    expect(() => r.add({ id: 'heli' })).toThrow('system registered twice: heli'); expect(() => r.add({ id: 'nope' as never })).toThrow('unknown system id: nope');
  });
  it('first(): the first system that returns true takes over (camera, prediction ownership)', () => {
    const log: string[] = []; let flying = false, replaying = false;
    const r = new GameSystems()
      .add({ id: 'replay', camera: () => { log.push('replay'); return replaying; } })
      .add({ id: 'heli', camera: () => { log.push('heli'); return flying; } })
      .add({ id: 'movement', predict: () => { log.push('movement'); return true; } });
    expect(r.first('camera', g, 0.016)).toBe(false); expect(log).toEqual(['heli', 'replay']);
    log.length = 0; flying = true; replaying = true; expect(r.first('camera', g, 0.016)).toBe(true); expect(log).toEqual(['heli']);
    expect(r.first('use', g)).toBe(false);
  });
  it('any(): every system sees an event; one of them answering true only tells Game to skip its own handling', () => {
    const log: string[] = []; const e = { k: 'kill', v: 1, by: 0, w: 0, h: 1, streak: 1 } as GameEvent;
    const r = new GameSystems()
      .add({ id: 'replay', event: () => { log.push('replay'); } }).add({ id: 'economy', event: () => { log.push('economy'); return false; } })
      .add({ id: 'effects', event: () => { log.push('effects'); return true; } }).add({ id: 'lighting', event: () => { log.push('lighting'); return true; } });
    expect(r.any('event', g, e)).toBe(true); expect(log).toEqual(['lighting', 'effects', 'economy', 'replay']);
    log.length = 0; expect(r.first('event', g, e)).toBe(true); expect(log).toEqual(['lighting']); // what first() would have done: three systems never hear of the kill
    expect(new GameSystems().add({ id: 'wounds', event: () => {} }).any('event', g, e)).toBe(false);
    for (const id of ['smoking', 'bag']) expect(CLIENT_SYSTEMS).toContain(id);
    expect(CLIENT_SYSTEMS.indexOf('vehicles')).toBeLessThan(CLIENT_SYSTEMS.indexOf('heli')); expect(CLIENT_SYSTEMS.indexOf('heli')).toBeLessThan(CLIENT_SYSTEMS.indexOf('seats'));
  });
  it('HUD panels: one per system, drawn in CLIENT_SYSTEMS order', () => {
    const view = () => null;
    addPanel({ id: 'wounds', slot: 'left', view }); addPanel({ id: 'bag', slot: 'bottom', view }); addPanel({ id: 'lighting', slot: 'left', view });
    expect(hudPanels().map((p) => p.id)).toEqual(['lighting', 'wounds', 'bag']); expect(hudPanels('left').map((p) => p.id)).toEqual(['lighting', 'wounds']); expect(hudPanels('top')).toEqual([]);
    expect(() => addPanel({ id: 'bag', slot: 'top', view })).toThrow('panel registered twice: bag'); expect(() => addPanel({ id: 'nope' as never, slot: 'top', view })).toThrow('unknown system id: nope');
  });
  it('collects use prompts in order and keeps `this`', () => {
    const p = (text: string): UsePrompt => ({ text, x: 0, y: 0, z: 0, ok: true });
    const seats = { id: 'seats' as const, label: 'ENTER TAXI', usePrompt(): UsePrompt | null { return p(this.label); } };
    const r = new GameSystems().add({ id: 'economy', usePrompt: () => p('BUY') }).add({ id: 'items', usePrompt: () => null }).add(seats);
    expect(r.prompts(g).map((x) => x.text)).toEqual(['ENTER TAXI', 'BUY']);
  });
});

describe('controls table', () => {
  const ids = Object.keys(CONTROLS) as ControlId[]; const row = (id: ControlId): ControlDef => CONTROLS[id];
  const clashes = (features: Record<string, boolean>) => {
    const out: string[] = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      if (!ctxOverlap(row(ids[i]).ctx, row(ids[j]).ctx)) continue;
      const a = controlKeys(ids[i], features), b = controlKeys(ids[j], features);
      for (const k of a) if (b.includes(k)) out.push(`${ids[i]}/${ids[j]}:${k}`);
      const ma = row(ids[i]).mouse, mb = row(ids[j]).mouse; const live = (id: ControlId) => !row(id).flag || features[row(id).flag!];
      if (ma !== undefined && ma === mb && live(ids[i]) && live(ids[j])) out.push(`${ids[i]}/${ids[j]}:mouse${ma}`);
    }
    return out;
  };
  it('no two actions that can be live together share a key or a button, with the v2 switches off and on', () => {
    expect(clashes({})).toEqual([]); expect(clashes({ move2: true, chassis: true, heli: true, items: true, economy: true, wounds: true, lighting: true })).toEqual([]);
  });
  it('today\'s bindings are untouched while the switches are off; sprint takes Shift from sneak only when move2 is on', () => {
    expect(controlKeys('sneak', {})).toEqual(['ShiftLeft', 'ShiftRight', 'KeyC']); expect(controlKeys('sprint', {})).toEqual([]); expect(controlKeys('roll', {})).toEqual([]);
    expect(controlKeys('sneak', { move2: true })).toEqual(['KeyC']); expect(controlKeys('sprint', { move2: true })).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(controlKeys('brake', { move2: true })).toEqual(['Space']); expect(controlKeys('roll', { move2: true })).toEqual(['Space']); // driving and on foot are never live together
    expect(controlKeys('lights', {})).toEqual(['KeyL', 'KeyF']); expect(controlKeys('flash', {})).toEqual(['KeyF']);
  });
  it('contexts: a vehicle action overlaps driving and flying, driving never overlaps flying or walking', () => {
    expect(ctxOverlap('vehicle', 'fly')).toBe(true); expect(ctxOverlap('drive', 'vehicle')).toBe(true); expect(ctxOverlap('any', 'foot')).toBe(true);
    expect(ctxOverlap('drive', 'fly')).toBe(false); expect(ctxOverlap('foot', 'vehicle')).toBe(false); expect(ctxOverlap('foot', 'drive')).toBe(false);
    for (const id of ids) { const r = row(id); expect(r.keys !== undefined || r.mouse !== undefined).toBe(true); expect(r.build).toBeGreaterThanOrEqual(0); }
  });
});
