// Audit live check 2 (weapons): muzzle flash light + recoil with a controlled timestep, in the real client. One browser + a server bot.
// Run: NODE_PATH=$(npm root -g) node live2.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/weapons/shots'; fs.mkdirSync(OUT, { recursive: true });
const log = (k, v) => console.log(String(k).padEnd(62), typeof v === 'string' ? v : JSON.stringify(v));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } }); const a = await ctx.newPage(); a.on('pageerror', (e) => console.log('PAGE ERROR:', e.message)); await a.goto('http://localhost:5104');
const send = (m) => a.evaluate((m) => window.__dr.net.send(m), m);
await a.fill('.inp', 'Solo'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
await send({ t: 'bot', add: true }); await a.waitForTimeout(500); await a.click('text=START GAME');
await a.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(1200); await a.evaluate(() => { window.__dr.game.input.enabled = true; });
await send({ t: 'act', a: 'exit' }); await a.waitForTimeout(600);
// stand next to a wall so there is a surface for a light to fall on: 0.5 m in front of the nearest exterior wall, facing along it
const spot = await a.evaluate(() => { const g = window.__dr.game, w = g.world; const near = w.nearestWall(g.me.x, g.me.z, 120, 1, new Set()); const e = w.edge(w.buildings[near.b], near.e); const s = Math.max(1, Math.min(e.len - 1, near.s)); return { x: e.ax + e.tx * s + e.nx * 0.45, z: e.az + e.tz * s + e.nz * 0.45, tx: e.tx, tz: e.tz, nx: e.nx, nz: e.nz }; });
await send({ t: 'dbg', c: 'hp', a: 100 }); await send({ t: 'dbg', c: 'tp', a: spot.x, b: spot.z }); await a.waitForTimeout(900);
await a.evaluate(([tx, tz]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-tx, -tz); g.camPitch = -0.15; }, [spot.tx, spot.tz]); await a.waitForTimeout(900);

const lum = async (name) => { const buf = await a.screenshot({ path: `${OUT}/${name}.png` }); return a.evaluate(async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const R = (x0, y0, w, h) => { const d = x.getImageData(x0, y0, w, h).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return +(s / (d.length / 4)).toFixed(2); }; return { centre: R(img.width * 0.3, img.height * 0.3, img.width * 0.4, img.height * 0.5), whole: R(0, 0, img.width, img.height) }; }, buf.toString('base64')); };

const before = await lum('M1-before-flash');
// (1) the real code path with the real parameters, frozen so that it can be photographed
const params = await a.evaluate(() => { const g = window.__dr.game; const pv = g.players.get(g.debugState().you); const V = pv.char.group.position.constructor; const mz = pv.char.muzzle(new V()); const h = pv.s.h; g.fx.muzzle(mz, Math.max(0.25, h * 0.5)); const f = g.fx.flashes.reduce((x, y) => (x.life > y.life ? x : y)); const out = { intensity: f.peak, distance: f.l.distance, decay: f.l.decay, lifeSeconds: f.max, color: f.l.color.getHexString(), muzzle: mz.toArray().map((v) => +v.toFixed(3)), shooterHeight: h }; f.life = f.max = 1e9; return out; });
log('fx.muzzle() as called for a six-inch shooter (Game.ts:170 -> Effects.ts:46)', params);
await a.waitForTimeout(1200);
const during = await lum('M2-flash-frozen');
log('screenshot mean luminance before / with the flash light frozen on', [before, during]);
await a.evaluate(() => { const g = window.__dr.game; for (const f of g.fx.flashes) { f.life = 0; f.max = 1; } }); await a.waitForTimeout(500);

// (2) natural decay at 60 / 30 / 10 fps render rates (Effects.update is the only thing that drives it)
const decay = await a.evaluate(() => { const g = window.__dr.game; const pv = g.players.get(g.debugState().you); const V = pv.char.group.position.constructor; const res = {}; for (const fps of [144, 60, 30, 14, 10]) { g.fx.muzzle(pv.char.muzzle(new V()), 0.25); const f = g.fx.flashes.reduce((x, y) => (x.life > y.life ? x : y)); const seq = []; for (let i = 0; i < 20; i++) { g.fx.update(Math.min(0.1, 1 / fps)); seq.push(+f.l.intensity.toFixed(2)); if (f.l.intensity === 0) break; } res[fps + 'fps'] = { litFramesRendered: seq.filter((v) => v > 0).length, intensities: seq }; for (const q of g.fx.flashes) q.life = 0; } return res; });
log('muzzle light per rendered frame after a shot (peak 1.875)', decay);

// (3) recoil of the weapon hand on the character model + camera kick
const rec = await a.evaluate(() => { const g = window.__dr.game; const pv = g.players.get(g.debugState().you); const c = pv.char; const pose = { h: pv.s.h, speed01: 0, pitch: 0, cover: false, peek: false, alive: true, protectedNow: false, weapon: 0, hidden: false }; const out = {}; for (const [name, r] of [['pistol', 0.035], ['sniper', 0.09], ['rocket', 0.12]]) { c.update(1, pose); c.kick(r); const seq = []; for (let i = 0; i < 12; i++) { c.update(1 / 60, pose); seq.push(+c.hand.rotation.x.toFixed(3)); } out[name] = { handPitchPerFrame60: seq, handPosChanged: c.hand.position.toArray().map((v) => +v.toFixed(3)) }; } return out; });
log('visual recoil (hand rotation.x after kick, 60 fps steps)', rec);
const pk = await a.evaluate(async () => { const g = window.__dr.game; g.camPitch = 0; const p0 = g.camPitch; const i = g.input; i.fire = true; i.firePressed = true; await new Promise((r) => setTimeout(r, 900)); i.fire = false; const p1 = g.camPitch; await new Promise((r) => setTimeout(r, 1500)); return { before: p0, afterShot: +p1.toFixed(4), after1500msMore: +g.camPitch.toFixed(4), mag: g.debugState().snap.mg }; });
log('camera pitch kick from one real pistol shot and whether it recovers', pk);
// (4) does anything in the snapshot / HUD mark the shooter as exposed after firing?
log('own snapshot flag bits right after firing (1 alive,2 flash,16 protected,32 connected,64 reloading)', await a.evaluate(() => window.__dr.game.debugState().snap.f));
await browser.close();
