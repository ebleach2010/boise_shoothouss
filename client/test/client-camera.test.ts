/**
 * Audit 08 (browser client), "third-person camera sits inside solid buildings whenever a wall is on the player's
 * right": the over-the-shoulder pivot sat further right than the collision radius, so it started inside the wall and
 * the backward pull-in ray never saw it. chase.ts `boom` now pulls the pivot in first. Same spots as the audit:
 * building 2008's long wall at 0.15, 1.2 and 4.9 m, and a 12-direction sweep with the back to Eighth & Main at 19.5 m.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { World, type MapData, playerRadius, CONFIG } from '@dr/shared';
import { boom, type Boom } from '../src/game/chase';
import { aimDir } from '../src/game/core';

const w = new World(JSON.parse(readFileSync(path.resolve(__dirname, '../../assets/maps/boise.json'), 'utf8')) as MapData);
const none = new Set<number>();
const out: Boom = { px: 0, py: 0, pz: 0, dist: 0 };
const dir = new THREE.Vector3();

/** Inside a solid: in a footprint, below the roof, and not in the open ground floor of an enterable (hollow) building. */
function solidAt(x: number, y: number, z: number) {
  const b = w.buildingAt(x, z); if (!b || y >= b.h) return false;
  return !(b.doorEdges && y < CONFIG.interior.ceiling);
}
/** Where Game's v1 on-foot camera ends up for a player of height h at (x, z) looking (yaw, pitch). */
function camera(x: number, z: number, h: number, yaw: number, pitch: number) {
  aimDir({ camYaw: yaw, camPitch: pitch }, dir); const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const b = boom(w, none, x, h * 0.92, z, rx, rz, 0.34 * h, dir, h * 2.5 + 0.05, Math.max(0.02, h * 0.12), out);
  const cx = b.px - dir.x * b.dist, cy = Math.max(b.py - dir.y * b.dist, Math.max(0.012, h * 0.06)), cz = b.pz - dir.z * b.dist;
  return { pivotInside: solidAt(b.px, b.py, b.pz), camInside: solidAt(cx, cy, cz), cx, cz, dist: b.dist };
}
/** The edge of a building whose midpoint is nearest (mx, mz). */
function edgeNear(id: number, mx: number, mz: number) {
  const b = w.buildings[id]; let best = w.edge(b, 0), bd = Infinity;
  for (let e = 0; e < b.n; e++) { const ed = w.edge(b, e); const d = Math.hypot(ed.ax + ed.tx * ed.len / 2 - mx, ed.az + ed.tz * ed.len / 2 - mz); if (d < bd) { bd = d; best = ed; } }
  return { mx: best.ax + best.tx * best.len / 2, mz: best.az + best.tz * best.len / 2, nx: best.nx, nz: best.nz, d: bd };
}

describe('the chase camera never sits inside a solid building', () => {
  it('wall on the right, hugging building 2008 (0.15 m, 1.2 m, 4.9 m)', () => {
    const e = edgeNear(2008, -147.7, 160.2); expect(e.d).toBeLessThan(1); expect(Math.hypot(e.nx - -0.827, e.nz - -0.563)).toBeLessThan(0.05);
    for (const h of [0.1524, 1.2192, 4.8768]) {
      const r = playerRadius(h) + 0.005; const x = e.mx + e.nx * r, z = e.mz + e.nz * r;
      expect(w.buildingAt(x, z)).toBeNull(); // the player stands outside the wall
      const yaw = Math.atan2(e.nz, -e.nx); // camera right vector (cos yaw, -sin yaw) points into the wall
      for (const pitch of [-0.1, 0, 0.3]) {
        const c = camera(x, z, h, yaw, pitch);
        expect(c.pivotInside, `pivot h=${h} pitch=${pitch}`).toBe(false);
        expect(c.camInside, `camera h=${h} pitch=${pitch}`).toBe(false);
      }
      const away = camera(x, z, h, yaw + Math.PI, -0.1); expect(away.camInside).toBe(false); // wall on the left: unchanged, and still outside
    }
  });
  /** Sweeps 12 view directions with the back to edge `ed` of building `id`, for each height; returns where the camera ends up in a solid. */
  function sweep(id: number, ed: { mx: number; mz: number; nx: number; nz: number }, heights: number[]) {
    const t = w.buildings[id]; const bad: string[] = [];
    for (const h of heights) {
      const r = playerRadius(h) + 0.02; const x = ed.mx + ed.nx * r, z = ed.mz + ed.nz * r;
      expect(w.buildingAt(x, z)).toBeNull();
      const toB = Math.atan2(-(t.cx - x), -(t.cz - z));
      for (let i = 0; i < 12; i++) if (camera(x, z, h, toB + (i / 12) * Math.PI * 2, -0.25).camInside) bad.push(`${h.toFixed(2)}m/${i}`);
    }
    return bad;
  }
  it('back to Eighth & Main (its door wall) at 0.15, 1.2, 4.9 and 19.5 m: no direction of a 12-step sweep puts the camera inside', () => {
    // Through the open doorway the camera may enter the hollow lobby; that is open space, not a solid (solidAt).
    const t = w.buildings[w.map.meta.tallest.i]; let spot: { mx: number; mz: number; nx: number; nz: number } | null = null;
    for (let e = 0; e < t.n && !spot; e++) { const ed = w.edge(t, e); if (ed.len < 8) continue; for (const off of [6, 9, 12]) { const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * off, z = ed.az + ed.tz * ed.len / 2 + ed.nz * off; if (!w.buildingAt(x, z)) { spot = { mx: ed.ax + ed.tx * ed.len / 2, mz: ed.az + ed.tz * ed.len / 2, nx: ed.nx, nz: ed.nz }; break; } } }
    expect(spot).not.toBeNull();
    expect(sweep(t.id, spot!, [0, 3, 5, 7].map((k) => 0.1524 * 2 ** k))).toEqual([]);
  });
  it('back to the solid long wall of building 2008 at 0.15, 1.2 and 4.9 m: no direction of a 12-step sweep puts the camera inside', () => {
    expect(w.buildings[2008].doorEdges ?? []).not.toContain(-1); // (any wall works; the point is a wall with no doorway in it)
    const e = edgeNear(2008, -147.7, 160.2);
    expect(sweep(2008, e, [0.1524, 1.2192, 4.8768])).toEqual([]);
  });
  it('in the open the boom is the full v1 length, offset to the right', () => {
    const t = w.buildings[w.map.meta.tallest.i]; void t;
    // find an open spot: nothing within 20 m
    let x = 0, z = 0; outer: for (let gx = -400; gx < 400; gx += 7) for (let gz = -400; gz < 400; gz += 7) { const hit = [0, 1, 2, 3, 4, 5, 6, 7].some((k) => w.raycast(gx, 1, gz, Math.cos(k * 0.785), 0, Math.sin(k * 0.785), 20, none).kind !== 'none'); if (!hit && !w.buildingAt(gx, gz)) { x = gx; z = gz; break outer; } }
    const h = 1.8; aimDir({ camYaw: 0.4, camPitch: 0 }, dir);
    const b = boom(w, none, x, h * 0.92, z, Math.cos(0.4), -Math.sin(0.4), 0.34 * h, dir, h * 2.5 + 0.05, 0.216, out);
    expect(b.dist).toBeCloseTo(h * 2.5 + 0.05, 6); expect(Math.hypot(b.px - x, b.pz - z)).toBeCloseTo(0.34 * h, 6);
  });
});
