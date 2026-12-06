// Judge probe: does three's WebGPURenderer produce a correct, pixel-verified image on (a) a real WebGPU backend, (b) its WebGL2 fallback?
import * as THREE from 'three/webgpu';
const q = new URLSearchParams(location.search);
const out = { three: THREE.REVISION, mode: q.get('mode'), navigatorGpu: !!navigator.gpu, errors: [] };
window.addEventListener('error', (e) => out.errors.push('window.error: ' + String(e.message).slice(0, 200)));
window.addEventListener('unhandledrejection', (e) => out.errors.push('unhandled: ' + String(e.reason && e.reason.message || e.reason).slice(0, 300)));
try {
  try { const a = navigator.gpu ? await navigator.gpu.requestAdapter() : null; out.adapter = a ? { vendor: a.info?.vendor, architecture: a.info?.architecture, isFallback: a.info?.isFallbackAdapter ?? a.isFallbackAdapter, maxSampledTexturesPerShaderStage: a.limits?.maxSampledTexturesPerShaderStage, maxTextureArrayLayers: a.limits?.maxTextureArrayLayers } : null; } catch (e) { out.adapterErr = String(e); }
  const W = 480, H = 270, N = Number(q.get('n') || 4);
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; document.body.appendChild(canvas);
  const r = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL: q.get('mode') === 'webgl2' }); await r.init();
  out.backend = r.backend.isWebGPUBackend ? 'WebGPU' : r.backend.isWebGLBackend ? 'WebGL2 (fallback)' : 'unknown';
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x020308);
  const mat = new THREE.MeshStandardNodeMaterial({ color: 0x8a8f99, roughness: 0.7 });
  const g = new THREE.BoxGeometry(1, 1, 1); const im = new THREE.InstancedMesh(g, mat, 400); const m = new THREE.Matrix4(); let k = 0;
  for (let i = -10; i < 10; i++) for (let j = -10; j < 10; j++) { const h = 4 + ((i * 7 + j * 13) & 15); m.makeScale(8, h, 8); m.setPosition(i * 14, h / 2, j * 14); im.setMatrixAt(k++, m); }
  im.castShadow = im.receiveShadow = true; scene.add(im);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), mat); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  // a post in a light pool so the shadow edge is measurable
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3, 0.6), mat); post.position.set(8.5, 1.5, 9.5); post.castShadow = post.receiveShadow = true; scene.add(post);
  for (let i = 0; i < N; i++) { const s = new THREE.SpotLight(0xffd9a0, 600, 60, 0.7, 0.5, 2); s.position.set(7 + (i % 4) * 0.01, 9, 8 + i * 0.01); s.target.position.set(9.5, 0, 10.5); s.castShadow = true; s.shadow.mapSize.set(512, 512); s.shadow.bias = -0.002; scene.add(s, s.target); }
  const cam = new THREE.PerspectiveCamera(60, W / H, 0.1, 800); cam.position.set(0, 6, 30); cam.lookAt(10, 1, 8);
  const stat = async (shadows) => {
    for (const o of [im, post]) o.castShadow = shadows;
    const rt = new THREE.RenderTarget(W, H); r.setRenderTarget(rt);
    if (r.renderAsync && Number(THREE.REVISION) < 175) { await r.renderAsync(scene, cam); await r.renderAsync(scene, cam); } else { r.render(scene, cam); r.render(scene, cam); }
    const px = await r.readRenderTargetPixelsAsync(rt, 0, 0, W, H); r.setRenderTarget(null);
    let sum = 0, lit = 0; const n = W * H; for (let i = 0; i < n; i++) { const l = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3; sum += l; if (l > 24) lit++; }
    return { mean: +(sum / n).toFixed(2), litFrac: +(lit / n).toFixed(4), bytes: px.length, type: px.constructor.name };
  };
  out.withShadows = await stat(true); out.noShadows = await stat(false);
  out.shadowsDarken = out.noShadows.mean > out.withShadows.mean + 0.05;
  out.shadowedSpots = N;
  await new Promise((s) => setTimeout(s, 300));
} catch (e) { out.error = String(e && e.stack || e).slice(0, 700); }
window.__probe = out;
