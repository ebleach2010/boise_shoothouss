// Three.js r187 WebGPURenderer probe: night street with shadow-casting lights, built from the real Boise footprints.
import * as THREE from 'three/webgpu';
window.runRenderProbe = async (map, opts = {}) => {
  const info = { hasNavigatorGpu: !!navigator.gpu };
  if (navigator.gpu) { try { const ad = await navigator.gpu.requestAdapter(); info.adapter = ad ? { vendor: ad.info?.vendor, architecture: ad.info?.architecture, device: ad.info?.device, description: ad.info?.description, isFallback: ad.info?.isFallbackAdapter ?? ad.isFallbackAdapter } : null; } catch (e) { info.adapterError = String(e); } }
  const W = 1280, H = 720;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; canvas.style.cssText = 'position:fixed;left:0;top:0'; document.body.appendChild(canvas);
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: !opts.noAA, forceWebGL: !!opts.forceWebGL });
  await renderer.init();
  info.backend = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2 (fallback backend)';
  renderer.setSize(W, H, false); renderer.shadowMap.enabled = !opts.noShadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap; if (!opts.noTone) renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05070d); if (!opts.noFog) scene.fog = new THREE.FogExp2(0x05070d, 0.004);
  const sp = map.spawns[0], cx = sp[0], cz = sp[1];
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.92 })); ground.rotation.x = -Math.PI / 2; ground.position.set(cx, 0, cz); ground.receiveShadow = true; scene.add(ground);
  // real footprints within 350 m, extruded (same data the game uses)
  const bmat = new THREE.MeshStandardMaterial({ color: 0x6b6f7a, roughness: 0.8 }); let nb = 0, tris = 0;
  for (const b of map.buildings) {
    if (Math.hypot(b.p[0] - cx, b.p[1] - cz) > 350) continue;
    const shape = new THREE.Shape(); for (let i = 0; i < b.p.length; i += 2) (i ? shape.lineTo(b.p[i], -b.p[i + 1]) : shape.moveTo(b.p[i], -b.p[i + 1]));
    const g = new THREE.ExtrudeGeometry(shape, { depth: b.h, bevelEnabled: false }); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, bmat); m.castShadow = true; m.receiveShadow = true; scene.add(m); nb++; tris += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
  }
  // clay-ish characters + a taxi block so shadows and light falloff on small objects are visible
  const clay = new THREE.MeshPhysicalMaterial({ color: 0xd9824a, roughness: 0.65, sheen: 0.4, clearcoat: 0.05 });
  for (let i = 0; i < 6; i++) { const c = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.1, 8, 16), clay); c.position.set(cx - 4 + i * 1.6, 0.85, cz - 6 - (i % 2) * 2); c.castShadow = true; c.receiveShadow = true; scene.add(c); }
  const taxi = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.4, 4.6), new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.35, metalness: 0.3 })); taxi.position.set(cx + 3, 0.8, cz - 3); taxi.castShadow = true; scene.add(taxi);
  scene.add(new THREE.HemisphereLight(0x223355, 0x050505, 0.25));
  const moon = new THREE.DirectionalLight(0x8899cc, 0.35); moon.position.set(cx + 80, 140, cz + 40); moon.target.position.set(cx, 0, cz); moon.castShadow = !opts.noShadows; moon.shadow.mapSize.set(2048, 2048); const sc = moon.shadow.camera; sc.left = -120; sc.right = 120; sc.top = 120; sc.bottom = -120; sc.far = 400; scene.add(moon, moon.target);
  const nSpot = opts.shadowSpots ?? 8, nPoint = opts.points ?? 32;
  for (let i = 0; i < nSpot; i++) { const s = new THREE.SpotLight(0xffc477, 900, 40, 0.75, 0.6, 2); const a = i / nSpot * Math.PI * 2; s.position.set(cx + Math.cos(a) * (8 + i * 3), 8, cz - 6 + Math.sin(a) * (8 + i * 3)); s.target.position.set(s.position.x, 0, s.position.z); s.castShadow = !opts.noShadows; s.shadow.mapSize.set(1024, 1024); scene.add(s, s.target); }
  for (let i = 0; i < nPoint; i++) { const p = new THREE.PointLight(i % 3 ? 0xffaa55 : 0x66ccff, 60, 25, 2); const a = i * 2.399963; p.position.set(cx + Math.cos(a) * (10 + i * 4), 3, cz + Math.sin(a) * (10 + i * 4)); scene.add(p); }
  const cam = new THREE.PerspectiveCamera(60, W / H, 0.05, 2000); cam.position.set(cx - 9, 3.2, cz + 9); cam.lookAt(cx, 1.2, cz - 8);
  const t0 = performance.now(); renderer.render(scene, cam); if (renderer.backend.device) await renderer.backend.device.queue.onSubmittedWorkDone(); info.firstFrameMs = +(performance.now() - t0).toFixed(0);
  const times = []; for (let i = 0; i < (opts.frames ?? 5); i++) { const t1 = performance.now(); cam.position.x += 0.05; renderer.render(scene, cam); if (renderer.backend.device) await renderer.backend.device.queue.onSubmittedWorkDone(); else renderer.getContext().finish(); times.push(+(performance.now() - t1).toFixed(0)); }
  // pixel readback: draw the GPU canvas into a 2D canvas in the same task as the last render
  renderer.render(scene, cam);
  const c2 = document.createElement('canvas'); c2.width = W; c2.height = H; const g2 = c2.getContext('2d'); g2.drawImage(canvas, 0, 0);
  const px = g2.getImageData(0, 0, W, H).data; let sum = 0, lit = 0; for (let i = 0; i < px.length; i += 4) { const l = px[i] + px[i + 1] + px[i + 2]; sum += l; if (l > 60) lit++; }
  info.readback = { meanRGB: +(sum / (px.length / 4) / 3).toFixed(2), litPixelFraction: +(lit / (px.length / 4)).toFixed(3) }; info.png = c2.toDataURL('image/png');
  info.frameMs = times; info.buildings = nb; info.triangles = Math.round(tris); info.shadowCastingLights = nSpot + 1; info.pointLights = nPoint; info.drawCalls = renderer.info.render.drawCalls; info.threeRevision = THREE.REVISION;
  return info;
};
