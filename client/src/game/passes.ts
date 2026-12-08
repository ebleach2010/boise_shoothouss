/**
 * GameCtx.setPass: full-screen passes of systems, drawn after the scene in CLIENT_SYSTEMS order.
 *
 * The scene is always rendered straight to the screen, exactly as without passes: same shaders, same blending, same
 * antialiasing. A pass then gets a copy of that finished frame as `tDiffuse` and draws over it. Rendering the scene
 * into an off-screen target instead would blend transparent things (beams, glass, particles) in linear light and band
 * the dark sky at 8 bits, so the picture would change the moment any pass is switched on.
 */
import * as THREE from 'three';
import { CLIENT_SYSTEMS, type ClientSystemId } from './system';

/**
 * Build 1 seam: who draws "the scene" into the framebuffer that is bound (default: renderer.render). The lighting
 * system installs a drawer that renders the scene into a float target and tone-maps it onto the screen; the passes
 * below then get that finished frame exactly as before. One drawer at a time; it must leave the bound target, the
 * viewport and renderer.autoClear as it found them, and must not throw (it runs outside the systems' guard).
 */
export type SceneDrawer = (renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) => void;
let drawer: SceneDrawer | null = null;
export function setSceneDrawer(fn: SceneDrawer | null): void { drawer = fn; }

export class Passes {
  private byId = new Map<ClientSystemId, THREE.ShaderMaterial>();
  private list: THREE.ShaderMaterial[] = [];
  private frame: THREE.FramebufferTexture | null = null;
  private size = new THREE.Vector2();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private tri: THREE.Mesh;

  constructor() {
    const g = new THREE.BufferGeometry(); // one triangle that covers the screen: no diagonal seam, uv 0..1 over the visible part
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.tri = new THREE.Mesh(g); this.tri.frustumCulled = false;
  }
  get count() { return this.list.length; }
  set(id: ClientSystemId, m: THREE.ShaderMaterial | null) {
    if (m) { m.depthTest = m.depthWrite = false; this.byId.set(id, m); } else this.byId.delete(id); // the scene's depth must not cut holes into a picture operation
    this.list = CLIENT_SYSTEMS.filter((s) => this.byId.has(s)).map((s) => this.byId.get(s)!);
    if (!this.list.length) this.release();
  }
  clear() { this.byId.clear(); this.list = []; this.release(); drawer = null; }
  private release() { this.frame?.dispose(); this.frame = null; }

  /** Draw the frame: the scene, then every installed pass over a copy of what is on screen so far. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (drawer) drawer(renderer, scene, camera); else renderer.render(scene, camera);
    if (!this.list.length) return;
    renderer.getDrawingBufferSize(this.size);
    if (!this.frame || this.frame.image.width !== this.size.x || this.frame.image.height !== this.size.y) {
      this.release(); this.frame = new THREE.FramebufferTexture(this.size.x, this.size.y); this.frame.magFilter = this.frame.minFilter = THREE.LinearFilter;
    }
    const info = renderer.info; const reset = info.autoReset; info.autoReset = false; // keep the scene's draw and triangle counts: the HUD and the benchmarks read them
    for (const m of this.list) {
      renderer.copyFramebufferToTexture(this.frame);
      if (m.uniforms.tDiffuse) m.uniforms.tDiffuse.value = this.frame; else m.uniforms.tDiffuse = { value: this.frame };
      this.tri.material = m; renderer.render(this.tri, this.cam);
    }
    info.autoReset = reset;
  }
}
