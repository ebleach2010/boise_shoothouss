/**
 * channel: timed actions a player commits to (bandage, drink, eat, inject, light, open a crate, deploy a kit). Owns
 *  - services.startChannel / cancelChannel / channelOf and the one running channel a player can have;
 *  - the count-down in whole ticks: started while m.tickN is T, a channel of n ticks completes at the start of tick
 *    T + n, where ChannelOpts.done validates again and gives before it takes. Nothing is spent before that, so a
 *    channel that ends early has cost nothing;
 *  - every way it ends early. Read from the player's own state at the start of each tick: 'seat' (vehicle or seat is
 *    not the one it started in), 'weapon' (not the weapon it started with), 'sprint', 'roll' (roll or dive) and
 *    'knock' (down, getting up, stunned, knocked out). Seen as they happen: 'fire' (a shot left the weapon) and 'hit'
 *    (damage of at least ChannelOpts.hitFrac). Each ends only a channel that lists it. Always: the `cancel` action,
 *    death, a dropped connection, leaving the match, the end of the match (core cancels every channel with 'over'
 *    just before the `win` event: no tick runs after it), and any reason of its own that a system gives cancelChannel;
 *  - what it does to the player meanwhile: MM.rooted and the speed multiplier (compose rule of sim.ts: OR and
 *    multiply in preTick), and no firing unless 'fire' is one of its interrupts;
 *  - what everybody sees: `chan` when it starts, exactly one `chanx` when it ends (ok 1 only when done() did not
 *    return false) and PSnap.ch in between.
 * Movement modes and the sprint counter are written by stepPlayer2 (Build 2); until that runs they never change, and
 * MM.rooted / spd are only honoured by it: under the v1 step a rooted channel does not hold anybody in place.
 */
import { CHANNEL_KINDS, MM, MODE, type WeaponId } from '@dr/shared';
import type { Player } from '../match';
import type { ChannelOpts, MatchHost, MatchSystem } from '../system';

/** The causes ChannelOpts.interrupt may list. Any other word given to cancelChannel ends a channel whatever it lists. */
export const INTERRUPTS: readonly string[] = ['sprint', 'fire', 'roll', 'knock', 'seat', 'weapon', 'hit'];

interface Chan { kind: number; end: number; o: ChannelOpts; vehicle: number; seat: number; weapon: WeaponId }

const lists = (o: ChannelOpts, cause: string) => o.interrupt !== undefined && o.interrupt.includes(cause);
/** The listed cause the player's movement state shows right now, or ''. */
function moveCause(p: Player, o: ChannelOpts): string {
  if (p.sprintT > 0 && lists(o, 'sprint')) return 'sprint';
  if (p.mode === MODE.roll || p.mode === MODE.dive) return lists(o, 'roll') ? 'roll' : '';
  return p.mode !== MODE.normal && lists(o, 'knock') ? 'knock' : '';
}
/** The listed cause in what has changed since the channel started, or ''. */
function changeCause(p: Player, c: Chan): string {
  if ((p.vehicle !== c.vehicle || (p.seat ?? 0) !== c.seat) && lists(c.o, 'seat')) return 'seat';
  return p.weapon !== c.weapon && lists(c.o, 'weapon') ? 'weapon' : '';
}

export function channel(): MatchSystem {
  const run = new Map<number, Chan>();
  let finishing = -1;                   // id of the player whose done() is running: its `chanx` is not out yet, so it cannot start another

  const end = (m: MatchHost, p: Player, c: Chan, ok: boolean) => { run.delete(p.id); m.emit({ k: 'chanx', i: p.id, c: c.kind, ok: ok ? 1 : 0 }); };
  const cancel = (m: MatchHost, p: Player, cause: string) => {
    const c = run.get(p.id); if (!c || (INTERRUPTS.includes(cause) && !lists(c.o, cause))) return;
    end(m, p, c, false);
  };

  return {
    id: 'channel',
    init(m) {
      m.services.startChannel = (p, kind, ticks, o) => {
        if (!p.alive || !p.connected || run.has(p.id) || finishing === p.id) return false;
        if (CHANNEL_KINDS[kind] === undefined || !Number.isInteger(ticks) || ticks < 1 || moveCause(p, o)) return false;
        run.set(p.id, { kind, end: m.tickN + ticks, o, vehicle: p.vehicle, seat: p.seat ?? 0, weapon: p.weapon });
        m.emit({ k: 'chan', i: p.id, c: kind, t: ticks });
        return true;
      };
      m.services.cancelChannel = (p, cause) => cancel(m, p, cause);
      m.services.channelOf = (p) => run.get(p.id)?.kind ?? -1;
    },
    onRemove(m, p) { cancel(m, p, 'gone'); },
    preTick(m) {
      if (!run.size) return;
      for (const p of m.players.values()) { // roster order, never the Map's: who started first must not decide whose done() runs first
        const c = run.get(p.id); if (!c) continue;
        if (!p.alive || !p.connected || changeCause(p, c) || moveCause(p, c.o)) { end(m, p, c, false); continue; }
        if (m.tickN < c.end) { if (c.o.rooted) p.mods |= MM.rooted; if (c.o.speedMult !== undefined) p.spd *= c.o.speedMult; continue; }
        run.delete(p.id); finishing = p.id;
        const ok = c.o.done(p) !== false;
        finishing = -1; m.emit({ k: 'chanx', i: p.id, c: c.kind, ok: ok ? 1 : 0 });
      }
    },
    onAction(m, p, a) { if (a !== 'cancel') return false; cancel(m, p, 'cancel'); return true; },
    allowFire(_m, p) { const c = run.get(p.id); return !c || lists(c.o, 'fire'); },
    afterFire(m, p) { cancel(m, p, 'fire'); },
    onDamage(m, d) {
      const c = run.get(d.target.id); if (!c) return;
      if (d.lethal) cancel(m, d.target, 'death');
      else if (d.amount + d.absorbed > 0 && (d.amount + d.absorbed) / d.target.maxHp >= (c.o.hitFrac ?? 0)) cancel(m, d.target, 'hit');
    },
    writePlayer(m, p, s) { const c = run.get(p.id); if (c) s.ch = [c.kind, c.end - m.tickN]; },
  };
}
