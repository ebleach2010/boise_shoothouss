import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { World, MapData } from '@dr/shared';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Works from src (tsx), from server/dist (bundle) and from a Docker image. Override with MAP_FILE. */
export function findMapFile(): string {
  const cands = [process.env.MAP_FILE, path.resolve(here, '../../../assets/maps/boise.json'), path.resolve(here, '../../assets/maps/boise.json'), path.resolve(process.cwd(), 'assets/maps/boise.json'), path.resolve(process.cwd(), '../assets/maps/boise.json')];
  for (const c of cands) if (c && existsSync(c)) return c;
  throw new Error('Map file assets/maps/boise.json not found. Run `npm run map:fetch && npm run map:build`.');
}
export function loadMap() {
  const file = findMapFile(); const raw = readFileSync(file);
  const data = JSON.parse(raw.toString('utf8')) as MapData;
  return { world: new World(data), raw, gz: gzipSync(raw), file };
}
