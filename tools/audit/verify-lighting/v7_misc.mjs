// Skeptic probe 7: (a) FPS counter above/below its 10 fps floor, (b) local simulation speed vs frame rate, (c) fog/view snap on leaving the taxi,
// (d) independent alley-vs-open ambient check at a different alley than the prior auditor's.
import { launch, startMatch, settle, save, sleep, shot } from './lib.mjs';
const browser = await launch(); const out = {};
const realFps = (page, ms = 4000) => page.evaluate((ms) => new Promise((res) => { const ts = []; const t0 = performance.now(); const f = (t) => { ts.push(t); if (performance.now() - t0 < ms) requestAnimationFrame(f); else { res({ realFps: +(1000 * (ts.length - 1) / (ts.at(-1) - ts[0])).toFixed(2), hudFps: window.__dr.hud.fps, stats: document.querySelector('.stats')?.textContent }); } }; requestAnimationFrame(f); }), ms);
// ---- (a) tiny viewport on LOW so software GL can exceed 10 fps: does the HUD number track the real one there?
{ const { page, B, ctx, send } = await startMatch(browser, { quality: 'low', viewport: { width: 256, height: 144 } }); await sleep(2500);
  out.fpsTiny = { viewport: '256x144 low, in taxi', ...(await realFps(page)) };
  await send({ t: 'dbg', c: 'tp', a: 216.189, b: -89.545 }); await sleep(600); await settle(page); out.fpsTinyFoot = { viewport: '256x144 low, on foot', ...(await realFps(page)) };
  console.log('fpsTiny', JSON.stringify(out.fpsTiny), JSON.stringify(out.fpsTinyFoot));
  // (b1) walk for 4 s of wall-clock time at this (higher) frame rate; distance is read from the SERVER's snapshots as received by B
  const walk = async (page, B, label) => { await page.evaluate(() => { const g = window.__dr.game; g.input.enabled = true; g.camYaw = 0.6; }); const you = await page.evaluate(() => window.__dr.game.debugState().you); const pos = () => { const p = B.lastSnap.p.find((q) => q.i === you); return [p.x, p.z]; };
    await page.keyboard.down('KeyW'); await sleep(1500); const p0 = pos(); const t0 = Date.now(); const fpsP = realFps(page, 4000); await sleep(4000); const p1 = pos(); const secs = (Date.now() - t0) / 1000; await page.keyboard.up('KeyW'); const f = await fpsP;
    const speed = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / secs; const expected = 4.6 * Math.pow(0.1524 / 1.7, 0.62); return { label, realFps: f.realFps, hudFps: f.hudFps, serverSideSpeedMps: +speed.toFixed(3), configSpeedMps: +expected.toFixed(3), fractionOfConfigSpeed: +(speed / expected).toFixed(2) }; };
  out.walkTiny = await walk(page, B, '256x144 low'); console.log('walkTiny', JSON.stringify(out.walkTiny)); B.close(); await ctx.close();
  // ---- main session at 1280x720 high
  const m = await startMatch(browser, { quality: 'high' }); const pg = m.page; await sleep(2500);
  // (c) fog / view range at the instant of leaving the taxi
  const fog = () => pg.evaluate(() => { const g = window.__dr.game; return { vh: g.myVeh, fogDensity: +g.scene.fog.density.toFixed(5), viewRangeM: Math.round(1.75 / g.scene.fog.density), activeChunks: g.city.activeChunks }; });
  const f0 = await fog(); await m.send({ t: 'act', a: 'exit' }); await pg.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 20000 });
  const f1 = await pg.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => { const g = window.__dr.game; res({ vh: g.myVeh, fogDensity: +g.scene.fog.density.toFixed(5), viewRangeM: Math.round(1.75 / g.scene.fog.density), activeChunks: g.city.activeChunks }); }))));
  out.fogSnap = { inTaxi: f0, twoFramesAfterExit: f1 }; console.log('fogSnap', JSON.stringify(out.fogSnap));
  // (b2) same walk at 1280x720 high
  await m.send({ t: 'dbg', c: 'tp', a: 216.189, b: -89.545 }); await sleep(600); await settle(pg);
  out.walkBig = await walk(pg, m.B, '1280x720 high'); console.log('walkBig', JSON.stringify(out.walkBig));
  // (d) alley vs open, ambient only. Find my own spots from the collision world.
  const spots = await pg.evaluate(() => { const w = window.__dr.game.world; const none = new Set(); const dirs = [[1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071], [0, -1], [0.7071, -0.7071]];
    const ray = (x, z, d) => { const h = w.raycast(x, 0.1, z, d[0], 0, d[1], 60, none); return h.kind === 'building' ? { t: h.t, hgt: w.buildings[h.id].h } : { t: 60, hgt: 0 }; };
    let alley = null, open = null;
    for (let x = -420; x <= 420 && !(alley && open); x += 3) for (let z = -420; z <= 420; z += 3) { if (w.buildingAt(x, z, none)) continue; const r = dirs.map((d) => ray(x, z, d));
      if (!alley && Math.hypot(x + 46, z - 89) > 60) for (const [i, j] of [[0, 4], [2, 6]]) if (r[i].t < 2.2 && r[j].t < 2.2 && r[i].t > 0.6 && r[j].t > 0.6 && r[i].hgt > 12 && r[j].hgt > 12) { const along = r[(i + 2) % 8].t > 4 && r[(j + 2) % 8].t > 4; if (along) alley = { x, z, wallDist: [+r[i].t.toFixed(2), +r[j].t.toFixed(2)], wallHeights: [r[i].hgt, r[j].hgt], axis: i === 0 ? 'walls on +x/-x' : 'walls on +z/-z', all: r.map((q) => +q.t.toFixed(1)) }; }
      if (!open && Math.hypot(x - 216, z + 89.5) > 80 && r.every((q) => q.t >= 40)) open = { x, z, all: r.map((q) => q.t) }; }
    return { alley, open }; });
  out.spots = spots; console.log('spots', JSON.stringify(spots));
  const measure = async (sp, axisAlong) => { // B stands at the spot, A (the renderer) 2 m away along the free axis so the chunk + nearest interiors are the real ones for that place
    m.B.send({ t: 'dbg', c: 'tp', a: sp.x, b: sp.z }); await m.send({ t: 'dbg', c: 'tp', a: sp.x + axisAlong[0] * 2, b: sp.z + axisAlong[1] * 2 }); await sleep(900); for (let i = 1; i <= 4; i++) { m.B.send({ t: 'in', s: 1000 + i + Math.floor(Math.random() * 1e6), mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 }); await sleep(80); } await settle(pg); await sleep(600);
    return pg.evaluate(() => { const g = window.__dr.game; const r = g.renderer, gl = r.getContext(); const s = g.debugState(); const b = s.players.find((p) => p.id !== s.you); const V = g.camera.position.constructor;
      const extra = [...g.city.interiorLights, ...g.spots, ...g.fx.flashes.map((f) => f.l)]; const lum = (cam, look, zero) => { const saved = extra.map((l) => l.intensity); if (zero) extra.forEach((l) => (l.intensity = 0)); const c = g.camera.clone(); c.fov = 8; c.near = 0.005; c.far = 2000; c.position.set(...cam); c.lookAt(...look); c.updateProjectionMatrix(); c.updateMatrixWorld(true); r.render(g.scene, c); extra.forEach((l, i) => (l.intensity = saved[i]));
        const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, n = 10; const buf = new Uint8Array(n * n * 4); gl.readPixels((W >> 1) - 5, (H >> 1) - 5, n, n, gl.RGBA, gl.UNSIGNED_BYTE, buf); let R = 0, G = 0, Bq = 0; for (let i = 0; i < n * n; i++) { R += buf[i * 4]; G += buf[i * 4 + 1]; Bq += buf[i * 4 + 2]; } return +((0.2126 * R + 0.7152 * G + 0.0722 * Bq) / (n * n)).toFixed(1); };
      const res = { at: [+b.x.toFixed(2), +b.z.toFixed(2)], bodyAmbientOnly: [], bodyAsRendered: [], interiorLightsOn: g.city.interiorLights.filter((l) => l.intensity > 0).map((l) => ({ dist: +Math.hypot(l.position.x - b.x, l.position.z - b.z).toFixed(1), range: +l.distance.toFixed(1) })) };
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; const cam = [b.x + Math.cos(a) * 0.45, 0.09, b.z + Math.sin(a) * 0.45]; res.bodyAmbientOnly.push(lum(cam, [b.x, 0.085, b.z], true)); res.bodyAsRendered.push(lum(cam, [b.x, 0.085, b.z], false)); }
      res.topAmbientOnly = lum([b.x + 0.001, 0.6, b.z], [b.x, 0.15, b.z], true); res.groundAmbientOnly = lum([b.x + 0.3, 0.5, b.z + 0.3], [b.x + 0.3, 0, b.z + 0.3001], true); res.groundAsRendered = lum([b.x + 0.3, 0.5, b.z + 0.3], [b.x + 0.3, 0, b.z + 0.3001], false); return res; }); };
  if (spots.alley && spots.open) { const ax = spots.alley.axis.startsWith('walls on +x') ? [0, 1] : [1, 0]; out.alley = await measure(spots.alley, ax); await shot(pg, 'v7-alley-view'); out.open = await measure(spots.open, [1, 0]); await shot(pg, 'v7-open-view');
    console.log('alley', JSON.stringify(out.alley)); console.log('open', JSON.stringify(out.open)); }
  save('v7-misc', out); m.B.close(); }
await browser.close(); console.log('done');
