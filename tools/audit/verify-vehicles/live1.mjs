// Live skeptic checks: 2 independent desktop browser clients against my own server (2622) / vite (5122).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-vehicles/shots'; fs.mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:5122';
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const mk = async (name) => {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: 'low' })); } catch {} });
  const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page;
};
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const h = window.__dr.hud; return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, speed: s.speed, cam: s.cam, hud: { fps: h.fps, ping: h.ping, engine: h.engine, lights: h.lights, speedMph: h.speedMph, throttle: h.throttle, inVehicle: h.inVehicle, feed: h.feed.map((f) => f.text + ' | ' + (f.sub ?? '')) }, veh: [...g.vehicles.values()].map((v) => ({ id: v.id, s: v.s, x: v.x, z: v.z })), thrLimit: g.input.throttleLimit }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = async (name, fn) => { log(`\n=== ${name} ===`); try { await fn(); } catch (e) { log('SECTION ERROR:', e.message.split('\n')[0]); } };

const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await sleep(2500);
let sa = await st(a), sb = await st(b); const vidA = sa.vh;
log(`start: A vh=${sa.vh} h=${sa.h} fps=${sa.hud.fps} ping=${sa.hud.ping} | B vh=${sb.vh} fps=${sb.hud.fps}; vehicles in snapshot=${sa.veh.length}`);

await section('L2. mouse wheel / trackpad throttle limiter (Input.ts:32-36)', async () => {
  await a.mouse.move(320, 180);
  const lim = async () => (await st(a)).thrLimit;
  log('initial limit', await lim());
  await a.mouse.wheel(0, 100); await sleep(150); log('after ONE mouse-wheel notch down (deltaY=100):', await lim());
  await a.mouse.wheel(0, -100); await sleep(150); log('after one notch up:', await lim());
  // a MacBook trackpad two-finger swipe = a burst of small-delta wheel events
  for (let i = 0; i < 20; i++) await a.mouse.wheel(0, 3); await sleep(200); log('after a trackpad-style swipe down (20 events of deltaY=3, 60 px total):', await lim());
  for (let i = 0; i < 20; i++) await a.mouse.wheel(0, -3); await sleep(200); log('after the same swipe up:', await lim());
  for (let i = 0; i < 6; i++) await a.mouse.wheel(4, 0); await sleep(200); log('after 6 purely HORIZONTAL wheel events (deltaX=4, deltaY=0):', await lim());
  // hold W: what throttle is actually sent with that limit?
  await a.keyboard.down('KeyW'); await sleep(600); const s = await st(a); await a.keyboard.up('KeyW'); log(`W held with that limit: input throttle=${s.hud.throttle.toFixed(4)} speed=${s.speed.toFixed(3)} m/s`);
  for (let i = 0; i < 20; i++) await a.mouse.wheel(0, -100); await sleep(200); log('restored limit:', await lim());
});

await section('L3. engine / headlight toggles: does the HUD ALWAYS converge, and does the other client agree?', async () => {
  for (let t = 0; t < 4; t++) {
    const before = (await st(a)).hud; const t0 = Date.now();
    await a.keyboard.press('KeyL');
    const okL = await a.waitForFunction((v) => window.__dr.hud.lights === v, !before.lights, { timeout: 8000 }).then(() => true, () => false); const tL = Date.now() - t0;
    const mid = (await st(a)).hud; const t1 = Date.now();
    await a.keyboard.press('KeyX');
    const okX = await a.waitForFunction((v) => window.__dr.hud.engine === v, !before.engine, { timeout: 8000 }).then(() => true, () => false); const tX = Date.now() - t1;
    await sleep(700); const after = (await st(a)).hud; const onB = (await st(b)).veh.find((v) => v.id === vidA).s.f;
    log(`trial ${t}: before eng=${before.engine} lights=${before.lights} | L -> lights=${mid.lights} eng=${mid.engine} (hud converged=${okL} in ${tL} ms) | X -> eng=${after.engine} lights=${after.lights} (converged=${okX} in ${tX} ms) | flags seen by client B=${onB} (1=engine,2=lights)`);
  }
  // leave: engine on, lights off
  const h = (await st(a)).hud; if (!h.engine) await a.keyboard.press('KeyX'); if (h.lights) await a.keyboard.press('KeyL'); await sleep(1200); const f = (await st(a)).hud; log(`reset -> engine=${f.engine} lights=${f.lights}`);
});

const measure = (p, ms = 700) => p.evaluate(async (ms) => {
  const { audio } = await import('/src/audio/Audio.ts');
  if (!audio.ctx) return { err: 'no AudioContext' };
  if (!window.__an) { const an = audio.ctx.createAnalyser(); an.fftSize = 32768; an.smoothingTimeConstant = 0; audio.eng.connect(an); const z = audio.ctx.createGain(); z.gain.value = 0; an.connect(z); z.connect(audio.ctx.destination); window.__an = an; }
  await new Promise((r) => setTimeout(r, ms));
  const an = window.__an; const t = new Float32Array(an.fftSize); an.getFloatTimeDomainData(t); let s = 0; for (const v of t) s += v * v; const rms = Math.sqrt(s / t.length);
  const f = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(f); let bi = 1; for (let i = 2; i < f.length; i++) if (f[i] > f[bi]) bi = i;
  const hz = audio.ctx.sampleRate / an.fftSize;
  return { state: audio.ctx.state, t: +audio.ctx.currentTime.toFixed(2), rms: +rms.toFixed(5), peakHz: +(bi * hz).toFixed(1), peakDb: +f[bi].toFixed(1), speed: +window.__dr.game.debugState().speed.toFixed(2),
    loops: [...audio.loops.entries()].map(([id, L]) => ({ id, out: +L.gain.gain.value.toFixed(4), oscHz: +L.osc.frequency.value.toFixed(1), eng: +L.engGain.gain.value.toFixed(3), tyre: +L.tyreGain.gain.value.toFixed(3) })) };
}, ms);

await section('L4. engine audio: is a SIGNAL actually produced on the engine bus, and does it change with speed?', async () => {
  log('A idle, engine on :', JSON.stringify(await measure(a)));
  await a.keyboard.down('KeyW'); await sleep(2200); log('A accelerating     :', JSON.stringify(await measure(a, 700))); await sleep(600); log('A faster           :', JSON.stringify(await measure(a, 700)));
  await a.keyboard.up('KeyW'); await a.keyboard.down('Space'); await sleep(2500); await a.keyboard.up('Space');
  await a.keyboard.press('KeyX'); await sleep(1500); log('A stopped, eng OFF :', JSON.stringify(await measure(a))); await a.keyboard.press('KeyX'); await sleep(800);
});

await section('L5. driver client stalls (page frozen, socket still open) while the taxi is moving', async () => {
  await a.keyboard.down('KeyW'); await sleep(3500);
  const cdp = await a.context().newCDPSession(a);
  const pre = (await st(b)).veh.find((v) => v.id === vidA).s;
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await sleep(1200); const f1 = await st(b); const v1 = f1.veh.find((v) => v.id === vidA).s; await sleep(3000); const f2 = await st(b); const v2 = f2.veh.find((v) => v.id === vidA).s;
  const pa = f2.players.find((p) => p.id === sa.you).s;
  log(`before freeze (seen by B): sp=${pre.sp}. 1.2 s after freeze: pos=(${v1.x},${v1.z}) sp=${v1.sp}; 4.2 s after: pos=(${v2.x},${v2.z}) sp=${v2.sp}; moved ${Math.hypot(v2.x - v1.x, v2.z - v1.z).toFixed(3)} m in 3 s; A flags=${pa.f} (32=connected bit ${pa.f & 32 ? 'SET' : 'clear'}), driver=${v2.dr}`);
  // B walks into the stationary car (test hook teleport)
  const hp0 = f2.snap.hp; await send(b, { t: 'dbg', c: 'tp', a: v2.x + 0.4, b: v2.z }); await sleep(1500); const f3 = await st(b);
  const pa3 = f3.players.find((p) => p.id === sa.you).s;
  log(`B teleported onto the frozen car: B hp ${hp0} -> ${f3.snap.hp}, alive=${!!(f3.snap.f & 1)}, deaths=${f3.snap.d}; A height ${pa.h} -> ${pa3.h}, A kills=${pa3.k}; feed=${JSON.stringify(f3.hud.feed)}`);
  await b.screenshot({ path: `${OUT}/frozen-car-kill-B-view.png` });
  await cdp.send('Page.setWebLifecycleState', { state: 'active' }); await a.keyboard.up('KeyW'); await a.keyboard.down('Space'); await sleep(2500); await a.keyboard.up('Space');
});

await section('L6. audibility at giant scale: listener is the chase camera', async () => {
  await b.waitForFunction(() => !!(window.__dr.game.debugState().snap.f & 1), null, { timeout: 10000 }); await b.mouse.click(320, 180); await b.keyboard.press('KeyR');
  const car = (await st(b)).veh.find((v) => v.id === vidA).s;
  const probe = async (k) => {
    await send(b, { t: 'dbg', c: 'grow', a: k }); await send(b, { t: 'dbg', c: 'tp', a: car.x + 3, b: car.z + 3 }); await sleep(2500);
    const r = await b.evaluate(async (vid) => { const { audio } = await import('/src/audio/Audio.ts'); const g = window.__dr.game; const v = g.vehicles.get(vid); const L = audio.loops.get(vid); const c = g.camera.position; return { h: g.me.h, ctx: audio.ctx?.state, camDist: +Math.hypot(v.x - c.x, 0.8 - c.y, v.z - c.z).toFixed(2), playerDist: +Math.hypot(v.x - g.me.x, v.z - g.me.z).toFixed(2), flags: v.s.f, sp: v.s.sp, loopGain: L ? +L.gain.gain.value.toFixed(4) : null }; }, vidA);
    log(`listener h=${r.h.toFixed(2)} m, ${r.playerDist} m from an idling taxi (engine flag ${r.flags & 1}, sp ${r.sp}): camera is ${r.camDist} m away, idle radius 14 m -> engine loop gain ${r.loopGain} (ctx ${r.ctx})`);
  };
  await probe(0); await probe(4); await probe(8);
});

await browser.close();
