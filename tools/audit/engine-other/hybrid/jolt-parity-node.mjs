import fs from 'node:fs';
import { ShapeUtils, Vector2 } from 'three';
import initJolt from 'jolt-physics/wasm-compat';
import { runJolt } from './jolt-core.mjs';
const Jolt = await initJolt();
const map = JSON.parse(fs.readFileSync('/home/user/boise_shoothouss/assets/maps/boise.json', 'utf8'));
console.log(JSON.stringify({ env: 'node ' + process.version, ...runJolt(Jolt, map, ShapeUtils, Vector2) }));
