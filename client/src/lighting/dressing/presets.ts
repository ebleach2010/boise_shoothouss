/**
 * Street dressing per quality preset, and how far each layer reaches for a player of a given height.
 * Nothing here changes what counts as lit: the dressing only gives the model's lights a body (posts, heads, brackets,
 * canopies, pendants), shows which buildings are lit tonight (window glow, signs) and dresses the street surface.
 *
 * QUALITY CHANGE IN A MATCH: applied on the next frame (the instance pools are re-filled, the sign count and the
 * puddles follow). Nothing here needs a new match.
 */
import type { Quality } from '../../config/settings';

export interface DressPreset {
  /** Multiplies every reach below (1 = medium). */
  reach: number;
  /** Detailed lamp posts (the prop kit's ironwork) inside this share of the post reach; beyond it a 30-triangle stand-in. */
  detail: number;
  /** Lit signs drawn at once (the nearest), 0 = none. */
  signs: number;
  /** Damp patches in the gutters near street lamps. */
  puddles: boolean;
  /** Kerbs, gutters and lane paint. */
  street: boolean;
}

export const DRESS: Record<Quality, DressPreset> = {
  low:    { reach: 0.7, detail: 0.5, signs: 4,  puddles: false, street: true },
  medium: { reach: 1.0, detail: 1.0, signs: 10, puddles: true,  street: true },
  high:   { reach: 1.4, detail: 1.0, signs: 16, puddles: true,  street: true },
};

/** Reaches in metres for a player `h` metres tall (the camera sits a few heights behind, so everything follows h). */
export interface Reach {
  /** Kit lamp posts. */ detail: number;
  /** Stand-in posts. */ posts: number;
  /** Door brackets, canopies, signs. */ doors: number;
  /** Damp patches. */ puddles: number;
  /** Kerbs, gutters, paint: 0 = not drawn (a giant cannot see a 6 cm kerb). */ street: number;
  /** Pendants in the nearest enterable buildings: 0 = none (a player over 12 m cannot go in; CityRenderer builds no rooms then). */ rooms: number;
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function reachFor(h: number, p: DressPreset, out: Reach): Reach {
  const k = Math.max(h, 1.2), m = p.reach;
  const body = h < 60;   // a giant over 60 m sees lamps as points of light (the far heads), not posts and brackets
  out.posts = body ? clamp(160 * k, 220, 800) * m : 0;
  out.detail = body ? clamp(28 * k, 45, 180) * m * p.detail : 0;
  out.doors = body ? clamp(30 * k, 60, 320) * m : 0;
  out.puddles = h < 25 ? clamp(40 * k, 50, 160) * m : 0;
  out.street = h < 25 ? clamp(90 * k, 120, 900) * m : 0;
  out.rooms = h < 12 ? 55 : 0;
  return out;
}
