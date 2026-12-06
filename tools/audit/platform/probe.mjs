import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5107'; const out = process.argv[2];
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); page.on('console', (m) => { if (m.type() === 'error') log(`[${name}] console.error:`, m.text().slice(0, 200)); }); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const h = window.__dr.hud; const v = g.vehicles.get(g.myVeh); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, speed: s.speed, draws: s.draws, tris: s.tris, fps: h.fps, hudLights: h.lights, hudEngine: h.engine, vf: v?.s?.f ?? -1, throttle: h.throttle, locked: h.pointerLocked, camYaw: g.camYaw, seq: g.seq, net: window.__dr.net.status, ping: h.ping, quality: JSON.parse(localStorage.getItem('dr.settings.v1') || '{}').quality, touch: h.touch }; });
const a = await mk('A'); const b = await mk('B', { ...devices['iPhone 13 landscape'] });
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.tap('text=READY UP');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(4000);
let sa = await st(a), sb = await st(b);
log(`[render] A desktop 1280x720 default quality: fps=${sa.fps} draws=${sa.draws} tris=${sa.tris}; B phone-emulated 844x390: fps=${sb.fps} draws=${sb.draws} tris=${sb.tris} touch=${sb.touch}`);
log(`[render] A default quality setting in localStorage: ${sa.quality ?? '(unset -> default)'}; B: ${sb.quality ?? '(unset -> default)'}`);
await a.screenshot({ path: `${out}/A-start.png` }); await b.screenshot({ path: `${out}/B-start.png` });

// ---- 1. engine / headlight toggle latency (the flaky stock check uses a fixed 400 ms wait)
await a.evaluate(() => { window.__dr.game.input.enabled = true; });
await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW');
for (let trial = 0; trial < 3; trial++) {
  const before = await st(a); const t0 = Date.now(); await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX');
  let tSnap = -1, tHud = -1; const wantL = !before.hudLights, wantE = !before.hudEngine;
  while (Date.now() - t0 < 8000 && tHud < 0) { const s = await st(a); const el = Date.now() - t0; if (tSnap < 0 && !!(s.vf & 2) === wantL && !!(s.vf & 1) === wantE) tSnap = el; if (s.hudLights === wantL && s.hudEngine === wantE) tHud = el; await a.waitForTimeout(25); }
  log(`[toggle ${trial}] pressed L+X: server flags visible in client snapshot after ${tSnap} ms, HUD shows it after ${tHud} ms (stock test reads the HUD at 400 ms); fps=${(await st(a)).fps}`);
}
// leave engine on
if (!(await st(a)).hudEngine) { await a.keyboard.press('KeyX'); await a.waitForTimeout(800); }

// ---- 2. real mouse: pointer lock, look, fire (the stock e2e sets camYaw / input.fire from script)
await a.keyboard.press('KeyE'); await a.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 8000 }); await a.waitForTimeout(500);
await a.mouse.click(640, 360); await a.waitForTimeout(600); const lock = await a.evaluate(() => document.pointerLockElement === document.getElementById('game'));
const y0 = (await st(a)).camYaw; await a.mouse.move(700, 360); await a.mouse.move(760, 360); await a.mouse.move(820, 360); await a.waitForTimeout(400); const y1 = (await st(a)).camYaw;
const mag0 = (await st(a)).snap.mg; await a.mouse.down(); await a.waitForTimeout(250); await a.mouse.up(); await a.waitForTimeout(700); const mag1 = (await st(a)).snap.mg;
log(`[mouse] click on canvas -> pointer locked=${lock}; mouse move changed camYaw by ${(y1 - y0).toFixed(3)} rad; left button: pistol mag ${mag0} -> ${mag1}`);
const p0 = await st(a); await a.keyboard.down('KeyW'); await a.waitForTimeout(1500); await a.keyboard.up('KeyW'); await a.waitForTimeout(400); const p1 = await st(a);
log(`[keyboard] W for 1.5 s on foot: predicted moved ${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(2)} m, server snapshot within ${Math.hypot(p1.snap.x - p1.x, p1.snap.z - p1.z).toFixed(3)} m of prediction`);

// ---- 3. touch (phone emulation): GAS slider, left stick while driving, USE, move stick, look, FIRE
const cdp = await b.context().newCDPSession(b); const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
const box = async (sel) => b.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, disp: getComputedStyle(e).display }; }, sel);
const vis = await b.evaluate(() => [...document.querySelectorAll('#touch .tb, #touch .t-thr')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.className.replace('tb ', '')));
log(`[touch] controls visible while driving: ${vis.join(', ')}`);
const thr = await box('.t-thr'); let s0 = await st(b);
// (a) left stick pushed fully up for 2 s (docs/CONTROLS.md says this is the throttle)
await touch('touchStart', [[150, 250]]); await touch('touchMove', [[150, 180]]); await b.waitForTimeout(2000); let s1 = await st(b); await touch('touchEnd', []);
log(`[touch] driving, LEFT STICK held up 2 s: speed ${s0.speed.toFixed(2)} -> ${s1.speed.toFixed(2)} m/s, hud.throttle=${s1.throttle}`);
// (b) GAS slider held at ~50% for 2.5 s
if (thr) { const x = thr.x + thr.w / 2, y = thr.y + thr.h * 0.5; await touch('touchStart', [[x, y]]); await b.waitForTimeout(2500); s1 = await st(b); await touch('touchEnd', []); log(`[touch] GAS slider held at 50% for 2.5 s: speed -> ${s1.speed.toFixed(2)} m/s, hud.throttle=${(+s1.throttle).toFixed(2)}`); } else log('[touch] GAS slider element not found');
await b.waitForTimeout(3000);
const use = await box('.t-use'); if (use && use.disp !== 'none') { await b.touchscreen.tap(use.x + use.w / 2, use.y + use.h / 2); await b.waitForTimeout(1200); } s0 = await st(b); log(`[touch] tap USE while driving -> vh=${s0.vh} (on foot if -1)`);
await touch('touchStart', [[150, 250]]); await touch('touchMove', [[150, 190]]); await b.waitForTimeout(1500); s1 = await st(b); await touch('touchEnd', []);
log(`[touch] on foot, left-half drag up 1.5 s: moved ${Math.hypot(s1.x - s0.x, s1.z - s0.z).toFixed(2)} m`);
const cy0 = s1.camYaw; await touch('touchStart', [[600, 150]]); for (let i = 1; i <= 6; i++) await touch('touchMove', [[600 + i * 15, 150]]); await touch('touchEnd', []); await b.waitForTimeout(300); const cy1 = (await st(b)).camYaw;
const fire = await box('.t-fire'); const m0 = (await st(b)).snap.mg; if (fire) { await touch('touchStart', [[fire.x + fire.w / 2, fire.y + fire.h / 2]]); await b.waitForTimeout(200); await touch('touchEnd', []); } await b.waitForTimeout(700); const m1 = (await st(b)).snap.mg;
log(`[touch] right-half drag changed camYaw by ${(cy1 - cy0).toFixed(3)} rad; FIRE button: pistol mag ${m0} -> ${m1}`);
await b.screenshot({ path: `${out}/B-touch-onfoot.png` });

// ---- 4. audio: is anything actually generated? (nobody can hear it here; measure the signal at the master bus)
const au = await a.evaluate(async () => { const { audio } = await import('/src/audio/Audio.ts'); if (!audio.ctx) return { ctx: null }; const an = audio.ctx.createAnalyser(); an.fftSize = 2048; audio.master.connect(an); const buf = new Float32Array(2048); const rms = () => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.sqrt(s / buf.length); };
  const state = audio.ctx.state; const idle = rms(); audio.shot('pistol', audio.lx, audio.ly, audio.lz, 300); let peak = 0; for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 15)); peak = Math.max(peak, rms()); } return { ctx: state, sampleRate: audio.ctx.sampleRate, idleRms: idle, shotPeakRms: peak, loops: audio.loops.size }; });
log(`[audio] AudioContext=${JSON.stringify(au)}`);

// ---- 5. reconnect in the real client, then try to move
sa = await st(a); const seqBefore = sa.seq; await a.evaluate(() => window.__dr.net.dropForTest()); await a.waitForTimeout(300);
await a.waitForFunction(() => window.__dr.net.status === 'online' && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 30000 }); await a.waitForTimeout(1500);
await a.evaluate(() => { window.__dr.game.input.enabled = true; }); const r0 = await st(a); await a.keyboard.down('KeyW'); await a.waitForTimeout(3000); const rMid = await st(a); await a.keyboard.up('KeyW'); await a.waitForTimeout(500); const r1 = await st(a);
log(`[reconnect] client input seq before drop=${seqBefore}, after rejoin=${r0.seq} (server lastSeq in snapshot=${r0.snap.sq}); held W 3 s: server position moved ${Math.hypot(r1.snap.x - r0.snap.x, r1.snap.z - r0.snap.z).toFixed(3)} m, client-side position moved ${Math.hypot(r1.x - r0.x, r1.z - r0.z).toFixed(3)} m (mid-hold client offset from server ${Math.hypot(rMid.x - rMid.snap.x, rMid.z - rMid.snap.z).toFixed(3)} m), alive=${!!(r1.snap.f & 1)}, vh=${r1.vh}`);
await a.screenshot({ path: `${out}/A-after-reconnect.png` });
await browser.close(); process.exit(0);
