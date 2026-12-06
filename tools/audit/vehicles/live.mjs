// Live checks of vehicle features through two real browser clients + a raw ws observer. Read-only on the repo.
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
const obs = { last: null, you: -1 };
const ws = new WS(SERVER_WS); await new Promise((r) => ws.on('open', r));
ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') obs.last = m; if (m.t === 'joined') obs.you = m.you; });
ws.send(JSON.stringify({ t: 'join', code, name: 'Obs' })); ws.send(JSON.stringify({ t: 'ready', v: true }));
await a.waitForSelector('.prow:not(.empty) >> nth=2'); await a.waitForTimeout(300);
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(1500);
await a.evaluate(() => { window.__dr.game.input.enabled = true; });
const S = (p) => p.evaluate(() => { const g = window.__dr.game, h = window.__dr.hud; const v = g.vehicles.get(g.myVeh); return { you: g.you, myVeh: g.myVeh, pred: { x: g.veh.x, z: g.veh.z, yaw: g.veh.yaw, sp: g.veh.speed }, srv: v ? { x: v.s.x, z: v.s.z, yaw: v.s.yw, sp: v.s.sp, f: v.s.f, dr: v.s.dr } : null, err: Math.hypot(g.errX, g.errZ), pending: g.pending.length, hud: { inVehicle: h.inVehicle, mph: h.speedMph, engine: h.engine, lights: h.lights, throttle: h.throttle, canEnter: h.canEnter, tooBig: h.tooBig, fps: h.fps, ping: h.ping }, h: g.me.h, thrLimit: g.input.throttleLimit, inThr: g.input.throttle }; });
const srvVeh = (i) => obs.last.v.find((v) => v.i === i);
const srvP = (i) => obs.last.p.find((p) => p.i === i);
const until = async (fn, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return Date.now() - t0; await new Promise((r) => setTimeout(r, 50)); } return -1; };

let s = await S(a); const me = s.you, veh = s.myVeh;
log('1. START', JSON.stringify({ inVehicle: s.hud.inVehicle, myVeh: veh, h: s.h, engine: s.hud.engine, lights: s.hud.lights, serverVehCount: obs.last.v.length, serverPlayersInVeh: obs.last.p.map((p) => p.vh), vsnapKeys: Object.keys(obs.last.v[0]).join(',') }));
log('   driving HUD DOM:', JSON.stringify(await a.evaluate(() => ({ speed: document.querySelector('.speed')?.textContent, tags: [...document.querySelectorAll('.row .tag')].map((e) => e.textContent), prompt: [...document.querySelectorAll('.prompt')].map((e) => e.textContent) }))));
await a.screenshot({ path: `${out}/01-start-in-taxi.png` });

// 2. prediction vs authority while accelerating
log('2. PREDICTION while holding W (client predicted vs. latest own-vehicle snapshot vs. independent observer)');
await a.keyboard.down('KeyW'); const rows = [];
for (let i = 0; i < 12; i++) { await a.waitForTimeout(250); const q = await S(a); const o = srvVeh(veh); rows.push(`t=${((i + 1) * 0.25).toFixed(2)}s pred sp=${q.pred.sp.toFixed(2)} | own-snap sp=${q.srv.sp.toFixed(2)} | observer sp=${o.sp.toFixed(2)} | pred-observer pos gap=${Math.hypot(q.pred.x - o.x, q.pred.z - o.z).toFixed(2)} m | pending inputs=${q.pending} | err blend=${q.err.toFixed(2)}`); }
await a.keyboard.up('KeyW'); rows.forEach((r) => log('   ' + r));
await a.keyboard.down('Space'); await a.waitForTimeout(2500); await a.keyboard.up('Space'); await a.waitForTimeout(2500);
s = await S(a); let o = srvVeh(veh); const bView = await b.evaluate((id) => { const g = window.__dr.game; const v = g.vehicles.get(id); return { x: v.x, z: v.z, yaw: v.yaw, f: v.s.f }; }, veh);
log(`   after braking to rest: predicted (${s.pred.x.toFixed(3)}, ${s.pred.z.toFixed(3)}) vs server (${o.x}, ${o.z}) -> gap ${Math.hypot(s.pred.x - o.x, s.pred.z - o.z).toFixed(4)} m; remote client B renders A's taxi at (${bView.x.toFixed(3)}, ${bView.z.toFixed(3)}) -> gap to server ${Math.hypot(bView.x - o.x, bView.z - o.z).toFixed(4)} m; pending=${s.pending}`);

// 3. crawl + throttle limit
await a.keyboard.down('ShiftLeft'); await a.keyboard.down('KeyW'); await a.waitForTimeout(3500); s = await S(a); o = srvVeh(veh);
log(`3. CRAWL Shift+W: input.throttle=${s.inThr.toFixed(4)} predicted speed=${s.pred.sp.toFixed(3)} m/s (${s.hud.mph.toFixed(2)} mph HUD) observer speed=${o.sp}`);
await a.keyboard.up('ShiftLeft');
await a.mouse.move(640, 360); for (let i = 0; i < 20; i++) await a.mouse.wheel(0, 120); await a.waitForTimeout(2500); s = await S(a); o = srvVeh(veh);
log(`   after 20 wheel-down notches with W held: throttleLimit=${s.thrLimit.toFixed(4)} input.throttle=${s.inThr.toFixed(4)} predicted speed=${s.pred.sp.toFixed(4)} m/s observer speed=${o.sp}`);
await a.keyboard.down('ShiftLeft'); await a.waitForTimeout(2500); s = await S(a); o = srvVeh(veh);
log(`   + Shift (slowest keyboard crawl): input.throttle=${s.inThr.toFixed(5)} predicted speed=${s.pred.sp.toFixed(5)} m/s observer speed=${o.sp}`);
await a.keyboard.up('ShiftLeft'); await a.keyboard.up('KeyW'); for (let i = 0; i < 20; i++) await a.mouse.wheel(0, -120); await a.waitForTimeout(600); s = await S(a); log(`   wheel up restores throttleLimit=${s.thrLimit.toFixed(3)}`);

// 4. engine / lights, incl. F key while driving, as seen by the independent observer
const f0 = srvVeh(veh).f; await a.keyboard.press('KeyL'); let ms = await until(() => srvVeh(veh).f !== f0); const f1 = srvVeh(veh).f;
await a.keyboard.press('KeyX'); ms = await until(() => srvVeh(veh).f !== f1); const f2 = srvVeh(veh).f;
await a.keyboard.press('KeyF'); ms = await until(() => srvVeh(veh).f !== f2); const f3 = srvVeh(veh).f; const flashBit = srvP(me).f & 2;
log(`4. TOGGLES (vehicle flag bits: 1=engine 2=lights) start=${f0} -> L -> ${f1} -> X -> ${f2} -> F(while driving) -> ${f3}; player flashlight bit after F while driving=${flashBit}`);
await a.waitForTimeout(1500); const hudB = await b.evaluate((id) => window.__dr.game.vehicles.get(id).s.f, veh); s = await S(a); log(`   client A HUD: engine=${s.hud.engine} lights=${s.hud.lights}; client B sees A's vehicle flags=${hudB}`);
// engine off: W does nothing
await a.keyboard.down('KeyW'); await a.waitForTimeout(1500); await a.keyboard.up('KeyW'); o = srvVeh(veh); log(`   engine OFF + W 1.5 s: observer speed=${o.sp}`);
await a.keyboard.press('KeyL'); await until(() => srvVeh(veh).f === 2); await a.waitForTimeout(1200); await a.screenshot({ path: `${out}/02-headlights-on-engine-off.png` });

// 5. audio graph
const au = async (label) => { const r = await a.evaluate(async (id) => { const m = await import('/src/audio/Audio.ts'); const A = m.audio; if (!A.ctx) return { ctx: 'none' }; const L = A.loops.get(id); return { ctx: A.ctx.state, loops: A.loops.size, own: L ? { oscHz: +L.osc.frequency.value.toFixed(1), osc2Hz: +L.osc2.frequency.value.toFixed(1), engGain: +L.engGain.gain.value.toFixed(3), tyreGain: +L.tyreGain.gain.value.toFixed(3), outGain: +L.gain.gain.value.toFixed(3), lpHz: +L.lp.frequency.value.toFixed(0) } : null }; }, veh); log(`   audio ${label}: ${JSON.stringify(r)}`); return r; };
log('5. ENGINE AUDIO graph (Web Audio nodes of own taxi loop)');
await au('engine OFF, stationary');
await a.keyboard.press('KeyX'); await until(() => (srvVeh(veh).f & 1) === 1); await a.waitForTimeout(1200); await au('engine ON, idle');
await a.keyboard.down('ShiftLeft'); await a.keyboard.down('KeyW'); await a.waitForTimeout(3000); s = await S(a); await au(`crawl ${s.pred.sp.toFixed(2)} m/s`); await a.keyboard.up('ShiftLeft');
await a.waitForTimeout(2500); s = await S(a); await au(`full throttle ${s.pred.sp.toFixed(1)} m/s`); await a.keyboard.up('KeyW');
// remote client's loop for A's taxi (audibility radius applied as distance gain)
const remote = await b.evaluate(async (id) => { const m = await import('/src/audio/Audio.ts'); const A = m.audio; return { ctx: A.ctx ? A.ctx.state : 'none', loops: A.ctx ? A.loops.size : 0 }; }, veh); log('   remote client B audio:', JSON.stringify(remote));
await a.keyboard.down('Space'); await a.waitForTimeout(3000); await a.keyboard.up('Space');

// 6. exit / enter / too big
await a.keyboard.press('KeyE'); ms = await until(() => srvP(me).vh < 0); o = srvVeh(veh); let p = srvP(me);
log(`6. EXIT: server vh=${p.vh} after ${ms} ms, vehicle driver=${o.dr}, player ${Math.hypot(p.x - o.x, p.z - o.z).toFixed(2)} m from taxi centre`);
await a.waitForTimeout(1200); s = await S(a); log(`   HUD after exit: inVehicle=${s.hud.inVehicle} canEnter=${s.hud.canEnter}`); await a.screenshot({ path: `${out}/03-on-foot-next-to-taxi.png` });
await a.keyboard.press('KeyE'); ms = await until(() => srvP(me).vh >= 0); log(`   RE-ENTER: server vh=${srvP(me).vh} after ${ms} ms`);
await a.evaluate(() => window.__dr.net.send({ t: 'dbg', c: 'grow', a: 4 })); ms = await until(() => srvP(me).vh < 0); p = srvP(me);
log(`   grow to ${p.h} m while driving: server vh=${p.vh} (ejected) after ${ms} ms`);
await a.waitForTimeout(1500); s = await S(a); await a.keyboard.press('KeyE'); await a.waitForTimeout(1200); p = srvP(me);
log(`   giant tries E next to the taxi: HUD tooBig=${s.hud.tooBig} canEnter=${s.hud.canEnter}; server vh after pressing E=${p.vh}`); await a.screenshot({ path: `${out}/04-too-big.png` });
log('   prompts:', JSON.stringify(await a.evaluate(() => [...document.querySelectorAll('.prompt')].map((e) => e.textContent))));
ws.close(); await browser.close();
