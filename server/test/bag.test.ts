/**
 * Migration step S6: the bag system (server/src/gameplay/systems/bag.ts), used the way every caller will use it:
 * through m.services. Owns the proof of the caps, of all-or-nothing taking, that a count can never go below zero or
 * above its cap, that the counts reach their owner and nobody else, and of what a death, a respawn, a dropped
 * connection and leaving the match do to them.
 */
import { describe, it, expect } from 'vitest';
import { CONFIG, INV_KINDS } from '@dr/shared';
import type { MatchOpts } from '../src/gameplay/match';
import { arena, run, eliminate, priv, recorder } from './helpers';

const CAP = INV_KINDS.map((k) => CONFIG.economy.bagMax[k]);
const BANDAGE = INV_KINDS.indexOf('bandage'), FOOD = INV_KINDS.indexOf('food'), CIGS = INV_KINDS.indexOf('cigs'), KIT = INV_KINDS.indexOf('kitHeli');
function setup(n = 2, opts: MatchOpts = {}) {
  const t = arena(n, opts); const [a, b] = t.ps; const S = t.m.services;
  const counts = (p = a) => INV_KINDS.map((_, k) => S.bagCount(p, k));
  return { ...t, a, b, S, counts };
}
const EMPTY = INV_KINDS.map(() => 0);

describe('bag: caps', () => {
  it('every kind of the table has a cap of at least one, and nothing else has', () => {
    expect(Object.keys(CONFIG.economy.bagMax).sort()).toEqual([...INV_KINDS].sort());
    for (const c of CAP) { expect(Number.isInteger(c)).toBe(true); expect(c).toBeGreaterThanOrEqual(1); }
  });

  it('everybody starts with nothing', () => { const { a, b, counts } = setup(); expect(counts(a)).toEqual(EMPTY); expect(counts(b)).toEqual(EMPTY); });

  it.each(INV_KINDS.map((name, k) => [name, k] as const))('%s: fills one by one up to its cap and then takes no more', (_name, k) => {
    const { a, S, counts } = setup();
    for (let i = 1; i <= CAP[k]; i++) { expect(S.bagAdd(a, k, 1)).toBe(1); expect(S.bagCount(a, k)).toBe(i); }
    expect(S.bagAdd(a, k, 1)).toBe(0); expect(S.bagAdd(a, k, 5)).toBe(0); expect(S.bagCount(a, k)).toBe(CAP[k]);
    expect(counts()).toEqual(EMPTY.map((_, j) => (j === k ? CAP[k] : 0)));                             // and no other kind moved
  });

  it('bagAdd says how many fitted: all, some, none', () => {
    const { a, S } = setup();
    expect(S.bagAdd(a, BANDAGE, 2)).toBe(2); expect(S.bagAdd(a, BANDAGE, 2)).toBe(1); expect(S.bagAdd(a, BANDAGE, 2)).toBe(0);
    expect(S.bagCount(a, BANDAGE)).toBe(3);
    expect(S.bagAdd(a, FOOD, 1000)).toBe(CAP[FOOD]); expect(S.bagAdd(a, CIGS, Infinity)).toBe(CAP[CIGS]);
  });

  it('only whole items go in: a fraction is cut off, and less than one, a negative or a non-number adds nothing', () => {
    const { a, S, counts } = setup();
    for (const n of [0, 0.99, -1, -Infinity, NaN]) expect(S.bagAdd(a, BANDAGE, n)).toBe(0);
    expect(counts()).toEqual(EMPTY);
    expect(S.bagAdd(a, BANDAGE, 2.9)).toBe(2); expect(S.bagCount(a, BANDAGE)).toBe(2);
  });
});

describe('bag: taking', () => {
  it('takes exactly what was asked or nothing at all', () => {
    const { a, S } = setup(); S.bagAdd(a, BANDAGE, 2);
    expect(S.bagTake(a, BANDAGE, 3)).toBe(false); expect(S.bagCount(a, BANDAGE)).toBe(2);             // not "as many as there are"
    expect(S.bagTake(a, BANDAGE, 2)).toBe(true); expect(S.bagCount(a, BANDAGE)).toBe(0);
    expect(S.bagTake(a, BANDAGE, 1)).toBe(false); expect(S.bagCount(a, BANDAGE)).toBe(0);
    expect(S.bagTake(a, BANDAGE, 0)).toBe(true);                                                       // nothing asked, nothing missing
  });

  it('refuses a number that is not a whole count, and never adds by a negative take', () => {
    const { a, S } = setup(); S.bagAdd(a, BANDAGE, 2);
    for (const n of [-1, -2, 0.5, 1.5, NaN, Infinity, -Infinity]) expect(S.bagTake(a, BANDAGE, n)).toBe(false);
    expect(S.bagCount(a, BANDAGE)).toBe(2);
  });

  it('a kind that is not in the table counts 0, takes nothing in and gives nothing out', () => {
    const { a, S, counts } = setup(); S.bagAdd(a, BANDAGE, 1);
    for (const k of [-1, INV_KINDS.length, 99, 0.5, NaN]) { expect(S.bagCount(a, k)).toBe(0); expect(S.bagAdd(a, k, 1)).toBe(0); expect(S.bagTake(a, k, 1)).toBe(false); expect(S.bagTake(a, k, 0)).toBe(false); }
    expect(counts()).toEqual(EMPTY.map((_, j) => (j === BANDAGE ? 1 : 0)));
  });

  it('through two thousand adds and takes of every sort a count never leaves 0..cap and always matches the books', () => {
    const { a, b, S } = setup(); const book = new Map([[a.id, [...EMPTY]], [b.id, [...EMPTY]]]);
    let x = 99; const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
    let refusedTakes = 0, partAdds = 0;
    for (let i = 0; i < 2000; i++) {
      const p = rnd() < 0.5 ? a : b, k = Math.floor(rnd() * INV_KINDS.length), n = Math.floor(rnd() * 5) - 1, have = book.get(p.id)!;
      if (rnd() < 0.5) {
        const fit = S.bagAdd(p, k, n); const want = Math.max(0, Math.min(n, CAP[k] - have[k]));
        expect(fit).toBe(want); have[k] += fit; if (fit < n) partAdds++;
      } else {
        const ok = S.bagTake(p, k, n); expect(ok).toBe(n >= 0 && have[k] >= n);
        if (ok) have[k] -= n; else refusedTakes++;
      }
      const now = S.bagCount(p, k); expect(now).toBe(have[k]); expect(now).toBeGreaterThanOrEqual(0); expect(now).toBeLessThanOrEqual(CAP[k]);
    }
    expect(refusedTakes).toBeGreaterThan(100); expect(partAdds).toBeGreaterThan(100);                   // both ways of saying no were exercised
    for (const p of [a, b]) expect(INV_KINDS.map((_, k) => S.bagCount(p, k))).toEqual(book.get(p.id));  // and the two bags never mixed
  });
});

describe('bag: who sees it', () => {
  it('MeSnap.bag goes to the owner alone, one count per kind, and is not there at all while the bag is empty', () => {
    const { m, a, b, S } = setup(3); const c = [...m.players.values()][2];
    for (const p of [a, b, c]) expect(priv(m.snapshotFor(p.id)).bag).toBeUndefined();
    S.bagAdd(a, BANDAGE, 2); S.bagAdd(a, KIT, 1); S.bagAdd(b, FOOD, 1);
    const want = (o: Record<number, number>) => EMPTY.map((_, k) => o[k] ?? 0);
    expect(priv(m.snapshotFor(a.id)).bag).toEqual(want({ [BANDAGE]: 2, [KIT]: 1 }));
    expect(priv(m.snapshotFor(b.id)).bag).toEqual(want({ [FOOD]: 1 }));                                 // b reads its own, not a's
    expect(priv(m.snapshotFor(c.id)).bag).toBeUndefined();
    S.bagTake(a, BANDAGE, 2); S.bagTake(a, KIT, 1); expect(priv(m.snapshotFor(a.id)).bag).toBeUndefined(); // empty again: gone from the wire
  });

  it('nothing of it is in the public snapshot or in what another player receives: byte for byte the same with a full bag', () => {
    const { m, a, b, S } = setup();
    const pub = JSON.stringify(m.snapshot()), forB = JSON.stringify(m.snapshotFor(b.id));
    INV_KINDS.forEach((_, k) => S.bagAdd(a, k, 99));
    expect(JSON.stringify(m.snapshot())).toBe(pub); expect(JSON.stringify(m.snapshotFor(b.id))).toBe(forB);
    expect(priv(m.snapshotFor(a.id)).bag).toEqual(CAP);
  });

  it('the snapshot carries a copy: writing into it does not write into the bag', () => {
    const { m, a, S } = setup(); S.bagAdd(a, BANDAGE, 1);
    priv(m.snapshotFor(a.id)).bag![BANDAGE] = 50; priv(m.snapshotFor(a.id)).bag![FOOD] = -3;
    expect(S.bagCount(a, BANDAGE)).toBe(1); expect(S.bagCount(a, FOOD)).toBe(0);
  });

  it('adding and taking never emit anything, to anybody', () => {
    const { m, a, events, S } = setup(); const sent: unknown[] = []; m.onPrivate = (_id, msg) => sent.push(msg);
    S.bagAdd(a, BANDAGE, 3); S.bagTake(a, BANDAGE, 1); S.bagTake(a, BANDAGE, 9); run(m, 0.2);
    expect(events).toEqual([]); expect(sent).toEqual([]);
  });
});

describe('bag: death, respawn and leaving', () => {
  it('a dead player still has the bag (a system\'s onKill can read it and take from it); the respawn empties it', () => {
    const seen: number[][] = [];
    const { m, a, b, S, counts } = setup(2, { systems: [recorder('items', [], { onKill: (h, k) => { seen.push(INV_KINDS.map((_, i) => h.services.bagCount(k.victim, i))); h.services.bagTake(k.victim, FOOD, 1); } })] });
    S.bagAdd(a, BANDAGE, 3); S.bagAdd(a, FOOD, 2); S.bagAdd(a, KIT, 1); S.bagAdd(b, CIGS, 1);
    eliminate(m, b, a);
    expect(seen).toEqual([EMPTY.map((_, k) => (k === BANDAGE ? 3 : k === FOOD ? 2 : k === KIT ? 1 : 0))]);
    expect(a.alive).toBe(false); expect(S.bagCount(a, BANDAGE)).toBe(3); expect(S.bagCount(a, FOOD)).toBe(1);   // what the hook took is gone, the rest waits
    expect(priv(m.snapshotFor(a.id)).bag![BANDAGE]).toBe(3);                                            // and the dead owner still sees it
    run(m, CONFIG.respawn.delay - 0.5); expect(a.alive).toBe(false); expect(S.bagCount(a, BANDAGE)).toBe(3);
    run(m, 1); expect(a.alive).toBe(true);
    expect(counts(a)).toEqual(EMPTY); expect(priv(m.snapshotFor(a.id)).bag).toBeUndefined();
    expect(S.bagCount(b, CIGS)).toBe(1);                                                               // the killer's own bag is not part of this
    expect(S.bagAdd(a, BANDAGE, 1)).toBe(1);                                                           // the new life can fill it again
  });

  it('a dead player can neither be over-filled nor taken below zero', () => {
    const { m, a, b, S } = setup(); S.bagAdd(a, CIGS, 1); eliminate(m, b, a);
    expect(S.bagAdd(a, CIGS, 1)).toBe(0); expect(S.bagTake(a, CIGS, 2)).toBe(false); expect(S.bagTake(a, CIGS, 1)).toBe(true); expect(S.bagTake(a, CIGS, 1)).toBe(false);
    expect(S.bagCount(a, CIGS)).toBe(0);
  });

  it('a dropped connection and the return keep it', () => {
    const { m, a, S, counts } = setup(); S.bagAdd(a, BANDAGE, 2); S.bagAdd(a, KIT, 1); const before = counts();
    a.connected = false; run(m, 2); expect(counts()).toEqual(before);
    a.connected = true; m.rejoined(a.id); run(m, 0.2); expect(counts()).toEqual(before); expect(priv(m.snapshotFor(a.id)).bag).toEqual(before);
  });

  it('a player who left the match has no bag any more: counts 0, nothing goes in, nothing comes out', () => {
    const { m, a, b, S, counts } = setup(); S.bagAdd(a, BANDAGE, 2); S.bagAdd(b, FOOD, 1);
    m.removePlayer(a.id);
    expect(counts(a)).toEqual(EMPTY); expect(S.bagAdd(a, BANDAGE, 1)).toBe(0); expect(S.bagTake(a, BANDAGE, 1)).toBe(false); expect(S.bagTake(a, BANDAGE, 0)).toBe(false);
    expect(m.snapshotFor(a.id).me?.bag).toBeUndefined(); run(m, 0.5);
    expect(counts(a)).toEqual(EMPTY); expect(S.bagCount(b, FOOD)).toBe(1);
  });

  it('a bot carries a bag like anybody else', () => {
    const t = arena(2); const [a] = t.ps; a.bot = true; const S = t.m.services;
    expect(S.bagAdd(a, BANDAGE, 5)).toBe(3); expect(S.bagTake(a, BANDAGE, 1)).toBe(true); expect(S.bagCount(a, BANDAGE)).toBe(2);
  });
});
