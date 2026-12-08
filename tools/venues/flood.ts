/**
 * Independent walk-in check for generated venues (used by shared/test/venues.test.ts and tools/venues/map.ts): a grid
 * flood fill inside one building that asks the REAL collision code, World.collideCircle, whether a body fits at each
 * cell centre. It shares nothing with the rasteriser inside generateVenues, so a mistake there shows up here.
 */
import type { Building, World } from '@dr/shared';

export interface Flood { x0: number; z0: number; nx: number; nz: number; g: number; seen: Uint8Array }

/** Cells of building b a body of radius r and height h can walk to from just inside door k (4-neighbour, g m cells). */
export function floodFromDoor(world: World, b: Building, k: number, g = 0.25, r = 0.35, h = 1.8): Flood {
  const it = world.getInterior(b), d = it.doors[k];
  const x0 = b.minX - 1, z0 = b.minZ - 1, nx = Math.ceil((b.maxX - b.minX + 2) / g), nz = Math.ceil((b.maxZ - b.minZ + 2) / g);
  const fits = new Uint8Array(nx * nz), seen = new Uint8Array(nx * nz), p = { x: 0, z: 0 };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + (i + 0.5) * g, z = z0 + (j + 0.5) * g; if (world.buildingAt(x, z) !== b) continue;
    p.x = x; p.z = z; world.collideCircle(p, r, h); if (Math.abs(p.x - x) < 1e-9 && Math.abs(p.z - z) < 1e-9) fits[j * nx + i] = 1;
  }
  // start from the free cell nearest to a point 0.6 m inside the door
  const sx = d.x - d.nx * 0.6, sz = d.z - d.nz * 0.6; let start = -1, bd = 1e9;
  for (let s = 0; s < nx * nz; s++) if (fits[s]) { const ex = x0 + (s % nx + 0.5) * g - sx, ez = z0 + (Math.floor(s / nx) + 0.5) * g - sz, e = ex * ex + ez * ez; if (e < bd) { bd = e; start = s; } }
  if (start < 0 || bd > 1) return { x0, z0, nx, nz, g, seen };
  const q = [start]; seen[start] = 1;
  while (q.length) {
    const s = q.pop()!, i = s % nx;
    for (const n of [i > 0 ? s - 1 : -1, i < nx - 1 ? s + 1 : -1, s - nx, s + nx]) if (n >= 0 && n < nx * nz && fits[n] && !seen[n]) { seen[n] = 1; q.push(n); }
  }
  return { x0, z0, nx, nz, g, seen };
}
/** Is there a reached cell whose centre is within `tol` m of (x, z)? */
export function reached(f: Flood, x: number, z: number, tol = 0.25): boolean {
  const i0 = Math.floor((x - tol - f.x0) / f.g), i1 = Math.floor((x + tol - f.x0) / f.g), j0 = Math.floor((z - tol - f.z0) / f.g), j1 = Math.floor((z + tol - f.z0) / f.g);
  for (let j = Math.max(0, j0); j <= Math.min(f.nz - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(f.nx - 1, i1); i++) {
    if (!f.seen[j * f.nx + i]) continue; const ex = f.x0 + (i + 0.5) * f.g - x, ez = f.z0 + (j + 0.5) * f.g - z; if (ex * ex + ez * ez <= tol * tol) return true;
  }
  return false;
}
