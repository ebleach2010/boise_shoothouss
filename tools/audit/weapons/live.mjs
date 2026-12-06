// Audit live check (weapons area): two browser clients against the real server on :2604 via the vite client on :5104.
// Run: NODE_PATH=$(npm root -g) node live.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/weapons/shots'; fs.mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:5104';
const log = (k, v) => console.log(String(k).padEnd(62), typeof v === 'string' ? v : JSON.stringify(v));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players }; });
const wait = (p, fn, arg, timeout = 20000) => p.waitForFunction(fn, arg, { timeout });
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });

const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
await a.waitForTimeout(1500);
for (const p of [a, b]) await p.evaluate(() => { window.__dr.game.input.enabled = true; });
let sa = await st(a), sb = await st(b);
log('match started; A/B ids, heights', [sa.you, sb.you, sa.h, sb.h]);

// --- get both on foot, B 1.0 m in front of A, facing each other
await send(a, { t: 'act', a: 'exit' }); await send(b, { t: 'act', a: 'exit' }); await a.waitForTimeout(700);
sa = await st(a);
// find open ground: use A's position after exit, then put B in front
const yaw = await a.evaluate(() => window.__dr.game.camYaw); const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
await send(b, { t: 'dbg', c: 'tp', a: sa.x + fx * 1.0, b: sa.z + fz * 1.0 }); await b.waitForTimeout(800);
const lookAt = async (p) => { for (let k = 0; k < 4; k++) { await p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const O = s.players.find((q) => q.id !== s.you); const [cx, cy, cz] = s.cam; const ty = O.s.h * 0.5; g.camYaw = Math.atan2(-(O.x - cx), -(O.z - cz)); g.camPitch = Math.atan2(ty - cy, Math.hypot(O.x - cx, O.z - cz)); }); await p.waitForTimeout(120); } };
await lookAt(a); await lookAt(b);

// ---------------------------------------------------------------- scene light inventory (flashlights OFF)
const lights = (p) => p.evaluate(() => { const g = window.__dr.game; const out = []; g.scene.traverse((o) => { if (o.isLight) { let par = o.parent, underChar = false; const chars = [...g.players.values()].map((q) => q.char.group); while (par) { if (chars.includes(par)) underChar = true; par = par.parent; } out.push({ type: o.type, intensity: +o.intensity.toFixed(3), underCharacter: underChar }); } }); return out; });
const L0 = await lights(a);
log('lights in scene with all flashlights OFF', L0.reduce((m, l) => { const k = `${l.type}${l.intensity > 0 ? '(on)' : '(0)'}`; m[k] = (m[k] ?? 0) + 1; return m; }, {}));
log('  lights parented to a character / weapon', L0.filter((l) => l.underCharacter).length);
log('  objects under character rigs (names/types)', await a.evaluate(() => { const g = window.__dr.game; const c = [...g.players.values()][0].char; const t = {}; c.group.traverse((o) => { t[o.type] = (t[o.type] ?? 0) + 1; }); return t; }));
await shot(b, 'L1-B-sees-A-light-off');

// ---------------------------------------------------------------- flashlight
await a.keyboard.press('KeyF'); await a.waitForTimeout(700);
sa = await st(a); sb = await st(b);
const flashInfo = (p, id) => p.evaluate((id) => { const g = window.__dr.game; const pv = g.players.get(id); return { beamVisible: pv.beam.mesh.visible, glowVisible: pv.beam.glow.visible, beamScale: pv.beam.mesh.scale.toArray().map((v) => +v.toFixed(2)), spots: g.spots.map((s) => +s.intensity.toFixed(1)), spotDist: g.spots.map((s) => +s.distance.toFixed(1)) }; }, id);
log('A pressed F: A snapshot F.flash / B sees A F.flash', [!!(sa.snap.f & 2), !!(sb.players.find((p) => p.id === sa.you).s.f & 2)]);
log('  on A (own beam)', await flashInfo(a, sa.you));
log('  on B (remote beam of A)', await flashInfo(b, sa.you));
log('  A HUD weapon line', await a.evaluate(() => document.querySelector('.wname')?.textContent));
await shot(b, 'L2-B-sees-A-light-on'); await shot(a, 'L3-A-own-light-on');
// any exposure marker for B (the lit target)?
log('  DOM on B while lit by A: elements whose text is "!" or class mentions expos/mark/spot', await b.evaluate(() => [...document.querySelectorAll('#root *')].filter((e) => e.children.length === 0 && (e.textContent.trim() === '!' || /expos|marker|spotted|reveal/i.test(e.className))).map((e) => e.className + ':' + e.textContent).slice(0, 5)));
// damage with A's light on
const hpB0 = (await st(b)).snap.hp;
await lookAt(a);
// install per-frame samplers for muzzle flash on both clients
const sampler = (p) => p.evaluate(() => { const g = window.__dr.game; window.__mz = { samples: [], on: true, pitch0: g.camPitch }; const f = () => { if (!window.__mz.on) return; window.__mz.samples.push({ t: performance.now(), i: Math.max(...g.fx.flashes.map((x) => x.l.intensity)), life: Math.max(...g.fx.flashes.map((x) => x.life)), max: Math.max(...g.fx.flashes.map((x) => x.max)), dist: Math.max(...g.fx.flashes.map((x) => x.l.distance)), pitch: g.camPitch, rec: [...g.players.values()].map((q) => +q.char.recoil.toFixed(3)) }); requestAnimationFrame(f); }; requestAnimationFrame(f); });
await sampler(a); await sampler(b);
await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(600); await a.evaluate(() => { window.__dr.game.input.fire = false; });
await a.waitForTimeout(500);
const rd = (p) => p.evaluate(() => { window.__mz.on = false; const s = window.__mz.samples; const lit = s.filter((x) => x.i > 0); return { frames: s.length, span: Math.round(s[s.length - 1].t - s[0].t), litFrames: lit.length, peak: +Math.max(0, ...s.map((x) => x.i)).toFixed(2), flashLifeConfigured: Math.max(...s.map((x) => x.max)), range: Math.max(...s.map((x) => x.dist)), litMs: lit.length ? Math.round(lit[lit.length - 1].t - lit[0].t) : 0, pitchKick: +(Math.max(...s.map((x) => x.pitch)) - window.__mz.pitch0).toFixed(4), maxCharRecoil: Math.max(...s.flatMap((x) => x.rec)) }; });
const mzA = await rd(a), mzB = await rd(b);
sb = await st(b);
log('A fired pistol with light ON at B: B hp', `${hpB0} -> ${sb.snap.hp} (pistol base 20)`);
log('  muzzle flash point light on shooter client A', mzA);
log('  muzzle flash point light on observer client B', mzB);
log('  DOM on B after being shot at: exposure/marker elements', await b.evaluate(() => [...document.querySelectorAll('#root *')].filter((e) => e.children.length === 0 && (e.textContent.trim() === '!' || /expos|marker|spotted|reveal/i.test(e.className))).length));
await a.keyboard.press('KeyF'); await a.waitForTimeout(400);
log('A pressed F again: flash off on A / on B', [!((await st(a)).snap.f & 2), !((await st(b)).players.find((p) => p.id === sa.you).s.f & 2), (await flashInfo(b, sa.you)).beamVisible]);

// ---------------------------------------------------------------- weapon models / hands
await send(a, { t: 'dbg', c: 'give' }); await send(b, { t: 'dbg', c: 'give' }); await a.waitForTimeout(400);
await a.keyboard.press('Digit4'); await a.waitForTimeout(700); // rifle
const hands = await b.evaluate((id) => { const g = window.__dr.game; const c = g.players.get(id).char; const THREE_V = c.group.position.constructor; const h = c.rig.scale.y; const wp = new THREE_V(); c.hand.getWorldPosition(wp); const lp = new THREE_V(); c.armL.getWorldPosition(lp); const mz = c.muzzle(new THREE_V()); return { weaponIdx: c.weaponIdx, charHeight: +h.toFixed(4), handToLeftArmDist_inHeights: +(wp.distanceTo(lp) / h).toFixed(2), leftArmParent: c.armL.parent === c.rig ? 'rig (body), not the weapon' : 'other', leftArmRotX: +c.armL.rotation.x.toFixed(3), weaponParent: c.weapon.parent === c.hand ? 'right hand group' : 'other', muzzleWorld: mz.toArray().map((v) => +v.toFixed(3)), bodyXZ: [+g.players.get(id).x.toFixed(3), +g.players.get(id).z.toFixed(3)], serverShotOriginY: +(g.players.get(id).s.h * 0.62).toFixed(3) }; }, sa.you);
log('A holds the rifle; rig as seen on B', hands);
await a.evaluate(() => { const g = window.__dr.game; g.camPitch = 0; }); await shot(b, 'L4-B-sees-A-with-rifle');
// zoomed evidence: move B's camera close to A by growing both (bigger on screen)
await send(a, { t: 'dbg', c: 'grow', a: 3 }); await send(b, { t: 'dbg', c: 'grow', a: 3 }); await a.waitForTimeout(600);
sa = await st(a); await send(b, { t: 'dbg', c: 'tp', a: sa.x + fx * 3.0, b: sa.z + fz * 3.0 }); await b.waitForTimeout(900); await lookAt(b); await lookAt(a); await a.waitForTimeout(300);
await shot(b, 'L5-B-sees-A-rifle-1.2m');

// ---------------------------------------------------------------- weapon held against a wall (collision-aware pose?)
const wall = await a.evaluate(() => { const g = window.__dr.game, w = g.world; const near = w.nearestWall(g.me.x, g.me.z, 80, g.me.h, new Set()); if (!near) return null; const e = w.edge(w.buildings[near.b], near.e); const r = g.me.h * 0.28; const s = Math.max(1, Math.min(e.len - 1, near.s)); return { x: e.ax + e.tx * s + e.nx * (r + 0.02), z: e.az + e.tz * s + e.nz * (r + 0.02), nx: e.nx, nz: e.nz, wx: e.ax + e.tx * s, wz: e.az + e.tz * s }; });
if (wall) {
  await send(a, { t: 'dbg', c: 'tp', a: wall.x, b: wall.z }); await a.waitForTimeout(900);
  await a.evaluate(([nx, nz]) => { const g = window.__dr.game; g.camYaw = Math.atan2(nx, nz); g.camPitch = 0; }, [wall.nx, wall.nz]); await a.waitForTimeout(700); // face INTO the wall
  const poke = await a.evaluate(([wx, wz, nx, nz]) => { const g = window.__dr.game; const pv = g.players.get(g.debugState().you); const V = pv.char.group.position.constructor; const mz = pv.char.muzzle(new V()); const side = (mz.x - wx) * nx + (mz.z - wz) * nz; const body = (pv.x - wx) * nx + (pv.z - wz) * nz; return { bodyToWall: +body.toFixed(3), muzzleSideOfWall: +side.toFixed(3), handRot: pv.char.hand.rotation.toArray().slice(0, 3).map((v) => +v.toFixed(3)), handPos: pv.char.hand.position.toArray().map((v) => +v.toFixed(3)) }; }, [wall.wx, wall.wz, wall.nx, wall.nz]);
  log('A (1.2 m, rifle) pressed against a wall, aiming into it', poke); await shot(a, 'L6-A-rifle-into-wall');
}

// ---------------------------------------------------------------- projectiles on the wire and on screen
await send(a, { t: 'dbg', c: 'tp', a: sa.x, b: sa.z }); await send(b, { t: 'dbg', c: 'tp', a: sa.x + fx * 14, b: sa.z + fz * 14 }); await a.waitForTimeout(900); await lookAt(a); await lookAt(b);
await b.evaluate(() => { window.__pr = { max: 0, kinds: new Set(), booms: 0 }; const g = window.__dr.game; window.__dr.net.on((m) => { if (m.t === 'snap') { window.__pr.max = Math.max(window.__pr.max, m.pr.length); for (const p of m.pr) window.__pr.kinds.add(p[1]); } if (m.t === 'ev' && m.e.k === 'boom') window.__pr.booms++; }); window.__prMesh = 0; const f = () => { window.__prMesh = Math.max(window.__prMesh, g.projs.size); requestAnimationFrame(f); }; f(); });
await a.keyboard.press('Digit6'); await a.waitForTimeout(500); await a.evaluate(() => { window.__dr.game.camPitch += 0.25; });
await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(300); await a.evaluate(() => { window.__dr.game.input.fire = false; });
await b.waitForTimeout(900); await shot(b, 'L7-B-grenade-in-flight'); await a.waitForTimeout(2200);
log('grenade thrown by A: on B max projectiles in a snapshot / kinds / meshes / boom events', await b.evaluate(() => [window.__pr.max, [...window.__pr.kinds], window.__prMesh, window.__pr.booms]));
log('  A grenades left / weapon after throw', await a.evaluate(() => { const s = window.__dr.game.debugState().snap; return [s.gr, s.w]; }));
await send(b, { t: 'dbg', c: 'hp', a: 800 }); await a.keyboard.press('Digit7'); await a.waitForTimeout(600); await lookAt(a);
await b.evaluate(() => { window.__pr.kinds.clear(); window.__pr.booms = 0; });
await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(300); await a.evaluate(() => { window.__dr.game.input.fire = false; });
await a.waitForTimeout(2000);
log('rocket fired by A at B 14 m away: kinds seen on B / booms / B hp', await b.evaluate(() => [[...window.__pr.kinds], window.__pr.booms, window.__dr.game.debugState().snap.hp]));

// ---------------------------------------------------------------- death: drops? replay?
await send(b, { t: 'dbg', c: 'grow', a: 0 }); await send(a, { t: 'dbg', c: 'grow', a: 0 }); await a.waitForTimeout(500);
sa = await st(a); await send(b, { t: 'dbg', c: 'tp', a: sa.x + fx * 0.8, b: sa.z + fz * 0.8 }); await b.waitForTimeout(800);
await b.keyboard.press('Digit3'); await b.waitForTimeout(500); // B holds the SMG it was given
const pkA0 = await a.evaluate(() => { const g = window.__dr.game; return [g.pickups.size, [...g.pickups.values()].filter((p) => p.avail).length]; });
log('before the kill: B weapon/inv, pickups on A (total, avail)', [(await st(b)).snap.w, (await st(b)).snap.inv, pkA0]);
await send(b, { t: 'dbg', c: 'hp', a: 1 }); await a.keyboard.press('Digit1'); await a.waitForTimeout(500);
await b.evaluate(() => { window.__death = { t0: 0, t1: 0, dom: [], keys: 0 }; window.__dr.net.on((m) => { if (m.t === 'ev' && m.e.k === 'kill') window.__death.t0 = performance.now(); if (m.t === 'ev' && m.e.k === 'spawn' && !window.__death.t1 && window.__death.t0) window.__death.t1 = performance.now(); }); });
for (let i = 0; i < 10 && ((await st(b)).snap.f & 1); i++) { await lookAt(a); await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(330); await a.evaluate(() => { window.__dr.game.input.fire = false; }); }
await b.waitForTimeout(700);
log('B was killed. B screen text while dead', await b.evaluate(() => [...document.querySelectorAll('.banner,.respawn,.feed .fitem,[class*=replay],[class*=killcam],video')].map((e) => e.className + ': ' + e.textContent)));
await shot(b, 'L8-B-dead-screen');
// try to skip / what does the camera do
log('  B camera while dead (position vs own corpse spot)', await b.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { cam: s.cam.map((v) => +v.toFixed(2)), me: [+s.x.toFixed(2), +s.z.toFixed(2)], victory: g.victory }; }));
const pkA1 = await a.evaluate(() => { const g = window.__dr.game; return [g.pickups.size, [...g.pickups.values()].filter((p) => p.avail).length]; });
log('  pickups on A after B (holding SMG, rifle, sniper, rocket) died', pkA1);
await wait(b, () => !!(window.__dr.game.debugState().snap.f & 1), null, 10000); await b.waitForTimeout(300);
log('  kill -> spawn event gap on B (ms)', await b.evaluate(() => Math.round(window.__death.t1 - window.__death.t0)));
log('  B after respawn: weapon / inv bitmask / mag / reserve', await b.evaluate(() => { const s = window.__dr.game.debugState().snap; return [s.w, s.inv, s.mg, s.rs]; }));

// ---------------------------------------------------------------- client-side forging over the real socket
sa = await st(a);
await send(a, { t: 'act', a: 'weapon', v: 6 }); await send(a, { t: 'dbg', c: 'grow', a: 0 });
await a.waitForTimeout(300);
log('A after respawn-less state: weapon idx / inv', await a.evaluate(() => { const s = window.__dr.game.debugState().snap; return [s.w, s.inv]; }));
await browser.close();
