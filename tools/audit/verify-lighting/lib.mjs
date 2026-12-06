// Audit helper (lighting): one real browser client (A) + one raw WebSocket client (B) in a real match on the audit server.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const WS = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
export const CLIENT = '' + (process.env.CLIENT_URL ?? 'http://localhost:5125') + '';
export const SERVER_WS = 'ws://localhost:2625/ws';
export const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-lighting/out';
fs.mkdirSync(OUT, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch() {
  return chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
}

export function wsClient() {
  return new Promise((res, rej) => {
    const ws = new WS(SERVER_WS);
    const c = { ws, msgs: [], snaps: 0, bytes: 0, lastSnap: null, you: -1, send: (m) => ws.send(JSON.stringify(m)), last: (t) => c.msgs.filter((m) => m.t === t).at(-1), close: () => ws.close() };
    ws.on('message', (d) => { const s = d.toString(); const m = JSON.parse(s); if (m.t === 'snap') { c.snaps++; c.bytes += s.length; c.lastSnap = m; } else { c.msgs.push(m); if (m.t === 'joined') c.you = m.you; } });
    ws.on('open', () => res(c)); ws.on('error', rej);
  });
}

/** Starts a 2-player match: A = browser (quality preset via localStorage), B = raw ws client. */
export async function startMatch(browser, { quality = 'high', viewport = { width: 1280, height: 720 }, showStats = true, dpr = 1 } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  await ctx.addInitScript(([q, s]) => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q, showStats: s, master: 0 })), [quality, showStats]);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGE ERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') { const t = m.text(); if (!/GPU stall|Automatic fallback to software WebGL|GL Driver Message/.test(t)) console.log('[console ' + m.type() + ']', t.slice(0, 300)); } });
  await page.goto(CLIENT);
  await page.fill('.inp', 'AuditA'); await page.click('text=CREATE LOBBY'); await page.waitForSelector('[data-testid=code]');
  const code = (await page.textContent('[data-testid=code]')).trim();
  const B = await wsClient(); B.send({ t: 'join', code, name: 'AuditB' });
  for (let i = 0; i < 100 && B.you < 0; i++) await sleep(30);
  B.send({ t: 'ready', v: true }); await page.waitForSelector('.tag.ok:has-text("READY")');
  await page.click('text=START GAME');
  await page.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
  const send = (m) => page.evaluate((m) => window.__dr.net.send(m), m);
  return { ctx, page, B, code, errors, send };
}

/** Wait until the chunk streamer has stopped building (active chunk count stable for ~1.5 s). */
export async function settle(page, maxMs = 60000) {
  let last = -1, stable = 0; const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const n = await page.evaluate(() => { const g = window.__dr.game; let built = 0; for (const c of g.city.chunks.values()) if (c.group) built++; return g.city.activeChunks * 10000 + built; });
    if (n === last) { if (++stable >= 5) return; } else { stable = 0; last = n; }
    await sleep(300);
  }
}

export const probe = (page) => page.evaluate(() => {
  const g = window.__dr.game; const r = g.renderer; const gl = r.getContext(); const hud = window.__dr.hud;
  const lights = []; let meshes = 0, visibleMeshes = 0; const matTypes = {};
  g.scene.traverse((o) => {
    if (o.isLight) lights.push({ type: o.type, intensity: +o.intensity.toFixed(3), castShadow: !!o.castShadow, distance: o.distance ?? null, visible: o.visible });
    if (o.isMesh || o.isPoints || o.isSprite) { meshes++; let v = true; for (let p = o; p; p = p.parent) if (!p.visible) v = false; if (v) visibleMeshes++; const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) matTypes[m.type] = (matTypes[m.type] ?? 0) + 1; }
  });
  let built = 0, total = 0; for (const c of g.city.chunks.values()) { total++; if (c.group) built++; }
  const byType = {}; for (const l of lights) byType[l.type] = (byType[l.type] ?? 0) + 1;
  return {
    quality: JSON.parse(localStorage.getItem('dr.settings.v1') ?? '{}').quality,
    draws: r.info.render.calls, tris: r.info.render.triangles, frameCounter: r.info.render.frame,
    programs: r.info.programs?.length, geometries: r.info.memory.geometries, textures: r.info.memory.textures,
    hudFps: hud.fps, hudDraws: hud.draws, hudTris: hud.tris, hudMem: hud.mem, hudPing: hud.ping, hudChunks: hud.chunks,
    statsText: document.querySelector('.stats')?.textContent ?? null,
    pixelRatio: r.getPixelRatio(), buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], antialias: gl.getContextAttributes().antialias,
    shadowMapEnabled: r.shadowMap.enabled, toneMapping: r.toneMapping, toneMappingExposure: r.toneMappingExposure, outputColorSpace: r.outputColorSpace,
    fog: g.scene.fog ? { type: g.scene.fog.isFogExp2 ? 'FogExp2' : 'Fog', density: g.scene.fog.density, color: g.scene.fog.color.getHexString() } : null,
    background: g.scene.background?.getHexString?.() ?? null, environment: !!g.scene.environment,
    camFar: g.camera.far, camNear: g.camera.near,
    lightsByType: byType, lightsTotal: lights.length, lightsCastingShadow: lights.filter((l) => l.castShadow).length, lightsLit: lights.filter((l) => l.intensity > 0).length,
    lights, spotPool: g.spots.length, interiorLightPool: g.city.interiorLights.length, flashLightPool: g.fx.flashes.length, interiorMeshes: g.city.interiors.size, fxMaxChunks: g.fx.MAXC,
    meshes, visibleMeshes, matTypes, chunksActive: g.city.activeChunks, chunksBuilt: built, chunksTotal: total,
    me: { x: g.me.x, z: g.me.z, h: g.me.h, vh: g.myVeh }, cam: g.camera.position.toArray().map((v) => +v.toFixed(2)),
  };
});

/** Render one frame with a detached camera and return mean sRGB + Rec.709 luma of a small patch in the centre of the view. */
export const patchAt = (page, cam, look, half = 6, fov = 30) => page.evaluate(([cam, look, half, fov]) => {
  const g = window.__dr.game; const r = g.renderer; const gl = r.getContext();
  const c = g.camera.clone(); c.fov = fov; c.near = 0.005; c.far = 2000; c.position.set(cam[0], cam[1], cam[2]); c.lookAt(look[0], look[1], look[2]); c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  r.render(g.scene, c);
  const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const n = half * 2; const buf = new Uint8Array(n * n * 4);
  gl.readPixels(Math.floor(W / 2) - half, Math.floor(H / 2) - half, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  let R = 0, G = 0, B = 0; for (let i = 0; i < n * n; i++) { R += buf[i * 4]; G += buf[i * 4 + 1]; B += buf[i * 4 + 2]; }
  R /= n * n; G /= n * n; B /= n * n;
  return { r: +R.toFixed(1), g: +G.toFixed(1), b: +B.toFixed(1), luma: +(0.2126 * R + 0.7152 * G + 0.0722 * B).toFixed(1) };
}, [cam, look, half, fov]);

/** Mean luma of the whole frame as the game camera currently renders it (plus % of pixels brighter than thresholds). */
export const frameStats = (page) => page.evaluate(() => {
  const g = window.__dr.game; const r = g.renderer; const gl = r.getContext();
  r.render(g.scene, g.camera);
  const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const buf = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  let sum = 0, b32 = 0, b96 = 0, b200 = 0, mx = 0; const hist = new Array(8).fill(0); const N = W * H;
  for (let i = 0; i < N; i++) { const l = 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2]; sum += l; if (l > 32) b32++; if (l > 96) b96++; if (l > 200) b200++; if (l > mx) mx = l; hist[Math.min(7, l >> 5)]++; }
  return { meanLuma: +(sum / N).toFixed(1), maxLuma: +mx.toFixed(0), pctAbove32: +(100 * b32 / N).toFixed(1), pctAbove96: +(100 * b96 / N).toFixed(1), pctAbove200: +(100 * b200 / N).toFixed(2), hist8: hist.map((h) => +(100 * h / N).toFixed(1)) };
});

export const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` });
export const save = (name, obj) => fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify(obj, null, 1));
