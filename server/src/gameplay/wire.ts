/**
 * Core serialisation: what a match looks like on the wire. Owns the three forms a client is sent: the public
 * snapshot (the form tests, benchmarks and the golden hash read), the per-recipient snapshot (tick, private `me`
 * block, nobody else's inventory, the F.hidden form) and the MatchInit of a start or a rejoin. Systems add their
 * fields through writePlayer / writeVehicle / writeSnapshot / writeMe / writeInit; a field at its default is omitted,
 * so with every switch off the public bytes are exactly v1.
 */
import { CONFIG, WEAPON_ORDER, F, VF, PICKUP_KINDS, PROTOCOL_VERSION, configHash, packMove, type LobbyPlayer, type MatchInit, type MeSnap, type PSnap, type Snapshot, type VSnap } from '@dr/shared';
import type { Match } from './match';
import { flashOn } from './combat';

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function snapshot(m: Match): Snapshot {
  const ps: PSnap[] = [];
  for (const p of m.players.values()) {
    if (p.gone) continue;
    const am = p.ammo[p.weapon]; let inv = 0; for (const w of p.owned) inv |= 1 << WEAPON_ORDER.indexOf(w);
    let f = 0;
    if (p.alive) f |= F.alive; if (flashOn(p)) f |= F.flash; if (p.rampage) f |= F.rampage; if (p.cover) f |= F.cover;
    if (m.time < p.protectedUntil) f |= F.protected; if (p.connected) f |= F.connected; if (p.reloadUntil > 0) f |= F.reloading;
    if (p.bot) f |= F.bot; if (p.peek) f |= F.peek;
    const s: PSnap = {
      i: p.id, x: r3(p.x), z: r3(p.z), yw: r3(p.yaw), pt: r3(p.pitch), h: p.h, hp: Math.max(0, Math.round(p.hp * 10) / 10), mh: p.maxHp,
      k: p.kills, lk: p.lifetimeKills, d: p.deaths, f, w: WEAPON_ORDER.indexOf(p.weapon), vh: p.vehicle, sq: p.lastSeq,
      mg: am ? am.mag : 0, rs: p.weapon === 'grenade' ? p.grenades : am ? am.reserve : 0, gr: p.grenades, hk: p.healthPacks, inv,
      rl: p.reloadUntil > 0 ? Math.round((p.reloadUntil - m.time) * 1000) : 0,
    };
    if (p.cover) s.cv = [p.cover.b, p.cover.e, r3(p.cover.s)];
    if (p.hMult !== undefined) s.bh = Math.round(p.baseH * 1e4) / 1e4; // `h` is the inflated body; this is the height that counts
    m.systems.run('writePlayer', m, p, s);
    ps.push(s);
  }
  const vs: VSnap[] = [];
  for (const v of m.vehicles) {
    if (v.gone) continue;
    const s: VSnap = { i: v.id, x: r3(v.x), z: r3(v.z), yw: r3(v.yaw), sp: r3(v.speed), f: (v.engine ? VF.engine : 0) | (v.lights ? VF.lights : 0), dr: v.driver };
    m.systems.run('writeVehicle', m, v, s);
    vs.push(s);
  }
  const snap: Snapshot = { t: 'snap', time: Math.round(m.time * 1000), p: ps, v: vs, pr: m.projectiles.map((p) => [p.id, p.kind === 'grenade' ? 0 : 1, r2(p.x), r2(p.y), r2(p.z)]) };
  m.systems.run('writeSnapshot', m, snap);
  return snap;
}

/**
 * The snapshot one socket receives: the public form plus the tick and the private `me` block (the recipient's exact,
 * unrounded movement state in `mv`: what its prediction replays from), with what only the holder may know (mg, rs,
 * gr, hk, inv, rl) sent as 0 for everybody else. While exposure.cullHidden is on, a player some system hides from
 * this viewer travels in the F.hidden form: the pose this viewer was last sent, no cover.
 * `base` is the public snapshot of this tick. Room builds it once and passes it for every member, so the public part
 * (and every writePlayer / writeVehicle / writeSnapshot hook) costs the same however many sockets there are. It is
 * never written to: the recipient shares its own record, the vehicles and the projectiles with it, and gets a copy
 * of everybody else's record to blank.
 * Call it once per snapshot actually sent: it records what the viewer has seen (m.shown).
 */
export function snapshotFor(m: Match, id: number, base: Snapshot = snapshot(m)): Snapshot {
  const viewer = m.players.get(id);
  const cull = CONFIG.exposure.cullHidden && !!viewer && !viewer.gone;
  let shown = cull ? m.shown.get(id) : undefined; if (cull && !shown) m.shown.set(id, shown = new Map());
  const ps = base.p.map((own) => {
    if (own.i === id) return own;
    const s: PSnap = { ...own, mg: 0, rs: 0, gr: 0, hk: 0, inv: 0, rl: 0 };
    if (!shown) return s;
    const last = shown.get(s.i);
    if (m.systems.first('hidePlayer', m, viewer!, m.players.get(s.i)!)) {
      s.f |= F.hidden; s.x = last ? last[0] : 0; s.z = last ? last[1] : 0; s.yw = last ? last[2] : 0; s.pt = last ? last[3] : 0; delete s.cv;
    } else if (last) { last[0] = s.x; last[1] = s.z; last[2] = s.yw; last[3] = s.pt; } else shown.set(s.i, [s.x, s.z, s.yw, s.pt]);
    return s;
  });
  const me: MeSnap = {};
  if (viewer && !viewer.gone) { me.mv = packMove(viewer); if (viewer.owed) me.ow = viewer.owed; m.systems.run('writeMe', m, viewer, me); }
  return { ...base, p: ps, tk: m.tickN, me }; // `p` keeps its place among the keys: the bytes are those of the public form, then tk and me
}

export function matchInit(m: Match, forId: number, roster: LobbyPlayer[]): MatchInit {
  const init: MatchInit = {
    t: 'start', you: forId, time: Math.round(m.time * 1000), startedAt: Date.now(), winHeight: m.winH, tallest: m.world.tallest, tallestName: m.world.tallestName,
    players: roster, pickups: m.pickups.map((p) => [p.id, PICKUP_KINDS.indexOf(p.kind), p.x, p.z, p.avail ? 1 : 0]),
    destroyed: [...m.destroyed.entries()],
    pv: PROTOCOL_VERSION, cfg: configHash(), ws: m.ws,
  };
  const p = m.players.get(forId); if (p) m.systems.run('writeInit', m, p, init);
  return init;
}
