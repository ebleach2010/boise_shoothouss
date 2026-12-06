// Skeptic live test 2: PRODUCTION bundle on :2626, two browser clients.
// Run: NODE_PATH=$(npm root -g) node /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/live2.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/shots';
const URL = process.env.CLIENT_URL ?? 'http://localhost:2626';
const log = (k, v) => console.log(String(k).padEnd(66), typeof v === 'string' ? v : JSON.stringify(v));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
  const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, destroyed: s.destroyed, draws: s.draws, tris: s.tris }; });
  const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
  const wait = (p, fn, arg, timeout = 30000) => p.waitForFunction(fn, arg, { timeout });
  const a = await mk('A'), b = await mk('B');
  await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
  const code = (await a.textContent('[data-testid=code]')).trim();
  await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
  await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
  for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 90000);
  await a.waitForTimeout(1500);
  await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await send(b, { t: 'act', a: 'exit' }); await a.waitForTimeout(500);
  const you = (await st(a)).you;
  const where = (p, id) => p.evaluate(([id]) => { const g = window.__dr.game, w = g.world; const pl = g.debugState().players.find((q) => q.id === id); const x = pl.s.x, z = pl.s.z; const inb = w.buildings.filter((bl) => w.pointInBuilding(bl, x, z)).map((bl) => `${bl.id}:${bl.cat}:${bl.h}m`); return { x: +x.toFixed(2), z: +z.toFixed(2), h: +pl.s.h.toFixed(2), in: inb }; }, [id]);
  await send(b, { t: 'dbg', c: 'tp', a: 1500, b: 0 });

  // ---------- 2. growing while indoors at a spot the unit census flagged as a hard softlock
  const SPOT = { b: 1953, x: -137.4617225997078, z: 277.7090857970938 };
  await send(a, { t: 'dbg', c: 'grow', a: 3 }); await a.waitForTimeout(300); await send(a, { t: 'dbg', c: 'tp', a: SPOT.x, b: SPOT.z }); await a.waitForTimeout(1500);
  log('2. A at 3 kills indoors (B view)', await where(b, you));
  await send(a, { t: 'dbg', c: 'grow', a: 4 }); await a.waitForTimeout(1500);
  log('2. A grown to 4 kills, 1.5 s later (B view)', await where(b, you));
  const samples = []; const t0 = Date.now(); let freeAt = -1;
  for (let d = 0; d < 8 && freeAt < 0; d++) { await a.evaluate((yaw) => { window.__dr.game.camYaw = yaw; }, d * Math.PI / 4); await a.keyboard.down('KeyW'); await a.waitForTimeout(5000); await a.keyboard.up('KeyW'); await a.waitForTimeout(300); const wv = await where(b, you); samples.push(`${wv.x},${wv.z}@${wv.in.join('|') || 'street'}`); if (!wv.in.length) freeAt = Date.now() - t0; }
  log('2. A pushes W 5 s in each of 8 directions; server pos after each (B view)', samples); log('2. escaped after ms (-1 = never in 40 s)', freeAt);
  await a.screenshot({ path: `${OUT}/06-softlock-1953-A.png` }); await b.screenshot({ path: `${OUT}/07-softlock-1953-B.png` });

  // ---------- 3a. big giant, rampage OFF, hands off the keyboard
  await send(a, { t: 'dbg', c: 'grow', a: 10 }); await a.waitForTimeout(300); await send(a, { t: 'dbg', c: 'tp', a: 0, b: 0 }); await a.waitForTimeout(250);
  const p0 = await where(b, you); await a.waitForTimeout(3000); const p1 = await where(b, you);
  log('3a. 156 m giant, rampage OFF, no input: server pos at t=0 / t=3 s (B view)', [p0, p1]); log('3a. drift with no input (m)', +Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(1));

  // ---------- 3b. same giant, rampage ON, walk a loop on the west side (B is parked at x=1500)
  const before = await st(a); log('3b. before rampage: destroyed / draw calls / tris', [before.destroyed, before.draws, before.tris]);
  await a.keyboard.press('KeyG'); await a.waitForTimeout(400); log('3b. rampage flag in A\'s snapshot', !!((await st(a)).snap.f & 4));
  for (const [tx, tz] of [[-300, 0], [-300, 300], [0, 300], [0, -300], [-500, -300], [-500, 300], [-150, 100]]) {
    for (let i = 0; i < 14; i++) { const done = await a.evaluate(([x, z]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); g.camPitch = -0.3; return Math.hypot(x - g.me.x, z - g.me.z) < 40; }, [tx, tz]); if (done) break; await a.keyboard.down('KeyW'); await a.waitForTimeout(350); }
    await a.keyboard.up('KeyW');
  }
  await a.waitForTimeout(2500);
  const ids = (p) => p.evaluate(() => [...window.__dr.game.destroyed].sort((x, y) => x - y));
  const idsA = await ids(a), idsB = await ids(b);
  log('3b. destroyed on A / on B / identical sets', [idsA.length, idsB.length, JSON.stringify(idsA) === JSON.stringify(idsB)]);
  log('3b. destroyed buildings NOT shorter than the giant / giant h', await a.evaluate(() => { const g = window.__dr.game; const h = g.debugState().snap.h; return [[...g.destroyed].filter((id) => !(g.world.buildings[id].h < h)).length, h]; }));
  const rub = () => { const g = window.__dr.game; const r = g.city.rubble; let h = 2166136261 >>> 0, verts = 0; for (const m of r.children) { const p = m.geometry.getAttribute('position').array; verts += p.length / 3; for (let i = 0; i < p.length; i += 5) { h ^= Math.round(p[i] * 100) & 0xffff; h = Math.imul(h, 16777619) >>> 0; } } return { meshes: r.children.length, verts, fnv: h.toString(16) }; };
  log('3b. rubble A', await a.evaluate(rub)); log('3b. rubble B', await b.evaluate(rub));
  const after = await st(a); log('3b. after: destroyed / draw calls / tris / A kills', [after.destroyed, after.draws, after.tris, after.snap.k]);
  log('3b. victory screen up? (must be false for this test to count)', await a.evaluate(() => !!window.__dr.hud.victory));
  await a.screenshot({ path: `${OUT}/08-giant-rampage-A.png` });
  const t1 = Date.now(); await b.evaluate(() => window.__dr.net.dropForTest()); await b.waitForTimeout(400);
  await wait(b, () => window.__dr.net.status === 'online' && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000); const dt = Date.now() - t1; await b.waitForTimeout(2000);
  const idsB2 = await ids(b), idsA2 = await ids(a); log('3b. B reconnected in ms / destroyed on B / same set as A now', [dt, idsB2.length, JSON.stringify(idsB2) === JSON.stringify(idsA2)]);
  log('3b. rubble B after reconnect', await b.evaluate(rub)); log('3b. rubble A now', await a.evaluate(rub));
  await b.screenshot({ path: `${OUT}/09-B-after-reconnect.png` });
} catch (e) { console.log('SCRIPT ERROR', e?.stack ?? e); } finally { await browser.close(); }
