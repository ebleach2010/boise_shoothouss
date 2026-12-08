// Live two-client audit of the character controller. Server must run on :2603 with DEBUG_HOOKS=1 and serve client/dist.
// Usage: NODE_PATH=$(npm root -g) node live1.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = '/tmp/claude-0/s/403591834359/scratchpad/audit/characters/shots'; fs.mkdirSync(out, { recursive: true });
const URL = 'http://localhost:2603';
const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, cam: s.cam, hud: { cover: window.__dr.hud.cover, peek: window.__dr.hud.peek, fps: window.__dr.hud.fps, nearWall: window.__dr.hud.nearWall, hp: window.__dr.hud.hp } }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const wait = (p, fn, arg, timeout = 30000) => p.waitForFunction(fn, arg, { timeout });
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });
const f = (v, d = 3) => +(+v).toFixed(d);

const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
await wait(a, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
await wait(b, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
// instrumentation: outgoing message kinds + incoming events
for (const p of [a, b]) await p.evaluate(() => { const n = window.__dr.net; window.__sent = []; window.__ev = []; const o = n.send.bind(n); n.send = (m) => { window.__sent.push(m.t + (m.a ? ':' + m.a : '') + (m.c && m.t === 'dbg' ? ':' + m.c : '')); return o(m); }; n.on((m) => { if (m.t === 'ev') window.__ev.push(m.e); }); });
log('match started; fps A', (await st(a)).hud.fps, 'B', (await st(b)).hud.fps);

// leave taxis
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0);
await b.keyboard.press('KeyE'); await wait(b, () => window.__dr.game.debugState().vh < 0);

// open spot (same search as server/test/helpers.ts)
const spot = await a.evaluate(() => { const w = window.__dr.game.world; for (let x = -300; x < 300; x += 7) for (let z = -300; z < 300; z += 7) { let ok = true; for (let k = 0; k < 8 && ok; k++) for (const d of [0, 3, 6, 9, 12]) { const p = { x: x + Math.cos(k * 0.785) * d, z: z + Math.sin(k * 0.785) * d }; const q = { ...p }; if (w.collideCircle(q, 0.5, 1.2) || w.buildingAt(p.x, p.z)) { ok = false; break; } } if (ok) return { x, z }; } return null; });
log('open spot', JSON.stringify(spot));
await send(a, { t: 'dbg', c: 'tp', a: spot.x, b: spot.z }); await send(b, { t: 'dbg', c: 'tp', a: spot.x + 6, b: spot.z + 6 }); await a.waitForTimeout(1200);

// ---------- 1. walk / sneak speed measured in SERVER ticks (snapshot seq), prediction error
const measure = async (keys, label) => {
  await a.evaluate(() => { window.__dr.game.camYaw = 0; window.__dr.game.camPitch = -0.1; }); await a.waitForTimeout(300);
  for (const k of keys) await a.keyboard.down(k); await a.waitForTimeout(700);
  const s0 = await st(a); await a.waitForTimeout(2500); const s1 = await st(a);
  let maxErr = 0; for (let i = 0; i < 6; i++) { const s = await st(a); maxErr = Math.max(maxErr, Math.hypot(s.x - s.snap.x, s.z - s.snap.z)); await a.waitForTimeout(120); }
  for (const k of keys) await a.keyboard.up(k); await a.waitForTimeout(500);
  const d = Math.hypot(s1.snap.x - s0.snap.x, s1.snap.z - s0.snap.z), ticks = s1.snap.sq - s0.snap.sq;
  log(`${label}: server moved ${f(d)} m in ${ticks} input ticks -> ${f(d / (ticks / 30))} m/s; predicted-vs-snapshot gap while moving (includes ~latency*speed) max ${f(maxErr, 4)} m`);
  const s2 = await st(a); await a.waitForTimeout(500); const s3 = await st(a); log(`   after key release: drift over 0.5 s = ${f(Math.hypot(s3.snap.x - s2.snap.x, s3.snap.z - s2.snap.z), 5)} m (no slide / no inertia)`);
};
await measure(['KeyW'], 'run  h=0.1524 (W)');
await measure(['KeyW', 'ShiftLeft'], 'sneak h=0.1524 (Shift+W)');
await measure(['KeyW', 'KeyD'], 'diag h=0.1524 (W+D)');

// ---------- 2. keys a roll / jump / dive / crouch would plausibly live on
{
  await a.evaluate(() => { window.__sent.length = 0; }); const s0 = await st(a);
  for (const k of ['Space', 'ControlLeft', 'AltLeft', 'KeyV', 'KeyZ', 'KeyB', 'KeyT', 'CapsLock']) { await a.keyboard.press(k); await a.waitForTimeout(120); }
  // double-tap a direction
  await a.keyboard.press('KeyA'); await a.waitForTimeout(60); await a.keyboard.press('KeyA'); await a.waitForTimeout(600);
  const s1 = await st(a); const kinds = await a.evaluate(() => [...new Set(window.__sent)]);
  log(`Space/Ctrl/Alt/V/Z/B/T/CapsLock + double-tap A on foot: distinct outgoing message kinds = ${JSON.stringify(kinds)}; moved ${f(Math.hypot(s1.snap.x - s0.snap.x, s1.snap.z - s0.snap.z), 3)} m (double tap A = two short strafes only)`);
}

// ---------- 3. character close-ups: B looks at A from the front, side; A walks toward B
const face = async (p, tx, tz) => p.evaluate(([x, z]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); g.camPitch = -0.12; }, [tx, tz]);
const closeups = async (tag, hA) => {
  const sa = await st(a); const d = Math.max(0.5, hA * 2.2);
  await send(b, { t: 'dbg', c: 'tp', a: sa.snap.x, b: sa.snap.z - d }); await b.waitForTimeout(900);
  let sb = await st(b); await face(b, sa.snap.x, sa.snap.z); await face(a, sb.snap.x, sb.snap.z); await b.waitForTimeout(900); await shot(b, `${tag}-front-idle`);
  await a.keyboard.down('KeyW'); await b.waitForTimeout(500); await shot(b, `${tag}-front-walk1`); await b.waitForTimeout(260); await shot(b, `${tag}-front-walk2`); await a.keyboard.up('KeyW');
  // side view: A turns 90 degrees
  await a.evaluate(() => { window.__dr.game.camYaw += Math.PI / 2; }); const sa2 = await st(a); await face(b, sa2.snap.x, sa2.snap.z); await b.waitForTimeout(700); await shot(b, `${tag}-side-idle`);
  await a.keyboard.down('KeyW'); await b.waitForTimeout(450); const sa3 = await st(a); await face(b, sa3.x, sa3.z); await b.waitForTimeout(200); await shot(b, `${tag}-side-walk`); await a.keyboard.up('KeyW');
  await shot(a, `${tag}-own-third-person`);
};
await closeups('k0', 0.1524);

// rig internals of A as seen by B: mesh inventory
const rig = await b.evaluate(() => { const g = window.__dr.game; const other = [...g.players.values()].find((p) => p.id !== g.you); const types = {}; let meshes = 0, skinned = 0, bones = 0; other.char.group.traverse((o) => { if (o.isMesh) { meshes++; const t = o.geometry.type; types[t] = (types[t] ?? 0) + 1; } if (o.isSkinnedMesh) skinned++; if (o.isBone) bones++; }); const mats = new Set(); other.char.group.traverse((o) => { if (o.isMesh) mats.add(o.material.type); }); return { meshes, types, skinned, bones, materials: [...mats], charKeys: Object.keys(other.char) }; });
log('character rig (runtime):', JSON.stringify(rig));

// ---------- 4. cover + peek, as seen by both clients
const wall = await a.evaluate(() => { const w = window.__dr.game.world; const b = w.buildings.find((x) => !x.doorEdges && x.h > 4 && x.n === 4 && w.edge(x, 0).len > 6 && Math.hypot(x.cx, x.cz) < 600 && !w.buildingAt(w.edge(x, 0).ax - w.edge(x, 0).tx * 0.5 + w.edge(x, 0).nx * 0.3, w.edge(x, 0).az - w.edge(x, 0).tz * 0.5 + w.edge(x, 0).nz * 0.3)); const e = w.edge(b, 0); return { id: b.id, e }; });
{
  const e = wall.e; await send(a, { t: 'dbg', c: 'tp', a: e.ax + e.tx * 1 + e.nx * 0.3, b: e.az + e.tz * 1 + e.nz * 0.3 }); await a.waitForTimeout(900);
  const yaw = Math.atan2(e.nx, e.nz); await a.evaluate((y) => { window.__dr.game.camYaw = y; window.__dr.game.camPitch = -0.1; }, yaw); await a.waitForTimeout(400);
  const pre = await st(a); log(`near wall of building #${wall.id}: hud.nearWall=${pre.hud.nearWall}`);
  // walk into the wall for 1.5 s first: any stun/damage?
  await a.evaluate(() => { window.__ev.length = 0; }); await a.keyboard.down('KeyW'); await a.waitForTimeout(1500); await a.keyboard.up('KeyW'); const hitWall = await st(a); const evs = await a.evaluate(() => window.__ev.map((x) => x.k));
  log(`walked into the wall 1.5 s: hp=${hitWall.snap.hp} events=${JSON.stringify(evs)}`);
  await a.keyboard.press('KeyQ'); await wait(a, () => window.__dr.hud.cover === true, null, 8000).catch(() => log('!! cover did not engage'));
  await a.waitForTimeout(500); const inCov = await st(a); const seenByB = (await st(b)).players.find((p) => p.id === inCov.you).s;
  log(`Q pressed: hud.cover=${inCov.hud.cover} own snapshot F.cover=${!!(inCov.snap.f & 8)} cv=${JSON.stringify(inCov.snap.cv)}; B's copy of A: F.cover=${!!(seenByB.f & 8)} cv=${JSON.stringify(seenByB.cv)}`);
  await shot(a, 'cover-in-cover-A');
  const dir = Math.sign(Math.cos(yaw) * e.tx - Math.sin(yaw) * e.tz) || 1; const key = -dir > 0 ? 'KeyD' : 'KeyA';
  await a.keyboard.down(key); const peeked = await wait(a, () => window.__dr.hud.peek === true, null, 20000).then(() => true, () => false); await a.waitForTimeout(400);
  const pk = await st(a); const pkB = (await st(b)).players.find((p) => p.id === pk.you).s; await shot(a, 'cover-peek-A'); await a.keyboard.up(key);
  log(`slide toward corner with ${key}: peek reached=${peeked} hud.peek=${pk.hud.peek} own F.peek=${!!(pk.snap.f & 256)} B's copy F.peek=${!!(pkB.f & 256)} cover.s=${pk.snap.cv?.[2]}`);
  await a.keyboard.down('KeyS'); await a.waitForTimeout(500); await a.keyboard.up('KeyS'); await a.waitForTimeout(300); const left = await st(a); log(`back-pedal: hud.cover=${left.hud.cover} F.cover=${!!(left.snap.f & 8)}`);
}

// ---------- 5. camera + scale numbers at each size, and walk cadence
await send(a, { t: 'dbg', c: 'tp', a: spot.x, b: spot.z }); await a.waitForTimeout(800);
const camInfo = async (k) => {
  await send(a, { t: 'dbg', c: 'grow', a: k }); await a.waitForTimeout(2500);
  await a.evaluate(() => { window.__dr.game.camYaw = 0; window.__dr.game.camPitch = -0.15; });
  await a.keyboard.down('KeyW'); await a.waitForTimeout(1200);
  const c0 = await a.evaluate(() => { const g = window.__dr.game; const me = g.players.get(g.you); return { t: performance.now(), phase: me.char.phase, x: g.me.x, z: g.me.z, sp: me.speed01 }; });
  await a.waitForTimeout(2000);
  const c1 = await a.evaluate(() => { const g = window.__dr.game; const me = g.players.get(g.you); return { t: performance.now(), phase: me.char.phase, x: g.me.x, z: g.me.z, sp: me.speed01 }; });
  await a.keyboard.up('KeyW'); await a.waitForTimeout(400);
  const info = await a.evaluate(() => { const g = window.__dr.game; const c = g.camera; const me = g.players.get(g.you); return { h: g.me.h, x: g.me.x, z: g.me.z, near: c.near, far: c.far, fog: g.scene.fog.density, camDist: g.camDist, camY: c.position.y, camX: c.position.x, camZ: c.position.z, shownH: me.char.displayHeight, rigScale: me.char.rig.scale.toArray(), fps: window.__dr.hud.fps, logDepth: g.renderer.capabilities.logarithmicDepthBuffer, rootPos: me.char.group.position.toArray() }; });
  const dt = (c1.t - c0.t) / 1000, steps = (c1.phase - c0.phase) / Math.PI, dist = Math.hypot(c1.x - c0.x, c1.z - c0.z);
  log(`kills=${k} h=${f(info.h, 4)}: camera near=${f(info.near, 4)} far=${f(info.far, 1)} far/near=${f(info.far / info.near, 0)} fogDensity=${f(info.fog, 5)} camDist=${f(info.camDist, 3)} camY=${f(info.camY, 3)} logDepth=${info.logDepth} fps=${info.fps} | pos=(${f(info.x, 1)},${f(info.z, 1)}) | walk: ${f(steps / dt, 2)} steps/s, ${f(dist / dt, 2)} m/s wallclock, stride ${f(dist / Math.max(steps, 1e-6), 3)} m = ${f(dist / Math.max(steps, 1e-6) / info.h, 2)} body heights per step (speed01=${f(c1.sp, 2)})`);
  await shot(a, `scale-k${k}-own`);
  return info;
};
for (const k of [0, 3, 6, 9]) await camInfo(k);
// B watches the giant from a distance
{ const sa = await st(a); await send(b, { t: 'dbg', c: 'tp', a: sa.snap.x + 160, b: sa.snap.z + 10 }); await b.waitForTimeout(800); await b.evaluate(([x, z]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); g.camPitch = 0.35; }, [sa.snap.x, sa.snap.z]); await b.waitForTimeout(1200); await shot(b, 'scale-k9-seen-by-six-inch-B'); const bi = await b.evaluate(() => { const g = window.__dr.game; return { near: g.camera.near, far: g.camera.far, fog: g.scene.fog.density }; }); log('B (six inches) looking at the 78 m giant from 160 m: B camera', JSON.stringify(bi)); }

// ---------- 6. growth shove live: stand on the street at (-24,-15) at 78 m, then grow to 156 m with no input and rampage off
{
  await send(a, { t: 'dbg', c: 'grow', a: 8 }); await send(a, { t: 'dbg', c: 'tp', a: -24, b: -15 }); await a.waitForTimeout(1500);
  const p0 = await st(a); await send(a, { t: 'dbg', c: 'grow', a: 9 }); await a.waitForTimeout(1500); const p1 = await st(a);
  await send(a, { t: 'dbg', c: 'grow', a: 10 }); await a.waitForTimeout(400); const p2 = await st(a); await a.waitForTimeout(1500); const p3 = await st(a); await a.waitForTimeout(1500); const p4 = await st(a);
  log(`live growth on a street, zero input, rampage off: 39m@(${f(p0.snap.x, 1)},${f(p0.snap.z, 1)}) -> 78m@(${f(p1.snap.x, 1)},${f(p1.snap.z, 1)}) [moved ${f(Math.hypot(p1.snap.x - p0.snap.x, p1.snap.z - p0.snap.z), 1)} m] -> 156m after 0.4s@(${f(p2.snap.x, 1)},${f(p2.snap.z, 1)}) [moved ${f(Math.hypot(p2.snap.x - p1.snap.x, p2.snap.z - p1.snap.z), 1)} m] -> +1.5s@(${f(p3.snap.x, 1)},${f(p3.snap.z, 1)}) -> +3s@(${f(p4.snap.x, 1)},${f(p4.snap.z, 1)}) [total ${f(Math.hypot(p4.snap.x - p1.snap.x, p4.snap.z - p1.snap.z), 1)} m]`);
  await shot(a, 'growth-shove-156m');
}
for (const k of [11, 12]) await camInfo(k);

// ---------- 7. death presentation: A set to 1 hp at six inches, B shoots A; what does B's client do with A's character?
{
  await send(a, { t: 'dbg', c: 'grow', a: 0 }); await send(a, { t: 'dbg', c: 'tp', a: spot.x, b: spot.z }); await a.waitForTimeout(1500);
  const sa = await st(a); await send(b, { t: 'dbg', c: 'tp', a: sa.snap.x + 1.0, b: sa.snap.z }); await b.waitForTimeout(900); await send(a, { t: 'dbg', c: 'hp', a: 1 });
  for (let k = 0; k < 5; k++) { await b.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const T = s.players.find((p) => p.id !== s.you); const [cx, cy, cz] = s.cam; g.camYaw = Math.atan2(-(T.x - cx), -(T.z - cz)); g.camPitch = Math.atan2(T.s.h * 0.5 - cy, Math.hypot(T.x - cx, T.z - cz)); }); await b.waitForTimeout(120); }
  await b.evaluate(() => { window.__ev.length = 0; window.__vis = []; const g = window.__dr.game; const other = [...g.players.values()].find((p) => p.id !== g.you); const t0 = performance.now(); const iv = setInterval(() => { window.__vis.push([Math.round(performance.now() - t0), other.char.group.visible, +other.char.group.rotation.x.toFixed(2), +other.char.group.rotation.z.toFixed(2), +other.char.group.position.y.toFixed(3)]); if (window.__vis.length > 60) clearInterval(iv); }, 50); });
  const xa0 = (await st(a)).snap;
  await b.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await b.waitForTimeout(350); await b.evaluate(() => { window.__dr.game.input.fire = false; });
  await b.waitForTimeout(1500); const evs = await b.evaluate(() => window.__ev.filter((e) => e.k !== 'snd')); const vis = await b.evaluate(() => window.__vis);
  const firstHidden = vis.find((v) => v[1] === false); const tilt = vis.some((v) => v[2] !== 0 || v[3] !== 0 || v[4] !== 0);
  log(`B shot A (1 hp): events=${JSON.stringify(evs)}`);
  log(`   A's character on B's client: hidden at t=${firstHidden ? firstHidden[0] : 'never'} ms after arming; any root tilt/fall (rotation.x/z or y != 0) at any sample: ${tilt}; samples=${vis.length}`);
  const xa1 = (await st(a)).snap; log(`   victim position at hit time vs before: moved ${f(Math.hypot(xa1.x - xa0.x, xa1.z - xa0.z), 4)} m (no knock-back)`);
  await shot(b, 'death-after-kill-B');
}
await browser.close();
