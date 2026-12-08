/**
 * The night sky, made in a shader: a gradient from the fog colour at the horizon (so the far city fades INTO the sky,
 * not into a flat backdrop) to a near-black zenith, a low warm glow where the city is, a moon disc with a soft halo
 * where the moon light comes from, and stars from a hash of the view direction. No texture, no file.
 *
 * The same shader, without stars and with the moon dimmed, is rendered once into a prefiltered environment map
 * (three's PMREMGenerator) for reflections on glossy surfaces. It adds no diffuse light: shader.ts removes the
 * environment's diffuse term, the model's ambient is all the ambient there is.
 */
import * as THREE from 'three';
import { LOOK } from '../config/lighting';

const VERT = /* glsl */`varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;
const FRAG = /* glsl */`
varying vec3 vDir; uniform vec3 moon; uniform vec3 zenith; uniform vec3 horizon; uniform vec3 glow; uniform float stars; uniform float moonGain; uniform float gain;
float h31( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.yzx + 33.33 ); return fract( ( p.x + p.y ) * p.z ); }
void main() {
  vec3 d = normalize( vDir ); float h = d.y;
  vec3 c = mix( horizon, zenith, pow( smoothstep( -0.02, 0.62, h ), 0.5 ) );
  c += glow * exp( - max( h, 0.0 ) * 10.0 );
  c = mix( c, horizon * 0.55, smoothstep( 0.0, -0.3, h ) );
  float ang = acos( clamp( dot( d, moon ), -1.0, 1.0 ) ); float R = 0.024;
  float disc = 1.0 - smoothstep( R * 0.9, R, ang );
  vec3 q = d * 60.0; float mare = 0.82 + 0.18 * h31( floor( q * 1.7 ) ) * step( 0.5, h31( floor( q * 0.9 ) + 7.0 ) );
  c += vec3( 0.9, 0.95, 1.1 ) * disc * mare * moonGain;
  c += vec3( 0.55, 0.65, 0.9 ) * ( 0.05 * exp( - ang * 16.0 ) + 0.012 * exp( - ang * 3.5 ) ) * min( moonGain, 1.0 );
  vec3 g = d * 150.0; vec3 id = floor( g ); float r = h31( id );
  float s = step( 0.988, r ) * smoothstep( 0.32, 0.0, length( fract( g ) - 0.5 ) ) * ( 0.25 + 0.75 * fract( r * 91.7 ) );
  c += vec3( 0.9, 0.95, 1.05 ) * s * stars * smoothstep( 0.03, 0.3, h ) * ( 1.0 - disc );
  gl_FragColor = vec4( c * gain, 1.0 );   // gain: exposure compensation (system.ts), 1 in the environment map
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class NightSky {
  readonly mesh: THREE.Mesh; readonly material: THREE.ShaderMaterial;
  env: THREE.Texture | null = null;
  private geo = new THREE.SphereGeometry(1, 32, 16); private envTarget: THREE.WebGLRenderTarget | null = null;

  constructor(private scene: THREE.Scene, moon: THREE.Vector3) {
    this.material = this.make(moon, LOOK.sky.stars, 3.2);
    this.mesh = new THREE.Mesh(this.geo, this.material); this.mesh.name = 'dr-sky'; this.mesh.renderOrder = -10; this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  private make(moon: THREE.Vector3, stars: number, moonGain: number): THREE.ShaderMaterial {
    const S = LOOK.sky, F = LOOK.fog.color;
    return new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { moon: { value: moon.clone() }, zenith: { value: new THREE.Vector3(...S.zenith) }, horizon: { value: new THREE.Vector3(...F) }, glow: { value: new THREE.Vector3(...S.glow) }, stars: { value: stars }, moonGain: { value: moonGain }, gain: { value: 1 } },
    });
  }
  /** LOOK changed (debug tuning): the sky's colours again. */
  applyLook() { const u = this.material.uniforms, S = LOOK.sky; u.zenith.value.set(...S.zenith); u.horizon.value.set(...LOOK.fog.color); u.glow.value.set(...S.glow); u.stars.value = S.stars; }
  /** Scale the whole dome (the system divides it by part of the exposure, see LOOK.exposure.sky). */
  setGain(k: number) { this.material.uniforms.gain.value = k; }
  /** Render the environment map (once per match, a few milliseconds). */
  bakeEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
    this.disposeEnv();
    const pm = new THREE.PMREMGenerator(renderer); const s = new THREE.Scene(); const m = this.make(this.material.uniforms.moon.value, 0, 0.6);
    const dome = new THREE.Mesh(this.geo, m); dome.scale.setScalar(50); s.add(dome);
    this.envTarget = pm.fromScene(s, 0.02, 0.1, 200); pm.dispose(); m.dispose();
    return (this.env = this.envTarget.texture);
  }
  disposeEnv() { this.envTarget?.dispose(); this.envTarget = null; this.env = null; }
  /** After a lost WebGL context: the old target's GL objects died with the context (deleting them again only warns). Drop it without a dispose. */
  forgetEnv() { this.envTarget = null; this.env = null; }
  /** The dome follows the camera and sits just inside the far plane. */
  update(camera: THREE.PerspectiveCamera) { this.mesh.position.copy(camera.position); this.mesh.scale.setScalar(camera.far * 0.9); this.mesh.updateMatrixWorld(); }
  dispose() { this.scene.remove(this.mesh); this.disposeEnv(); this.geo.dispose(); this.material.dispose(); }
}
