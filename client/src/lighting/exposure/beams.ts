/**
 * What makes the model's dynamic lights READABLE. The light they throw on the world is the lighting system's
 * (shader.ts, dynamic.ts); this file draws only where the model has a light this frame (LightingApi.dynamicLights):
 *   flash    a visible shaft along each tactical flashlight cone: additive, brightest near the lamp and gone at the
 *            end of the range, soft at its silhouette, depth-tested, and cut short where the model's own ray along
 *            the beam hits the city (World.raycast from the light), so it never runs on through a wall
 *   bulb     a small glow at the under-barrel bulb of every firearm in hand
 *   muzzle   a star-shaped flash at the muzzle while the model's muzzle light lives (light.muzzle.ticks); the light on
 *            the shooter's body is the model's muzzle light in the shader
 * One draw call per lit thing, no shadow map, no texture beyond two 64 x 64 sprites made in code. Pools grow to the
 * largest count seen and are kept until dispose; nothing is allocated per frame.
 */
import * as THREE from 'three';
import { CONFIG, type DynLight } from '@dr/shared';
import { LOOK } from '../../config/lighting';
import type { LightingApi } from '../api';

/** Client-only look of the readable lights (scene-linear radiance, 1 = paper white under a street lamp). */
export const VIS = {
  /** Visible shaft of a flashlight: share of the model cone's half angle it fills, peak radiance, falloff exponent along its length, and the
   *  share of its length over which it fades out toward a camera close to it (a shaft passing the lens must not fog the screen). */
  beam: { angle: 0.6, peak: 0.5, falloff: 2.2, segments: 48, near: 0.2 },
  /** Glow at the bulb: radiance, world size in body heights, smallest share of the view it keeps (a pinprick from far away). */
  bulb: { radiance: 1.6, size: 0.07, minA: 0.005 },
  /** Muzzle flash: radiance (blooms), world size in body heights, smallest share of the view. */
  muzzle: { radiance: 6, size: 0.42, minA: 0.012 },
  /** Ray along a beam is cast again every this many frames (the shaft eases to the new length in between). */
  rayEvery: 3,
};

const VERT = /* glsl */`
varying float vT; varying vec3 vN; varying vec3 vV;
void main() {
  vT = position.z;
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  vN = normalize( normalMatrix * normal ); vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
uniform vec3 uColor; uniform float uPeak; uniform float uFall; uniform float uNear; uniform float uHide;
varying float vT; varying vec3 vN; varying vec3 vV;
void main() {
  float along = pow( clamp( 1.0 - vT, 0.0, 1.0 ), uFall ) * smoothstep( 0.0, 0.06, vT );
  float facing = abs( dot( normalize( vN ), normalize( vV ) ) );
  float near = smoothstep( 0.0, uNear, length( vV ) );
  gl_FragColor = vec4( uColor * ( uPeak * uHide * along * facing * facing * near ), 1.0 );
}`;

interface Shaft { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; len: number; owner: number; frame: number }
interface Glow { sprite: THREE.Sprite; owner: number }

const Z = new THREE.Vector3(0, 0, 1);
const _d = new THREE.Vector3(), _o = new THREE.Vector3(), _c = new THREE.Vector3();

export class ReadableLights {
  private geo: THREE.BufferGeometry;
  private glowTex: THREE.DataTexture; private starTex: THREE.DataTexture;
  private shafts: Shaft[] = []; private bulbs: Glow[] = []; private flashes: Glow[] = [];
  private frame = 0;
  /** This frame's counts (tests, debug). */
  beams = 0; bulbsShown = 0; muzzles = 0;

  constructor(private api: LightingApi) {
    // open cone, apex at the origin, base (radius 1) at z = 1
    this.geo = new THREE.ConeGeometry(1, 1, VIS.beam.segments, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2);
    this.glowTex = spriteTexture((r) => Math.pow(Math.max(0, 1 - r), 2.2));
    this.starTex = spriteTexture((r, a) => { const spikes = Math.pow(Math.abs(Math.cos(a * 3)), 14) * Math.max(0, 1 - r) * 0.9; return Math.min(1, Math.pow(Math.max(0, 1 - r * 1.6), 2) + spikes); });
  }

  update(): void {
    const api = this.api, g = api.g, list = api.dynamicLights(), n = api.dynamicCount(), cam = g.camera.position; this.frame++;
    let nb = 0, ng = 0, nm = 0;
    for (let i = 0; i < n; i++) {
      const l = list[i];
      if (l.kind === 'flash') this.shaft(nb++, l);
      else if (l.kind === 'bulb') this.glow(this.bulbs, ng++, l, VIS.bulb, 'light', LOOK.tint.bulb, cam);
      else if (l.kind === 'muzzle') this.glow(this.flashes, nm++, l, VIS.muzzle, 'muzzle', LOOK.tint.muzzle, cam);
    }
    for (let i = nb; i < this.shafts.length; i++) { this.shafts[i].mesh.visible = false; this.shafts[i].owner = -1; }
    for (let i = ng; i < this.bulbs.length; i++) { this.bulbs[i].sprite.visible = false; this.bulbs[i].owner = -1; }
    for (let i = nm; i < this.flashes.length; i++) { this.flashes[i].sprite.visible = false; this.flashes[i].owner = -1; }
    this.beams = nb; this.bulbsShown = ng; this.muzzles = nm;
  }

  private shaft(i: number, l: DynLight): void {
    let s = this.shafts[i];
    if (!s) {
      const t = LOOK.tint.flash;
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uColor: { value: new THREE.Color(t[0], t[1], t[2]) }, uPeak: { value: VIS.beam.peak }, uFall: { value: VIS.beam.falloff }, uNear: { value: 1 }, uHide: { value: 1 } },
        transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, toneMapped: false });
      const mesh = new THREE.Mesh(this.geo, mat); mesh.name = 'exposure-beam'; mesh.frustumCulled = false; mesh.renderOrder = 10;
      this.api.scene.add(mesh); s = this.shafts[i] = { mesh, mat, len: 0, owner: -1, frame: 0 };
    }
    const g = this.api.g, world = g.world;
    // where the city stops the beam: the model's own test (a ray from the light along its axis), cast every few frames
    let hit = l.range;
    if (s.owner !== l.owner || (this.frame + i) % VIS.rayEvery === 0 || s.len <= 0) {
      if (world) hit = Math.min(l.range, world.raycast(l.x, l.y, l.z, l.dx, l.dy, l.dz, l.range, g.destroyed).t);
      s.len = s.owner !== l.owner || s.len <= 0 ? hit : s.len + (hit - s.len) * 0.6;
    }
    s.owner = l.owner;
    // the shaft starts at the drawn lamp on the gun when there is one, on the model's axis otherwise
    const c = g.character(l.owner); if (c) c.weaponPoint('light', _o); else _o.set(l.x, l.y, l.z);
    _d.set(l.dx, l.dy, l.dz);
    const fromAxis = _c.set(_o.x - l.x, _o.y - l.y, _o.z - l.z).dot(_d);   // the lamp sits a little ahead of the axis: shorten by that much
    const len = Math.max(0.02, s.len - Math.max(0, fromAxis));
    const r = len * Math.tan(Math.acos(Math.max(-1, Math.min(1, l.cos))) * VIS.beam.angle);
    s.mat.uniforms.uNear.value = Math.max(0.05, len * VIS.beam.near); s.mat.uniforms.uHide.value = shown(this.api.concealOf(l.owner));
    s.mesh.position.copy(_o); s.mesh.quaternion.setFromUnitVectors(Z, _d); s.mesh.scale.set(r, r, len); s.mesh.visible = true;
    s.mesh.userData.owner = l.owner; s.mesh.userData.len = len;
  }

  private glow(pool: Glow[], i: number, l: DynLight, v: { radiance: number; size: number; minA: number }, at: 'light' | 'muzzle', tint: readonly number[], cam: THREE.Vector3): void {
    let gl = pool[i];
    if (!gl) {
      const muzzle = at === 'muzzle';
      const mat = new THREE.SpriteMaterial({ map: muzzle ? this.starTex : this.glowTex, color: new THREE.Color(tint[0] * v.radiance, tint[1] * v.radiance, tint[2] * v.radiance), transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
      const sprite = new THREE.Sprite(mat); sprite.name = muzzle ? 'exposure-muzzle' : 'exposure-bulb'; sprite.renderOrder = 11; sprite.frustumCulled = false;
      this.api.scene.add(sprite); gl = pool[i] = { sprite, owner: -1 };
    }
    const g = this.api.g, c = g.character(l.owner);
    if (c) c.weaponPoint(at, _o); else _o.set(l.x, l.y, l.z);
    const h = ownerHeight(g, l.owner), dist = _o.distanceTo(cam);
    const size = Math.max(h * v.size, dist * v.minA);
    if (at === 'muzzle' && gl.owner !== l.owner) (gl.sprite.material as THREE.SpriteMaterial).rotation = (l.owner * 2.399 + this.frame * 0.7) % 6.283;   // a new flash: a new angle
    // A bulb's glow would give away a holder the model says I cannot make out (it keeps its size on screen at any range): it shows as much as the holder does. A muzzle flash is the shot's exposure and always shows.
    const k = at === 'muzzle' ? 1 : shown(this.api.concealOf(l.owner)); (gl.sprite.material as THREE.SpriteMaterial).opacity = k;
    gl.owner = l.owner; gl.sprite.position.copy(_o); gl.sprite.scale.set(size, size, 1); gl.sprite.visible = k > 0.01; gl.sprite.userData.owner = l.owner;
  }

  dispose(): void {
    for (const s of this.shafts) { this.api.scene.remove(s.mesh); s.mat.dispose(); }
    for (const p of [this.bulbs, this.flashes]) for (const gl of p) { this.api.scene.remove(gl.sprite); gl.sprite.material.dispose(); }
    this.shafts.length = 0; this.bulbs.length = 0; this.flashes.length = 0;
    this.geo.dispose(); this.glowTex.dispose(); this.starTex.dispose();
  }
}

/** Share of a glow drawn for a holder shown at `k` (LightingApi.concealOf): none while the holder is a dim shape, all once it is made out. */
export const shown = (k: number): number => { const t = Math.min(1, Math.max(0, (k - 0.35) / 0.55)); return t * t * (3 - 2 * t); };

function ownerHeight(g: LightingApi['g'], id: number): number {
  const s = g.latest(); if (!s) return CONFIG.player.refHeight;
  for (let i = 0; i < s.p.length; i++) if (s.p[i].i === id) return Math.max(0.05, s.p[i].h);
  return CONFIG.player.refHeight;
}

/** A 64 x 64 white sprite whose alpha is f(r, angle), r = 0 at the centre and 1 at the edge. Made in code: no canvas, no file. */
function spriteTexture(f: (r: number, a: number) => number): THREE.DataTexture {
  const N = 64, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N * 2 - 1, r = Math.min(1, Math.hypot(u, v)), a = Math.atan2(v, u), o = (y * N + x) * 4;
    const k = r >= 1 ? 0 : Math.max(0, Math.min(1, f(r, a)));
    d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = Math.round(k * 255);
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
