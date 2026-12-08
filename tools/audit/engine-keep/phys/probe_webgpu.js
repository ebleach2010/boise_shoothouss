// WebGPURenderer (three r170) probe: which backend do we get, do shadows + TSL post nodes run on it?
import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
const out = { three: THREE.REVISION, navigatorGpu: !!navigator.gpu };
try { const a = navigator.gpu ? await navigator.gpu.requestAdapter() : null; out.adapter = a ? { vendor: a.info?.vendor, architecture: a.info?.architecture, isFallback: a.info?.isFallbackAdapter ?? a.isFallbackAdapter } : null; } catch (e) { out.adapterErr = String(e); }
try {
  const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540;
  const r = new THREE.WebGPURenderer({ canvas, antialias: false }); await r.init();
  out.backend = r.backend.isWebGPUBackend ? 'WebGPU' : r.backend.isWebGLBackend ? 'WebGL2 (fallback)' : 'unknown';
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); const mat = new THREE.MeshStandardNodeMaterial({ color: 0x8a8f99, roughness: 0.7 });
  const g = new THREE.BoxGeometry(1, 1, 1); const im = new THREE.InstancedMesh(g, mat, 400); const m = new THREE.Matrix4(); let k = 0;
  for (let i = -10; i < 10; i++) for (let j = -10; j < 10; j++) { const h = 4 + ((i * 7 + j * 13) & 15); m.makeScale(8, h, 8); m.setPosition(i * 14, h / 2, j * 14); im.setMatrixAt(k++, m); }
  im.castShadow = im.receiveShadow = true; scene.add(im);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), mat); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const N = Number(new URLSearchParams(location.search).get('n') || 8);
  for (let i = 0; i < N; i++) { const s = new THREE.SpotLight(0xffd9a0, 400, 60, 0.6, 0.5, 2); s.position.set(-20 + (i % 6) * 9, 9, -10 + Math.floor(i / 6) * 9); s.target.position.set(s.position.x + 2, 0, s.position.z + 2); s.castShadow = true; s.shadow.mapSize.set(1024, 1024); scene.add(s, s.target); }
  const cam = new THREE.PerspectiveCamera(60, 960 / 540, 0.1, 800); cam.position.set(0, 6, 30); cam.lookAt(10, 1, 8);
  await r.renderAsync(scene, cam); out.shadowedSpots = N; out.plainRender = 'ok';
  const post = new THREE.PostProcessing(r); const sp = pass(scene, cam); const col = sp.getTextureNode('output'); post.outputNode = col.add(bloom(col, 0.4, 0.6, 0.9));
  await post.renderAsync(); const t0 = performance.now(); for (let i = 0; i < 4; i++) await post.renderAsync(); out.softwareGLpostFrameMs = +((performance.now() - t0) / 4).toFixed(1); out.tslBloom = 'ok';
} catch (e) { out.error = String(e && e.stack || e).slice(0, 600); }
window.__probe = out;
