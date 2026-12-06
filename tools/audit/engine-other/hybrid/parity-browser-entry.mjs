import RAPIER from '@dimforge/rapier3d-compat';
import { ShapeUtils, Vector2 } from 'three';
import { runScenario } from './parity-core.mjs';
window.runParity = async (map, opts) => {
  await RAPIER.init();
  const tri = (p) => { const c = []; for (let i = 0; i < p.length; i += 2) c.push(new Vector2(p[i], p[i + 1])); return ShapeUtils.triangulateShape(c, []); };
  return { env: navigator.userAgent, ...runScenario(RAPIER, map, tri, opts) };
};
