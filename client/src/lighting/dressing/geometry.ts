/**
 * The shapes and materials of the dressing. Lamp posts and neon come from the prop kit (client/src/props): one
 * prototype is built, its geometry copied, the prototype disposed at once (the kit's ledger stays at zero). The few
 * shapes the kit has no part for (brackets, canopies, pendants, the stand-in post) are made here from boxes and
 * cylinders, with an RGBA colour attribute like the kit's so ONE lit material draws all the ironwork.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeNeonSign, makeStreetlamp } from '../../props';

const C = new THREE.Color();
/** Give a primitive the kit's attributes: position, normal, colour (RGBA, linear), non-indexed. */
function painted(g: THREE.BufferGeometry, hex: number, x = 0, y = 0, z = 0, rx = 0): THREE.BufferGeometry {
  if (rx) g.rotateX(rx); g.translate(x, y, z);
  const ng = g.index ? g.toNonIndexed() : g; if (ng !== g) g.dispose(); ng.deleteAttribute('uv');
  C.setHex(hex); const n = ng.getAttribute('position').count, col = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { col[i * 4] = C.r; col[i * 4 + 1] = C.g; col[i * 4 + 2] = C.b; col[i * 4 + 3] = 1; }
  ng.setAttribute('color', new THREE.BufferAttribute(col, 4)); return ng;
}
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false); for (const p of parts) p.dispose(); if (!g) throw new Error('dressing: geometry merge failed');
  g.computeBoundingSphere(); return g;
}
/** Kit geometry as a plain, non-indexed copy with position, normal and an RGBA colour (what the shared metal material needs). */
function plain(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone(); for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  const c = g.getAttribute('color'); if (!c || c.itemSize !== 4) { const n = g.getAttribute('position').count, col = new Float32Array(n * 4).fill(1); if (c) for (let i = 0; i < n; i++) { col[i * 4] = c.getX(i); col[i * 4 + 1] = c.getY(i); col[i * 4 + 2] = c.getZ(i); } g.setAttribute('color', new THREE.BufferAttribute(col, 4)); }
  return g;
}

export interface LampShape { metal: THREE.BufferGeometry; simple: THREE.BufferGeometry; head: THREE.Vector3; headSize: THREE.Vector3; reach: number }
/**
 * A lamp of one prop-kit style whose head centre sits `y` m up: the kit's ironwork (detail), a cheap stand-in of the
 * same outline (simple), where the head is relative to the foot of the post (head) and its size.
 */
export function lampShape(style: 'arm' | 'post', y: number): LampShape {
  const build = (h: number) => { const p = makeStreetlamp({ style, height: h, fake: false }); const out: Record<string, THREE.Mesh> = {}; p.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) out[o.name] = o as THREE.Mesh; }); return { p, out }; };
  let h = style === 'arm' ? y - 0.025 : y + 0.42, r = build(h);   // the kit puts an arm's head 2.5 cm over its height, a lantern's 42 cm under it: one build, a second only if that changes
  const box = new THREE.Box3();
  const headBox = () => { const m = r.out['own:head']; if (!m) throw new Error('dressing: the prop kit lamp has no head mesh'); m.geometry.computeBoundingBox(); return box.copy(m.geometry.boundingBox!); };
  let hb = headBox(); const c = hb.getCenter(new THREE.Vector3());
  if (Math.abs(c.y - y) > 0.005) { h += y - c.y; r.p.dispose(); r = build(h); hb = headBox(); hb.getCenter(c); }
  const size = hb.getSize(new THREE.Vector3()); const metal = plain(r.out.metal.geometry); r.p.dispose(); metal.computeBoundingSphere();
  const reach = Math.hypot(c.x, c.z), top = c.y;
  let simple: THREE.BufferGeometry;
  if (style === 'arm') {
    simple = merge([painted(new THREE.CylinderGeometry(0.07, 0.1, top, 5, 1, true), 0x6a7078, 0, top / 2, 0),
      painted(new THREE.BoxGeometry(0.08, 0.08, reach), 0x6a7078, 0, top + 0.12, reach / 2),
      painted(new THREE.BoxGeometry(0.26, 0.09, 0.62), 0x50565e, 0, top + 0.07, reach)]);
  } else {
    simple = merge([painted(new THREE.CylinderGeometry(0.06, 0.12, top - 0.2, 5, 1, true), 0x1c1e22, 0, (top - 0.2) / 2, 0),
      painted(new THREE.ConeGeometry(0.2, 0.2, 6), 0x1c1e22, 0, top + 0.28, 0)]);
  }
  return { metal, simple, head: c, headSize: size, reach };
}

/** A wall bracket for a door lamp, one metre long (scaled along z to the lamp's distance from the wall): wall plate and arm. Origin on the wall at the lamp's height. */
export function bracketArm(): THREE.BufferGeometry {
  return merge([painted(new THREE.BoxGeometry(0.16, 0.3, 0.03), 0x22252a, 0, 0.3, 0.015), painted(new THREE.BoxGeometry(0.04, 0.04, 1), 0x22252a, 0, 0.36, 0.5),
    painted(new THREE.BoxGeometry(0.03, 0.25, 0.03), 0x22252a, 0, 0.24, 1)]);
}
/** The shade a door or shopfront lamp hangs in; the glowing disc (heads) sits in its mouth. Origin = the lamp. */
export function shade(): THREE.BufferGeometry {
  return merge([painted(new THREE.CylinderGeometry(0.05, 0.17, 0.12, 10, 1, true), 0x2b2f35, 0, 0.05, 0), painted(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 10), 0x2b2f35, 0, 0.11, 0)]);
}
/** A canopy over a shopfront: a unit box from the wall (z = 0) out to z = 1, top at y = 0; scaled per segment. Coloured by instance colour. */
export function canopy(): THREE.BufferGeometry {
  return merge([painted(new THREE.BoxGeometry(1, 1, 1), 0xffffff, 0, -0.5, 0.5)]);
}
/** A pendant under a ceiling: cord from 0.4 m above the lamp down to a metal shade. Origin = the lamp. */
export function pendant(): THREE.BufferGeometry {
  return merge([painted(new THREE.BoxGeometry(0.012, 0.36, 0.012), 0x111111, 0, 0.22, 0), painted(new THREE.CylinderGeometry(0.06, 0.26, 0.16, 12, 1, true), 0x3a3d42, 0, 0.05, 0),
    painted(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 12), 0x3a3d42, 0, 0.13, 0)]);
}
/** The glowing part of every lamp: a unit puck (diameter 1, height 1), scaled per instance to the lamp's head. */
export function puck(): THREE.BufferGeometry { const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 10); g.deleteAttribute('uv'); return g; }

/** A neon word from the prop kit: the tubes (glowing) and the plate with its frame (lit), centred on the plate, facing +Z. */
export function neonShape(word: string): { tube: THREE.BufferGeometry; body: THREE.BufferGeometry; width: number; height: number } {
  // the kit's tubes only (plate: false skips its glow-spill grid, which costs tens of milliseconds); the plate is a plain box here
  const size = 0.42, p = makeNeonSign({ text: word, size, flicker: 0, plate: false, detail: 1 }); const tubes: THREE.BufferGeometry[] = [];
  p.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (o.name === 'own:tube' || o.name === 'own:accent' || o.name === 'own:dead')) tubes.push(plain(m.geometry)); });
  const width = p.group.userData.width as number, height = p.group.userData.height as number; p.dispose();
  if (!tubes.length) throw new Error('dressing: the prop kit neon sign has no tubes');
  const W = width, H = height, d = size * 0.06;
  const body = merge([painted(new THREE.BoxGeometry(W, H, d), 0x0e1014, 0, 0, d / 2), painted(new THREE.BoxGeometry(W + 0.02, 0.02, d * 1.5), 0x3a4048, 0, H / 2, d * 0.75), painted(new THREE.BoxGeometry(W + 0.02, 0.02, d * 1.5), 0x3a4048, 0, -H / 2, d * 0.75)]);
  return { tube: merge(tubes), body, width, height };
}

/**
 * Glowing heads keep a minimum size on screen: at a distance a lamp head is a point of light of at least `drPix`
 * radians per axis (a giant looking over the city sees every lamp as a dot, not a flicker of sub-pixel triangles).
 */
export function headMaterial(): THREE.MeshBasicMaterial & { userData: { pix: { value: number } } } {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true }) as THREE.MeshBasicMaterial & { userData: { pix: { value: number } } };
  const pix = { value: 0.003 }; m.userData.pix = pix; m.name = 'dressing-head';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.drPix = pix;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float drPix;').replace('#include <project_vertex>', `
      vec4 drC = vec4( 0.0, 0.0, 0.0, 1.0 ); vec3 drS = vec3( 1.0 );
      #ifdef USE_INSTANCING
        drC = instanceMatrix * drC; drS = vec3( length( instanceMatrix[ 0 ].xyz ), length( instanceMatrix[ 1 ].xyz ), length( instanceMatrix[ 2 ].xyz ) );
      #endif
      drC = modelViewMatrix * drC; float drM = max( -drC.z, 0.0 ) * drPix;
      vec4 mvPosition = vec4( transformed * max( vec3( 1.0 ), drM / max( drS, vec3( 1e-4 ) ) ), 1.0 );
      #ifdef USE_INSTANCING
        mvPosition = instanceMatrix * mvPosition;
      #endif
      mvPosition = modelViewMatrix * mvPosition; gl_Position = projectionMatrix * mvPosition;`);
  };
  m.customProgramCacheKey = () => 'dressing-head';
  return m;
}

/**
 * Lit window glass seen from outside. Drawn additively over CityRenderer's facades, on exactly its window grid
 * (cells 3.1 m along x 3.3 m up, the same glass rectangles): attribute wuv = metres along the outline / metres up,
 * wd = (share of upper windows lit, share of ground-floor glass lit, seed, -). Radiance stays under 1 (bloom
 * convention: a lit window does not bloom). When a window is smaller than a pixel the glass is replaced by its
 * average, so a lit tower still reads from a giant's height. A glow, never a light: it casts nothing.
 */
export function windowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'dressing-windows', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    uniforms: { uGain: { value: 0.7 }, uFog: { value: 0 } },
    vertexShader: /* glsl */`
      attribute vec2 wuv; attribute vec4 wd; varying vec2 vW; varying vec4 vD; varying float vDepth;
      void main() { vW = wuv; vD = wd; vec4 mv = modelViewMatrix * vec4( position, 1.0 ); vDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */`
      uniform float uGain; uniform float uFog; varying vec2 vW; varying vec4 vD; varying float vDepth;
      // integer hash (no float precision games: the seed and the window index are whole numbers)
      float h21( vec2 p, float k ) { uvec2 q = uvec2( ivec2( p ) + 4096 ) * uvec2( 1597334677u, 3812015801u ); uint n = ( q.x ^ q.y ^ ( uint( k ) * 2654435769u ) ) * 1597334677u; n ^= n >> 16; n *= 2246822519u; n ^= n >> 13; return float( n & 0xffffffu ) / 16777216.0; }
      void main() {
        vec2 g = vW / vec2( 3.1, 3.3 ); vec2 id = floor( g ); vec2 f = fract( g ); float sd = floor( vD.z + 0.5 );
        float ground = step( id.y, 0.5 );
        float wx = mix( 0.2, 0.08, ground ), wy0 = mix( 0.3, 0.12, ground ), wy1 = mix( 0.82, 0.78, ground );
        float win = step( wx, f.x ) * step( f.x, 1.0 - wx ) * step( wy0, f.y ) * step( f.y, wy1 );
        float share = mix( vD.x, vD.y, ground );
        float lit = step( h21( id, sd ), share - 0.0001 );
        float r = h21( id, sd + 1000.0 ), k = mix( 0.22, 0.55, h21( id, sd + 2000.0 ) ) * mix( 1.0, 0.42, ground );   // a shopfront is glass onto a room, not a light box: dimmer than a small upper window
        vec3 tint = r < 0.72 ? vec3( 1.0, 0.66, 0.36 ) : r < 0.93 ? vec3( 1.0, 0.8, 0.56 ) : vec3( 0.66, 0.8, 1.0 );   // mostly warm lamps, some paler, a few cold screens
        tint = mix( tint, vec3( 1.0, 0.72, 0.44 ), ground * 0.7 );
        float room = 0.6 + 0.4 * smoothstep( wy0, wy1, f.y );
        // what is behind the glass, so a near window is not a flat panel: open, blinds, or curtains drawn to the sides; a dark band of furniture at the sill
        float kind = h21( id, sd + 3000.0 ), wy = ( f.y - wy0 ) / ( wy1 - wy0 ), wxn = ( f.x - wx ) / ( 1.0 - 2.0 * wx );
        if ( kind > 0.45 && kind < 0.75 ) room *= 0.55 + 0.45 * step( 0.5, fract( wy * 14.0 ) );
        else if ( kind >= 0.75 ) room *= mix( 0.35, 1.0, smoothstep( 0.0, 0.22, min( wxn, 1.0 - wxn ) ) );
        room *= mix( 0.45, 1.0, smoothstep( 0.08, 0.22, wy ) * ( 1.0 - ground * 0.6 ) + ground * 0.6 );
        room *= 1.0 - ground * 0.85 * ( step( abs( f.x - 0.5 ), 0.012 ) + step( abs( f.y - 0.62 ), 0.008 ) );
        room *= 1.0 - ground * 0.7 * ( 1.0 - smoothstep( 0.1, 0.45, wy ) );   // shelves and counters fill the lower part of a shop window: the room shows above them   // a shopfront's mullion and transom bar   // a room is lit from its ceiling: the top of the glass is brighter
        float fw = max( fwidth( g.x ), fwidth( g.y ) ), far = smoothstep( 0.25, 0.7, fw );
        float cover = mix( 0.6 * 0.52, 0.84 * 0.66, ground );
        vec3 near = tint * ( win * lit * k * room );
        vec3 avg = vec3( 1.0, 0.7, 0.42 ) * ( share * cover * 0.42 );
        vec3 c = mix( near, avg, far ) * uGain;
        if ( max( c.r, max( c.g, c.b ) ) < 0.002 ) discard;
        float fd = uFog * vDepth; c *= exp( - fd * fd );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
