/**
 * Releasing GPU resources. three.js frees nothing by itself: a geometry, material or texture that is dropped without
 * `dispose()` keeps its buffers (renderer.info.memory counts them) until the page closes. A resource that is disposed
 * and then used again is simply uploaded again, so disposing something another object still shares is safe; it only
 * costs that upload (and, for a material, possibly a program link), which is why mid-match code frees geometries only.
 */
import * as THREE from 'three';

type Drawable = THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[]; isInstancedMesh?: boolean };
const TEXTURE_KEYS = ['map', 'alphaMap', 'aoMap', 'bumpMap', 'emissiveMap', 'envMap', 'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap', 'specularMap', 'displacementMap', 'gradientMap', 'matcap'] as const;

/** Dispose a material and the textures it holds (its own slots and texture uniforms of a ShaderMaterial). */
export function disposeMaterial(m: THREE.Material, seen?: Set<unknown>) {
  if (seen) { if (seen.has(m)) return; seen.add(m); }
  const r = m as unknown as Record<string, unknown>;
  for (const k of TEXTURE_KEYS) { const t = r[k]; if (t && (t as THREE.Texture).isTexture && !seen?.has(t)) { seen?.add(t); (t as THREE.Texture).dispose(); } }
  const u = (m as THREE.ShaderMaterial).uniforms; if (u) for (const k in u) { const t = u[k]?.value; if (t && (t as THREE.Texture).isTexture && !seen?.has(t)) { seen?.add(t); (t as THREE.Texture).dispose(); } }
  m.dispose();
}
/**
 * Dispose everything drawable under `root` (itself included): geometries (an InstancedMesh's too, which
 * InstancedMesh.dispose leaves alone), and with `materials` their materials and textures. Lights with a shadow free it.
 */
export function disposeTree(root: THREE.Object3D, materials = true) {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const d = o as Drawable;
    if (d.geometry && !seen.has(d.geometry)) { seen.add(d.geometry); d.geometry.dispose(); }
    if (d.isInstancedMesh) (d as unknown as THREE.InstancedMesh).dispose();
    if (materials && d.material) for (const m of Array.isArray(d.material) ? d.material : [d.material]) disposeMaterial(m, seen);
    const l = o as THREE.Light; if (l.isLight && typeof (l as { dispose?: () => void }).dispose === 'function') l.dispose();
  });
}
