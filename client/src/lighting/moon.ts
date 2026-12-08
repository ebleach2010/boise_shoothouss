/**
 * The moon's shadow: up to three cascades that follow the player and grow with the player's size, so a 15 cm
 * character gets a shadow from a table leg and a 392 m one from a tower block out of the same few textures.
 *
 * The moon's LIGHT is not a three.js light: it is the directional half of the model's ambient, evaluated in
 * shader.ts from uniforms. The DirectionalLights here are black and exist only so that three renders and binds their
 * shadow maps; shader.ts picks one cascade per fragment. The first cascade is redrawn every frame, the wider ones
 * every few frames (LOOK.cascadeEvery): things that move are small in them.
 */
import * as THREE from 'three';
import { LOOK } from '../config/lighting';

/** Radius (m) of each cascade for a player `h` metres tall, widest last, none beyond `maxR`. Quantised to quarter octaves so a growing player does not make every texel crawl. */
export function cascadeRadii(h: number, n: number, maxR: number, out: number[]): number[] {
  const C = LOOK.cascade; let r = Math.max(C.min, h * C.heights);
  for (let i = 0; i < n; i++) { out[i] = Math.min(maxR, 2 ** (Math.round(Math.log2(r) * 4) / 4)); r *= C.grow; }
  out.length = n; return out;
}

/**
 * Small things that cast into the moon's cascades (parked cars, trees, rubble: CityRenderer's 'city-car', 'city-trunk',
 * 'city-crown', 'city-flat' meshes) cast only while the player is smaller than LOOK.cascade.smallUpTo: for a giant they
 * are a texel or two in a cascade hundreds of metres wide, and drawing them doubled the giant's draw calls.
 * CityRenderer reads `casters.small` when it builds a chunk; the lighting system flips it and updates what is built.
 */
export const casters = { small: true };
export const SMALL_CASTERS = new Set(['city-car', 'city-trunk', 'city-crown', 'city-flat']);

const X = new THREE.Vector3(), Y = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), C0 = new THREE.Vector3();

export class MoonShadows {
  readonly lights: THREE.DirectionalLight[] = [];
  /** Cascades redrawn in the last frame, and cascades not in use (no wider than the one before: a giant's first cascade already holds the whole view). */
  drawn = 0; parked = 0;
  private radii: number[] = []; private frame = 0;

  constructor(private scene: THREE.Scene, private dir: THREE.Vector3, cascades: number, private size: number) {
    for (let i = 0; i < cascades; i++) {
      const l = new THREE.DirectionalLight(0x000000, 0); l.name = 'dr-moon-cascade'; l.castShadow = true; l.shadow.mapSize.set(size, size); l.shadow.autoUpdate = false; l.shadow.radius = 1.6;
      scene.add(l, l.target); this.lights.push(l);
    }
    X.crossVectors(UP, dir).normalize(); Y.crossVectors(dir, X).normalize();   // the axes three's lookAt gives the shadow camera
  }

  /** Place the cascades around `focus` (the player), pushed a little towards where the camera looks (fx, fz: unit, plan). */
  update(focus: THREE.Vector3, fx: number, fz: number, h: number, maxR: number): void {
    const n = this.lights.length; if (!n) return; cascadeRadii(h, n, maxR, this.radii); this.frame++; this.drawn = 0; this.parked = 0;
    X.crossVectors(UP, this.dir).normalize(); Y.crossVectors(this.dir, X).normalize();
    for (let i = 0; i < n; i++) {
      const l = this.lights[i], sh = l.shadow, r = this.radii[i], texel = 2 * r / this.size, lead = r * 0.35;
      // No wider than the cascade before it: the shader takes the first cascade a pixel is in, so this one would be drawn for nothing. It keeps its last map (still right for the city, which does not move).
      if (i > 0 && r <= this.radii[i - 1] && sh.map) { sh.needsUpdate = false; this.parked++; continue; }
      const every = (LOOK.cascadeEvery[i] ?? 6) * (texel > LOOK.cascade.coarse ? LOOK.cascade.coarseEvery : 1);
      if (every > 1 && (this.frame + i) % every !== 0 && sh.map) { sh.needsUpdate = false; continue; }   // keeps its last map and matrix until its turn
      C0.set(focus.x + fx * lead, focus.y, focus.z + fz * lead);
      const sx = Math.round(C0.dot(X) / texel) * texel, sy = Math.round(C0.dot(Y) / texel) * texel, sz = C0.dot(this.dir);   // whole texels in light space: no shimmer when the player moves
      C0.set(0, 0, 0).addScaledVector(X, sx).addScaledVector(Y, sy).addScaledVector(this.dir, sz);
      const back = r * 1.5 + 420, depth = back + r * 1.5 + 20;   // far enough up the beam for the tallest tower to cast into the cascade
      l.target.position.copy(C0); l.target.updateMatrixWorld(); l.position.copy(C0).addScaledVector(this.dir, back); l.updateMatrixWorld();
      const c = sh.camera; if (c.right !== r || c.far !== depth) { c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 1; c.far = depth; c.updateProjectionMatrix(); }
      sh.bias = -(texel * 1.5 + 0.004 * Math.max(0.2, h)) / depth; sh.normalBias = texel * 1.6; sh.needsUpdate = true; this.drawn++;
    }
  }

  dispose(): void {
    for (const l of this.lights) { this.scene.remove(l, l.target); l.shadow.map?.dispose(); l.dispose(); }
    this.lights.length = 0;
  }
}
