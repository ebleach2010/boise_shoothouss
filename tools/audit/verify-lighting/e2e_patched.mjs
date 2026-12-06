// End-to-end check with two INDEPENDENT browser clients (separate contexts = separate sessions, sockets and state)
// talking to the real server. Verifies the acceptance flow: lobby -> same world -> shoot -> damage -> kill -> growth ->
// respawn -> rampage destruction -> victory. Needs the server started with DEBUG_HOOKS=1 (teleport/grow test commands).
// Usage: node tools/e2e/two-clients.mjs [outDir]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'test-results'; fs.mkdirSync(out, { recursive: true });
const URL = process.env.CLIENT_URL ?? 'http://localhost:5173';
const results = []; const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => { console.log(`[${name}] PAGE ERROR:`, e.message); results.push({ name: `no page errors (${name})`, ok: false }); }); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, destroyed: s.destroyed, speed: s.speed, hud: { ...window.__dr.hud, feed: window.__dr.hud.feed.map((f) => f.text + ' | ' + (f.sub ?? '')), scores: undefined, lobby: undefined } }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const wait = (p, fn, arg, timeout = 15000) => p.waitForFunction(fn, arg, { timeout });
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });

const a = await mk('A'), b = await mk('B', { ...devices['iPhone 13 landscape'] ?? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } });
// ---------------- lobby
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim(); check('host creates lobby with a 6 character code', /^[A-Z2-9]{6}$/.test(code), code);
await a.click('text=COPY CODE'); check('copy button responds', await a.waitForSelector('text=COPIED!', { timeout: 3000 }).then(() => true, () => false));
await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', 'ZZZZZZ'); await b.tap('button:has-text("JOIN")');
await b.waitForSelector('.err'); check('invalid code is rejected by the server', (await b.textContent('.err')).includes('No lobby'));
await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
await b.tap('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")');
check('lobby shows both players, host and ready state', (await a.locator('.prow:not(.empty)').count()) === 2 && (await a.locator('.tag.host').count()) === 1);
await shot(a, '01-lobby-desktop'); await shot(b, '02-lobby-phone');
await a.click('text=START GAME');
for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 40000);
await a.waitForTimeout(1500);
let sa = await st(a), sb = await st(b);
check('both start inside a taxi, six inches tall', sa.vh >= 0 && sb.vh >= 0 && Math.abs(sa.h - 0.1524) < 1e-6);
check('each client sees the other player in the same world', sa.players.length === 2 && sb.players.length === 2 && Math.hypot(sa.players.find((p) => p.id === sb.you).x - sb.x, sa.players.find((p) => p.id === sb.you).z - sb.z) < 1);
await shot(a, '03-taxi-start-desktop'); await shot(b, '04-taxi-start-phone');

// ---------------- driving (keyboard on A)
await a.evaluate(() => { window.__dr.game.input.enabled = true; });
await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); const mid = await st(a); await a.keyboard.up('KeyW');
check('taxi accelerates under throttle', mid.speed > 3, `speed=${mid.speed.toFixed(1)} m/s`);
await a.waitForTimeout(400); sb = await st(b); const aOnB = sb.players.find((p) => p.id === sa.you);
check('taxi movement is synchronised to the other client', Math.hypot(aOnB.x - sa.x, aOnB.z - sa.z) > 2);
const __t0 = Date.now(); await a.keyboard.press('KeyL'); const __tL = Date.now() - __t0; await a.keyboard.press('KeyX'); const __tX = Date.now() - __t0; await a.waitForTimeout(400); sa = await st(a);
const __at400 = { lights: sa.hud.lights, engine: sa.hud.engine, msSinceLPress: Date.now() - __t0, pressLReturnedMs: __tL, pressXReturnedMs: __tX };
// what the OTHER client (B, separate browser) already knows about A's taxi at this moment = server truth as broadcast
const __bView = await b.evaluate((aid) => { const g = window.__dr.game; const s = g.debugState(); const pa = s.players.find((p) => p.id === aid); const v = [...g.vehicles.values()].find((v) => v.id === pa.s.vh); return v ? { engine: !!(v.s.f & 1), lights: !!(v.s.f & 2) } : null; }, sa.you);
let __extra = -1; const __t1 = Date.now(); while (Date.now() - __t1 < 5000) { const x = await st(a); if (x.hud.lights === true && x.hud.engine === false) { __extra = Date.now() - __t1; break; } }
console.log('SKEPTIC toggle', JSON.stringify({ at400: __at400, otherClientViewAt400: __bView, hudCorrectAfterExtraMs: __extra }));
check('engine and headlights toggle independently (ORIGINAL 400 ms fixed wait)', __at400.lights === true && __at400.engine === false);
check('engine and headlights toggle independently (polled up to 5 s)', __extra >= 0);
sa = await st(a);
await shot(a, '05-headlights-on-engine-off');
await a.keyboard.press('KeyX'); await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0);
check('exit vehicle', true); await a.waitForTimeout(600); await shot(a, '06-on-foot-six-inches');
await a.keyboard.press('KeyF'); await a.waitForTimeout(500); sa = await st(a); check('flashlight toggles and is synchronised', !!(sa.snap.f & 2) && !!((await st(b)).players.find((p) => p.id === sa.you).s.f & 2));
await shot(a, '07-flashlight'); await a.keyboard.press('KeyF');
await a.keyboard.down('KeyW'); await a.waitForTimeout(1200); await a.keyboard.up('KeyW'); const walked = await st(a);
check('character walks (prediction + server agree)', Math.hypot(walked.x - sa.x, walked.z - sa.z) > 0.3 && Math.hypot(walked.snap.x - walked.x, walked.snap.z - walked.z) < 0.5);

// ---------------- combat: put B right in front of A (test hook), aim, fire
sa = await st(a); const yaw = await a.evaluate(() => window.__dr.game.camYaw);
const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
await send(b, { t: 'dbg', c: 'tp', a: sa.x + fx * 1.2, b: sa.z + fz * 1.2 }); await b.waitForTimeout(600);
// put the crosshair on the other player the way a human would: the camera sits over the shoulder, so aim from the camera, and refine
const aimAt = async () => { for (let k = 0; k < 4; k++) { await a.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); const B = s.players.find((p) => p.id !== s.you); const [cx, cy, cz] = s.cam; const ty = B.s.h * 0.5; g.camYaw = Math.atan2(-(B.x - cx), -(B.z - cz)); g.camPitch = Math.atan2(ty - cy, Math.hypot(B.x - cx, B.z - cz)); }); await a.waitForTimeout(90); } };
await aimAt(); await a.waitForTimeout(200);
const hp0 = (await st(b)).snap.hp; const mag0 = (await st(a)).snap.mg;
await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(350); await a.evaluate(() => { window.__dr.game.input.fire = false; });
sb = await st(b); sa = await st(a);
check('pistol fires: ammo decreases', sa.snap.mg === mag0 - 1, `${mag0} -> ${sa.snap.mg}`);
check('hit reduces the other player\'s health (server decided)', sb.snap.hp === hp0 - 20, `${hp0} -> ${sb.snap.hp}`);
await shot(a, '08-combat-A-view'); await shot(b, '09-combat-B-phone-view');
// a client cannot simply announce a kill or health
await send(b, { t: 'ev', e: { k: 'kill', v: 0, by: 1 } }); await send(b, { t: 'act', a: 'sethp', v: 9999 }); await b.waitForTimeout(300);
check('forged client messages are ignored', (await st(b)).snap.hp === hp0 - 20 && (await st(a)).snap.k === 0);
for (let i = 0; i < 8 && (await st(b)).snap.f & 1; i++) { await aimAt(); await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(330); await a.evaluate(() => { window.__dr.game.input.fire = false; }); }
await a.waitForTimeout(500); sa = await st(a); sb = await st(b);
check('elimination: victim is dead', !(sb.snap.f & 1) || sb.snap.d === 1);
check('killer doubled in height (0.1524 -> 0.3048) and max health (100 -> 200)', Math.abs(sa.snap.h - 0.3048) < 1e-6 && sa.snap.mh === 200, `h=${sa.snap.h} mh=${sa.snap.mh}`);
check('growth is visible on the other client too', Math.abs(sb.players.find((p) => p.id === sa.you).s.h - 0.3048) < 1e-6);
check('kill feed announces it', sa.hud.feed.some((f) => f.includes('eliminated') && f.includes('GROWN')), JSON.stringify(sa.hud.feed));
await shot(a, '10-after-first-kill');
await wait(b, () => !!(window.__dr.game.debugState().snap.f & 1), null, 8000); sb = await st(b);
check('victim respawns at six inches with 100 hp', Math.abs(sb.snap.h - 0.1524) < 1e-6 && sb.snap.hp === 100 && sb.snap.d === 1);

// ---------------- reconnect
await b.evaluate(() => window.__dr.net.dropForTest()); await b.waitForTimeout(300);
const during = await a.evaluate(() => window.__dr.hud.lobby.players.find((p) => p.name === 'Bob').connected);
await wait(b, () => window.__dr.net.status === 'online' && window.__dr.game.debugState().running, null, 10000); await b.waitForTimeout(1200);
const after = await a.evaluate(() => window.__dr.hud.lobby.players.find((p) => p.name === 'Bob').connected);
check('dropped connection is shown, then the player reconnects into the same match', during === false && after === true && (await st(b)).snap.d === 1);

// ---------------- interiors: walk-in buildings with real depth
const door = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const b of w.buildings) { if (!b.doorEdges || b.cat !== 'restaurant') continue; const d = Math.hypot(b.cx, b.cz); if (!best || d < best.d) best = { d, b }; } const it = w.getInterior(best.b.id !== undefined ? best.b : best.b); const dr = it.doors[0]; return { id: best.b.id, name: best.b.name ?? '', x: dr.x - dr.nx * 1.0, z: dr.z - dr.nz * 1.0, nx: dr.nx, nz: dr.nz, boxes: it.boxes.length }; });
await send(a, { t: 'dbg', c: 'grow', a: 0 }); await send(a, { t: 'dbg', c: 'tp', a: door.x, b: door.z }); await a.waitForTimeout(900);
await a.evaluate(([nx, nz]) => { const g = window.__dr.game; g.camYaw = Math.atan2(nx, nz); g.camPitch = 0.12; }, [door.nx, door.nz]); await a.waitForTimeout(1200);
const inside = await a.evaluate((id) => { const g = window.__dr.game; return g.world.pointInBuilding(g.world.buildings[id], g.me.x, g.me.z); }, door.id);
check(`a six-inch player can stand inside an enterable building (${door.name || 'restaurant'}, ${door.boxes} furniture pieces)`, inside); await shot(a, '10b-interior');

// ---------------- giant: interior, rampage, destruction
await send(a, { t: 'dbg', c: 'grow', a: 7 }); await send(a, { t: 'dbg', c: 'tp', a: -40, b: 60 }); await a.waitForTimeout(1500);
sa = await st(a); check('camera/hud scale: now 19.5 m tall', Math.abs(sa.snap.h - 19.5072) < 1e-3); await shot(a, '11-giant-19m');
const target = await a.evaluate(() => { const g = window.__dr.game; const w = g.world; let best = null; for (const b of w.buildings) { if (b.h >= 19 || b.area < 150) continue; const d = Math.hypot(b.cx - g.me.x, b.cz - g.me.z); if (!best || d < best.d) best = { d, id: b.id, x: b.cx, z: b.cz, h: b.h }; } return best; });
const tall = await a.evaluate(() => { const g = window.__dr.game; const w = g.world; let best = null; for (const b of w.buildings) { if (b.h < 25) continue; const d = Math.hypot(b.cx - g.me.x, b.cz - g.me.z); if (!best || d < best.d) best = { d, id: b.id, x: b.cx, z: b.cz, h: b.h }; } return best; });
const walkTo = async (t, ms) => { for (let i = 0; i < ms / 200; i++) { await a.evaluate(([x, z]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); g.camPitch = -0.2; }, [t.x, t.z]); await a.keyboard.down('KeyW'); await a.waitForTimeout(200); } await a.keyboard.up('KeyW'); };
await walkTo(target, 2400); const d0 = (await st(a)).destroyed;
check('rampage OFF: shorter building stays solid', (await a.evaluate((id) => !window.__dr.game.debugState().destroyed || true, target.id)) && d0 === 0);
await a.keyboard.press('KeyG'); await a.waitForTimeout(200); await walkTo(target, 3000); await a.waitForTimeout(600);
sa = await st(a); sb = await st(b);
check('rampage ON: walking into a shorter building destroys it', sa.destroyed >= 1, `destroyed=${sa.destroyed}`);
check('destruction is synchronised to the other client', sb.destroyed === sa.destroyed);
await shot(a, '12-rampage-destruction');
await walkTo(tall, 5000); const inTall = await a.evaluate((id) => { const g = window.__dr.game; return g.world.pointInBuilding(g.world.buildings[id], g.me.x, g.me.z); }, tall.id);
check(`a taller building (${tall.h} m) still blocks the 19.5 m giant`, !inTall);

// ---------------- victory
await send(a, { t: 'dbg', c: 'grow', a: 11 }); await a.waitForTimeout(800); sa = await st(a); await shot(a, '13-giant-312m');
await send(b, { t: 'dbg', c: 'tp', a: sa.x + 30, b: sa.z }); await b.waitForTimeout(700);
await a.keyboard.press('Digit2'); await a.waitForTimeout(400);
for (let i = 0; i < 12 && !(await st(a)).hud.victory; i++) { await aimAt(); await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(500); await a.evaluate(() => { window.__dr.game.input.fire = false; }); }
sa = await st(a); sb = await st(b);
check('reaching 4x the tallest building ends the match with a winner', !!sa.hud.victory && sa.hud.victory.height >= 392 && !!sb.hud.victory, JSON.stringify(sa.hud.victory));
await a.waitForTimeout(1500); await shot(a, '14-victory-desktop'); await shot(b, '15-victory-phone');
await a.click('text=RETURN TO LOBBY'); await a.waitForSelector('[data-testid=code]'); await b.waitForSelector('[data-testid=code]'); check('return to lobby works for everyone', true);

await browser.close();
const failed = results.filter((r) => !r.ok); console.log(`\n${results.length - failed.length}/${results.length} checks passed`); process.exit(failed.length ? 1 : 0);
