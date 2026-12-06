// Browser skeptic probes (one desktop Chromium page + a test bot). Usage: NODE_PATH=$(npm root -g) node probe.mjs <section> [outDir]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const sec = process.argv[2] ?? 'all'; const out = process.argv[3] ?? '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-platform/out/probe'; fs.mkdirSync(out, { recursive: true });
const URL = process.env.CLIENT_URL ?? 'http://localhost:5127';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const log = (...a) => console.log(...a);
async function page(quality, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...extra });
  await ctx.addInitScript((q) => { try { if (!localStorage.getItem('dr.settings.v1')) localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: q, showStats: true })); } catch {} }, quality);
  const p = await ctx.newPage(); p.errors = []; p.on('pageerror', (e) => { p.errors.push(e.message); log('  PAGE ERROR', e.message); }); await p.goto(URL); return p;
}
async function solo(p, name = 'Probe') {
  await p.fill('.inp', name); await p.click('text=CREATE LOBBY'); await p.waitForSelector('[data-testid=code]');
  await p.click('text=+ TEST BOT'); await p.waitForSelector('.tag.bot'); await p.click('text=START GAME');
  await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 }); await p.waitForTimeout(2500);
}
const realFps = (p, ms = 5000) => p.evaluate((ms) => new Promise((res) => { let n = 0; const t0 = performance.now(); let last = t0; const dts = []; const f = (t) => { n++; dts.push(t - last); last = t; if (performance.now() - t0 < ms) requestAnimationFrame(f); else { dts.shift(); dts.sort((a, b) => a - b); res({ frames: n, ms: performance.now() - t0, fps: n / ((performance.now() - t0) / 1000), p50: dts[dts.length >> 1], p95: dts[Math.floor(dts.length * 0.95)], max: dts[dts.length - 1] }); } }; requestAnimationFrame(f); }), ms);
const gfx = (p) => p.evaluate(() => { const g = window.__dr.game; const r = g.renderer; const gl = r.getContext(); const s = g.debugState(); return { pixelRatio: r.getPixelRatio(), buf: [gl.drawingBufferWidth, gl.drawingBufferHeight], antialias: gl.getContextAttributes().antialias, spots: g.spots.length, cityQ: g.city?.q, draws: s.draws, tris: s.tris, hudFps: window.__dr.hud.fps, stats: document.querySelector('.stats')?.textContent ?? null, geo: r.info.memory.geometries, tex: r.info.memory.textures, programs: r.info.programs?.length, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, speed: s.speed }; });

if (sec === 'fps' || sec === 'all') {
  // Is the HUD "FPS" number a measurement? Compare with a requestAnimationFrame count in the same page over the same seconds.
  for (const q of ['high', 'medium', 'low']) {
    const p = await page(q); await solo(p); const r = await realFps(p, 6000); const g = await gfx(p);
    log(`[fps] preset ${q}: real rAF rate ${r.fps.toFixed(1)} fps (frame time p50 ${r.p50.toFixed(0)} ms, p95 ${r.p95.toFixed(0)} ms, max ${r.max.toFixed(0)} ms) | HUD says "${g.stats}" (hud.fps=${g.hudFps})`);
    log(`[quality] preset ${q}: pixelRatio ${g.pixelRatio} buffer ${g.buf.join('x')} antialias ${g.antialias} spotlights ${g.spots} city.q ${JSON.stringify(g.cityQ)} draws ${g.draws} tris ${g.tris}`);
    if (q === 'high') {
      // switch preset mid-match the way the in-game Settings panel does (setSettings in client/src/config/settings.ts)
      await p.evaluate(async () => { const m = await import('/src/config/settings.ts'); m.setSettings({ quality: 'low' }); }); await p.waitForTimeout(2500); const g2 = await gfx(p);
      log(`[quality] high -> low switched MID-MATCH: pixelRatio ${g2.pixelRatio} buffer ${g2.buf.join('x')} antialias ${g2.antialias} spotlights ${g2.spots} city.q ${JSON.stringify(g2.cityQ)} draws ${g2.draws} tris ${g2.tris}`);
      await send(p, { t: 'lobby' }); await p.waitForSelector('[data-testid=code]'); await p.click('text=START GAME'); await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 }); await p.waitForTimeout(2500); const g3 = await gfx(p);
      log(`[quality] ... after the NEXT match start (still 'low'): pixelRatio ${g3.pixelRatio} antialias ${g3.antialias} spotlights ${g3.spots} city.q ${JSON.stringify(g3.cityQ)} draws ${g3.draws} tris ${g3.tris}`);
    }
    await p.screenshot({ path: `${out}/quality-${q}.png` });
    await p.context().close();
  }
}

if (sec === 'move' || sec === 'all') {
  // Does movement speed depend on the client's frame rate? The server only steps a player when an input arrives (match.ts:364).
  const p = await page('low'); await solo(p);
  await p.evaluate(() => { const n = window.__dr.net; window.__cnt = { in: 0 }; const o = n.send.bind(n); n.send = (m) => { if (m.t === 'in') window.__cnt.in++; return o(m); }; });
  await p.keyboard.press('KeyE'); await p.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 10000 }); await send(p, { t: 'dbg', c: 'tp', a: -300, b: -223 }); await p.waitForTimeout(1500);
  const cdp = await p.context().newCDPSession(p);
  for (const rate of [1, 4]) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate }); await p.waitForTimeout(1500);
    const s0 = await st(p); await p.evaluate(() => { window.__cnt.in = 0; window.__t0 = performance.now(); }); const fpsP = realFps(p, 5000);
    await p.keyboard.down('KeyW'); await p.waitForTimeout(5000); await p.keyboard.up('KeyW'); const r = await fpsP; const el = await p.evaluate(() => performance.now() - window.__t0); const sent = await p.evaluate(() => window.__cnt.in); await p.waitForTimeout(1200);
    const s1 = await st(p); const d = Math.hypot(s1.snap.x - s0.snap.x, s1.snap.z - s0.snap.z); const speed = 4.6 * Math.pow(s0.h / 1.7, 0.62);
    log(`[move] CPU throttle x${rate}: real ${r.fps.toFixed(1)} fps (p50 frame ${r.p50.toFixed(0)} ms); W held ${(el / 1000).toFixed(2)} s; inputs sent ${sent} (${(sent / el * 1000).toFixed(1)}/s, 30/s needed); server moved the player ${d.toFixed(2)} m; at run speed ${speed.toFixed(3)} m/s that time should give ${(speed * 5).toFixed(2)} m -> ${(d / (speed * 5) * 100).toFixed(0)}% of real-time speed`);
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await p.context().close();
}

if (sec === 'wheel' || sec === 'all') {
  // Mouse wheel handling (Input.ts:34-38): one action per wheel EVENT. A trackpad / Magic Mouse scroll gesture is dozens of small events.
  const p = await page('low'); await solo(p);
  await p.evaluate(() => { const n = window.__dr.net; window.__w = []; const o = n.send.bind(n); n.send = (m) => { if (m.t === 'act') window.__w.push(m.a + (m.v ?? '')); return o(m); }; });
  await p.mouse.move(640, 360);
  const lim0 = await p.evaluate(() => window.__dr.game.input.throttleLimit);
  for (let i = 0; i < 30; i++) await p.mouse.wheel(0, 3); await p.waitForTimeout(400);
  const lim1 = await p.evaluate(() => window.__dr.game.input.throttleLimit);
  await p.keyboard.down('KeyW'); await p.waitForTimeout(3000); const sp = (await st(p)).speed; const thr = await p.evaluate(() => window.__dr.hud.throttle); await p.keyboard.up('KeyW');
  log(`[wheel] driving: 30 small wheel events (deltaY=3 each, one two-finger swipe): throttleLimit ${lim0} -> ${lim1}; then W held 3 s -> hud.throttle ${thr}, speed ${sp.toFixed(2)} m/s (full throttle reaches >20 m/s in 3 s)`);
  await p.keyboard.press('KeyE'); await p.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 10000 }); await p.waitForTimeout(500); await p.evaluate(() => { window.__w.length = 0; });
  for (let i = 0; i < 30; i++) await p.mouse.wheel(0, 3); await p.waitForTimeout(600);
  const acts = await p.evaluate(() => window.__w.slice()); const w = (await st(p)).snap.w;
  log(`[wheel] on foot: the same 30 small wheel events sent ${acts.length} messages: ${acts.filter((a) => a.startsWith('weapon')).length} weapon switches (${[...new Set(acts)].join(',')}); weapon index now ${w}`);
  await p.context().close();
}

if (sec === 'mem' || sec === 'all') {
  // GPU/JS memory across rematches: Game.teardown() (Game.ts:107-113) disposes the city and the characters only.
  const p = await page('low'); await solo(p); const rows = [];
  for (let i = 0; i < 6; i++) {
    const g = await gfx(p); rows.push(g); log(`[mem] match #${i + 1}: geometries ${g.geo} textures ${g.tex} programs ${g.programs} JS heap ${g.heapMB} MB scene children ${await p.evaluate(() => window.__dr.game.scene.children.length)}`);
    if (i === 5) break;
    await send(p, { t: 'lobby' }); await p.waitForSelector('[data-testid=code]'); await p.waitForTimeout(300); await p.click('text=START GAME');
    await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 }); await p.waitForTimeout(3000);
  }
  log(`[mem] growth over 5 rematches: geometries +${rows[5].geo - rows[0].geo}, textures +${rows[5].tex - rows[0].tex}, heap ${rows[0].heapMB} -> ${rows[5].heapMB} MB; page errors: ${p.errors.length}`);
  await p.context().close();
}

if (sec === 'menu' || sec === 'all') {
  const p = await page('low'); const foot = await p.textContent('.foot').catch(() => null); const dr = await p.evaluate(() => Object.keys(window.__dr ?? {}));
  log(`[menu] data attribution on main menu: ${JSON.stringify(foot)}; window.__dr exposes: ${dr.join(',')}`); await p.context().close();
}
await browser.close();
