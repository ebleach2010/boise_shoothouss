/** The minimap's picture of the whole map, drawn once after the map is downloaded. */
import type { World } from '@dr/shared';

export const MAP_PX = 1024;
/** Pixels per metre of that picture. */
export const mapScale = (w: World) => MAP_PX / (w.radius * 2.1);

export function drawMap(w: World): HTMLCanvasElement {
  const S = MAP_PX; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!; const k = mapScale(w);
  const X = (x: number) => S / 2 + x * k, Y = (z: number) => S / 2 + z * k;
  g.fillStyle = '#0b0e14'; g.fillRect(0, 0, S, S); g.lineCap = 'round';
  for (const a of w.map.areas) { g.fillStyle = a.t === 'water' ? '#0f2c44' : '#12261a'; g.beginPath(); for (let i = 0; i < a.p.length; i += 2) g.lineTo(X(a.p[i]), Y(a.p[i + 1])); g.fill(); }
  for (const r of w.map.waterways) { g.strokeStyle = '#0f2c44'; g.lineWidth = Math.max(1, r.w * k); g.beginPath(); for (let i = 0; i < r.p.length; i += 2) g.lineTo(X(r.p[i]), Y(r.p[i + 1])); g.stroke(); }
  for (const r of w.map.roads) { if (r.c === 'footway' || r.c === 'path' || r.c === 'steps' || r.c === 'cycleway') continue; g.strokeStyle = r.c === 'service' ? '#252a33' : '#3a4250'; g.lineWidth = Math.max(0.8, r.w * k); g.beginPath(); for (let i = 0; i < r.p.length; i += 2) g.lineTo(X(r.p[i]), Y(r.p[i + 1])); g.stroke(); }
  for (const b of w.buildings) { g.fillStyle = b.doorEdges ? '#6f6650' : '#4b5261'; g.beginPath(); for (let i = 0; i < b.pts.length; i += 2) g.lineTo(X(b.pts[i]), Y(b.pts[i + 1])); g.fill(); }
  g.strokeStyle = '#ff5a3c'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, w.radius * k, 0, 7); g.stroke();
  return c;
}
