// Probe 4: in-page toggle timing (snapshot vs HUD), minimap rule in the open, alley re-measure with lamps zeroed, live quality switch at dpr 2.
import { launch, startMatch, settle, probe, shot, save, sleep } from './lib.mjs';
const browser = await launch(); const R = {};
{
  const m = await startMatch(browser, { quality: 'high' }); const { page, B, send } = m;
  const btp = async (x, z) => { B.send({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
  const atp = async (x, z) => { await send({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(450); };
  await sleep(1500); await settle(page); await page.evaluate(() => { window.__dr.game.input.enabled = true; });
  // (a) all timing taken inside the page: synthetic keydown -> first snapshot carrying the new flag -> HUD field flips
  R.toggleTiming = await page.evaluate(async () => {
    const g = window.__dr.game, hud = window.__dr.hud; const out = [];
    const flag = (bit) => !!(g.vehicles.get(g.myVeh).s.f & bit);
    for (let i = 0; i < 12; i++) {
      const code = i % 2 ? 'KeyX' : 'KeyL', bit = i % 2 ? 1 : 2, field = i % 2 ? 'engine' : 'lights'; const want = !flag(bit); const t0 = performance.now(); let tSnap = -1, tHud = -1;
      window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true })); window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
      await new Promise((res) => { const iv = setInterval(() => { const t = performance.now() - t0; if (tSnap < 0 && flag(bit) === want) tSnap = t; if (tHud < 0 && hud[field] === want) tHud = t; if ((tSnap >= 0 && tHud >= 0) || t > 5000) { clearInterval(iv); res(); } }, 4); });
      out.push({ code, lightsOnDuring: flag(2), snapMs: Math.round(tSnap), hudMs: Math.round(tHud), fps: hud.fps }); await new Promise((r) => setTimeout(r, 300));
    }
    return out;
  });
  console.log('toggleTiming', JSON.stringify(R.toggleTiming));

  // (b) minimap rule at an open spot
  await page.evaluate(() => { window.__mm = () => { const c = document.querySelector('.minimap'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 255) < 12 && Math.abs(d[i + 1] - 90) < 14 && Math.abs(d[i + 2] - 60) < 14) n++; return n; }; });
  const open = { x: 216.189, z: -89.545 };
  await send({ t: 'act', a: 'exit' }); await sleep(300); await atp(open.x, open.z); await sleep(600);
  R.minimapOpen = [];
  for (const [grow, dx] of [[0, 8], [5, 10], [6, 12], [7, 25], [7, 60]]) {
    B.send({ t: 'dbg', c: 'grow', a: grow }); await btp(open.x + dx, open.z); await sleep(800);
    R.minimapOpen.push(await page.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const b = s.players.find((q) => q.id !== s.you); return { otherHeight: +b.s.h.toFixed(2), dist: +Math.hypot(b.x - g.me.x, b.z - g.me.z).toFixed(1), lineOfSight: g.world.lineOfSight(g.me.x, 0.1, g.me.z, b.x, Math.min(b.s.h * 0.5, 15), b.z, g.destroyed), minimapRadius: Math.min(1700, Math.max(70, 50 + g.me.h * 9)), redDotPixels: window.__mm() }; }));
  }
  console.log('minimapOpen', JSON.stringify(R.minimapOpen));
  await shot(page, 'p4-minimap-giant-in-open');

  // (c) alley vs open again, interior lamps zeroed so only hemisphere + moon remain
  B.send({ t: 'dbg', c: 'grow', a: 0 }); await sleep(300); B.send({ t: 'in', s: 5, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 });
  const meas = () => page.evaluate(() => {
    const g = window.__dr.game; const r = g.renderer; const gl = r.getContext(); const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); const y = b.s.h * 0.55; const res = {};
    for (const [name, dx, dz] of [['fromNE', -0.7071, 0.7071], ['fromSW', 0.7071, -0.7071]]) {
      const saved = g.city.interiorLights.map((l) => l.intensity); g.city.interiorLights.forEach((l) => { l.intensity = 0; }); const sp = g.spots.map((l) => l.intensity); g.spots.forEach((l) => { l.intensity = 0; });
      const c = g.camera.clone(); c.fov = 30; c.near = 0.005; c.far = 2000; c.position.set(b.x + dx * 0.45, y + 0.02, b.z + dz * 0.45); c.lookAt(b.x, y, b.z); c.updateProjectionMatrix(); c.updateMatrixWorld(true); r.render(g.scene, c);
      const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; const buf = new Uint8Array(12 * 12 * 4); gl.readPixels(W / 2 - 6, H / 2 - 6, 12, 12, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      g.city.interiorLights.forEach((l, i) => { l.intensity = saved[i]; }); g.spots.forEach((l, i) => { l.intensity = sp[i]; });
      let L = 0; for (let i = 0; i < 144; i++) L += 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2]; res[name] = +(L / 144).toFixed(1);
    }
    return { at: [b.x, b.z], ...res };
  });
  R.ambientOnly = {};
  for (const [name, p] of [['open', open], ['alley', { x: -46, z: 89 }]]) { await atp(p.x - 0.7071 * 2.5, p.z + 0.7071 * 2.5); await btp(p.x, p.z); await sleep(900); await settle(page); R.ambientOnly[name] = await meas(); }
  console.log('ambientOnly', JSON.stringify(R.ambientOnly));
  R.errors1 = m.errors; B.close(); await m.ctx.close();
}
{
  // (d) live preset switch on a 2x display (what a Retina MacBook reports): which knobs move mid-match, which wait
  const m = await startMatch(browser, { quality: 'high', viewport: { width: 640, height: 360 }, dpr: 2 }); const { page, B } = m;
  await sleep(1200); await settle(page);
  const snap = async () => { const p = await probe(page); return { quality: p.quality, pixelRatio: p.pixelRatio, buffer: p.buffer, antialias: p.antialias, spotPool: p.spotPool, interiorLightPool: p.interiorLightPool, fxMaxChunks: p.fxMaxChunks, fogDensity: +p.fog.density.toFixed(5), viewRange: +(1.75 / p.fog.density).toFixed(0), camFar: p.camFar, chunksActive: p.chunksActive, draws: p.draws, tris: p.tris }; };
  R.live = { high: await snap() };
  for (const q of ['low', 'medium']) {
    await page.click('.gear'); await page.waitForSelector('text=SETTINGS'); await page.click(`.seg button:has-text("${q.toUpperCase()}")`); R.liveNote = await page.textContent('.card .dim'); await page.click('text=DONE');
    await sleep(1500); await settle(page); R.live[q + ' (switched mid-match)'] = await snap();
  }
  console.log('live', JSON.stringify(R.live), R.liveNote);
  R.errors2 = m.errors; B.close(); await m.ctx.close();
}
save('p4-misc', R); await browser.close(); console.log('done');
