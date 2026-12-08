// Re-check of the first auditor's client-side PARTIAL/MISSING rows on the PRODUCTION bundle (client/dist served on :2624).
// Run: NODE_PATH=$(npm root -g) node /tmp/claude-0/s/403591834359/scratchpad/audit/verify-weapons/livebrowser2.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const HTTP = 'http://localhost:2624', WS = 'ws://localhost:2624/ws';
const SHOTS = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-weapons/shots'; mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (k, v) => console.log(('  ' + k).padEnd(84), typeof v === 'string' ? v : JSON.stringify(v));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(WS); const c = { ws, ev: [], snap: null, start: null, joined: null, seq: 1, timer: null, send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') c.snap = m; else if (m.t === 'ev') c.ev.push(m.e); else if (m.t === 'start') c.start = m; else if (m.t === 'joined') c.joined = m; });
  ws.on('open', () => { c.timer = setInterval(() => { if (c.start) c.send({ t: 'in', s: c.seq++, mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 }); }, 33); res(c); }); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await sleep(20); } return null; };

const X = await client(); X.send({ t: 'create', name: 'Alice' }); await until(() => X.joined);
const Y = await client(); Y.send({ t: 'join', code: X.joined.code, name: 'Bob' }); await until(() => Y.joined);
Y.send({ t: 'ready', v: true }); X.send({ t: 'start' }); await until(() => X.start && Y.start && X.snap && Y.snap);
Y.send({ t: 'act', a: 'exit' }); X.send({ t: 'act', a: 'exit' }); await sleep(300);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
clearInterval(X.timer); X.ws.close();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript(([code, token]) => { try { sessionStorage.setItem('dr.session', JSON.stringify({ code, token })); } catch {} }, [X.joined.code, X.joined.token]);
const a = await ctx.newPage(); await a.goto(HTTP + '/'); await a.waitForFunction(() => window.__dr && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 90000 });
await a.evaluate(() => { window.__dr.game.input.enabled = true; window.__ev = []; window.__dr.net.on((m) => { if (m.t === 'ev') window.__ev.push(m.e); }); });
const send = (m) => a.evaluate((m) => window.__dr.net.send(m), m);
await send({ t: 'dbg', c: 'tp', a: 148, b: -279 }); Y.send({ t: 'dbg', c: 'tp', a: 148, b: -285 }); await a.waitForTimeout(1200);
out('production bundle', await a.evaluate(() => [...document.scripts].map((s) => s.src.split('/').pop()).filter(Boolean)));

console.log('\n=== Q1. muzzle-flash light (Effects.ts:36-46,104), stepped on the real client object');
{
  const r = await a.evaluate(() => { const g = window.__dr.game; const fx = g.fx; const V = g.camera.position.constructor; const res = {};
    for (const fps of [144, 60, 30, 20, 14, 10]) { for (const f of fx.flashes) { f.life = 0; f.l.intensity = 0; } fx.muzzle(new V(148, 0.09, -279), 0.25); const peak = Math.max(...fx.flashes.map((f) => f.peak)); const life = Math.max(...fx.flashes.map((f) => f.max)); let lit = 0; const seq = [];
      for (let i = 0; i < 20; i++) { fx.update(Math.min(0.1, 1 / fps)); const I = Math.max(...fx.flashes.map((f) => f.l.intensity)); if (I > 0) lit++; if (i < 5) seq.push(+I.toFixed(2)); } res[fps + 'fps'] = { litFrames: lit, first: seq, peak, life, range: fx.flashes[0].l.distance, pool: fx.flashes.length }; }
    return res; });
  out('lit frames after one muzzle() call for a six-inch shooter', r);
}

console.log('\n=== Q2. one real pistol shot on this client: light actually rendered, camera pitch kick and recovery');
{
  await a.evaluate(() => { const g = window.__dr.game; g.camYaw = 0; g.camPitch = 0; window.__lit = []; const tick = () => { const I = Math.max(...g.fx.flashes.map((f) => f.l.intensity)); window.__lit.push(I); if (window.__lit.length < 40) requestAnimationFrame(tick); }; window.__ev.length = 0;
    const i = g.input; i.fire = true; i.firePressed = true; requestAnimationFrame(tick); });
  await a.waitForTimeout(300); await a.evaluate(() => { window.__dr.game.input.fire = false; }); await a.waitForTimeout(2500);
  const r = await a.evaluate(() => ({ shots: window.__ev.filter((e) => e.k === 'shot').length, frames: window.__lit.length, litFrames: window.__lit.filter((v) => v > 0).length, pitchNow: +window.__dr.game.camPitch.toFixed(4), fps: window.__dr.hud.fps, flags: window.__dr.game.debugState().snap.f, mag: window.__dr.game.debugState().snap.mg }));
  out('shot events / frames sampled / frames with the muzzle light > 0 / camPitch 2.8 s later (was 0) / fps / own flag bits / mag', r);
}

console.log('\n=== Q3. weapon keys, rig and muzzle geometry');
{
  await send({ t: 'dbg', c: 'give' }); await a.waitForTimeout(300);
  const w = async () => (await a.evaluate(() => window.__dr.game.debugState().snap.w));
  const seq = []; for (const k of ['Digit2', 'Digit4', 'Digit7', 'Digit6', 'Digit1']) { await a.keyboard.press(k); await a.waitForTimeout(500); seq.push(await w()); }
  out('keys 2,4,7,6,1 -> server weapon index (after dbg give)', seq);
  await a.keyboard.press('Digit4'); await a.waitForTimeout(700);
  const rig = await a.evaluate(() => { const g = window.__dr.game; const pv = g.players.get(g.you); const c = pv.char; const V = g.camera.position.constructor; g.scene.updateMatrixWorld(true); const m = c.muzzle(new V());
    const types = {}; c.group.traverse((o) => { types[o.type] = (types[o.type] || 0) + 1; }); const lights = []; g.scene.traverse((o) => { if (o.isLight) lights.push(o.type + ':' + (o.intensity > 0 ? 'on' : '0') + (o.parent === g.scene ? '' : ':child')); });
    return { weaponIdx: c.weaponIdx, h: pv.s.h, armLParentIsRig: c.armL.parent === c.rig, armLRot: c.armL.rotation.toArray().slice(0, 3).map((v) => +v.toFixed(2)), weaponParentIsHand: c.weapon.parent === c.hand, handChildren: c.hand.children.length, muzzleOffsetFromBodyAxis_m: +Math.hypot(m.x - pv.x, m.z - pv.z).toFixed(3), muzzleY: +m.y.toFixed(3), serverShotOriginY: +(pv.s.h * 0.62).toFixed(3), objectTypesUnderCharacter: types, lightsInScene: lights.reduce((o, k) => { o[k] = (o[k] || 0) + 1; return o; }, {}) }; });
  out('rifle in hand (six-inch player)', rig);
}

console.log('\n=== Q4. weapon pose against a wall (1.22 m player, rifle)');
{
  const site = await a.evaluate(() => { const w = window.__dr.game.world; for (const b of w.buildings) { if (b.doorEdges || b.area < 150 || b.h < 6 || Math.hypot(b.cx, b.cz) > 500) continue; for (let i = 0; i < b.n; i++) { const e = w.edge(b, i); if (e.len < 8) continue; const mx = e.ax + e.tx * e.len / 2, mz = e.az + e.tz * e.len / 2; let ok = true; for (const d of [0.6, 1, 2, 3]) { const p = { x: mx + e.nx * d, z: mz + e.nz * d }; if (w.buildingAt(p.x, p.z) || w.collideCircle({ ...p }, 0.4, 1.3)) ok = false; } if (ok) return { mx, mz, nx: e.nx, nz: e.nz, id: b.id }; } } return null; });
  await send({ t: 'dbg', c: 'grow', a: 3 }); await send({ t: 'dbg', c: 'tp', a: site.mx + site.nx * 1.0, b: site.mz + site.nz * 1.0 }); await a.waitForTimeout(800);
  await a.evaluate(([nx, nz]) => { const g = window.__dr.game; g.camYaw = Math.atan2(nx, nz); g.camPitch = 0; }, [site.nx, site.nz]);
  await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW'); await a.waitForTimeout(700);
  const r = await a.evaluate(([mx, mz, nx, nz]) => { const g = window.__dr.game; const pv = g.players.get(g.you); const c = pv.char; const V = g.camera.position.constructor; g.scene.updateMatrixWorld(true); const m = c.muzzle(new V());
    return { h: pv.s.h, bodyToWall_m: +((pv.x - mx) * nx + (pv.z - mz) * nz).toFixed(3), muzzleToWall_m: +((m.x - mx) * nx + (m.z - mz) * nz).toFixed(3), handRot: c.hand.rotation.toArray().slice(0, 3).map((v) => +v.toFixed(2)), handPos: c.hand.position.toArray().map((v) => +v.toFixed(2)) }; }, [site.mx, site.mz, site.nx, site.nz]);
  out('walked into a solid wall, facing it (negative muzzleToWall = barrel tip is inside the wall)', r);
  await a.evaluate(() => { window.__dr.game.camPitch = -0.15; }); await a.waitForTimeout(600); await a.screenshot({ path: SHOTS + '/Q4-rifle-into-wall.png' });
}
out('fps', await a.evaluate(() => window.__dr.hud.fps));
await browser.close(); clearInterval(Y.timer); Y.ws.close(); process.exit(0);
