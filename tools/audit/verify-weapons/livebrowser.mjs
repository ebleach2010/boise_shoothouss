// Live checks with the PRODUCTION client bundle (client/dist served by the game server on :2624) + real sockets.
// Server: cd /home/user/boise_shoothouss && PORT=2624 DEBUG_HOOKS=1 npx tsx server/src/index.ts
// Run:    NODE_PATH=$(npm root -g) node /tmp/claude-0/s/403591834359/scratchpad/audit/verify-weapons/livebrowser.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const HTTP = 'http://localhost:2624', WS = 'ws://localhost:2624/ws';
const SHOTS = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-weapons/shots'; mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (k, v) => console.log(('  ' + k).padEnd(84), typeof v === 'string' ? v : JSON.stringify(v));
const client = () => new Promise((res, rej) => { const ws = new WebSocket(WS); const c = { ws, ev: [], snap: null, start: null, joined: null, seq: 1, timer: null, inp: { mx: 0, my: 0, yw: 0, pt: 0, b: 0, th: 0, st: 0 }, send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'snap') c.snap = m; else if (m.t === 'ev') c.ev.push(m.e); else if (m.t === 'start') c.start = m; else if (m.t === 'joined') c.joined = m; });
  ws.on('open', () => { c.timer = setInterval(() => { if (c.start) c.send({ t: 'in', s: c.seq++, ...c.inp }); }, 33); res(c); }); ws.on('error', rej); });
const until = async (f, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await sleep(20); } return null; };
const KINDS = ['ammo', 'health', 'smg', 'rifle', 'grenade', 'sniper', 'rocket'];

// ---------- phase 1: find a match where a taxi can drive straight to a press-E pickup, and park it there
let X, Y, parked = null;
for (let attempt = 1; attempt <= 80 && !parked; attempt++) {
  X = await client(); X.send({ t: 'create', name: 'Alice' }); await until(() => X.joined);
  Y = await client(); Y.send({ t: 'join', code: X.joined.code, name: 'Bob' }); await until(() => Y.joined);
  Y.send({ t: 'ready', v: true }); X.send({ t: 'start' }); await until(() => X.start && Y.start && X.snap && Y.snap);
  let cand = null;
  for (const v of X.snap.v) { const fx = -Math.sin(v.yw), fz = -Math.cos(v.yw);
    for (const [id, kind, x, z] of X.start.pickups) { if (kind < 2) continue; const dx = x - v.x, dz = z - v.z; const along = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
      if (along > 8 && along < 260 && lat >= 1.1 && lat <= 2.3 && (!cand || along < cand.along)) cand = { veh: v.i, driver: v.dr, id, kind, x, z, along, lat, fx, fz }; } }
  if (cand) {
    const D = cand.driver === X.joined.you ? X : Y; let stall = 0, ok = false;
    for (let i = 0; i < 1500; i++) { await sleep(33); const v = D.snap.v.find((q) => q.i === cand.veh); const rem = (cand.x - v.x) * cand.fx + (cand.z - v.z) * cand.fz; const brakeDist = (v.sp * v.sp) / 40 + 0.6;
      if (rem > brakeDist) { D.inp.th = rem > 25 ? 0.35 : 0.16; D.inp.b = 0; } else { D.inp.th = 0; D.inp.b = 8; }
      if (rem <= brakeDist && Math.abs(v.sp) < 0.05) { ok = Math.abs(rem) < 1.3; break; }
      if (Math.abs(v.sp) < 0.3 && rem > 3) { if (++stall > 60) break; } else stall = 0; }
    D.inp.th = 0; D.inp.b = 0;
    if (ok) { D.send({ t: 'act', a: 'exit' }); await sleep(300); const v = D.snap.v.find((q) => q.i === cand.veh); parked = { ...cand, vx: v.x, vz: v.z, dist: Math.hypot(v.x - cand.x, v.z - cand.z), attempt }; break; }
  }
  for (const c of [X, Y]) { clearInterval(c.timer); c.send({ t: 'leave' }); c.ws.close(); } await sleep(60);
}
if (!parked) { console.log('could not stage a parked taxi next to a pickup'); process.exit(2); }
console.log('=== P1. staged over real sockets: a taxi driven in a straight line and parked beside a press-E pickup');
out(`attempt ${parked.attempt}: ${KINDS[parked.kind]} pickup #${parked.id} at`, [parked.x, parked.z, 'taxi parked at', parked.vx, parked.vz, 'distance', +parked.dist.toFixed(2), 'taxi driver now', X.snap.v.find((q) => q.i === parked.veh).dr]);

// ---------- phase 2: the production browser client takes over Alice's seat (and a second one takes Bob's)
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function takeSeat(c, name) {
  clearInterval(c.timer); c.ws.close();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(([code, token]) => { try { sessionStorage.setItem('dr.session', JSON.stringify({ code, token })); } catch {} }, [c.joined.code, c.joined.token]);
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(HTTP + '/'); await page.waitForFunction(() => window.__dr && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 90000 });
  await page.evaluate(() => { const n = window.__dr.net; window.__sent = []; const orig = n.send.bind(n); n.send = (m) => { if (m.t !== 'in' && m.t !== 'ping') window.__sent.push(m); return orig(m); }; window.__ev = []; n.on((m) => { if (m.t === 'ev') window.__ev.push(m.e); }); window.__dr.game.input.enabled = true; });
  out(`${name}: production bundle loaded from ${HTTP}/ and re-seated; script src / page errors`, [await page.evaluate(() => [...document.scripts].map((s) => s.src.split('/').pop()).filter(Boolean)), errs.length]);
  return page;
}
const a = await takeSeat(X, 'Alice'); const b = await takeSeat(Y, 'Bob');
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players.map((q) => ({ id: q.id, x: q.x, z: q.z, s: q.s })), hud: { canEnter: window.__dr.hud.canEnter, canPickup: window.__dr.hud.canPickup, feed: window.__dr.hud.feed.map((f) => f.text), banner: window.__dr.hud.banner, fps: window.__dr.hud.fps } }; });
const prompts = (p) => p.evaluate(() => [...document.querySelectorAll('.prompt')].map((e) => e.textContent));

console.log('\n=== P3. pickup rules in the real client: weapon on the ground within E-reach while an empty taxi is within enter-reach');
{
  const tx = parked.x + (parked.vx - parked.x) / parked.dist * 0.15, tz = parked.z + (parked.vz - parked.z) / parked.dist * 0.15;
  await send(a, { t: 'dbg', c: 'tp', a: tx, b: tz }); await a.waitForTimeout(1500);
  await a.evaluate(([vx, vz]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(vx - g.me.x), -(vz - g.me.z)); g.camPitch = 0.25; }, [parked.vx, parked.vz]); await a.waitForTimeout(1200);
  const s0 = await st(a); const pk0 = await a.evaluate((id) => window.__dr.game.pickups.get(id).avail, parked.id);
  out('Alice on foot: distance to pickup / to taxi centre; hud.canEnter, hud.canPickup; pickup available', [+Math.hypot(s0.x - parked.x, s0.z - parked.z).toFixed(2), +Math.hypot(s0.x - parked.vx, s0.z - parked.vz).toFixed(2), s0.hud.canEnter, s0.hud.canPickup, pk0]);
  out('prompts on screen', await prompts(a));
  await a.screenshot({ path: SHOTS + '/P3-both-prompts.png' });
  await a.evaluate(() => { window.__sent.length = 0; }); await a.keyboard.press('KeyE'); await a.waitForTimeout(1200);
  const s1 = await st(a); const pk1 = await a.evaluate((id) => window.__dr.game.pickups.get(id).avail, parked.id);
  out('pressed E once: message the client sent / now in vehicle / inventory bitmask (3 = pistol+blade) / grenades / pickup still there', [await a.evaluate(() => window.__sent), s1.vh, s1.snap.inv, s1.snap.gr, pk1]);
  await a.screenshot({ path: SHOTS + '/P3-after-E.png' });
  await a.evaluate(() => { window.__sent.length = 0; }); await a.keyboard.press('KeyE'); await a.waitForTimeout(1000); await a.keyboard.press('KeyE'); await a.waitForTimeout(1000);
  const s2 = await st(a);
  out('E twice more (exit, then E again from the driver-side exit spot): messages / in vehicle / inventory / distance to pickup', [await a.evaluate(() => window.__sent), s2.vh, s2.snap.inv, +Math.hypot(s2.x - parked.x, s2.z - parked.z).toFixed(2)]);
  if (s2.vh >= 0) { await a.keyboard.press('KeyE'); await a.waitForTimeout(800); }
}

console.log('\n=== P4. flashlight beam replicated to the other production client, shooter grown to 9.75 m');
{
  await send(a, { t: 'dbg', c: 'tp', a: 148, b: -279 }); await send(b, { t: 'dbg', c: 'tp', a: 148, b: -259 }); await a.waitForTimeout(800);
  await send(a, { t: 'dbg', c: 'grow', a: 6 }); await a.waitForTimeout(1200);
  await a.evaluate(() => { const g = window.__dr.game; g.camYaw = Math.PI; g.camPitch = -0.3; }); // Alice looks toward +Z, where Bob stands
  await b.evaluate(() => { const g = window.__dr.game; g.camYaw = 0; g.camPitch = 0.5; }); await b.waitForTimeout(1500);
  const probe = (p, id) => p.evaluate((id) => { const g = window.__dr.game; const pv = g.players.get(id); return { flashBit: !!(pv.s.f & 2), h: pv.s.h, beam: pv.beam.mesh.visible, glow: pv.beam.glow.visible, beamScale: pv.beam.mesh.scale.toArray().map((v) => +v.toFixed(1)), spots: g.spots.map((s) => Math.round(s.intensity)), spotRange: g.spots.map((s) => Math.round(s.distance)) }; }, id);
  const lum = async (p, file) => { await p.screenshot({ path: file }); return p.evaluate(async (src) => 0, file); };
  const aid = (await st(a)).you;
  await b.screenshot({ path: SHOTS + '/P4-bob-view-light-off.png' });
  out('before F, as seen on Bob', await probe(b, aid));
  await a.keyboard.press('KeyF'); const t0 = Date.now(); await until(async () => (await probe(b, aid)).beam, 4000); const dt = Date.now() - t0; await b.waitForTimeout(800);
  out(`after Alice pressed F (beam showed up on Bob after ~${dt} ms), as seen on Bob`, await probe(b, aid));
  out('same on Alice (own light)', await probe(a, aid));
  await b.screenshot({ path: SHOTS + '/P4-bob-view-light-on.png' }); await a.screenshot({ path: SHOTS + '/P4-alice-view-light-on.png' });
  await a.keyboard.press('Digit2'); await b.waitForTimeout(900);
  out('Alice switches to the blade (key 2): light as seen on Bob', await probe(b, aid));
  await a.keyboard.press('Digit1'); await b.waitForTimeout(900); await a.keyboard.press('KeyF'); await b.waitForTimeout(900);
  out('back to pistol, F again: as seen on Bob', await probe(b, aid));
  void lum;
}

console.log('\n=== P5. kill feed when a grenade goes off after its thrower was killed (production clients)');
{
  await send(a, { t: 'dbg', c: 'grow', a: 0 }); await send(a, { t: 'dbg', c: 'give' }); await send(a, { t: 'dbg', c: 'tp', a: 148, b: -279 }); await send(b, { t: 'dbg', c: 'tp', a: 149.6, b: -279 }); await a.waitForTimeout(1200);
  await a.evaluate(() => { window.__ev.length = 0; }); await b.evaluate(() => { window.__ev.length = 0; });
  await send(a, { t: 'act', a: 'weapon', v: 5 }); await a.waitForTimeout(500);
  await send(a, { t: 'dbg', c: 'hp', a: 1 }); await a.waitForTimeout(150);
  await send(a, { t: 'fire', d: [0, -1, 0] });                        // Alice drops a grenade at her own feet (fuse 2.2 s)
  const dir = await b.evaluate(() => { const s = window.__dr.game.debugState(); const me = s.players.find((p) => p.id === s.you), o = s.players.find((p) => p.id !== s.you); const dx = o.s.x - me.s.x, dy = o.s.h * 0.5 - me.s.h * 0.62, dz = o.s.z - me.s.z; const d = Math.hypot(dx, dy, dz); return [dx / d, dy / d, dz / d]; });
  await send(b, { t: 'fire', d: dir }); await b.waitForTimeout(400);    // Bob kills Alice (1 hp) and grows
  await send(b, { t: 'dbg', c: 'hp', a: 1 }); await b.waitForTimeout(2600); // the grenade then kills Bob
  const evB = await b.evaluate(() => window.__ev.filter((e) => e.k === 'kill' || e.k === 'boom' || (e.k === 'snd' && e.s === 'throw')));
  out('events Bob\'s client received', evB);
  out('kill feed on Bob\'s screen', (await st(b)).hud.feed); out('banner on Bob\'s screen', (await st(b)).hud.banner);
  out('kill feed on Alice\'s screen', (await st(a)).hud.feed);
  await b.screenshot({ path: SHOTS + '/P5-bob-feed.png' });
  const sa = await st(a); out('Alice (the thrower) after it: lifetime kills / current streak', [sa.snap ? sa.snap.lk : null, sa.snap ? sa.snap.k : null]);
}
out('client fps while testing (software GL)', [(await st(a)).hud.fps, (await st(b)).hud.fps]);
await browser.close(); process.exit(0);
