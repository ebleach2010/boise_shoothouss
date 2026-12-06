import { ShapeUtils, Vector2 } from 'three';
import initJolt from 'jolt-physics/wasm-compat';
import { runJolt } from './jolt-core.mjs';
window.runJoltParity = async (map) => { const Jolt = await initJolt(); return { env: navigator.userAgent.replace(/^.*(HeadlessChrome\/[\d.]+).*$/, '$1'), ...runJolt(Jolt, map, ShapeUtils, Vector2) }; };
