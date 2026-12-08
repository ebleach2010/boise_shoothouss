// Live follow-ups: real fps vs HUD fps, deliberate stomp, remote animation, growth spring, giant visibility through fog.
// Usage: NODE_PATH=$(npm root -g) node live2.mjs   (server on :2603, DEBUG_HOOKS=1)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = '/tmp/claude-0/s/403591834359/scratchpad/audit/characters/shots'; fs.mkdirSync(out, { recursive: true });
const URL = 'http://localhost:2603';
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, vp = { width: 1280, height: 720 }) => { const ctx = await browser.newContext({ viewport: vp }); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, cam: s.cam, fps: window.__dr.hud.fps }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const wait = (p, fn, arg, timeout = 30000) => p.waitForFunction(fn, arg, { timeout });
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });
const f = (v, d = 3) => +(+v).toFixed(d);

// A is small (cheap to render) so B's observations run at a usable frame rate
const a = await mk('A', { width: 480, height: 270 }), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
for (const p of [a, b]) await p.evaluate(() => { const n = window.__dr.net; window.__ev = []; n.on((m) => { if (m.t === 'ev') window.__ev.push(m.e); }); });
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0);
await b.keyboard.press('KeyE'); await wait(b, () => window.__dr.game.debugState().vh < 0);
const spot = { x: -300, z: -223 };

// ---------- 1. real frame rate vs the HUD counter
for (const [n, p] of [['A 480x270', a], ['B 1280x720', b]]) {
  const r = await p.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const tick = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res({ real: n / ((performance.now() - t0) / 1000), hud: window.__dr.hud.fps }); }; requestAnimationFrame(tick); }));
  log(`${n}: real requestAnimationFrame rate ${f(r.real, 1)} fps; HUD "fps" field says ${r.hud}`);
}

// ---------- 2. deliberate stomp: A = 5 kills (4.88 m), B = six inches standing 3 m in front of A
{
  await send(a, { t: 'dbg', c: 'tp', a: spot.x, b: spot.z }); await send(b, { t: 'dbg', c: 'tp', a: spot.x, b: spot.z - 3 }); await a.waitForTimeout(800);
  await send(a, { t: 'dbg', c: 'grow', a: 5 }); await a.waitForTimeout(1500);
  await a.evaluate(() => { window.__dr.game.camYaw = 0; window.__ev.length = 0; }); await b.evaluate(() => { window.__ev.length = 0; });
  const b0 = (await st(b)).snap; await a.keyboard.down('KeyW');
  await wait(b, () => window.__ev.some((e) => e.k === 'kill'), null, 20000).catch(() => log('!! no kill within 20 s'));
  await a.keyboard.up('KeyW'); await a.waitForTimeout(600);
  const evB = await b.evaluate(() => window.__ev.filter((e) => e.k === 'dmg' || e.k === 'kill')); const sa = await st(a);
  log(`stomp live: victim hp before ${b0.hp}; events on the VICTIM's client: ${JSON.stringify(evB)}; stomper now kills=${sa.snap.k} h=${f(sa.snap.h, 3)} (was 5 / 4.877)`);
}

// ---------- 3. remote animation: B watches A walk (A back to six inches)
{
  await send(a, { t: 'dbg', c: 'grow', a: 0 }); await send(a, { t: 'dbg', c: 'tp', a: spot.x, b: spot.z }); await a.waitForTimeout(600);
  await wait(b, () => !!(window.__dr.game.debugState().snap.f & 1), null, 20000); await send(b, { t: 'dbg', c: 'tp', a: spot.x + 0.6, b: spot.z - 1.2 }); await b.waitForTimeout(900);
  await b.evaluate(([x, z]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); g.camPitch = -0.1; }, [spot.x, spot.z - 0.6]);
  const sampler = (ms) => b.evaluate((ms) => new Promise((res) => { const g = window.__dr.game; const o = [...g.players.values()].find((p) => p.id !== g.you); const c = o.char; const rows = []; const t0 = performance.now(); const tick = () => { rows.push({ t: Math.round(performance.now() - t0), leg: +c.legL.rotation.x.toFixed(3), legR: +c.legR.rotation.x.toFixed(3), bodyY: +c.body.position.y.toFixed(4), bodyRoll: +c.body.rotation.z.toFixed(3), arm: +c.armL.rotation.x.toFixed(3), sp: +o.speed01.toFixed(2), footL_worldY: +c.legL.getWorldPosition(new c.legL.position.constructor()).y.toFixed(4) }); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res(rows); }; requestAnimationFrame(tick); }), ms);
  const idle = await sampler(1500);
  await a.evaluate(() => { window.__dr.game.camYaw = 0; }); await a.keyboard.down('KeyW'); await b.waitForTimeout(600); const walk = await sampler(2500); await shot(b, 'remote-walk'); await a.keyboard.up('KeyW');
  const amp = (rows, k) => { const v = rows.map((r) => r[k]); return [f(Math.min(...v)), f(Math.max(...v))]; };
  log(`remote A idle on B's client (${idle.length} frames): legL.rot.x range ${amp(idle, 'leg')} bodyY range ${amp(idle, 'bodyY')} bodyRoll ${amp(idle, 'bodyRoll')} (no idle animation if all constant)`);
  log(`remote A walking on B's client (${walk.length} frames): legL.rot.x range ${amp(walk, 'leg')} legR ${amp(walk, 'legR')} bodyY range ${amp(walk, 'bodyY')} bodyRoll ${amp(walk, 'bodyRoll')} armL ${amp(walk, 'arm')} speed01 ${amp(walk, 'sp')} hip world Y range ${amp(walk, 'footL_worldY')}`);
}

// ---------- 4. growth spring ("wobble") as seen on B
{
  await send(a, { t: 'dbg', c: 'grow', a: 0 }); await a.waitForTimeout(1200);
  const p = b.evaluate(() => new Promise((res) => { const g = window.__dr.game; const o = [...g.players.values()].find((p) => p.id !== g.you); const c = o.char; const rows = []; const t0 = performance.now(); const tick = () => { rows.push([Math.round(performance.now() - t0), +c.displayHeight.toFixed(4), +(c.rig.scale.y / c.rig.scale.x).toFixed(3)]); if (performance.now() - t0 < 5000) requestAnimationFrame(tick); else res(rows); }; requestAnimationFrame(tick); }));
  await b.waitForTimeout(500); await send(a, { t: 'dbg', c: 'grow', a: 1 }); const rows = await p;
  const hs = rows.map((r) => r[1]); const peak = Math.max(...hs); const sq = rows.map((r) => r[2]);
  const settle = rows.find((r, i) => r[1] === 0.3048 && rows.slice(i).every((q) => q[1] === 0.3048));
  log(`growth 0.1524 -> 0.3048 on B's client: displayed height peak ${peak} (overshoot ${f((peak / 0.3048 - 1) * 100, 1)}%), squash/stretch y/x ratio range [${Math.min(...sq)}, ${Math.max(...sq)}], settled at t=${settle ? settle[0] : 'n/a'} ms of ${rows.length} frames`);
}

// ---------- 5. can a six-inch player see a giant? fog on vs character materials with fog disabled
for (const k of [9, 11]) {
  await send(a, { t: 'dbg', c: 'grow', a: k }); await send(a, { t: 'dbg', c: 'tp', a: -700, b: 0 }); await a.waitForTimeout(2500);
  const sa = await st(a);
  for (const dist of [60, 150, 300]) {
    const r = sa.snap.h * 0.28; await send(b, { t: 'dbg', c: 'grow', a: 0 }); await send(b, { t: 'dbg', c: 'tp', a: sa.snap.x - r - dist, b: sa.snap.z }); await b.waitForTimeout(1500);
    const info = await b.evaluate(([x, z, h]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); const d = Math.hypot(x - g.me.x, z - g.me.z); g.camPitch = Math.min(1.2, Math.atan2(h * 0.5, d)); return { d, me: [g.me.x, g.me.z] }; }, [sa.snap.x, sa.snap.z, sa.snap.h]);
    await b.waitForTimeout(1500);
    const fog = await b.evaluate(() => { const g = window.__dr.game; const o = [...g.players.values()].find((p) => p.id !== g.you); return { density: g.scene.fog.density, far: g.camera.far, visible: o.char.group.visible, charFog: o.char.mats.map((m) => m.fog) }; });
    await shot(b, `fog-k${k}-d${dist}-fogon`);
    await b.evaluate(() => { const g = window.__dr.game; const o = [...g.players.values()].find((p) => p.id !== g.you); o.char.group.traverse((m) => { if (m.isMesh) { m.material.fog = false; m.material.needsUpdate = true; } }); }); await b.waitForTimeout(1200); await shot(b, `fog-k${k}-d${dist}-fogoff`);
    await b.evaluate(() => { const g = window.__dr.game; const o = [...g.players.values()].find((p) => p.id !== g.you); o.char.group.traverse((m) => { if (m.isMesh) { m.material.fog = true; m.material.needsUpdate = true; } }); });
    const dSurf = Math.max(1, info.d - r); const vis = Math.exp(-((fog.density * dSurf) ** 2)); const visMid = Math.exp(-((fog.density * Math.hypot(dSurf, sa.snap.h * 0.5)) ** 2));
    log(`giant kills=${k} h=${f(sa.snap.h, 1)} seen by six-inch player ${f(dSurf, 0)} m from its surface: B fog density=${f(fog.density, 5)} far=${fog.far} char visible flag=${fog.visible}; FogExp2 un-fogged fraction at its feet=${(vis * 100).toFixed(3)}% at mid-height=${(visMid * 100).toFixed(3)}%; beyond camera.far? ${Math.hypot(dSurf, sa.snap.h * 0.5) > fog.far}`);
  }
}
await browser.close();
