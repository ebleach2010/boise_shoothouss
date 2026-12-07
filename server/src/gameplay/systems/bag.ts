/**
 * bag: the one inventory of carried consumables (INV_KINDS: bandages, food, energy drinks, cigarettes, growth shots
 * and the three vehicle kits). Owns
 *  - the counts: one whole number per INV_KINDS entry per player, kept in this system and nowhere else;
 *  - services.bagCount / bagAdd / bagTake, the only way anybody reads or changes them. bagAdd fills up to the cap of
 *    the kind (CONFIG.economy.bagMax) and says how many fitted; bagTake removes exactly what was asked or nothing;
 *  - MeSnap.bag: the counts go to their owner alone (writeMe is only called for the recipient), and not at all while
 *    the bag is empty;
 *  - what a death does: nothing yet. The bag stays with the dead player, so that the onKill of a later system can
 *    still turn it into dropped packs (give before take), and the respawn starts the new life with an empty one.
 * Using an item (`act item`) is the business of the system that owns the effect: it starts a channel and takes from
 * the bag in the channel's done().
 */
import { CONFIG, INV_KINDS } from '@dr/shared';
import type { MatchSystem } from '../system';

export function bag(): MatchSystem {
  const bags = new Map<number, number[]>();
  /** The counts of a player for a kind that is in the table; undefined for anything else, and for a player who has left. */
  const of = (id: number, kind: number): number[] | undefined => (INV_KINDS[kind] === undefined ? undefined : bags.get(id));
  return {
    id: 'bag',
    init(m) {
      m.services.bagCount = (p, kind) => of(p.id, kind)?.[kind] ?? 0;
      m.services.bagAdd = (p, kind, n) => {
        const b = of(p.id, kind); if (!b || !(n >= 1)) return 0;
        const fit = Math.max(0, Math.min(Math.floor(n), CONFIG.economy.bagMax[INV_KINDS[kind]] - b[kind]));
        b[kind] += fit; return fit;
      };
      m.services.bagTake = (p, kind, n) => {
        const b = of(p.id, kind); if (!b || !Number.isInteger(n) || n < 0 || b[kind] < n) return false;
        b[kind] -= n; return true;
      };
    },
    onSpawn(_m, p) { bags.set(p.id, INV_KINDS.map(() => 0)); },
    onRemove(_m, p) { bags.delete(p.id); },
    writeMe(_m, p, me) { const b = bags.get(p.id); if (b && b.some((n) => n > 0)) me.bag = b.slice(); },
  };
}
