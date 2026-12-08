// Three.js r170 lighting-brief probe, run inside Electron's Chromium. Software GL here: correctness/limits only, not Mac frame times.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LightProbeGenerator } from 'three/addons/lights/LightProbeGenerator.js';
import { CSM } from 'three/addons/csm/CSM.js';

const out = { three: THREE.REVISION, tests: [] };
const W = 960, H = 540;
function city(scene, mat) { // ~600 boxes "buildings" + ground + 40 capsule "characters"
  const g = new THREE.BoxGeometry(1, 1, 1); const im = new THREE.InstancedMesh(g, mat, 600); const m = new THREE.Matrix4(); let k = 0;
  for (let i = -12; i < 12; i++) for (let j = -12; j < 13; j++) { if (k >= 600) break; const h = 4 + ((i * 7 + j * 13) & 15); m.makeScale(8, h, 8); m.setPosition(i * 14, h / 2, j * 14); im.setMatrixAt(k++, m); }
  im.castShadow = im.receiveShadow = true; scene.add(im);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), mat); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const cg = new THREE.CapsuleGeometry(0.3, 1.1, 6, 12);
  for (let i = 0; i < 40; i++) { const c = new THREE.Mesh(cg, mat); c.position.set(7 + (i % 8) * 1.2, 0.85, 7 + Math.floor(i / 8) * 1.2); c.castShadow = c.receiveShadow = true; scene.add(c); }
}
function tex() { const d = new Uint8Array(16 * 16 * 4).fill(180); const t = new THREE.DataTexture(d, 16, 16); t.needsUpdate = true; return t; }
function timeFrames(fn, n = 12) { fn(); const t0 = performance.now(); for (let i = 0; i < n; i++) fn(); return +((performance.now() - t0) / n).toFixed(1); }

function webglTest(nSpot, nPoint, type, typeName, extra = {}) {
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); r.setSize(W, H, false);
  r.shadowMap.enabled = true; r.shadowMap.type = type; r.toneMapping = THREE.ACESFilmicToneMapping;
  const errs = []; r.debug.onShaderError = (gl, prog, vs, fs) => { errs.push((gl.getProgramInfoLog(prog) || '').slice(0, 160) + ' | ' + (gl.getShaderInfoLog(fs) || '').slice(0, 200)); };
  const gl = r.getContext(); const caps = { maxTextureUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS), maxCombined: gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS), maxFragUniformVectors: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS), threeMaxTextures: r.capabilities.maxTextures };
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x05070d, 0.004);
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.7, metalness: 0.1, map: tex(), normalMap: tex(), roughnessMap: tex(), emissiveMap: tex(), emissive: 0x111111 });
  city(scene, mat);
  let pmremMs = null;
  if (extra.pmrem) { const t0 = performance.now(); const pm = new THREE.PMREMGenerator(r); scene.environment = pm.fromScene(scene, 0, 0.1, 400).texture; scene.environmentIntensity = 0.15; pmremMs = +(performance.now() - t0).toFixed(0); }
  scene.add(new THREE.HemisphereLight(0x223355, 0x080808, 0.4));
  for (let i = 0; i < nSpot; i++) { const s = new THREE.SpotLight(0xffd9a0, 400, 60, 0.6, 0.5, 2); s.position.set(-20 + (i % 6) * 9, 9, -10 + Math.floor(i / 6) * 9); s.target.position.set(s.position.x + 2, 0, s.position.z + 2); s.castShadow = true; s.shadow.mapSize.set(1024, 1024); scene.add(s, s.target); }
  for (let i = 0; i < nPoint; i++) { const p = new THREE.PointLight(0xffaa66, 200, 40, 2); p.position.set(10 + i * 6, 4, 12); p.castShadow = true; p.shadow.mapSize.set(512, 512); scene.add(p); }
  const cam = new THREE.PerspectiveCamera(60, W / H, 0.1, 800); cam.position.set(0, 6, 30); cam.lookAt(10, 1, 8);
  let ok = true, msg = '';
  try { r.render(scene, cam); } catch (e) { ok = false; msg = String(e).slice(0, 200); }
  const glErr = gl.getError(); const progs = r.info.programs?.length;
  // texture units the heaviest linked program needs (sampler uniforms x array size): compare with the 16 guaranteed by WebGL2
  let samplerUnits = 0; for (const p of r.info.programs || []) { const prog = p.program; let u = 0; const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(prog, i); if ([gl.SAMPLER_2D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_SHADOW, gl.SAMPLER_3D, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_CUBE_SHADOW, gl.SAMPLER_2D_ARRAY_SHADOW].includes(a.type)) u += a.size; } samplerUnits = Math.max(samplerUnits, u); }
  let frameMs = null, composerMs = null, probe = null;
  if (ok && !errs.length) {
    frameMs = timeFrames(() => { r.render(scene, cam); gl.finish(); }, 6);
    if (extra.post) { try { const comp = new EffectComposer(r); comp.addPass(new RenderPass(scene, cam)); comp.addPass(new GTAOPass(scene, cam, W, H)); comp.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), 0.4, 0.6, 0.9)); comp.addPass(new OutputPass()); composerMs = timeFrames(() => { comp.render(); gl.finish(); }, 4); } catch (e) { composerMs = 'ERR ' + String(e).slice(0, 160); } }
    if (extra.lightProbe) { try { const crt = new THREE.WebGLCubeRenderTarget(64); const cc = new THREE.CubeCamera(0.1, 300, crt); cc.position.set(10, 2, 10); cc.update(r, scene); LightProbeGenerator.fromCubeRenderTarget(r, crt).then?.(() => {}); const lp = LightProbeGenerator.fromCubeRenderTarget(r, crt); probe = lp && (lp.isLightProbe || typeof lp.then === 'function') ? 'ok' : 'unexpected'; } catch (e) { probe = 'ERR ' + String(e).slice(0, 160); } }
  }
  const res = { api: 'WebGLRenderer', shadowType: typeName, shadowedSpot: nSpot, shadowedPoint: nPoint, ...extra, ok: ok && !errs.length && glErr === 0, glError: glErr, shaderErrors: errs.slice(0, 1), programs: progs, samplerUnitsInHeaviestProgram: samplerUnits, fitsIn16Units: samplerUnits <= 16, calls: r.info.render.calls, tris: r.info.render.triangles, softwareGLframeMs: frameMs, softwareGLpostMs: composerMs, pmremMs, lightProbe: probe, caps, exc: msg };
  r.dispose(); r.forceContextLoss(); return res;
}
const TYPES = { Basic: THREE.BasicShadowMap, PCF: THREE.PCFShadowMap, PCFSoft: THREE.PCFSoftShadowMap, VSM: THREE.VSMShadowMap };
const Q = new URLSearchParams(location.search);
if (Q.get('t') === 'lights') out.tests.push(webglTest(Number(Q.get('spot')), Number(Q.get('point') || 0), TYPES[Q.get('type') || 'PCFSoft'], Q.get('type') || 'PCFSoft', Q.get('full') ? { pmrem: true, post: true, lightProbe: true } : {}));
if (Q.get('t') === 'csm') {
// CSM (cascaded shadows for a moon/key light)
try { const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const r = new THREE.WebGLRenderer({ canvas }); r.setSize(W, H, false); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera(60, W / H, 0.1, 800); cam.position.set(0, 6, 30); cam.lookAt(10, 1, 8);
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a8f99 }); const csm = new CSM({ maxFar: 400, cascades: 3, mode: 'practical', parent: scene, shadowMapSize: 1024, lightDirection: new THREE.Vector3(-1, -1, -0.5).normalize(), camera: cam }); csm.setupMaterial(mat); city(scene, mat);
  const errs = []; r.debug.onShaderError = (gl, p) => errs.push(gl.getProgramInfoLog(p)); csm.update(); r.render(scene, cam); const ms = timeFrames(() => { csm.update(); r.render(scene, cam); r.getContext().finish(); }, 4);
  out.csm = { ok: !errs.length, cascades: 3, softwareGLframeMs: ms, errs: errs.slice(0, 1) }; r.dispose(); r.forceContextLoss(); } catch (e) { out.csm = { ok: false, err: String(e).slice(0, 200) }; }
}
window.__probe = out;
