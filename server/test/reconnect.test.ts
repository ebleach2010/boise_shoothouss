import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CONFIG, emptyInput } from '@dr/shared';
import { arena } from './helpers';

// the v1 rejoin rules: every switch off unless a test turns one on (the shipped tree has switches on)
const features = { ...CONFIG.features };
beforeEach(() => { for (const k of Object.keys(CONFIG.features) as (keyof typeof CONFIG.features)[]) CONFIG.features[k] = false; });
afterEach(() => { Object.assign(CONFIG.features, features); });

describe('reconnect', () => {
  it('a player who rejoins with a restarted input counter can move straight away', () => {
    const { m, ps } = arena(2); const p = ps[0];
    for (let s = 1; s <= 300; s++) { m.queueInput(p.id, { ...emptyInput(s), my: 1 }); m.tick(); } // ten seconds of play: the server has seen inputs 1..300
    expect(p.lastSeq).toBe(300);
    p.connected = false; for (let i = 0; i < 30; i++) m.tick();                                  // connection drops for a second
    p.connected = true; m.rejoined(p.id);                                                        // what Room.rejoin does
    const x0 = p.x, z0 = p.z;
    for (let s = 1; s <= 30; s++) { m.queueInput(p.id, { ...emptyInput(s), my: 1, yaw: 1.3 }); m.tick(); } // the reloaded client counts from 1 again
    expect(Math.hypot(p.x - x0, p.z - z0)).toBeGreaterThan(0.05);
    expect(p.lastSeq).toBe(30);
  });
  it('without a rejoin, replayed old input numbers are still ignored', () => {
    const { m, ps } = arena(2); const p = ps[0];
    for (let s = 1; s <= 60; s++) { m.queueInput(p.id, { ...emptyInput(s), my: 1 }); m.tick(); }
    for (let i = 0; i < 5; i++) m.tick();
    const x0 = p.x, z0 = p.z;
    for (let s = 1; s <= 30; s++) { m.queueInput(p.id, { ...emptyInput(s), my: 1, yaw: 2 }); m.tick(); }
    expect(Math.hypot(p.x - x0, p.z - z0)).toBeLessThan(1e-9);
  });
});
