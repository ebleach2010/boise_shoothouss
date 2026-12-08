// Judge probe: can the EXISTING renderer class (three r170 WebGLRenderer, patched MeshStandardMaterial) light the real map with
// thousands of static streetlights through a world-space light grid (2 data textures), without one three.js Light per lamp?
import * as THREE from 'three';
const out = { three: THREE.REVISION, errors: [] };
window.addEventListener('error', (e) => out.errors.push('window.error: ' + String(e.message).slice(0, 200)));
try {
  const data = await (await fetch('scene.json')).json();
  const W = 960, H = 540;
  const canvas = document.createElement('canvas'); document.body.appendChild(canvas);
  const r = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true }); r.setSize(W, H, false); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
  const shaderErrors = []; r.debug.onShaderError = (gl, prog, vs, fs) => { shaderErrors.push((gl.getProgramInfoLog(prog) || '').slice(0, 300) + ' | ' + (gl.getShaderInfoLog(fs) || '').slice(0, 400)); };
  const gl = r.getContext(); out.caps = { maxTextureUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS), maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE), renderer: gl.getParameter(gl.RENDERER) };
  // ---- light grid
  const CELL = 16, RANGE = 24, HEIGHT = 7, PER = 8; let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of data.lights) { minX = Math.min(minX, x); minZ = Math.min(minZ, z); maxX = Math.max(maxX, x); maxZ = Math.max(maxZ, z); }
  minX -= RANGE; minZ -= RANGE; const GW = Math.ceil((maxX + RANGE - minX) / CELL), GH = Math.ceil((maxZ + RANGE - minZ) / CELL);
  const t0 = performance.now();
  const cells = Array.from({ length: GW * GH }, () => []);
  data.lights.forEach(([x, z], i) => { const cx0 = Math.floor((x - RANGE - minX) / CELL), cx1 = Math.floor((x + RANGE - minX) / CELL), cz0 = Math.floor((z - RANGE - minZ) / CELL), cz1 = Math.floor((z + RANGE - minZ) / CELL);
    for (let cz = Math.max(0, cz0); cz <= Math.min(GH - 1, cz1); cz++) for (let cx = Math.max(0, cx0); cx <= Math.min(GW - 1, cx1); cx++) { const mx = minX + (cx + 0.5) * CELL, mz = minZ + (cz + 0.5) * CELL; cells[cz * GW + cx].push([Math.hypot(x - mx, z - mz), i]); } });
  const grid = new Float32Array(GW * 2 * GH * 4).fill(-1); let overflow = 0, maxPer = 0, used = 0;
  cells.forEach((c, k) => { if (!c.length) return; used++; maxPer = Math.max(maxPer, c.length); if (c.length > PER) overflow++; c.sort((a, b) => a[0] - b[0]); for (let j = 0; j < Math.min(PER, c.length); j++) grid[k * 8 + j] = c[j][1]; });
  const LW = 128, LH = Math.ceil(data.lights.length / LW); const ld = new Float32Array(LW * LH * 4);
  data.lights.forEach(([x, z], i) => { ld[i * 4] = x; ld[i * 4 + 1] = HEIGHT; ld[i * 4 + 2] = z; ld[i * 4 + 3] = RANGE; });
  const gridTex = new THREE.DataTexture(grid, GW * 2, GH, THREE.RGBAFormat, THREE.FloatType); gridTex.needsUpdate = true;
  const lightTex = new THREE.DataTexture(ld, LW, LH, THREE.RGBAFormat, THREE.FloatType); lightTex.needsUpdate = true;
  out.grid = { lights: data.lights.length, cellM: CELL, gridW: GW, gridH: GH, cellsUsed: used, maxLightsInACell: maxPer, cellsOverBudget: overflow, buildMs: +(performance.now() - t0).toFixed(1), gridTexels: GW * 2 * GH, lightTexels: LW * LH };
  const U = { uGrid: { value: gridTex }, uLights: { value: lightTex }, uGridInfo: { value: new THREE.Vector4(minX, minZ, 1 / CELL, GW) }, uGridDim: { value: new THREE.Vector2(GW, GH) }, uOn: { value: 1 }, uLampColor: { value: new THREE.Color(1.0, 0.72, 0.42).multiplyScalar(420) } };
  const patch = (m) => { m.onBeforeCompile = (sh) => { Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWPos; uniform sampler2D uGrid; uniform sampler2D uLights; uniform vec4 uGridInfo; uniform vec2 uGridDim; uniform float uOn; uniform vec3 uLampColor;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      if (uOn > 0.5) { vec3 wN = inverseTransformDirection(normal, viewMatrix); vec2 cell = floor((vWPos.xz - uGridInfo.xy) * uGridInfo.z);
        if (cell.x >= 0.0 && cell.y >= 0.0 && cell.x < uGridDim.x && cell.y < uGridDim.y) { for (int t = 0; t < 2; t++) { vec4 idx = texelFetch(uGrid, ivec2(int(cell.x) * 2 + t, int(cell.y)), 0);
          for (int c = 0; c < 4; c++) { float fi = idx[c]; if (fi < 0.0) continue; int li = int(fi + 0.5); vec4 L = texelFetch(uLights, ivec2(li % ${LW}, li / ${LW}), 0);
            vec3 dl = L.xyz - vWPos; float dist = length(dl); float win = clamp(1.0 - pow(dist / L.w, 4.0), 0.0, 1.0); float att = win * win / (dist * dist + 1.0);
            float down = smoothstep(0.15, 0.75, dl.y / max(dist, 1e-3)); // lamp head shines downward
            reflectedLight.directDiffuse += uLampColor * att * down * max(dot(wN, dl / max(dist, 1e-3)), 0.0) * BRDF_Lambert(material.diffuseColor); } } } }`); }; return m; };
  // ---- geometry from the real footprints
  const n = data.walls.length; const pos = new Float32Array(n * 18), nor = new Float32Array(n * 18);
  data.walls.forEach(([ax, az, bx, bz, h], i) => { const o = i * 18; const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1; const nx = dz / l, nz = -dx / l;
    const v = [ax, 0, az, bx, 0, bz, bx, h, bz, ax, 0, az, bx, h, bz, ax, h, az]; pos.set(v, o); for (let k = 0; k < 6; k++) { nor[o + k * 3] = nx; nor[o + k * 3 + 1] = 0; nor[o + k * 3 + 2] = nz; } });
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); wg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x03050a); scene.fog = new THREE.FogExp2(0x03050a, 0.0016);
  const wallMat = patch(new THREE.MeshStandardMaterial({ color: 0x8b8378, roughness: 0.9, side: THREE.DoubleSide })); const groundMat = patch(new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.95 }));
  scene.add(new THREE.Mesh(wg, wallMat)); const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), groundMat); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  // "clay character" stand-ins walking through pools: capsules every 3 m along a street
  const capMat = patch(new THREE.MeshStandardMaterial({ color: 0xc9825a, roughness: 0.8 })); const caps = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.35, 1.0, 4, 12), capMat, 40); const M = new THREE.Matrix4();
  for (let i = 0; i < 40; i++) { M.makeTranslation(3 + i * 0.4, 0.85, -262 - i * 3); caps.setMatrixAt(i, M); } scene.add(caps);
  scene.add(new THREE.HemisphereLight(0x8196d0, 0x15171c, 0.12)); const pool = []; for (let i = 0; i < 8; i++) { const p = new THREE.PointLight(0xffb86b, 0, 24, 2); p.position.set(3 + (i % 2) * 8, 7, -270 - i * 30); scene.add(p); pool.push(p); }
  const cams = { street: [new THREE.Vector3(3, 1.7, -250), new THREE.Vector3(8, 1.2, -330)], aerial: [new THREE.Vector3(-300, 380, 420), new THREE.Vector3(0, 0, -100)] };
  const cam = new THREE.PerspectiveCamera(62, W / H, 0.1, 5000); const rt = new THREE.WebGLRenderTarget(W, H); const px = new Uint8Array(W * H * 4);
  const measure = (name, gridOn, poolOn) => { U.uOn.value = gridOn ? 1 : 0; for (const p of pool) p.intensity = poolOn ? 420 : 0; cam.position.copy(cams[name][0]); cam.lookAt(cams[name][1]);
    r.setRenderTarget(rt); r.render(scene, cam); gl.finish(); const t = performance.now(); for (let i = 0; i < 3; i++) { r.render(scene, cam); gl.finish(); } const ms = (performance.now() - t) / 3; r.readRenderTargetPixels(rt, 0, 0, W, H, px); r.setRenderTarget(null);
    let sum = 0, lit = 0; const N = W * H; for (let i = 0; i < N; i++) { const l = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3; sum += l; if (l > 20) lit++; }
    return { view: name, gridOn, poolOn, meanLinear: +(sum / N).toFixed(2), litFrac: +(lit / N).toFixed(4), softwareGLms: +ms.toFixed(1) }; };
  out.runs = []; for (const v of ['street', 'aerial']) { out.runs.push(measure(v, false, false), measure(v, false, true), measure(v, true, false)); }
  // sampler units in the heaviest program
  let maxSamplers = 0; for (const p of r.info.programs) { const prog = p.program; const c = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); let s = 0; for (let i = 0; i < c; i++) { const u = gl.getActiveUniform(prog, i); if (u && (u.type === gl.SAMPLER_2D || u.type === gl.SAMPLER_CUBE || u.type === gl.SAMPLER_2D_SHADOW || u.type === gl.SAMPLER_2D_ARRAY || u.type === gl.SAMPLER_3D)) s += u.size; } maxSamplers = Math.max(maxSamplers, s); }
  out.programs = r.info.programs.length; out.samplerUnitsInHeaviestProgram = maxSamplers; out.shaderErrors = shaderErrors; out.glError = gl.getError();
  U.uOn.value = 1; for (const p of pool) p.intensity = 0; const shots = {};
  for (const v of ['street', 'aerial']) { cam.position.copy(cams[v][0]); cam.lookAt(cams[v][1]); r.render(scene, cam); gl.finish(); shots[v] = canvas.toDataURL('image/png'); }
  out.calls = r.info.render.calls; out.tris = r.info.render.triangles; window.__shots = shots;
} catch (e) { out.error = String(e && e.stack || e).slice(0, 700); }
window.__probe = out;
