/**
 * The lit frame: scene -> half-float target (scene-linear, values above 1 kept) -> bloom of what is brighter than
 * LOOK.bloom.threshold -> exposure, filmic tone map, sRGB, a light vignette, dither -> (FXAA) -> the framebuffer that
 * was bound when it was called.
 *
 * WHY THE SCENE IS NOT DRAWN STRAIGHT TO THE SCREEN (GameCtx.setPass would have been enough for a vignette): a pass
 * installed with setPass gets the FINISHED 8-bit frame. A lamp pool, a muzzle flash and a neon tube are all "white"
 * there; bloom on that blooms every bright wall, and a tone map after an 8-bit clamp cannot bring back what was
 * clipped. So the scene must be rendered into a float target first. The `render` hook could do that, but it replaces
 * Game's whole frame and silently drops the setPass passes of the other systems (drunk blur, exposure), so this is
 * installed through the one-line seam in client/src/game/passes.ts (setSceneDrawer): this class draws "the scene" as
 * Game sees it, and every other system's pass still gets the finished frame on top.
 *
 * Without EXT_color_buffer_float (no float render targets) `supported` is false and the system lets three tone-map in
 * the materials instead: same light, no bloom.
 */
import * as THREE from 'three';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { LOOK, type LightingPreset } from '../config/lighting';

const VERT = /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
// 4 bilinear taps = a 4 x 4 box. With PREFILTER it also keeps only what exceeds the threshold (soft knee).
const DOWN = /* glsl */`
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 texel; uniform vec3 curve;
void main() {
  vec3 c = texture2D( tMap, vUv + texel * vec2( -1.0, -1.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( 1.0, -1.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( -1.0, 1.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( 1.0, 1.0 ) ).rgb;
  c *= 0.25;
  #ifdef PREFILTER
    c = min( c, vec3( 24.0 ) ); float l = max( c.r, max( c.g, c.b ) );
    float soft = clamp( l - curve.x + curve.y, 0.0, 2.0 * curve.y ); soft = soft * soft / ( 4.0 * curve.y + 1e-4 );
    c *= max( soft, l - curve.x ) / max( l, 1e-4 );
  #endif
  gl_FragColor = vec4( c, 1.0 );
}`;
// 3 x 3 tent, added onto the next larger level.
const UP = /* glsl */`
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 texel;
void main() {
  vec3 c = texture2D( tMap, vUv ).rgb * 4.0;
  c += ( texture2D( tMap, vUv + texel * vec2( -1.0, 0.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( 1.0, 0.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( 0.0, -1.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( 0.0, 1.0 ) ).rgb ) * 2.0;
  c += texture2D( tMap, vUv + texel * vec2( -1.0, -1.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( 1.0, -1.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( -1.0, 1.0 ) ).rgb + texture2D( tMap, vUv + texel * vec2( 1.0, 1.0 ) ).rgb;
  gl_FragColor = vec4( c / 16.0, 1.0 );
}`;
const OUT = /* glsl */`
varying vec2 vUv; uniform sampler2D tHdr; uniform sampler2D tBloom; uniform vec4 look;   // bloom strength per level, vignette, debug view, dither offset
#include <tonemapping_pars_fragment>
float drDither( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
void main() {
  vec3 c = texture2D( tHdr, vUv ).rgb;
  if ( look.z > 0.5 ) { gl_FragColor = sRGBTransferOETF( vec4( c, 1.0 ) ); return; }   // false-colour view: the colours as written
  #ifdef BLOOM
    c += texture2D( tBloom, vUv ).rgb * look.x;
  #endif
  vec2 v = vUv - 0.5; c *= 1.0 - look.y * smoothstep( 0.12, 0.6, dot( v, v ) );
  #ifdef AGX
    c = AgXToneMapping( c );
  #else
    c = ACESFilmicToneMapping( c );
  #endif
  gl_FragColor = sRGBTransferOETF( vec4( clamp( c, 0.0, 1.0 ), 1.0 ) );
  gl_FragColor.rgb += ( drDither( gl_FragCoord.xy + look.w ) - 0.5 ) / 255.0;   // half-float in, 8 bits out: the dark sky would band
}`;

export class Post {
  /** False when the browser cannot render to float targets: the caller falls back to tone mapping in the materials. */
  readonly supported: boolean;
  /** Full-screen passes drawn in the last frame (for the cost table). */
  passes = 0;
  debugView = false;
  /** 'aces' or 'agx' (LOOK.toneMap); changed at run time only to compare the two. */
  toneMap: 'aces' | 'agx' = LOOK.toneMap;
  private hdr: THREE.WebGLRenderTarget | null = null; private ldr: THREE.WebGLRenderTarget | null = null; private mips: THREE.WebGLRenderTarget[] = [];
  private size = new THREE.Vector2(); private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); private tri: THREE.Mesh; private geo: THREE.BufferGeometry;
  private pre: THREE.ShaderMaterial; private down: THREE.ShaderMaterial; private up: THREE.ShaderMaterial; private out: THREE.ShaderMaterial; private fxaa: THREE.ShaderMaterial;

  constructor(renderer: THREE.WebGLRenderer, private p: LightingPreset) {
    this.supported = renderer.capabilities.isWebGL2 !== false && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); this.geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.tri = new THREE.Mesh(this.geo); this.tri.frustumCulled = false;
    const mat = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string> = {}, vertexShader = VERT) =>
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    const B = LOOK.bloom;
    this.pre = mat(DOWN, { tMap: { value: null }, texel: { value: new THREE.Vector2() }, curve: { value: new THREE.Vector3(B.threshold, B.knee, 0) } }, { PREFILTER: '' });
    this.down = mat(DOWN, { tMap: { value: null }, texel: { value: new THREE.Vector2() }, curve: { value: new THREE.Vector3() } });
    this.up = mat(UP, { tMap: { value: null }, texel: { value: new THREE.Vector2() } }); this.up.blending = THREE.CustomBlending; this.up.blendSrc = THREE.OneFactor; this.up.blendDst = THREE.OneFactor; this.up.transparent = true;
    this.out = mat(OUT, { tHdr: { value: null }, tBloom: { value: null }, look: { value: new THREE.Vector4(B.strength, LOOK.vignette, 0, 0) }, toneMappingExposure: { value: 1 } });
    this.fxaa = mat(FXAAShader.fragmentShader, { tDiffuse: { value: null }, resolution: { value: new THREE.Vector2() } }, {}, FXAAShader.vertexShader);
    this.configure(p);
  }

  /** LOOK changed (debug tuning): bloom curve, vignette and tone map again. */
  applyLook() {
    const B = LOOK.bloom; this.pre.uniforms.curve.value.set(B.threshold, B.knee, 0); this.out.uniforms.look.value.y = LOOK.vignette;
    if (this.toneMap !== LOOK.toneMap) { this.toneMap = LOOK.toneMap; this.configure(this.p); }
  }
  /** A new preset: the targets are rebuilt on the next frame. */
  configure(p: LightingPreset) {
    this.p = p; this.release();
    const d: Record<string, string> = {}; if (p.bloom > 0) d.BLOOM = ''; if (this.toneMap === 'agx') d.AGX = '';
    this.out.defines = d; this.out.needsUpdate = true;
  }

  private target(w: number, h: number, depth: boolean, samples: number, type: THREE.TextureDataType): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type, format: THREE.RGBAFormat, depthBuffer: depth, stencilBuffer: false, samples, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, colorSpace: THREE.NoColorSpace });
    return t;
  }
  private ensure(renderer: THREE.WebGLRenderer) {
    renderer.getDrawingBufferSize(this.size); const w = this.size.x, h = this.size.y;
    if (this.hdr && this.hdr.width === w && this.hdr.height === h) return;
    this.release();
    this.hdr = this.target(w, h, true, this.p.aa === 'msaa' ? this.p.msaa : 0, THREE.HalfFloatType);
    if (this.p.aa === 'fxaa') this.ldr = this.target(w, h, false, 0, THREE.UnsignedByteType);
    let mw = w >> 1, mh = h >> 1;
    for (let i = 0; i < this.p.bloom && mw >= 8 && mh >= 8; i++) { this.mips.push(this.target(mw, mh, false, 0, THREE.HalfFloatType)); mw >>= 1; mh >>= 1; }
  }
  private release() { this.hdr?.dispose(); this.ldr?.dispose(); for (const m of this.mips) m.dispose(); this.hdr = this.ldr = null; this.mips.length = 0; }

  private quad(renderer: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) { renderer.setRenderTarget(to); this.tri.material = m; renderer.render(this.tri, this.cam); this.passes++; }

  /** Compile `root`'s programs for the target the scene is drawn into (its key holds the target's colour space), drawing nothing. */
  warm(renderer: THREE.WebGLRenderer, root: THREE.Object3D, scene: THREE.Scene, camera: THREE.Camera): Promise<unknown> {
    this.ensure(renderer); const was = renderer.getRenderTarget();
    renderer.setRenderTarget(this.hdr); try { return renderer.compileAsync(root, camera, scene); } finally { renderer.setRenderTarget(was); }
  }

  /** Draw the lit frame into the framebuffer bound right now (the screen in the game). `exposure` multiplies the picture before the tone map. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, exposure: number): void {
    this.ensure(renderer); const hdr = this.hdr!; const screen = renderer.getRenderTarget(); const auto = renderer.autoClear; this.passes = 0;
    renderer.toneMappingExposure = exposure;
    renderer.setRenderTarget(hdr); renderer.autoClear = true; renderer.render(scene, camera);
    const n = this.mips.length;
    if (n && !this.debugView) {
      renderer.autoClear = false;   // the passes cover every pixel; `up` adds onto what is there
      for (let i = 0; i < n; i++) {
        const src = i ? this.mips[i - 1] : hdr, m = i ? this.down : this.pre; m.uniforms.tMap.value = src.texture; m.uniforms.texel.value.set(1 / src.width, 1 / src.height);
        this.quad(renderer, m, this.mips[i]);
      }
      for (let i = n - 2; i >= 0; i--) { const src = this.mips[i + 1]; this.up.uniforms.tMap.value = src.texture; this.up.uniforms.texel.value.set(1 / src.width, 1 / src.height); this.quad(renderer, this.up, this.mips[i]); }
    }
    renderer.autoClear = false;
    const o = this.out.uniforms; o.tHdr.value = hdr.texture; o.tBloom.value = n ? this.mips[0].texture : null; o.look.value.z = this.debugView ? 1 : 0;
    o.look.value.x = n ? LOOK.bloom.strength / n : 0; o.toneMappingExposure.value = exposure;
    if (this.ldr && !this.debugView) {
      this.quad(renderer, this.out, this.ldr);
      this.fxaa.uniforms.tDiffuse.value = this.ldr.texture; this.fxaa.uniforms.resolution.value.set(1 / this.ldr.width, 1 / this.ldr.height); this.quad(renderer, this.fxaa, screen);
    } else this.quad(renderer, this.out, screen);
    renderer.setRenderTarget(screen); renderer.autoClear = auto;
  }

  dispose() { this.release(); this.geo.dispose(); this.pre.dispose(); this.down.dispose(); this.up.dispose(); this.out.dispose(); this.fxaa.dispose(); }
}
