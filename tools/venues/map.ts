/**
 * Draws the GENERATED venues (shared/src/venues.ts) as SVG, so where the bars, shops and gas stations land can be
 * looked at: the whole map with every venue labelled by kind, and a close-up of one bar's interior with its door,
 * counter, buyer spot, staff spot and the area a 0.35 m body can walk to from the door (tools/venues/flood.ts).
 * Also prints the worst straight-line distance from any street point to the nearest bar and the nearest shop.
 *   npx tsx tools/venues/map.ts --out=dir [--seed=1] [--map=assets/maps/boise.json] [--bar=<venue id>]
 * Writes <dir>/venues-map.svg and <dir>/venues-bar.svg (turn them into PNGs with any SVG renderer). North is up.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { CONFIG, World, type MapData, generateVenues, VENUE_KINDS, type Venue, type VenueReport } from '@dr/shared';
import { floodFromDoor } from './flood';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const seed = +arg('seed', '1'), dir = path.resolve(arg('out', '.'));
const world = new World(JSON.parse(readFileSync(path.resolve(arg('map', path.resolve(__dirname, '../../assets/maps/boise.json'))), 'utf8')) as MapData);
const report = {} as VenueReport; const venues = generateVenues(world, seed, report);
mkdirSync(dir, { recursive: true });
const COL = ['#ff4d6d', '#38c7ff', '#ffffff'];   // bar, shop, gas

function svg(x0: number, z0: number, x1: number, z1: number, scale: number, body: (o: string[], X: (x: number) => string, Y: (z: number) => string, pts: (p: number[]) => string) => void): string {
  const X = (x: number) => ((x - x0) * scale).toFixed(1), Y = (z: number) => ((z - z0) * scale).toFixed(1);
  const pts = (p: number[]) => { let s = ''; for (let i = 0; i < p.length; i += 2) s += `${X(p[i])},${Y(p[i + 1])} `; return s; };
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" width="${((x1 - x0) * scale).toFixed(0)}" height="${((z1 - z0) * scale).toFixed(0)}"><rect width="100%" height="100%" fill="#0c0d0f"/>`];
  body(o, X, Y, pts); o.push('</svg>'); return o.join('\n');
}
const text = (o: string[], x: string, y: string, t: string, col: string, size: number, anchor = 'start') =>
  o.push(`<text x="${x}" y="${y}" fill="${col}" font-size="${size}" text-anchor="${anchor}" font-family="DejaVu Sans, Arial, sans-serif" paint-order="stroke" stroke="#000" stroke-width="${size / 4}">${t}</text>`);

// ---- whole map
const R = world.radius, s1 = 0.75;
writeFileSync(path.join(dir, 'venues-map.svg'), svg(-R, -R, R, R, s1, (o, X, Y, pts) => {
  o.push(`<circle cx="${X(0)}" cy="${Y(0)}" r="${R * s1}" fill="#15171a" stroke="#444"/>`);
  const AC: Record<string, string> = { plaza: '#33322f', grass: '#18301c', pitch: '#1d4a2a', park: '#163018', water: '#0b2a44' };
  for (const a of world.map.areas) o.push(`<polygon points="${pts(a.p)}" fill="${AC[a.t] ?? '#222'}"/>`);
  for (const w of world.map.waterways) o.push(`<polyline points="${pts(w.p)}" fill="none" stroke="#0b2a44" stroke-width="${Math.max(1, w.w * s1)}"/>`);
  for (const r of world.map.roads) if (CONFIG.light.street.carriageway.includes(r.c)) o.push(`<polyline points="${pts(r.p)}" fill="none" stroke="${CONFIG.venues.gasRoads.includes(r.c) ? '#6a6d75' : '#3a3c42'}" stroke-width="${Math.max(0.6, r.w * s1)}"/>`);
  for (const b of world.buildings) o.push(`<polygon points="${pts(b.pts)}" fill="${b.doorEdges ? (b.cat === 'restaurant' ? '#5a2a36' : b.cat === 'retail' ? '#1f4656' : '#3a3550') : '#2a2d33'}"/>`);
  for (const v of venues) {
    if (v.r) o.push(`<circle cx="${X(v.dx)}" cy="${Y(v.dz)}" r="${v.r * s1}" fill="none" stroke="#fff" stroke-dasharray="3 2"/>`);
    o.push(`<circle cx="${X(v.x)}" cy="${Y(v.z)}" r="5" fill="${COL[v.kind]}" stroke="#000"/>`);
    text(o, (+X(v.x) + 7).toFixed(1), (+Y(v.z) + 4).toFixed(1), `${v.id} ${v.name}`, COL[v.kind], 11);
  }
  text(o, '10', '20', `GENERATED venues, seed ${seed}: ${report.bars} bars (red), ${report.shops} shops (blue), ${report.gas} gas (white, dashed forecourt). Not real businesses.`, '#ddd', 14);
  text(o, '10', '38', 'Fill: restaurant buildings dark red, retail dark blue, other enterable violet. Light roads = arterials (gas roads). N up, 1 px = 1.33 m', '#999', 12);
}));

// ---- one bar, close up
const bar: Venue = venues[+arg('bar', String(venues.findIndex((v) => v.kind === 0 && Math.abs(v.x) < 400 && Math.abs(v.z) < 400)))];
const b = world.buildings[bar.b], it = world.getInterior(b);
const door = it.doors.reduce((a, d, k) => (Math.abs(d.x + d.nx * CONFIG.venues.doorOut - bar.dx) + Math.abs(d.z + d.nz * CONFIG.venues.doorOut - bar.dz) < 1e-6 ? k : a), 0);
const f = floodFromDoor(world, b, door);
const pad = 4, s2 = 24;
writeFileSync(path.join(dir, 'venues-bar.svg'), svg(b.minX - pad, b.minZ - pad, b.maxX + pad, b.maxZ + pad, s2, (o, X, Y, pts) => {
  o.push(`<polygon points="${pts(b.pts)}" fill="#24262b" stroke="#888"/>`);
  for (let s = 0; s < f.nx * f.nz; s++) if (f.seen[s]) { const x = f.x0 + (s % f.nx) * f.g, z = f.z0 + Math.floor(s / f.nx) * f.g; o.push(`<rect x="${X(x)}" y="${Y(z)}" width="${(f.g * s2).toFixed(1)}" height="${(f.g * s2).toFixed(1)}" fill="#2f6b3a" fill-opacity="0.55"/>`); }
  for (const w of it.walls) o.push(`<line x1="${X(w.ax)}" y1="${Y(w.az)}" x2="${X(w.bx)}" y2="${Y(w.bz)}" stroke="#ddd" stroke-width="${CONFIG.interior.wall * s2}"/>`);
  for (const bx of it.boxes) {
    const c = [[-bx.hu, -bx.hv], [bx.hu, -bx.hv], [bx.hu, bx.hv], [-bx.hu, bx.hv]].flatMap(([u, v]) => [bx.x + u * bx.ux - v * bx.uz, bx.z + u * bx.uz + v * bx.ux]);
    o.push(`<polygon points="${pts(c)}" fill="${bx.kind === 'counter' ? '#ffd866' : '#6b5a9a'}" stroke="#000"/>`);
    if (bx.kind !== 'counter') text(o, X(bx.x), (+Y(bx.z) + 4).toFixed(1), bx.kind, '#ccc', 10, 'middle');
  }
  const dot = (x: number, z: number, col: string, t: string) => { o.push(`<circle cx="${X(x)}" cy="${Y(z)}" r="7" fill="${col}" stroke="#000"/>`); text(o, (+X(x) + 10).toFixed(1), (+Y(z) + 5).toFixed(1), t, col, 15); };
  dot(bar.dx, bar.dz, '#ff9f1c', 'door (sign)'); dot(bar.x, bar.z, '#38c7ff', 'buyer'); dot(bar.sx, bar.sz, '#ff4d6d', 'staff');
  text(o, X(bar.cx), (+Y(bar.cz) + 5).toFixed(1), 'COUNTER', '#000', 13, 'middle');
  o.push(`<line x1="${X(bar.cx)}" y1="${Y(bar.cz)}" x2="${X(bar.cx + bar.fx * 2.5)}" y2="${Y(bar.cz + bar.fz * 2.5)}" stroke="#38c7ff" stroke-width="2"/>`);
  text(o, '10', '22', `GENERATED venue ${bar.id} "${bar.name}" in building ${b.id} (${b.cat}). Green = floor a 0.35 m body reaches from the door (World.collideCircle, 0.25 m grid). Blue line = customer side.`, '#ddd', 15);
}));

// ---- reach: straight-line distance from street points to the nearest bar / shop
const near = (x: number, z: number, kind: number) => { let best = 1e9; for (const v of venues) if (v.kind === kind) { const d = Math.sqrt((v.x - x) ** 2 + (v.z - z) ** 2); if (d < best) best = d; } return best; };
const worst = [0, 0], at: number[][] = [[0, 0], [0, 0]]; const all: number[][] = [[], []];
for (const r of world.map.roads) {
  if (!CONFIG.light.street.carriageway.includes(r.c) && r.c !== 'footway' && r.c !== 'pedestrian') continue;
  for (let i = 0; i + 3 < r.p.length; i += 2) {
    const dx = r.p[i + 2] - r.p[i], dz = r.p[i + 3] - r.p[i + 1], n = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dz * dz) / 10));
    for (let k = 0; k <= n; k++) {
      const x = r.p[i] + dx * k / n, z = r.p[i + 1] + dz * k / n; if (x * x + z * z > R * R) continue;
      for (const kind of [0, 1]) { const d = near(x, z, kind); all[kind].push(d); if (d > worst[kind]) { worst[kind] = d; at[kind] = [x, z]; } }
    }
  }
}
const pct = (a: number[], p: number) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * p)];
console.log(JSON.stringify({ seed, report, venues: venues.length, kinds: VENUE_KINDS,
  bar: { worst: +worst[0].toFixed(0), at: at[0].map((v) => +v.toFixed(0)), p95: +pct(all[0], 0.95).toFixed(0), median: +pct(all[0], 0.5).toFixed(0) },
  shop: { worst: +worst[1].toFixed(0), at: at[1].map((v) => +v.toFixed(0)), p95: +pct(all[1], 0.95).toFixed(0), median: +pct(all[1], 0.5).toFixed(0) }, streetPoints: all[0].length, closeUp: bar.id }));
