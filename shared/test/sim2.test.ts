import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONFIG, World, type MapData, type MoveState, MODE, MM, MOVE_N, makeMoveState, ensureMoveV2, packMove, unpackMove, drunkLevel, hitboxHeight, hitboxRadius,
  newMoveOut, newMoveContact, emptyInput, stepPlayer, stepPlayer2, probeCircle, applyKnock, playerRadius, DT,
} from '@dr/shared';

const HEIGHTS = [0.1524, 2.4, 39, 392];
const boise = () => new World(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);

describe('movement v2 state', () => {
  it('a fresh state stands still with full stamina', () => {
    const p = makeMoveState(2.4);
    expect(p).toMatchObject({ x: 0, z: 0, h: 2.4, cover: null, vx: 0, vz: 0, mode: MODE.normal, mt: 0, stam: 1, spd: 1, mods: 0, rollBuf: 0, rollCd: 0, sprintT: 0, ph: 0 });
  });
  it('ensureMoveV2 completes a v1 state in place and never overwrites what is there', () => {
    const v1: MoveState = { x: 3, z: 4, yaw: 1, h: 1.7, cover: null, rampage: false, peek: 0, moving: 0 };
    const p = ensureMoveV2(v1); expect(p).toBe(v1); expect(p.stam).toBe(1); expect(p.spd).toBe(1); expect(p.mode).toBe(0); expect(p.x).toBe(3);
    const half: MoveState = { ...v1, stam: 0.25, mode: MODE.down, mt: 12 }; ensureMoveV2(half);
    expect(half.stam).toBe(0.25); expect(half.mode).toBe(MODE.down); expect(half.mt).toBe(12); expect(half.vx).toBe(0);
  });
  it('packMove / unpackMove round trip exactly and refuse malformed input', () => {
    const p = makeMoveState(39); Object.assign(p, { x: 1 / 3, z: -2e-7, vx: 12.125, vz: -0.1, mode: MODE.dive, mt: 9, dirQ: -3217, stam: 0.4375, stamT: 11, rollBuf: 2, rollCd: 5, sprintT: 77, spd: 0.5, mods: MM.energy | MM.drunk2, ph: 41 });
    const a = packMove(p); expect(a.length).toBe(MOVE_N); expect(MOVE_N).toBe(15); expect(a[14]).toBe(41); // the drift phase is server state on the wire, not the client's seq
    const q: MoveState = { x: 0, z: 0, yaw: 0, h: 39, cover: null, rampage: false, peek: 0, moving: 0 };
    expect(unpackMove(q, JSON.parse(JSON.stringify(a)))).toBe(true); // survives the wire
    expect(packMove(q as never)).toEqual(a);
    const before = JSON.stringify(q);
    expect(unpackMove(q, a.slice(1))).toBe(false); expect(unpackMove(q, [...a.slice(0, 14), NaN])).toBe(false); expect(unpackMove(q, [...a.slice(0, 14), Infinity])).toBe(false);
    expect(unpackMove(q, [...a.slice(0, 14), '1' as never])).toBe(false); expect(unpackMove(q, a.slice(0, 14))).toBe(false); expect(JSON.stringify(q)).toBe(before);
    const reuse = [9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]; expect(packMove(p, reuse)).toBe(reuse); expect(reuse.length).toBe(MOVE_N);
  });
  it('modifier bits', () => {
    const bits = Object.values(MM); expect(new Set(bits).size).toBe(bits.length); for (const b of bits) expect(b & (b - 1)).toBe(0);
    expect(drunkLevel(0)).toBe(0); expect(drunkLevel(MM.drunk1)).toBe(1); expect(drunkLevel(MM.drunk2)).toBe(2); expect(drunkLevel(MM.drunk1 | MM.drunk2 | MM.energy)).toBe(3);
    expect(CONFIG.effects.alcohol.driftFrac.length).toBe(4); expect(CONFIG.effects.alcohol.maxLevel).toBe(3);
    expect(Object.values(MODE)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
  it('hitboxes shrink in a roll, dive and on the ground, at every size: the only protection those moves give', () => {
    const M = CONFIG.move;
    for (const h of HEIGHTS) {
      const p = makeMoveState(h); const v1: MoveState = { x: 0, z: 0, yaw: 0, h, cover: null, rampage: false, peek: 0, moving: 0 };
      expect(hitboxHeight(v1)).toBe(h); expect(hitboxRadius(v1)).toBe(playerRadius(h)); expect(hitboxHeight(p)).toBe(h);
      const hh = (mode: number) => { p.mode = mode; return hitboxHeight(p); }, hr = (mode: number) => { p.mode = mode; return hitboxRadius(p); };
      expect(hh(MODE.roll)).toBeCloseTo(h * M.roll.hitboxFrac, 12); expect(hh(MODE.dive)).toBeCloseTo(h * M.dive.hitboxFrac, 12);
      expect(hh(MODE.down)).toBeCloseTo(h * M.down.hitboxFrac, 12); expect(hh(MODE.ko)).toBe(hh(MODE.down)); expect(hh(MODE.getup)).toBeCloseTo(h * M.getupHitboxFrac, 12); expect(hh(MODE.stun)).toBe(h);
      for (const m of [MODE.roll, MODE.dive, MODE.down, MODE.getup, MODE.ko]) { expect(hh(m)).toBeGreaterThan(0); expect(hh(m)).toBeLessThan(h); }
      expect(hr(MODE.down)).toBeCloseTo(playerRadius(h) * M.down.radiusMult, 12); expect(hr(MODE.ko)).toBe(hr(MODE.down)); expect(hr(MODE.roll)).toBe(playerRadius(h));
    }
  });
  it('fresh report objects', () => {
    expect(newMoveOut()).toEqual({ started: -1, trip: false, slam: 0, rollBlocked: false, hit: { kind: 'none', id: -1, nx: 0, nz: 0, depth: 0, top: 0 } });
    expect(newMoveContact().kind).toBe('none'); expect(emptyInput(5)).toMatchObject({ seq: 5, sprint: false, roll: false, brake: false });
  });
});

describe('v1 movement is untouched by the v2 fields', () => {
  it('stepPlayer gives bit-identical results for a v1 state and a v2 state, whatever the new input bits say', () => {
    const w = boise(); const none = new Set<number>(); const sp = w.map.spawns[0];
    const a: MoveState = { x: sp[0], z: sp[1], yaw: 0, h: 1.7, cover: null, rampage: false, peek: 0, moving: 0 };
    const b = makeMoveState(1.7); b.x = sp[0]; b.z = sp[1]; b.vx = 5; b.mode = MODE.down; b.mods = MM.rooted; b.spd = 0.1; b.stam = 0;
    for (let i = 0; i < 300; i++) {
      const base = { ...emptyInput(i), mx: Math.sin(i * 0.05), my: Math.cos(i * 0.031), yaw: i * 0.02, sneak: i % 50 > 40, cover: i % 90 > 70 };
      stepPlayer(a, base, DT, w, none); stepPlayer(b, { ...base, sprint: true, roll: i % 7 === 0 }, DT, w, none);
      expect(b.x).toBe(a.x); expect(b.z).toBe(a.z); expect(b.moving).toBe(a.moving); expect(b.cover).toEqual(a.cover);
    }
    expect(Math.hypot(a.x - sp[0], a.z - sp[1])).toBeGreaterThan(1); // it did go somewhere
    expect(b.vx).toBe(5); expect(b.mode).toBe(MODE.down); // and v1 never wrote a v2 field
  });
  it('the v2 step and its helpers are contract stubs', () => {
    const p = makeMoveState(1.7);
    expect(() => stepPlayer2(p, emptyInput(), DT, null as never, new Set())).toThrow('not implemented: stepPlayer2');
    expect(() => probeCircle(null as never, 0, 0, 1, 1, new Set(), newMoveContact())).toThrow('not implemented: probeCircle');
    expect(() => applyKnock(p, 1, 0, 30)).toThrow('not implemented: applyKnock');
  });
});
