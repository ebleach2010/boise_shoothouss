/**
 * Written by the Build 2 fixer, added by the gate when move2 went on (predict.ts ack no longer splices MeSnap.ow): constant latency must not make the
 * owner's prediction drift. Server = a real move2 Match; client = the real Prediction.ack followed by the movement
 * system's reconcile (unpack MeSnap.mv, replay what is pending with stepPlayer2) and one predicted step per sent
 * command. With a steady one command per tick and a constant delay each way, every command the server executes must
 * leave the server in exactly the state the client predicted for it, at h = 0.1524, 2.4, 39 and 392 m.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { CONFIG, World, DT, emptyInput, packMove, unpackMove, stepPlayer2, newMoveOut, makeMoveState, ensureMoveV2, playerSpeed, playerRadius, type InputCmd, type MapData, type MapBuilding, type PSnap } from '@dr/shared';
import { Match } from '../src/gameplay/match';
import { movement } from '../src/gameplay/systems/movement';
import { knockdown } from '../src/gameplay/systems/knockdown';
import { Prediction } from '../../client/src/game/predict';
import { roster, setSize } from './helpers';

const features = { ...CONFIG.features };
afterEach(() => { Object.assign(CONFIG.features, features); });
const rect = (x0: number, z0: number, x1: number, z1: number): number[] => [x0, z0, x1, z0, x1, z1, x0, z1];
const mapOf = (buildings: MapBuilding[]): MapData => ({ meta: { name: 't', radius: 100000, source: '', license: '', seed: 1, tallest: { i: 0, h: 10, n: 't' }, center: { lon: 0, lat: 0, label: '' } },
  buildings, roads: [], areas: [], waterways: [], cars: [], trees: [], spawns: [[5000, 5000, 0], [5100, 5000, 0]] });

function run(h: number, lag: number, loadDelay: number) {
  CONFIG.features.move2 = true;
  const u = Math.max(playerSpeed(h), 4 * playerRadius(h));
  const w = new World(mapOf([{ h: 10 * h, c: 'office', p: rect(-20 * u, -4 * u, 20 * u, 0) }]));
  const m = new Match(w, roster(2), { seed: 7, systems: [movement(), knockdown()] });
  const [a, b] = [...m.players.values()];
  for (const p of [a, b]) { m.services.unseat(p); setSize(p, h); p.protectedUntil = 0; }
  for (const v of m.vehicles) v.gone = true;
  a.x = 0; a.z = 6 * u; b.x = 1000 * u; b.z = 1000 * u;
  const truth = new Map<number, string>();
  const ex = (m as any).exec.bind(m);
  (m as any).exec = (p: any, inp: InputCmd, hits: number[]) => { ex(p, inp, hits); if (p === a) truth.set(inp.seq, JSON.stringify(packMove(p))); };
  for (let i = 0; i < loadDelay; i++) m.tick();               // the map loads: the server steps a without commands
  const pred = new Prediction(); pred.me = makeMoveState(h) as never; const me = ensureMoveV2(pred.me);
  const O = newMoveOut(); const predicted = new Map<number, string>(); let synced = false;
  const up: InputCmd[][] = [], down: { ps: PSnap; ow: number; mv: number[] }[][] = [];
  let seq = 0, snapAcc = 0;
  for (let t = 0; t < 600; t++) {
    const cmd: InputCmd = { ...emptyInput(++seq), yaw: Math.floor(t / 90) * 1.3, my: 1, mx: (t % 50) < 25 ? 0.3 : -0.3, sprint: (t % 200) < 150, roll: t % 37 === 5 };
    pred.pending.push(cmd);
    stepPlayer2(me, cmd, DT, w, m.destroyedSet, undefined, O); if (synced) predicted.set(cmd.seq, JSON.stringify(packMove(me)));
    up.push([cmd]);
    for (const c of up.length > lag ? up.shift()! : []) m.queueInput(a.id, c);
    m.tick();
    const snaps: { ps: PSnap; ow: number; mv: number[] }[] = [];
    snapAcc += DT;
    if (snapAcc >= 1 / CONFIG.snapshotRate - 1e-9) { snapAcc -= 1 / CONFIG.snapshotRate; const s = m.snapshotFor(a.id); snaps.push({ ps: s.p.find((p) => p.i === a.id)!, ow: s.me?.ow ?? 0, mv: s.me!.mv!.slice() }); }
    down.push(snaps);
    for (const sn of down.length > lag ? down.shift()! : []) {
      pred.ack(sn.ps, sn.ow);                                   // Game.onSnapshot
      unpackMove(me, sn.mv); synced = true;                     // movement.reconcile
      for (const c of pred.pending) { stepPlayer2(me, c, DT, w, m.destroyedSet, undefined, O); predicted.set(c.seq, JSON.stringify(packMove(me))); }
    }
  }
  let same = 0, diff = 0;
  for (const [s, v] of truth) { const p = predicted.get(s); if (p === undefined) continue; if (p === v) same++; else diff++; }
  return { same, diff, owed: a.owed ?? 0 };
}

describe('prediction under constant latency (move2)', () => {
  for (const h of [0.1524, 2.4, 39, 392]) it(`h=${h}: every executed command matches the prediction bit for bit`, () => {
    for (const [lag, load] of [[1, 0], [3, 0], [3, 30], [6, 10]]) {
      const r = run(h, lag, load);
      expect(r.same, `lag ${lag}, load ${load}: server owed ${r.owed}`).toBeGreaterThan(500);
      expect(r.diff, `lag ${lag}, load ${load}: server owed ${r.owed}`).toBe(0);
    }
  });
});
