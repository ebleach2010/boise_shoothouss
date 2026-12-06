/**
 * Staffed venues: bars, shops and gas stations where money is spent (Build 6). Derived from the map and the world
 * seed by the same function on server and client, so nothing but MatchInit.ws travels. offersAt and venueOpen are
 * live and tested; generateVenues throws until Build 6.
 */
import { CONFIG } from './config';
import { OFFER_KINDS, VENUE_KINDS } from './protocol';
import type { World } from './world';

export interface Venue {
  id: number;             // index in the generated list: stable for a given map and world seed
  kind: number;           // VENUE_KINDS index
  b: number;              // building it occupies; the venue closes when that building is destroyed
  name: string;           // sign and HUD label. Generic ("BAR", "CORNER SHOP", "GAS") unless CONFIG.venues.useMapNames
  x: number; z: number;   // where a buyer stands: in front of the interior counter, within CONFIG.interact.reach.counter
  dx: number; dz: number; // door centre, just outside (sign, light pool, map marker)
  nx: number; nz: number; // outward unit normal of the door wall
}

/**
 * Deterministic venue list for a map. `seed` is the PUBLIC world seed (MatchInit.ws), never the match seed. Random
 * choices use mulberry32(streamSeed(seed, 'venues')) and nothing else.
 *  - candidates are enterable buildings (World.isEnterable at human size) whose interior has a `counter` box;
 *    bars come from category 'restaurant', shops and gas stations from 'retail';
 *  - gas stations: the venues.minGas retail candidates with the most open ground within venues.gasRadius of the door;
 *  - shops: up to venues.shopCount, greedily, keeping venues.shopSpacing between two shops;
 *  - bars: every remaining restaurant candidate; if fewer than venues.minBars, the nearest retail candidates are converted;
 *  - the stand point is 0.9 m in front of the counter box on its door side; candidates are visited in ascending
 *    building id and the result is sorted by building id, so ids are stable.
 */
export function generateVenues(world: World, seed: number): Venue[] {
  void world; void seed;
  throw new Error('not implemented: generateVenues');
}
/** OFFER_KINDS indices a venue kind sells, ascending (from CONFIG.economy.offers[...].at). */
export function offersAt(kind: number): number[] {
  const name = VENUE_KINDS[kind]; const out: number[] = [];
  OFFER_KINDS.forEach((o, i) => { if (CONFIG.economy.offers[o]?.at.includes(name)) out.push(i); });
  return out;
}
/** A venue trades as long as its building stands. */
export const venueOpen = (v: Venue, destroyed: Set<number>): boolean => !destroyed.has(v.b);
/** Venue whose counter the player can use from (x, z), or null: within reach, same building, building standing, player no taller than venues.maxBuyerHeight. */
export function venueInReach(x: number, z: number, h: number, venues: readonly Venue[], world: World, destroyed: Set<number>): Venue | null {
  void x; void z; void h; void venues; void world; void destroyed;
  throw new Error('not implemented: venueInReach');
}
