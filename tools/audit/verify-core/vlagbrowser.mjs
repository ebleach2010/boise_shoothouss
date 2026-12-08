// Prediction / reconnect / hit under latency, two real browser clients. CLIENT_URL = direct (2621) or lag proxy (5121).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:2621';
const say = (n, v) => console.log(`${n}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 800, height: 450 } }); const p = await ctx.newPage(); p.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR ${e.message}`)); await p.goto(URL); return p; };
const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(4000); await a.evaluate(() => { window.__dr.game.input.enabled = true; });
say('url', URL); say('client-measured ping ms (A, B)', [await a.evaluate(() => Math.round(window.__dr.net.ping)), await b.evaluate(() => Math.round(window.__dr.net.ping))]);
const errProbe = () => a.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { err: Math.hypot(g.errX, g.errZ), dPred: Math.hypot(s.x - s.snap.x, s.z - s.snap.z), pending: g.pending.length, speed: s.speed }; });
async function moveTrial(label, ms) {
  let maxErr = 0, maxPending = 0, snaps = 0; const errs = [];
  await a.keyboard.down('KeyW'); const t = Date.now();
  while (Date.now() - t < ms) { const e = await errProbe(); maxErr = Math.max(maxErr, e.err); maxPending = Math.max(maxPending, e.pending); errs.push(+e.err.toFixed(2)); await a.waitForTimeout(60); }
  await a.keyboard.up('KeyW'); await a.waitForTimeout(2500); const e = await errProbe();
  say(label, { maxCorrectionOffsetM: +maxErr.toFixed(3), corrections_over_0p25m: errs.filter((x) => x > 0.25).length + '/' + errs.length, maxUnackedInputs: maxPending, restGapPredictedVsServerM: +e.dPred.toFixed(3) });
}
await moveTrial('drive 4 s (taxi)', 4000);
await a.keyboard.press('KeyE'); await a.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 8000 }); await a.waitForTimeout(800);
await moveTrial('walk 3 s (six inches)', 3000);
await a.evaluate(() => window.__dr.net.send({ t: 'dbg', c: 'grow', a: 4 })); await a.waitForTimeout(800);
await moveTrial('walk 3 s (2.4 m)', 3000);

// reconnect, polled patiently
const bobConnected = () => a.evaluate(() => window.__dr.hud.lobby.players.find((p) => p.name === 'Bob')?.connected);
await b.evaluate(() => window.__dr.net.dropForTest()); let t = Date.now(), sawDrop = -1, sawBack = -1;
while (Date.now() - t < 12000 && sawBack < 0) { const c = await bobConnected(); if (sawDrop < 0 && c === false) sawDrop = Date.now() - t; if (sawDrop >= 0 && c === true) sawBack = Date.now() - t; await a.waitForTimeout(40); }
await b.waitForTimeout(1500);
say('reconnect: ms until A saw Bob dropped, ms until A saw him back, B running, B net status', [sawDrop, sawBack, await b.evaluate(() => window.__dr.game.debugState().running), await b.evaluate(() => window.__dr.net.status)]);

// one aimed pistol shot at a stationary target 1.2 m away, polled
await a.evaluate(() => window.__dr.net.send({ t: 'dbg', c: 'grow', a: 0 })); await b.evaluate(() => window.__dr.net.send({ t: 'act', a: 'exit' })); await a.waitForTimeout(800);
const sa = await a.evaluate(() => { const g = window.__dr.game; return { x: g.debugState().snap.x, z: g.debugState().snap.z, yaw: g.camYaw }; });
await b.evaluate(([x, z]) => window.__dr.net.send({ t: 'dbg', c: 'tp', a: x, b: z }), [sa.x - Math.sin(sa.yaw) * 1.2, sa.z - Math.cos(sa.yaw) * 1.2]); await a.waitForTimeout(1500);
for (let k = 0; k < 5; k++) { await a.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const B = s.players.find((p) => p.id !== s.you); const [cx, cy, cz] = s.cam; const ty = B.s.h * 0.5; g.camYaw = Math.atan2(-(B.x - cx), -(B.z - cz)); g.camPitch = Math.atan2(ty - cy, Math.hypot(B.x - cx, B.z - cz)); }); await a.waitForTimeout(120); }
const hp0 = await b.evaluate(() => window.__dr.game.debugState().snap.hp);
await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); const tf = Date.now(); await a.waitForTimeout(150); await a.evaluate(() => { window.__dr.game.input.fire = false; });
let hpAt = -1; while (Date.now() - tf < 4000 && hpAt < 0) { if ((await b.evaluate(() => window.__dr.game.debugState().snap.hp)) < hp0) hpAt = Date.now() - tf; await a.waitForTimeout(40); }
say('aimed shot at a stationary target: hp before, ms until the victim client saw the damage (-1 = never in 4 s)', [hp0, hpAt, await b.evaluate(() => window.__dr.game.debugState().snap.hp)]);
await browser.close();
