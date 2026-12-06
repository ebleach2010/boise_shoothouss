/**
 * Field renderer: draws the baked LightField of a rectangle of the map as a PNG, so the lighting model can be LOOKED
 * at without a client. What is drawn is exactly what the server samples (LightField.sample), one sample per pixel.
 *   npx tsx tools/lighting/render.ts --out=core.png [--cx=0 --cz=0 --w=600 --h=600] [--ppm=2] [--mode=light|heat|data]
 *                                    [--seed=1] [--lod=0] [--no-marks] [--map=assets/maps/boise.json]
 *                                    [--set=light.street.spacing=30,light.ambient=0.03]   (try tunables without editing config.ts)
 * mode light  the light as colour (ambient added, gamma 2.2), building outlines, road centre lines, lamps by kind
 *      heat   illumination 0..1 (ambient + luminance) in bands: black < 0.05 (dark), blue < seeThreshold (unseen even
 *             up close), violet < 0.3 (dim), amber < seeFar (bright: seen from mid range), white beyond (seen at any range)
 *      data   the bytes of LightTile.data filtered the way a GPU would (plain bilinear, no space test)
 * Lamp marks: street yellow, door orange, shopfront brown, interior magenta, bar red, shop cyan, gas white.
 * North is up (z grows south), east is right. No dependencies: the PNG is written with node:zlib.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { CONFIG, World, type MapData, LightField, generateStaticLights, luminance, type RGB } from '@dr/shared';

const arg = (n: string, d: string) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const flag = (n: string) => process.argv.includes('--' + n);
const cx = +arg('cx', '0'), cz = +arg('cz', '0'), wM = +arg('w', '600'), hM = +arg('h', '600'), ppm = +arg('ppm', '2'), seed = +arg('seed', '1');
const lod = +arg('lod', '0') as 0 | 1 | 2, mode = arg('mode', 'light'), out = path.resolve(arg('out', 'lighting.png'));
for (const kv of arg('set', '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('='); const keys = k.split('.'); let o = CONFIG as unknown as Record<string, any>; for (const key of keys.slice(0, -1)) o = o[key]; o[keys[keys.length - 1]] = +v;
}
const world = new World(JSON.parse(readFileSync(path.resolve(arg('map', path.resolve(__dirname, '../../assets/maps/boise.json'))), 'utf8')) as MapData);
const lights = generateStaticLights(world, [], seed); const field = new LightField(world, lights); const none = new Set<number>();
const W = Math.round(wM * ppm), H = Math.round(hM * ppm), x0 = cx - wM / 2, z0 = cz - hM / 2;
const img = new Float32Array(W * H * 3);
const L = CONFIG.light, E = CONFIG.exposure, T = L.field.tile;

// ---- the field ----
const BANDS: [number, number[]][] = [[0.05, [0, 0, 0]], [E.seeThreshold, [0.05, 0.12, 0.45]], [0.3, [0.42, 0.16, 0.6]], [E.seeFar, [0.95, 0.6, 0.12]], [9, [1, 1, 0.9]]];
const s: RGB = { r: 0, g: 0, b: 0 }; const t0 = performance.now();
const plain = (x: number, z: number) => {   // what a GPU does with LightTile.data
  const ix = Math.floor(x / T), iz = Math.floor(z / T), t = field.tile(ix, iz, lod, none), c = T / t.n, u = (x - ix * T) / c, v = (z - iz * T) / c;
  const i = Math.min(t.n - 1, Math.floor(u)), j = Math.min(t.n - 1, Math.floor(v)), fx = u - i, fz = v - j, o = (j * (t.n + 1) + i) * 3, p = o + (t.n + 1) * 3, q = L.field.maxLum / 255, d = t.data;
  const mix = (k: number) => ((d[o + k] * (1 - fx) + d[o + 3 + k] * fx) * (1 - fz) + (d[p + k] * (1 - fx) + d[p + 3 + k] * fx) * fz) * q;
  s.r = mix(0); s.g = mix(1); s.b = mix(2);
};
for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
  const x = x0 + (px + 0.5) / ppm, z = z0 + (py + 0.5) / ppm, o = (py * W + px) * 3;
  if (mode === 'data') plain(x, z); else field.sample(x, z, none, s, lod);
  if (mode === 'heat') { const il = Math.min(1, L.ambient + luminance(s.r, s.g, s.b)); const c = BANDS.find((b) => il < b[0])![1]; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; }
  else { img[o] = Math.pow(Math.min(1, L.ambient * 0.6 + s.r), 1 / 2.2); img[o + 1] = Math.pow(Math.min(1, L.ambient * 0.8 + s.g), 1 / 2.2); img[o + 2] = Math.pow(Math.min(1, L.ambient * 1.5 + s.b), 1 / 2.2); }
}
const bakeMs = performance.now() - t0;

// ---- overlays ----
const blend = (px: number, py: number, c: number[], a: number) => {
  if (px < 0 || py < 0 || px >= W || py >= H) return; const o = (py * W + px) * 3;
  img[o] += (c[0] - img[o]) * a; img[o + 1] += (c[1] - img[o + 1]) * a; img[o + 2] += (c[2] - img[o + 2]) * a;
};
const line = (ax: number, az: number, bx: number, bz: number, c: number[], a: number) => {
  const x1 = (ax - x0) * ppm, y1 = (az - z0) * ppm, x2 = (bx - x0) * ppm, y2 = (bz - z0) * ppm;
  if (Math.max(x1, x2) < 0 || Math.max(y1, y2) < 0 || Math.min(x1, x2) >= W || Math.min(y1, y2) >= H) return;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))));
  for (let i = 0; i <= n; i++) blend(Math.floor(x1 + (x2 - x1) * i / n), Math.floor(y1 + (y2 - y1) * i / n), c, a);
};
const dot = (x: number, z: number, r: number, c: number[]) => {
  const px = (x - x0) * ppm, py = (z - z0) * ppm;
  for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) if (dx * dx + dy * dy <= r * r) blend(Math.floor(px) + dx, Math.floor(py) + dy, c, 1);
};
if (!flag('no-marks')) {
  for (const r of world.map.roads) {
    const drive = L.street.carriageway.includes(r.c); if (!drive && mode !== 'heat') continue;
    for (let i = 0; i + 3 < r.p.length; i += 2) line(r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], drive ? [0.5, 0.5, 0.55] : [0.3, 0.45, 0.3], drive ? 0.22 : 0.15);
  }
  for (const b of world.buildings) {
    if (b.maxX < x0 || b.minX > x0 + wM || b.maxZ < z0 || b.minZ > z0 + hM) continue;
    const c = b.doorEdges ? [0.25, 0.75, 0.7] : [0.6, 0.62, 0.7];
    for (let e = 0; e < b.n; e++) { const g = world.edge(b, e); line(g.ax, g.az, g.bx, g.bz, c, 0.55); }
  }
  const MARK: Record<string, number[]> = { street: [1, 0.92, 0.2], door: [1, 0.55, 0.1], interior: [1, 0.2, 0.85], bar: [1, 0.1, 0.1], shop: [0.2, 0.9, 1], gas: [1, 1, 1] };
  for (const l of lights) {
    const front = l.kind === 'door' && l.cr < L.door.power * L.door.color[0] * 0.99;
    dot(l.x, l.z, l.kind === 'street' ? Math.max(1, ppm * 0.6) : Math.max(0.5, ppm * 0.35), front ? [0.6, 0.38, 0.15] : MARK[l.kind]);
  }
  for (let i = 0; i < 100 * ppm; i++) for (let k = 0; k < 3; k++) blend(12 + i, H - 12 - k, [1, 1, 1], 1);   // 100 m scale bar
}

// ---- PNG ----
const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Uint8Array) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); b.set(data, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
const rows = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W * 3; x++) rows[y * (W * 3 + 1) + 1 + x] = Math.round(Math.min(1, Math.max(0, img[y * W * 3 + x])) * 255);
const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0))]));
const inView = lights.filter((l) => l.x >= x0 && l.x < x0 + wM && l.z >= z0 && l.z < z0 + hM); const kinds: Record<string, number> = {}; for (const l of inView) kinds[l.kind] = (kinds[l.kind] ?? 0) + 1;
console.log(`${out}\n  ${W} x ${H} px, ${wM} x ${hM} m around (${cx}, ${cz}), mode ${mode}, lod ${lod}, world seed ${seed}\n  lamps in view: ${JSON.stringify(kinds)}\n  ${field.rays} rays, ${bakeMs.toFixed(0)} ms for bake and sampling`);
