// Live checks, part 2: ramming a pedestrian, remote audibility vs the config curve, reconciliation of an injected error,
// remote interpolation, steady-state crawl. Two browser clients + raw ws observer.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const WS = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5102'; const SERVER_WS = 'ws://localhost:2602/ws';
const out = '/tmp/claude-0/s/403591834359/scratchpad/audit/vehicles/shots'; fs.mkdirSync(out, { recursive: true });
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const mk = async (opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); await page.goto(URL); return page; };
const a = await mk(), b = await mk({ ...devices['iPhone 13 landscape'] });
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.tap('text=READY UP');
const obs = { last: null, ev: [] };
const ws = new WS(SERVER_WS); await new Promise((r) => ws.on('open', r));
ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') obs.last = m; if (m.t === 'ev') obs.ev.push({ at: Date.now(), ...m.e }); });
ws.send(JSON.stringify({ t: 'join', code, name: 'Obs' })); ws.send(JSON.stringify({ t: 'ready', v: true }));
await a.waitForSelector('.prow:not(.empty) >> nth=2'); await a.waitForTimeout(300);
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(1500);
for (const p of [a, b]) await p.evaluate(() => { window.__dr.game.input.enabled = true; });
const me = await a.evaluate(() => window.__dr.game.you), veh = await a.evaluate(() => window.__dr.game.myVeh), bob = await b.evaluate(() => window.__dr.game.you);
const sv = (i = veh) => obs.last.v.find((v) => v.i === i); const sp = (i) => obs.last.p.find((p) => p.i === i);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return Date.now() - t0; await sleep(30); } return -1; };
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);

// ---- A. ramming
const place = async (dist) => { const v = sv(); const fx = -Math.sin(v.yw), fz = -Math.cos(v.yw); await send(b, { t: 'dbg', c: 'tp', a: v.x + fx * dist, b: v.z + fz * dist }); await sleep(500); const p = sp(bob); const ex = p.x - v.x, ez = p.z - v.z; return { along: ex * fx + ez * fz, lat: -ex * fz + ez * fx, p }; };
let pl = await place(18); log('A. RAM setup: Bob on foot', JSON.stringify({ along: +pl.along.toFixed(2), lateral: +pl.lat.toFixed(2), vh: pl.p.vh, hp: pl.p.hp, h: pl.p.h }));
// A1: crawl below ramMinSpeed straight over Bob
const b0 = { x: pl.p.x, z: pl.p.z }; obs.ev.length = 0;
await a.keyboard.down('ShiftLeft'); await a.keyboard.down('KeyW');
let passed = await until(() => { const v = sv(); const fx = -Math.sin(v.yw), fz = -Math.cos(v.yw); return (sp(bob).x - v.x) * fx + (sp(bob).z - v.z) * fz < -4; }, 60000);
await a.keyboard.up('KeyW'); await a.keyboard.up('ShiftLeft');
let p = sp(bob); log(`A1. taxi crawled over Bob at ${sv().sp} m/s (below ramMinSpeed 3): passed completely after ${passed} ms; Bob hp=${p.hp}; Bob moved ${Math.hypot(p.x - b0.x, p.z - b0.z).toFixed(3)} m; dmg events=${obs.ev.filter((e) => e.k === 'dmg').length}`);
await a.keyboard.down('Space'); await sleep(1500); await a.keyboard.up('Space');
// A2: full throttle from 30 m
pl = await place(30); const b1 = { x: pl.p.x, z: pl.p.z }; obs.ev.length = 0; log('    Bob replaced', JSON.stringify({ along: +pl.along.toFixed(2), lateral: +pl.lat.toFixed(2) }));
let spAtHit = 0; const track = setInterval(() => { if (!obs.ev.some((e) => e.k === 'dmg')) spAtHit = sv().sp; }, 10);
await a.keyboard.down('KeyW'); const hit = await until(() => obs.ev.some((e) => e.k === 'dmg' || e.k === 'kill'), 30000); clearInterval(track); await sleep(300); await a.keyboard.up('KeyW');
const dmg = obs.ev.filter((e) => e.k === 'dmg'), kill = obs.ev.filter((e) => e.k === 'kill'); p = sp(bob); const pa = sp(me);
log(`A2. full-throttle ram: first dmg after ${hit} ms; taxi speed just before hit ${spAtHit} m/s; dmg events ${JSON.stringify(dmg.map((e) => ({ victim: e.i, by: e.by, amount: e.a, hpLeft: e.hp })))}; kill events ${JSON.stringify(kill.map((e) => ({ v: e.v, by: e.by, w: e.w, killerH: e.h })))}`);
log(`    expected damage = speed*6 = ${(spAtHit * 6).toFixed(0)} ; Bob alive bit=${p.f & 1} hp=${p.hp}; Bob displaced by impact ${Math.hypot(p.x - b1.x, p.z - b1.z).toFixed(3)} m; driver height now ${pa.h} m (kills ${pa.k}); taxi speed after hit ${sv().sp} (not slowed by the impact); other event kinds seen: ${[...new Set(obs.ev.map((e) => e.k))].join(',')}`);
await sleep(600); await a.screenshot({ path: `${out}/05-after-ram.png` }); await b.screenshot({ path: `${out}/06-victim-view-after-ram.png` });
await a.keyboard.down('Space'); await sleep(2500); await a.keyboard.up('Space'); await sleep(1500);

// ---- B. reconciliation of an injected prediction error
const rec = async (dx) => { await a.evaluate((dx) => { const g = window.__dr.game; window.__inj = { x0: g.veh.x, t: performance.now(), log: [] }; g.veh.x += dx; const id = setInterval(() => { window.__inj.log.push([Math.round(performance.now() - window.__inj.t), +(g.veh.x - window.__inj.x0).toFixed(3), +g.errX.toFixed(3)]); if (window.__inj.log.length > 40) clearInterval(id); }, 30); }, dx); await sleep(2500); return a.evaluate(() => window.__inj.log.filter((_, i) => i < 3 || i % 6 === 0)); };
log('B. RECONCILIATION (taxi at rest; inject an error into the predicted x; rows = [ms, predicted x error, visual blend offset errX])');
log('   +3 m:', JSON.stringify(await rec(3)));
log('   +20 m:', JSON.stringify(await rec(20)));

// ---- C. remote audibility vs CONFIG curve: Bob (listener) parked on foot, Alice drives past
await until(() => (sp(bob).f & 1) === 1, 8000); await sleep(500);
{ const v = sv(); const fx = -Math.sin(v.yw), fz = -Math.cos(v.yw); await send(b, { t: 'dbg', c: 'tp', a: v.x + fx * 40 + fz * 6, b: v.z + fz * 40 - fx * 6 }); await sleep(1200); }
const hear = async (label) => { const r = await b.evaluate(async (id) => { const m = await import('/src/audio/Audio.ts'); const sh = await import('/@fs/home/user/boise_shoothouss/shared/src/index.ts').catch(() => null); const A = m.audio, g = window.__dr.game; const L = A.loops.get(id); const v = g.vehicles.get(id); const cam = g.camera.position; const d = Math.hypot(v.x - cam.x, 0.8 - cam.y, v.z - cam.z); return { ctx: A.ctx?.state, d: +d.toFixed(1), speed: v.s.sp, engine: !!(v.s.f & 1), outGain: L ? +L.gain.gain.value.toFixed(4) : null, occl: L ? L.occl : null, hasShared: !!sh }; }, veh);
  const curve = [[0, 0], [0.5, 5], [3, 18], [10, 90], [25, 400], [53.64, 2600]]; const s = Math.abs(r.speed); let R = curve[curve.length - 1][1]; for (let i = 1; i < curve.length; i++) if (s <= curve[i][0]) { const t = (s - curve[i - 1][0]) / (curve[i][0] - curve[i - 1][0]); R = curve[i - 1][1] + t * (curve[i][1] - curve[i - 1][1]); break; }
  R = Math.max(r.engine ? 14 : 0, R); const k = Math.max(0, 1 - r.d / Math.max(R, 1)); const exp = (r.engine || s > 0.15) ? k * k * (r.occl ?? 1) * 0.8 : 0;
  log(`   ${label}: listener distance ${r.d} m, taxi speed ${r.speed} m/s, engine ${r.engine}, audible radius from config ${R.toFixed(0)} m -> expected gain ${exp.toFixed(4)}, actual loop gain ${r.outGain} (occlusion factor ${r.occl})`); };
log('C. REMOTE AUDIBILITY (Bob listening to Alice\'s taxi; gain = (1-d/R)^2 * occlusion * 0.8)');
await hear('idle, engine on');
await a.keyboard.press('KeyX'); await until(() => (sv().f & 1) === 0); await sleep(900); await hear('engine off, stationary');
await a.keyboard.press('KeyX'); await until(() => (sv().f & 1) === 1); await sleep(600);
await a.keyboard.down('ShiftLeft'); await a.keyboard.down('KeyW'); await sleep(4000); await hear('crawling toward listener'); await a.keyboard.up('ShiftLeft');
await sleep(1200); await hear('accelerating'); await sleep(900); await hear('accelerating'); await sleep(900); await hear('accelerating/passing');
// ---- D. remote interpolation: where does Bob's client draw the moving taxi relative to the server's latest position?
const rv = await b.evaluate((id) => { const g = window.__dr.game; const v = g.vehicles.get(id); return { rx: v.x, rz: v.z, sx: v.s.x, sz: v.s.z, yaw: v.s.yw, sp: v.s.sp, buf: v.buf.length }; }, veh);
{ const fx = -Math.sin(rv.yaw), fz = -Math.cos(rv.yaw); const along = (rv.rx - rv.sx) * fx + (rv.rz - rv.sz) * fz; log(`D. REMOTE INTERPOLATION: Bob draws Alice's taxi ${along.toFixed(2)} m ${along <= 0 ? 'behind' : 'AHEAD of'} the newest snapshot it holds (speed ${rv.sp} m/s -> ${(Math.abs(along) / Math.max(0.01, Math.abs(rv.sp)) * 1000).toFixed(0)} ms in the past; CONFIG.interpDelayMs=110), buffer ${rv.buf} samples`); }
await a.keyboard.up('KeyW'); await a.keyboard.down('Space'); await sleep(3000); await a.keyboard.up('Space');
// ---- E. steady-state crawl
await a.mouse.move(640, 360); for (let i = 0; i < 20; i++) await a.mouse.wheel(0, 120);
await a.keyboard.down('KeyW'); await sleep(9000); let q = await a.evaluate(() => ({ thr: window.__dr.game.input.throttle, lim: window.__dr.game.input.throttleLimit, mph: window.__dr.hud.speedMph })); log(`E. STEADY CRAWL wheel-min: throttle ${q.thr.toFixed(4)} -> server speed ${sv().sp} m/s (HUD ${q.mph.toFixed(2)} mph)`);
await a.keyboard.down('ShiftLeft'); await sleep(7000); q = await a.evaluate(() => ({ thr: window.__dr.game.input.throttle, mph: window.__dr.hud.speedMph, hudText: document.querySelector('.speed')?.textContent })); log(`   wheel-min + Shift: throttle ${q.thr.toFixed(5)} -> server speed ${sv().sp} m/s (HUD "${q.hudText}")`);
await a.keyboard.up('ShiftLeft'); await a.keyboard.up('KeyW');
ws.close(); await browser.close();
