/**
 * The model's light in every lit material: one patch (onBeforeCompile) applied to the Lambert and Standard materials
 * the game reports through GameCtx.onMaterial. three's own light loop stays for the lights that own a shadow map
 * (the pooled cones); everything else the model knows is evaluated here from shared uniforms:
 *
 *   irradiance  = the model's ambient (sky from above + moon with a direction and a shadow; never more than
 *                 CONFIG.light.ambient on any surface)
 *               + the baked LightField at the fragment's (x, z) x heightFade(y)       (fieldtex.ts; same bytes as the server)
 *               + the scattered part of every dynamic light
 *   direct      = the moon, the pooled cones (three's spot lights, shadow mapped, falloff patched to the model's
 *                 (1 - d2 / r2)^2), and the dynamic lights without a shadow map (bulbs, muzzle flashes, embers,
 *                 cones beyond the pool), each power x lightFalloff x cone exactly as shared/src/lighting/illum.ts.
 * Units: a light of model power P adds radiance  albedo x P x LOOK.scale  to a surface facing it (three's Lambert
 * divides by pi, so the uniforms carry pi x scale).
 *
 * What this adds that the model does not know, and why it is not a new light: (a) the baked light is given a
 * direction near the player (the nearest static lamps) so that walls and bodies have a lit and an unlit side and
 * glossy surfaces a highlight; the amount stays the field's. (b) characters and vehicles throw soft shadows from
 * those lamps (the model lets nobody block light, so a picture may be darker than the model under a body, never
 * brighter). (c) emissive surfaces glow and bloom; they cast nothing.
 *
 * SAMPLER BUDGET (16 per shader): 2 here (drNear, drFar) + three's own: up to 3 moon cascades, up to 4 cone shadow
 * maps, the environment map, and the material's maps (a character: bone texture, normal, roughness). countSamplers()
 * reads the real number from the compiled programs for the debug row and the tests.
 */
import * as THREE from 'three';
import { CONFIG } from '@dr/shared';
import { LOOK } from '../config/lighting';
import { NEAR } from './fieldtex';

export interface LitOptions { dyn: number; lamps: number; occ: number }
/** What kind of surface, for the variants of the patch. */
export type Surface = 'city' | 'building' | 'interior' | 'road' | 'water' | 'character' | 'vehicle' | 'prop';

/** Uniform objects shared by every patched material: set once per frame, read by all. */
export function makeUniforms(maxDyn: number, maxLamps: number, maxOcc: number) {
  const v4 = (n: number) => new Float32Array(Math.max(1, n) * 4);
  return {
    drSky: { value: new THREE.Vector3() },        // sky part of the ambient, x pi x scale, from above
    drAmbIn: { value: new THREE.Vector3() },      // ambient indoors (flat)
    drMoonCol: { value: new THREE.Vector3() },    // moon, x pi x scale
    drMoonDir: { value: new THREE.Vector3(0, 1, 0) },   // towards the moon, world space
    drParams: { value: new THREE.Vector4() },     // field scale (maxLum x pi x scale), heightFade reference, shaping, scatter
    drDynPos: { value: v4(maxDyn) }, drDynCol: { value: v4(maxDyn) }, drDynDir: { value: v4(maxDyn) }, drDynCount: { value: 0 },
    drDynMask: { value: v4(maxDyn * 4) },        // per light: 12 wall distances (dynamic.ts wallMask), then (centre azimuth, samples per radian, 1 = all round, ceiling height or -1 outdoors)
    drLampPos: { value: v4(maxLamps) }, drLampCol: { value: v4(maxLamps) }, drLampCount: { value: 0 },
    drOccA: { value: v4(maxOcc) }, drOccB: { value: v4(maxOcc) }, drOccCount: { value: 0 },
    drFog: { value: new THREE.Vector4(LOOK.fog.thin, 1, 0, 0) },   // how much the fog thins above the camera, 1 / height scale (m)
    drView: { value: 0 },                         // 1 = false-colour view of the model's illumination
    drModel: { value: new THREE.Vector4(CONFIG.light.ambient, 1, 0, 0) },   // model ambient, 1 / (pi x scale)
    drLook: { value: new THREE.Vector4(LOOK.wall.from, 1 / LOOK.wall.len, LOOK.cityLift, LOOK.glass) },   // walls: height the lamp light is full to, 1 / fade length; albedo exponent of city surfaces; glass albedo
    drLook2: { value: new THREE.Vector4(LOOK.windowGlow, LOOK.wall.albedo, LOOK.ceiling, 0) },             // lit-window glow; albedo of facades; share of the room's light a ceiling gets
    drRoof: { value: new THREE.Vector3(...LOOK.roof) },                                                    // least albedo of a roof
    drRoad: { value: new THREE.Vector4(LOOK.road.damp, LOOK.road.wet, LOOK.road.grain, 0) },               // roughness of the worn patches, how far a patch goes towards it, strength of the asphalt grain
  };
}
export type LitUniforms = ReturnType<typeof makeUniforms>;

const VERT_PARS = /* glsl */`
varying vec3 vDrWorld;`;
const VERT_MAIN = /* glsl */`
{ vec4 drW = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  drW = batchingMatrix * drW;
#endif
#ifdef USE_INSTANCING
  drW = instanceMatrix * drW;
#endif
  vDrWorld = ( modelMatrix * drW ).xyz; }`;

const FRAG_PARS = /* glsl */`
varying vec3 vDrWorld;
uniform highp sampler2DArray drNear; uniform sampler2D drFar;
uniform vec4 drWin0; uniform vec4 drWin1; uniform vec4 drFarMap;
uniform vec3 drSky; uniform vec3 drAmbIn; uniform vec3 drMoonCol; uniform vec3 drMoonDir;
uniform vec4 drParams; uniform vec4 drFog; uniform vec4 drModel; uniform vec4 drLook; uniform vec4 drLook2; uniform vec4 drRoad; uniform vec3 drRoof; uniform float drView;
uniform float drInside; uniform vec3 drOwn; uniform vec4 drOwnAt; uniform vec3 drTall; uniform float drHide;
#if DR_DYN > 0
uniform vec4 drDynPos[ DR_DYN ]; uniform vec4 drDynCol[ DR_DYN ]; uniform vec4 drDynDir[ DR_DYN ]; uniform int drDynCount;
uniform vec4 drDynMask[ DR_DYN * 4 ];
// Share 0..1 of listed light i that is not behind a wall at p (dynamic.ts wallMask). 'inside': the fragment is indoors.
float drWall( int i, vec3 lp, vec3 p, float inside ) {
  vec4 mk = drDynMask[ i * 4 + 3 ];
  float lin = mk.w > 0.0 ? 1.0 : 0.0; if ( abs( lin - inside ) > 0.5 || ( mk.w > 0.0 && p.y > mk.w ) || mk.w == 0.0 ) return 0.0;   // other side of the shell, above the ceiling, or a light inside a solid building
  vec2 hz = p.xz - lp.xz; float hd = length( hz ); if ( hd < 0.05 ) return 1.0;
  float a = atan( hz.y, hz.x ) - mk.x; a -= 6.2831853 * floor( ( a + 3.14159265 ) / 6.2831853 );   // -pi .. pi around the centre
  float u = ( a + 6.0 / mk.y ) * mk.y - 0.5, i0, i1;
  if ( mk.z > 0.5 ) { u = mod( u, 12.0 ); i0 = floor( u ); i1 = mod( i0 + 1.0, 12.0 ); } else { u = clamp( u, 0.0, 11.0 ); i0 = floor( u ); i1 = min( i0 + 1.0, 11.0 ); }
  int k0 = int( i0 ), k1 = int( i1 );
  float lim = mix( drDynMask[ i * 4 + k0 / 4 ][ k0 - ( k0 / 4 ) * 4 ], drDynMask[ i * 4 + k1 / 4 ][ k1 - ( k1 / 4 ) * 4 ], u - i0 );
  return 1.0 - smoothstep( lim + 0.08, lim + 0.45, hd );
}
#endif
#if DR_LAMPS > 0
uniform vec4 drLampPos[ DR_LAMPS ]; uniform vec4 drLampCol[ DR_LAMPS ]; uniform int drLampCount;
#endif
#if DR_OCC > 0
uniform vec4 drOccA[ DR_OCC ]; uniform vec4 drOccB[ DR_OCC ]; uniform int drOccCount;
#endif
vec3 drScatter = vec3( 0.0 ); float drDynLum = 0.0; float drIllum = 0.0;
const vec3 DR_LUM = vec3( 0.2126, 0.7152, 0.0722 );

// The LightField at a ground point: finest level that is baked, falling back level by level (fieldtex.ts).
vec3 drField( vec2 p, float inside ) {
  vec3 c = textureLod( drFar, ( p - drFarMap.xy ) * drFarMap.z + drFarMap.w, 0.0 ).rgb;
  vec2 d = abs( p - drWin1.xy ); float w = clamp( ( drWin1.z - max( d.x, d.y ) ) * drWin1.w, 0.0, 1.0 );
  if ( w > 0.0 ) { vec4 t = textureLod( drNear, vec3( ( p * 0.5 + 0.5 ) / ${NEAR}.0, 2.0 ), 0.0 ); c = mix( c, t.rgb + ( 1.0 - t.a ) * c, w ); }
  d = abs( p - drWin0.xy ); w = clamp( ( drWin0.z - max( d.x, d.y ) ) * drWin0.w, 0.0, 1.0 );
  if ( w > 0.0 ) {
    vec3 uv = vec3( ( p + 0.5 ) / ${NEAR}.0, 0.0 ); vec4 t = textureLod( drNear, uv, 0.0 ); c = mix( c, t.rgb + ( 1.0 - t.a ) * c, w );
    if ( inside > 0.5 ) { uv.z = 1.0; t = textureLod( drNear, uv, 0.0 ); c = mix( c, t.rgb + ( 1.0 - t.a ) * c, w ); }
  }
  return c;
}
#if DR_OCC > 0
// How much of the ray p + L t, t in 0 .. tmax, a body (capsule a-b, radius r) blocks: soft, wider with distance.
float drCapsule( vec3 p, vec3 L, float tmax, vec3 a, vec3 b, float r ) {
  vec3 ba = b - a, pa = p - a; float baba = dot( ba, ba ), bard = dot( ba, L ), baoa = dot( ba, pa ), rdoa = dot( L, pa );
  if ( length( pa - ba * clamp( baoa / max( baba, 1e-6 ), 0.0, 1.0 ) ) < r * 1.25 ) return 0.0;   // a point of this body itself: the model lights a body whichever way it faces, so it never shadows itself
  float s = clamp( ( baoa - bard * rdoa ) / max( baba - bard * bard, 1e-5 ), 0.0, 1.0 );
  float t = clamp( bard * s - rdoa, 0.0, tmax ); s = clamp( ( baoa + bard * t ) / max( baba, 1e-6 ), 0.0, 1.0 );
  float dist = length( pa + L * t - ba * s ); float pen = r * 0.15 + 0.18 * t / max( tmax - t, 0.05 );   // a lamp about 0.35 m across: the further behind the body, the wider and the weaker
  return ( 1.0 - smoothstep( r - pen, r + pen, dist ) ) * min( 1.0, 2.0 * r / ( r + pen ) ) * smoothstep( 0.0, r * 0.6, t );
}
#endif
#ifdef DR_ROAD
float drHash( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x ); }
float drNoise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( drHash( i ), drHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( drHash( i + vec2( 0.0, 1.0 ) ), drHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y ); }
#endif
vec3 drHeat( float v ) { return v < 0.05 ? vec3( 0.0 ) : v < 0.12 ? vec3( 0.05, 0.1, 0.55 ) : v < 0.3 ? vec3( 0.45, 0.15, 0.6 ) : v < 0.45 ? vec3( 0.95, 0.6, 0.1 ) : vec3( 1.0 ); }`;

/** Before any light: the v1 palette paints roofs almost black (it had no light to answer to). A roof is gravel or membrane: its albedo is at least drRoof. A material's colour, not a light. */
const ROOF = /* glsl */`
#ifdef DR_BUILDING
if ( gl_FrontFacing ) material.diffuseColor = mix( material.diffuseColor, max( material.diffuseColor, drRoof ), smoothstep( 0.5, 0.9, inverseTransformDirection( geometryNormal, viewMatrix ).y ) );
#endif
`;

/** Replaces three's directional loop: the moon from uniforms, one cascade chosen per fragment. */
const MOON = /* glsl */`
{
  #ifdef DR_BUILDING
    float drIn0 = gl_FrontFacing ? 0.0 : 1.0;
  #else
    float drIn0 = drInside;
  #endif
  float drSh = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  if ( receiveShadow && drIn0 < 0.5 ) {
    vec3 drQ; float drE = 0.0; int drC = -1;
    #define DR_CASCADE( i ) if ( drC < 0 ) { drQ = vDirectionalShadowCoord[ i ].xyz / vDirectionalShadowCoord[ i ].w; drE = max( abs( drQ.x - 0.5 ), abs( drQ.y - 0.5 ) ); if ( drE < 0.485 && drQ.z < 1.0 ) { drC = i; drSh = getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, directionalLightShadows[ i ].shadowIntensity, directionalLightShadows[ i ].shadowBias, directionalLightShadows[ i ].shadowRadius, vDirectionalShadowCoord[ i ] ); } }
    DR_CASCADE( 0 )
    #if NUM_DIR_LIGHT_SHADOWS > 1
    DR_CASCADE( 1 )
    #endif
    #if NUM_DIR_LIGHT_SHADOWS > 2
    DR_CASCADE( 2 )
    #endif
    if ( drC == NUM_DIR_LIGHT_SHADOWS - 1 ) drSh = mix( drSh, 1.0, smoothstep( 0.4, 0.485, drE ) );   // the last cascade lets go softly
  }
  #endif
  directLight.color = drMoonCol * drSh * ( 1.0 - drIn0 );
  directLight.direction = normalize( ( viewMatrix * vec4( drMoonDir, 0.0 ) ).xyz ); directLight.visible = true;
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
}
`;

/** After three's own lights: the field, its direction and body shadows near the player, and the dynamic lights without a shadow map. */
const FIELD = /* glsl */`
{
  vec3 drN = inverseTransformDirection( geometryNormal, viewMatrix ); vec3 drP = vDrWorld;
  #ifdef DR_BUILDING
    float drIn = gl_FrontFacing ? 0.0 : 1.0;
  #else
    float drIn = drInside;
  #endif
  vec3 drE;
  if ( drIn > 0.5 && drN.y < -0.5 ) {   // a ceiling: the field holds the light at the floor, with the shadow under every table. Four taps 1.3 m out show the room's light without them.
    drE = 0.25 * ( drField( drP.xz + vec2( 1.2, 0.5 ), drIn ) + drField( drP.xz + vec2( -0.5, 1.2 ), drIn ) + drField( drP.xz + vec2( -1.2, -0.5 ), drIn ) + drField( drP.xz + vec2( 0.5, -1.2 ), drIn ) );
    drE *= drLook2.z;                   // the lamps hang under it and shine down: a ceiling has only what the room throws back (picture only, never more than the model)
  } else drE = drField( drP.xz, drIn );
  drE *= drParams.x;
  drE *= min( 1.0, 1.0 / max( dot( drE, DR_LUM ) * drModel.y, 1e-4 ) );   // the model's illumination stops at 1 (fully lit): so does the picture, or overlapping shop lights would burn out
  float drHf = min( 1.0, drParams.y / max( drP.y, 0.001 ) );
  #ifdef DR_BUILDING
    drHf *= 1.0 - smoothstep( 0.5, 0.9, drN.y ) * ( 1.0 - drIn );   // a roof takes no light from the street at its foot (nor from the room below it)
    drHf *= mix( exp( - max( drP.y - drLook.x, 0.0 ) * drLook.y ), 1.0, drIn );   // picture only: lamps hang low, so a facade is lit at street level and fades upwards (never brighter than the model's heightFade)
  #endif
  float drFieldLum = dot( drE, DR_LUM ) * drModel.y;                 // in model units, for the debug view and the shares below
  vec3 drD = vec3( 0.0, 0.3, 0.0 ); float drOcc = 0.0; float drSum = 0.0;
  #if DR_LAMPS > 0
  for ( int i = 0; i < DR_LAMPS; i ++ ) {
    if ( i >= drLampCount ) break;
    vec4 lp = drLampPos[ i ]; vec4 lc = drLampCol[ i ];
    if ( abs( lc.w - drIn ) > 0.5 ) continue;                       // an indoor lamp shapes indoor surfaces only
    vec3 dl = lp.xyz - drP; float d2 = dot( dl, dl ); float r2 = lp.w * lp.w; if ( d2 >= r2 ) continue;
    float f = 1.0 - d2 / r2; f *= f; float a = f * dot( lc.rgb, DR_LUM ) * drModel.y; float dist = sqrt( max( d2, 1e-6 ) ); vec3 Ld = dl / dist;
    drD += Ld * a; drSum += a; float sh = 0.0;
    #if DR_OCC > 0
    for ( int j = 0; j < DR_OCC; j ++ ) { if ( j >= drOccCount ) break; sh = max( sh, drCapsule( drP, Ld, dist, drOccA[ j ].xyz, drOccB[ j ].xyz, drOccA[ j ].w ) ); }
    drOcc += a * sh;
    #endif
    #ifdef STANDARD
    {   // the lamp's highlight on a glossy surface: the specular lobe only (the diffuse part is the field's), and only as far as the field says the lamp arrives
      vec3 keep = reflectedLight.directDiffuse; float seen = clamp( drFieldLum * drHf / max( a, 1e-4 ), 0.0, 1.0 );
      directLight.color = lc.rgb * ( f * ( 1.0 - sh ) * seen ); directLight.direction = normalize( ( viewMatrix * vec4( Ld, 0.0 ) ).xyz ); directLight.visible = true;
      RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
      reflectedLight.directDiffuse = keep;
    }
    #endif
  }
  #endif
  float drShape = mix( 1.0, clamp( dot( drN, normalize( drD ) ) * 0.5 + 0.5, 0.0, 1.0 ), drParams.z * ( 1.0 - max( drN.y, 0.0 ) ) * ( 1.0 - drIn ) );
  drE *= drHf * drShape * ( 1.0 - 0.92 * min( 1.0, drOcc / max( max( drFieldLum, drSum ), 1e-4 ) ) );
  #if DR_DYN > 0
  for ( int i = 0; i < DR_DYN; i ++ ) {
    if ( i >= drDynCount ) break;
    vec4 lp = drDynPos[ i ]; vec3 dl = lp.xyz - drP; float d2 = dot( dl, dl ); float r2 = lp.w * lp.w; if ( d2 >= r2 ) continue;
    float f = 1.0 - d2 / r2; f *= f; vec3 Ld = dl * inversesqrt( max( d2, 1e-8 ) ); vec4 ld = drDynDir[ i ]; float sc = drParams.w;
    if ( ld.w > -1.5 ) f *= smoothstep( ld.w, drDynCol[ i ].w, dot( - Ld, ld.xyz ) ); else if ( ld.w < -2.5 ) sc = 0.0;   // w: cosine of the cone's edge; -2 omni; -3 omni without scatter (a bulb must not light its own holder)
    f *= drWall( i, lp.xyz, drP, drIn ); if ( f <= 0.0 ) continue;
    vec3 col = drDynCol[ i ].rgb * f; drDynLum += dot( col, DR_LUM ); drScatter += col * sc;
    directLight.color = col * ( 1.0 - sc ); directLight.direction = normalize( ( viewMatrix * vec4( Ld, 0.0 ) ).xyz ); directLight.visible = true;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
  #endif
  // A character's own light: the bulb in its hands (CONFIG.light.bulb.self is the holder's floor) glows from the gun and
  // fades across the body (drOwnAt: bulb position, reach); a giant's even 'stands in the moonlight' term (drTall).
  vec3 drSelf = drOwn; if ( drOwnAt.w > 0.0 ) drSelf *= 1.0 - 0.85 * smoothstep( 0.0, drOwnAt.w, length( drP - drOwnAt.xyz ) );
  irradiance += mix( drSky * ( drN.y * 0.5 + 0.5 ), drAmbIn, drIn ) + drE + drScatter + drSelf + drTall;
  drIllum = min( 1.0, drModel.x + ( dot( drE, DR_LUM ) / max( drShape, 0.01 ) + drDynLum + dot( drOwn + drTall, DR_LUM ) ) * drModel.y );
  // Concealment (characters only, picture only): the model says the viewer cannot make this character out, so it is drawn as a dim shape (system.ts conceal)
  irradiance *= drHide; reflectedLight.directDiffuse *= drHide; reflectedLight.directSpecular *= drHide;
}
`;

const FOG = /* glsl */`
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float drFd = fogDensity * vFogDepth;
    float drThin = 1.0 - drFog.x * ( 1.0 - exp( - max( vDrWorld.y - cameraPosition.y, 0.0 ) * drFog.y ) );
    float fogFactor = 1.0 - exp( - drFd * drFd * drThin );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
if ( drView > 0.5 ) gl_FragColor.rgb = drHeat( drIllum );
`;

let chunkCache: { begin: string; pars: string; maps: string } | null = null;
/** three's light chunks with the three changes described at the top. Throws if this three version no longer has the lines being replaced (a test pins it). */
export function lightChunks(): { begin: string; pars: string; maps: string } {
  if (chunkCache) return chunkCache;
  const C = THREE.ShaderChunk;
  const A = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', B = '#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )';
  const src = C.lights_fragment_begin; const a = src.indexOf(A), b = src.indexOf(B);
  const RE = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  const S = '#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )'; const s = src.indexOf(S);
  if (a < 0 || b < a || s < 0 || s > a || src.indexOf(RE, s) < 0 || src.indexOf(RE, s) > a) throw new Error('lighting: three.js lights_fragment_begin has changed; the patch in client/src/lighting/shader.ts must be revisited');
  const spot = src.slice(s, a).replace(RE, `drScatter += directLight.color * drParams.w; drDynLum += dot( directLight.color, DR_LUM ); directLight.color *= 1.0 - drParams.w;\n\t\t${RE}`);
  const begin = src.slice(0, s) + ROOF + spot + MOON + src.slice(b) + FIELD;
  const P4 = 'pow4( lightDistance / cutoffDistance )'; if (!C.lights_pars_begin.includes(P4)) throw new Error('lighting: three.js getDistanceAttenuation has changed');
  const pars = C.lights_pars_begin.replace(P4, 'pow2( lightDistance / cutoffDistance )');   // (1 - d2 / r2)^2: the model's lightFalloff (with decay 0)
  const IBL = 'iblIrradiance += getIBLIrradiance( geometryNormal );'; if (!C.lights_fragment_maps.includes(IBL)) throw new Error('lighting: three.js lights_fragment_maps has changed');
  const maps = C.lights_fragment_maps.replace(IBL, '');   // the sky may reflect in glossy things; it adds no diffuse light beyond the model's ambient
  return (chunkCache = { begin, pars, maps });
}

/** The includes every material this patch supports must have. */
const NEEDS_V = ['#include <common>', '#include <project_vertex>'];
const NEEDS_F = ['#include <common>', '#include <color_fragment>', '#include <lights_pars_begin>', '#include <lights_fragment_begin>', '#include <lights_fragment_maps>', '#include <fog_fragment>'];

/** Rewrites one shader. Pure string work: tests call it on three's own Lambert and Standard sources. */
export function patchSource(vertex: string, fragment: string, surface: Surface, opt: LitOptions): { vertex: string; fragment: string } {
  for (const n of NEEDS_V) if (!vertex.includes(n)) throw new Error(`lighting: vertex shader lacks ${n}`);
  for (const n of NEEDS_F) if (!fragment.includes(n)) throw new Error(`lighting: fragment shader lacks ${n}`);
  const L = lightChunks(); const city = surface === 'city' || surface === 'building' || surface === 'interior' || surface === 'road' || surface === 'water';
  const defs = `\n#define DR_LIT\n#define DR_DYN ${opt.dyn}\n#define DR_LAMPS ${opt.lamps}\n#define DR_OCC ${opt.lamps ? opt.occ : 0}\n${surface === 'building' ? '#define DR_BUILDING\n' : ''}${surface === 'road' ? '#define DR_ROAD\n' : ''}`;
  vertex = vertex.replace('#include <common>', '#include <common>' + VERT_PARS).replace('#include <project_vertex>', '#include <project_vertex>' + VERT_MAIN);
  fragment = fragment.replace('#include <common>', '#include <common>' + defs + FRAG_PARS)
    .replace('#include <color_fragment>', '#include <color_fragment>' + (city ? `\ndiffuseColor.rgb = pow( diffuseColor.rgb, vec3( drLook.z ) )${surface === 'building' ? ' * drLook2.y' : ''};` : ''))
    .replace('#include <lights_pars_begin>', L.pars).replace('#include <lights_fragment_begin>', L.begin).replace('#include <lights_fragment_maps>', L.maps)
    .replace('#include <fog_fragment>', FOG);
  if (surface === 'road' && fragment.includes('#include <roughnessmap_fragment>')) fragment = fragment.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
    { float drWet = smoothstep( 0.42, 0.75, drNoise( vDrWorld.xz * 0.11 ) * 0.7 + drNoise( vDrWorld.xz * 0.47 ) * 0.3 ); roughnessFactor = mix( roughnessFactor, drRoad.x, drWet * drRoad.y );
      float drGrain = drNoise( vDrWorld.xz * 3.1 ) * 0.6 + drNoise( vDrWorld.xz * 11.0 ) * 0.4;   // asphalt is not one flat grey: fades out where a cell is smaller than a pixel
      diffuseColor.rgb *= 1.0 + drRoad.z * ( drGrain - 0.5 ) * ( 1.0 - smoothstep( 0.15, 0.6, fwidth( vDrWorld.x ) + fwidth( vDrWorld.z ) ) ) - 0.18 * drWet * drRoad.y; }`);
  if (surface === 'building') {   // CityRenderer's own facade shader (v1): its glass was painted for an unlit renderer and its lit windows for no bloom. Nothing happens if those lines are gone.
    fragment = fragment.replace('totalEmissiveRadiance += winLit', 'totalEmissiveRadiance += drLook2.x * winLit')
      .replace('vec3(0.035, 0.05, 0.075) + 0.05 * h21(id * 1.7 + sd)', '( vec3(0.035, 0.05, 0.075) + 0.05 * h21(id * 1.7 + sd) ) * drLook.w');
  }
  return { vertex, fragment };
}

/** Per-material uniforms of a patched material: shared constants for everything but a character, which has its own. */
export interface OwnUniforms { drInside: { value: number }; drOwn: { value: THREE.Vector3 }; drOwnAt: { value: THREE.Vector4 }; drTall: { value: THREE.Vector3 }; drHide: { value: number } }
interface Patched { before: THREE.Material['onBeforeCompile']; key: THREE.Material['customProgramCacheKey'] | null; restore: (() => void) | null; uniforms: OwnUniforms }

/** True for the materials three lights per fragment (what this patch can serve). Basic, line, sprite, points and custom shader materials are left alone. */
export const isLit = (m: THREE.Material): boolean => { const x = m as unknown as Record<string, unknown>; return !!(x.isMeshLambertMaterial || x.isMeshStandardMaterial || x.isMeshPhongMaterial || x.isMeshToonMaterial); };

/** Materials this module has patched at some time (shared materials live from match to match: weapons in hand, the prop kit). */
const everPatched = new WeakSet<THREE.Material>();
/**
 * three r170 keeps, per material, every program it compiled by key, and the uniform object of the LAST compile. A
 * material patched in one match, taken back at its end and patched again in the next asks for a key three has seen:
 * it reuses that program with the uniforms of whatever compiled last (the previous match's field textures, or none:
 * "two textures of different types use the same sampler location", and a disposed texture uploaded again, one per
 * match). A material whose patch changes (quality) would also keep the programs of the old variant alive for the rest
 * of the session. So the material's program map is forgotten, and each program in it is RELEASED the way three's
 * own WebGLPrograms.releaseProgram does (one use fewer; a program no material uses any more is deleted and leaves
 * renderer.info.programs). three then compiles afresh (or takes from its cache), through onBeforeCompile, with this
 * match's uniforms. Not three's 'dispose' event: the game's own registries (game/materials.ts, the prop kit) listen
 * to it and would forget a material that lives on.
 */
function forgetPrograms(r: THREE.WebGLRenderer | null, m: THREE.Material) {
  if (!r) return; const p = r.properties.get(m) as { programs?: Map<string, { usedTimes: number; destroy(): void }>; currentProgram?: unknown };
  const list = r.info?.programs as unknown as { usedTimes: number; destroy(): void }[] | null;
  if (p.programs) for (const prog of p.programs.values()) {
    if (--prog.usedTimes > 0) continue;
    const i = list ? list.indexOf(prog) : -1; if (i >= 0) { list![i] = list![list!.length - 1]; list!.pop(); }
    prog.destroy();
  }
  p.programs = undefined; p.currentProgram = undefined;
}

/** Applies the patch to materials and takes it off again. One per match. */
export class LitMaterials {
  private done = new Map<THREE.Material, Patched>();
  private zero = new THREE.Vector3(); private shared: OwnUniforms = { drInside: { value: 0 }, drOwn: { value: new THREE.Vector3() }, drOwnAt: { value: new THREE.Vector4() }, drTall: { value: new THREE.Vector3() }, drHide: { value: 1 } };
  constructor(readonly uniforms: LitUniforms, private field: Record<string, { value: unknown }>, public opt: LitOptions, private renderer: THREE.WebGLRenderer | null = null) {}

  has(m: THREE.Material) { return this.done.has(m); }
  get size() { return this.done.size; }
  /** Per-material uniforms of a patched material (a character's own: inside a building, lit by its own bulb), or null. */
  own(m: THREE.Material) { return this.done.get(m)?.uniforms ?? null; }

  /** Patch `m` as `surface`. `inside` marks a surface that is always indoors. Returns false for a material this patch does not serve. */
  apply(m: THREE.Material, surface: Surface, inside = false): boolean {
    if (this.done.has(m)) return true; if (!isLit(m)) return false;
    const S = this.shared, own = surface === 'character';
    const p: Patched = { before: m.onBeforeCompile, key: Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey : null, restore: null,
      uniforms: { drInside: { value: inside ? 1 : 0 }, drOwn: { value: own ? new THREE.Vector3() : this.zero }, drOwnAt: own ? { value: new THREE.Vector4() } : S.drOwnAt, drTall: own ? { value: new THREE.Vector3() } : S.drTall, drHide: own ? { value: 1 } : S.drHide } };
    const U = this.uniforms, F = this.field;
    m.onBeforeCompile = (sh, r) => {
      p.before.call(m, sh, r);
      const o = patchSource(sh.vertexShader, sh.fragmentShader, surface, this.opt); sh.vertexShader = o.vertex; sh.fragmentShader = o.fragment;
      Object.assign(sh.uniforms, U, F, p.uniforms);
    };
    // three's default key is the text of onBeforeCompile, which is now this one function for every material: keep the ORIGINAL function's text in the key, or two materials with different patches of their own would share a program
    const base = p.key ? () => p.key!.call(m) : () => p.before.toString();
    m.customProgramCacheKey = () => `${base()}|dr:${surface}:${this.opt.dyn}:${this.opt.lamps}:${this.opt.occ}`;
    if (everPatched.has(m)) forgetPrograms(this.renderer, m); everPatched.add(m);
    this.done.set(m, p); m.needsUpdate = true;
    return true;
  }
  /** Remember how to undo a property this system changed on a material that outlives the match. */
  onRestore(m: THREE.Material, fn: () => void) { const p = this.done.get(m); if (p) { const prev = p.restore; p.restore = () => { prev?.(); fn(); }; } }
  /** The counts changed (quality): every program is rebuilt on its next use, and the old variant's programs are released. */
  setOptions(opt: LitOptions) { this.opt = opt; for (const m of this.done.keys()) { forgetPrograms(this.renderer, m); m.needsUpdate = true; } }
  refresh() { for (const m of this.done.keys()) m.needsUpdate = true; }
  /** Take the patch off everything (shared materials live on into the next match). */
  dispose() {
    for (const [m, p] of this.done) {
      m.onBeforeCompile = p.before; if (p.key) m.customProgramCacheKey = p.key; else delete (m as { customProgramCacheKey?: unknown }).customProgramCacheKey;
      p.restore?.(); forgetPrograms(this.renderer, m); m.needsUpdate = true;
    }
    this.done.clear();
  }
}

/** WebGL2 guarantees 16 texture units in a fragment shader; no program may need more. */
export const MAX_SAMPLERS = 16;
/** The field's own textures in every lit program: the near array and the whole-map texture. */
export const FIELD_SAMPLERS = 2;
/**
 * Texture units the fattest lit program of a preset needs: the field, one shadow map per moon cascade and per pooled
 * cone, the environment map, and the material's own maps (`maps`: the prop kit's unified material has 4, a vehicle's
 * paint 2, the clay body 2). Budget arithmetic for the preset table; fattestProgram() measures the real thing.
 */
export function samplerUnits(p: { moonCascades: number; spotShadows: number; env: boolean }, maps: number): number {
  return FIELD_SAMPLERS + p.moonCascades + p.spotShadows + (p.env ? 1 : 0) + maps;
}
/** The most maps a material may carry under a preset before a program would not link. */
export const mapsLeft = (p: { moonCascades: number; spotShadows: number; env: boolean }): number => MAX_SAMPLERS - samplerUnits(p, 0);

const SAMPLER_TYPES = new Set([0x8B5E, 0x8B5F, 0x8B60, 0x8B62, 0x8DC1, 0x8DC4, 0x8DC5, 0x8DCA, 0x8DCB, 0x8DCC, 0x8DCF, 0x8DD2, 0x8DD3, 0x8DD4, 0x8DD7]);
interface UniformNode { type?: number; size?: number; seq?: UniformNode[] }
/** Texture units a compiled program really uses: its ACTIVE sampler uniforms, array elements counted one by one. */
export function countSamplers(seq: readonly UniformNode[]): number {
  let n = 0;
  for (const u of seq) { if (u.seq) n += countSamplers(u.seq); else if (u.type !== undefined && SAMPLER_TYPES.has(u.type)) n += u.size ?? 1; }
  return n;
}
/** The most texture units any program of the renderer uses right now, and that program's name. */
export function fattestProgram(renderer: THREE.WebGLRenderer): { units: number; name: string; programs: number } {
  let units = 0, name = ''; const list = renderer.info.programs ?? [];
  for (const p of list) {
    const u = (p as unknown as { getUniforms(): { seq: UniformNode[] } }).getUniforms(); const n = countSamplers(u.seq);
    if (n > units) { units = n; name = (p as unknown as { name: string }).name; }
  }
  return { units, name, programs: list.length };
}
