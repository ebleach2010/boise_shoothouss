// Records REAL gameplay for the tutorial video: two real browser clients in one real match on the real server.
// Player A's screen is captured by the browser's own screen recorder; a script presses A's keys and steers the camera.
// Scene changes use the server's DEBUG_HOOKS test commands (teleport / grow), so the server must run with DEBUG_HOOKS=1.
// Usage: node tools/video/record.mjs <outDir>     -> <outDir>/raw.webm + <outDir>/marks.json
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'test-results/video'; fs.mkdirSync(out, { recursive: true });
const URL = process.env.CLIENT_URL ?? 'http://localhost:5173';
const W = 800, H = 450; // no GPU in CI: this size keeps the software renderer above ~25 fps
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxA = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: out, size: { width: W, height: H } } });
await ctxA.addInitScript(() => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: 'medium' })));
const ctxB = await browser.newContext({ viewport: { width: 320, height: 180 } });
await ctxB.addInitScript(() => localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: 'low' })));
const a = await ctxA.newPage(); const t0 = Date.now(); const b = await ctxB.newPage();
for (const p of [a, b]) p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
const marks = []; const mark = (name, dur) => { marks.push({ name, t: (Date.now() - t0) / 1000, dur }); console.log('mark', name, ((Date.now() - t0) / 1000).toFixed(2)); };
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, speed: s.speed, snap: s.snap, victory: !!window.__dr.hud.victory, lights: window.__dr.hud.lights }; });
const fire = async (ms) => { await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(ms); await a.evaluate(() => { window.__dr.game.input.fire = false; }); };
const aimAt = async () => { for (let k = 0; k < 4; k++) { await a.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const B = s.players.find((p) => p.id !== s.you); const [cx, cy, cz] = s.cam; g.camYaw = Math.atan2(-(B.x - cx), -(B.z - cz)); g.camPitch = Math.atan2(B.s.h * 0.5 - cy, Math.hypot(B.x - cx, B.z - cz)); }); await a.waitForTimeout(80); } };
const look = (yaw, pitch) => a.evaluate(([y, p]) => { const g = window.__dr.game; g.camYaw = y; g.camPitch = p; }, [yaw, pitch]);
const pan = async (ms, rate) => { const n = Math.round(ms / 40); for (let i = 0; i < n; i++) { await a.evaluate((r) => { window.__dr.game.camYaw += r; }, rate * 0.04); await a.waitForTimeout(40); } };

// ---- lobby (real UI)
await a.goto(URL); await b.goto(URL);
await a.fill('.inp', 'Riley'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Sam'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.waitForTimeout(300);
mark('lobby', 1.7); await a.waitForTimeout(2000);
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 40000 });
await a.evaluate(() => { window.__dr.game.input.enabled = true; window.__dr.game.input.locked = true; window.__dr.hud.pointerLocked = true; });
await a.waitForTimeout(2500);

// ---- 0: six inches tall, in a taxi
mark('start', 3.5); await pan(3800, 0.35);
// ---- 1: quiet crawl, then floor it
mark('drive', 6.5); await a.keyboard.down('ShiftLeft'); await a.keyboard.down('KeyW'); await a.waitForTimeout(2300); await a.keyboard.up('ShiftLeft'); await a.waitForTimeout(4300);
// ---- 2: headlights
const l0 = (await st(a)).lights; if (l0) await a.keyboard.press('KeyL');
mark('lights', 4.2); await a.waitForTimeout(900); await a.keyboard.press('KeyL'); await a.waitForTimeout(1500); await a.keyboard.press('KeyL'); await a.waitForTimeout(1000); await a.keyboard.press('KeyL'); await a.waitForTimeout(1000);
await a.keyboard.up('KeyW'); await a.keyboard.down('Space'); await a.waitForFunction(() => Math.abs(window.__dr.game.debugState().speed) < 0.3, null, { timeout: 15000 }); await a.keyboard.up('Space');
// ---- 3: on foot, weapon light
await a.keyboard.press('KeyE'); await a.waitForFunction(() => window.__dr.game.debugState().vh < 0); await a.waitForTimeout(700);
mark('foot', 6.1); await a.keyboard.down('KeyW'); await a.waitForTimeout(1600); await a.keyboard.press('KeyF'); await a.waitForTimeout(2000); await a.keyboard.up('KeyW'); await pan(2700, -0.5);
// ---- 4: first kill -> double
let sa = await st(a); const yaw = await a.evaluate(() => window.__dr.game.camYaw);
await send(b, { t: 'dbg', c: 'tp', a: sa.x - Math.sin(yaw) * 1.7, b: sa.z - Math.cos(yaw) * 1.7 }); await b.waitForTimeout(700); await aimAt();
mark('kill', 6.6); await a.waitForTimeout(1300);
for (let i = 0; i < 10 && (await st(b)).snap.f & 1; i++) { await aimAt(); await fire(300); }
await a.waitForTimeout(4200);
// ---- 5: pickups, interiors, cover (weapon light stays on so the camera can see)
const pk = await a.evaluate(() => { const g = window.__dr.game; let best = null; for (const p of g.init.pickups) { if (p[1] < 2 || !p[4]) continue; const d = Math.hypot(p[2], p[3]); if (!best || d < best.d) best = { d, x: p[2], z: p[3] }; } return best; });
await send(a, { t: 'dbg', c: 'grow', a: 0 }); await send(a, { t: 'dbg', c: 'tp', a: pk.x - 1.1, b: pk.z }); await look(-Math.PI / 2, -0.1); await a.waitForTimeout(900);
mark('pickup', 1.9); await a.waitForTimeout(350); await a.keyboard.down('KeyW'); await a.waitForTimeout(800); await a.keyboard.up('KeyW'); await a.keyboard.press('KeyE'); await a.waitForTimeout(1000);
const door = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const b of w.buildings) { if (!b.doorEdges || b.cat !== 'restaurant') continue; const d = Math.hypot(b.cx, b.cz); if (!best || d < best.d) best = { d, b }; } const dr = w.getInterior(best.b).doors[0]; return { x: dr.x, z: dr.z, nx: dr.nx, nz: dr.nz }; });
await send(a, { t: 'dbg', c: 'tp', a: door.x + door.nx * 1.3, b: door.z + door.nz * 1.3 }); await look(Math.atan2(door.nx, door.nz), 0.1); await a.waitForTimeout(900);
mark('interior', 2.3); await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW');
await send(a, { t: 'dbg', c: 'tp', a: door.x + door.nx * 0.5 - door.nz * 4, b: door.z + door.nz * 0.5 + door.nx * 4 }); await look(Math.atan2(door.nx, door.nz) + 0.5, 0.05); await a.waitForTimeout(900);
mark('cover', 1.7); await a.waitForTimeout(250); await a.keyboard.press('KeyQ'); await a.waitForTimeout(500); await a.keyboard.down('KeyD'); await a.waitForTimeout(1300); await a.keyboard.up('KeyD'); await a.keyboard.press('KeyQ');
// ---- 6: giant + rampage
await send(a, { t: 'dbg', c: 'grow', a: 7 }); await send(a, { t: 'dbg', c: 'tp', a: -40, b: 60 }); await a.waitForTimeout(1500);
const nextTarget = () => a.evaluate(() => { const g = window.__dr.game; let best = null; for (const b of g.world.buildings) { if (b.h >= g.me.h * 0.9 || b.area < 150 || g.destroyed.has(b.id)) continue; const d = Math.hypot(b.cx - g.me.x, b.cz - g.me.z); if (!best || d < best.d) best = { d, x: b.cx, z: b.cz }; } g.camYaw += Math.max(-0.25, Math.min(0.25, ((Math.atan2(-(best.x - g.me.x), -(best.z - g.me.z)) - g.camYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI)); g.camPitch = -0.22; });
for (let i = 0; i < 6; i++) { await nextTarget(); await a.waitForTimeout(60); }
mark('rampage', 7.1); await a.waitForTimeout(1200); await a.keyboard.press('KeyG'); await a.keyboard.down('KeyW');
for (let i = 0; i < 50; i++) { await nextTarget(); await a.waitForTimeout(120); } await a.keyboard.up('KeyW');
// ---- 7: victory
await send(a, { t: 'dbg', c: 'grow', a: 11 }); await a.waitForTimeout(900); sa = await st(a);
await send(b, { t: 'dbg', c: 'tp', a: sa.x + 30, b: sa.z }); await b.waitForTimeout(700); await a.keyboard.press('Digit2'); await a.waitForTimeout(300); await aimAt();
mark('victory', 9.5); await a.waitForTimeout(900);
for (let i = 0; i < 14 && !(await st(a)).victory; i++) { await aimAt(); await fire(450); }
console.log('victory', (await st(a)).victory); await a.waitForTimeout(9500);
fs.writeFileSync(`${out}/marks.json`, JSON.stringify(marks, null, 1));
const video = a.video(); await ctxA.close(); await ctxB.close(); fs.renameSync(await video.path(), `${out}/raw.webm`); await browser.close(); console.log('saved', `${out}/raw.webm`);
