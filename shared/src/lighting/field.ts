/**
 * LightField: the static lights baked onto the ground in 40 m tiles (the same grid as the world's collision cells).
 * The server samples it for visibility, the client uploads the very same bytes as textures for the ground and the
 * characters, so both sides read identical numbers. CONTRACT for Build 1: the class shape is fixed, methods throw.
 *
 * Layout of a tile at level of detail `lod` (0, 1, 2 -> light.field.cells = 40, 20, 10 cells per side, i.e. 1, 2 and
 * 4 m): (n + 1) x (n + 1) samples at the cell CORNERS, row-major in z then x, three bytes each (linear r, g, b).
 * Corner samples make the shared edge of two tiles bit-identical and let a bilinear sample read a single tile.
 * byte = min(255, round(value * 255 / light.field.maxLum)); samplers work on the BYTES, never on the pre-quantised
 * floats, so a sample is the same whether the corner was baked here, a moment ago, or received.
 *
 * A corner sample is baked in two layers, each a pure function of (map, light list, destroyed set, corner):
 *   raw    for every static light of the tile's LIGHT LIST within range of the point (ascending id; lights of
 *          destroyed buildings skipped): lightFalloff, times 1 if World.lineOfSight from the lamp to the point at
 *          light.field.sampleY is clear, else 0. Interior lights only count for points inside their building or
 *          within light.door.out of one of its doors (tested BEFORE the ray). One line-of-sight test = one ray.
 *   final  raw x (1 - bounce) + bounce x the mean raw of the 4 edge-neighbour corners (light.field.bounce; neighbours
 *          across a tile edge are read from the neighbouring tile's raw layer). `data` holds final bytes.
 * The tile's light list (ids of lights whose range circle touches the tile, grown by one cell) is built once per tile
 * from a grid over the lights: a downtown tile has thousands of lamps in the list of the whole map but tens in range
 * of any one point, and only those cost a ray.
 *
 * LAZY PER CORNER. A tile carries a `done` bitmap. `sample` bakes exactly the corners it reads (4 final corners, so at
 * most 12 raw ones: a few hundred rays, about a millisecond) and never the whole tile (a dense tile is about 47 000
 * rays, a third of a second: ten missed server ticks if it were baked on first touch). `tile` and `bake` fill in
 * whatever is still missing. Since every corner is a pure function, WHEN it was baked cannot change its bytes.
 *
 * Determinism and budgets: there is no clock in here. `bake` takes a RAY count; the caller measures its own bake
 * calls with a clock outside shared/ and converts its millisecond budget (light.field.serverMsPerTick /
 * clientMsPerFrame, first estimate light.field.rayCostUs) into rays. A budget only decides how much is prefetched.
 */
import type { World } from '../world';
import type { StaticLight } from './lights';

export interface RGB { r: number; g: number; b: number }
export interface LightTile {
  ix: number; iz: number;               // tile index: covers x in [ix * 40, ix * 40 + 40), z likewise
  lod: 0 | 1 | 2;
  n: number;                            // cells per side
  data: Uint8Array;                     // (n + 1) * (n + 1) * 3 bytes (final layer); meaningful only where `done` is set
  done: Uint8Array;                     // one bit per corner sample, row-major: its final bytes are baked
  left: number;                         // corners not yet baked; 0 = complete (the client uploads a tile only then, or re-uploads as it fills)
  version: number;                      // LightField.version it was baked at
  used: number;                         // last-use counter for the LRU cap (light.field.maxTiles)
}

export class LightField {
  /** Bumped by `invalidate`; tiles baked at an older version near the change are re-baked on next use. */
  version = 0;
  /** Rays cast since construction (benchmarks and the per-tick budget). */
  rays = 0;
  constructor(public world: World, public lights: readonly StaticLight[]) {}

  /** The COMPLETE tile, baking whatever corners are still missing right now (may cost a whole tile: call it from a budgeted loop, after `bake` reports the tile done, or accept the stall). The client calls this to build its textures. */
  tile(ix: number, iz: number, lod: 0 | 1 | 2, destroyed: Set<number>): LightTile {
    void ix; void iz; void lod; void destroyed;
    throw new Error('not implemented: LightField.tile');
  }
  /** Bilinear static light at a ground point, linear RGB (0..light.field.maxLum), written into `out`. Bakes only the corner samples it reads (see LAZY PER CORNER): bounded cost, same answer as a fully baked tile. The server always passes lod 0. */
  sample(x: number, z: number, destroyed: Set<number>, out: RGB, lod: 0 | 1 | 2 = 0): RGB {
    void x; void z; void destroyed; void out; void lod;
    throw new Error('not implemented: LightField.sample');
  }
  /**
   * Prefetch: bakes missing corners of the tiles of `lod` nearest first (ties: lower ix, then lower iz; corners in
   * row-major order) around (cx, cz) out to `radius` until `budgetRays` is spent; it stops mid-tile and resumes there
   * on the next call. Returns the rays used. Never changes what `sample` returns.
   */
  bake(cx: number, cz: number, radius: number, lod: 0 | 1 | 2, destroyed: Set<number>, budgetRays: number): number {
    void cx; void cz; void radius; void lod; void destroyed; void budgetRays;
    throw new Error('not implemented: LightField.bake');
  }
  /** A building was destroyed (server: MatchSystem.onDestroy; client: the `destroy` event): its lights go dark and its walls stop casting shadows. Drops every tile within the largest light range of its bounding box. */
  invalidate(buildingId: number): void {
    void buildingId;
    throw new Error('not implemented: LightField.invalidate');
  }
}
