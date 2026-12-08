// Skeptic live test: PRODUCTION bundle (client/dist served by the game server on :2626), two browser clients.
// Run: NODE_PATH=$(npm root -g) node /tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/live.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-world/shots';
const URL = process.env.CLIENT_URL ?? 'http://localhost:2626';
const log = (k, v) => console.log(String(k).padEnd(64), typeof v === 'string' ? v : JSON.stringify(v));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
  const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, destroyed: s.destroyed, draws: s.draws, tris: s.tris }; });
  const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
  const wait = (p, fn, arg, timeout = 30000) => p.waitForFunction(fn, arg, { timeout });
  const a = await mk('A'), b = await mk('B');
  log('0. bundle is the production build (script src)', await a.evaluate(() => [...document.scripts].map((s) => s.src.replace(location.origin, ''))));
  await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
  const code = (await a.textContent('[data-testid=code]')).trim();
  await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
  await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
  for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 90000);
  await a.waitForTimeout(1500);

  // ---------- 0b. a third browser cannot join the running match (so "late join" is not a thing; only reconnect is)
  const c = await mk('C'); await c.fill('.inp', 'Carol'); await c.click('text=JOIN LOBBY'); await c.fill('.inp.code', code); await c.click('button:has-text("JOIN")'); await c.waitForTimeout(1500);
  log('0b. third client joining the running match -> page text', (await c.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 160)); await c.close();

  // ---------- 1. interiors identical on both prod clients
  const hashFn = async () => { const w = window.__dr.game.world; let s = '', n = 0; for (const bl of w.buildings) if (bl.doorEdges) { s += JSON.stringify(w.getInterior(bl)); n++; } const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return { n, hash: [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 16) }; };
  log('1. interior hash A (prod)', await a.evaluate(hashFn)); log('1. interior hash B (prod)', await b.evaluate(hashFn));

  // ---------- 2. growing while indoors (the 3 -> 4 kill step) in a mid-block building
  await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await send(b, { t: 'act', a: 'exit' }); await a.waitForTimeout(500);
  const SPOT = { b: 1025, x: -639.8312033301353, z: 365.7898523479956 };
  const where = (p, id) => p.evaluate(([id]) => { const g = window.__dr.game, w = g.world; const pl = g.debugState().players.find((q) => q.id === id); const x = pl.s.x, z = pl.s.z; const inb = w.buildings.filter((bl) => w.pointInBuilding(bl, x, z)).map((bl) => `${bl.id}:${bl.cat}:${bl.h}m`); return { x: +x.toFixed(2), z: +z.toFixed(2), h: pl.s.h, insideFootprints: inb }; }, [id]);
  await send(a, { t: 'dbg', c: 'grow', a: 3 }); await a.waitForTimeout(300); await send(a, { t: 'dbg', c: 'tp', a: SPOT.x, b: SPOT.z }); await a.waitForTimeout(1500);
  const you = (await st(a)).you;
  log('2. A at 3 kills indoors: server pos (A view)', await where(a, you)); log('2.                                 (B view)', await where(b, you));
  await a.evaluate(() => { const g = window.__dr.game; g.camPitch = 0.05; }); await a.waitForTimeout(800); await a.screenshot({ path: `${OUT}/01-indoors-1.22m.png` });
  await send(a, { t: 'dbg', c: 'grow', a: 4 }); await a.waitForTimeout(1500);
  log('2. grown to 4 kills, standing still 1.5 s: (A view)', await where(a, you)); log('2.                                         (B view)', await where(b, you));
  await a.screenshot({ path: `${OUT}/02-grown-inside-2.44m.png` });
  // try to walk out: W for 3 s in each of 4 camera directions
  const samples = [];
  for (let d = 0; d < 4; d++) { await a.evaluate((yaw) => { window.__dr.game.camYaw = yaw; }, d * Math.PI / 2); await a.keyboard.down('KeyW'); await a.waitForTimeout(3000); await a.keyboard.up('KeyW'); await a.waitForTimeout(300); const wv = await where(b, you); samples.push(`${wv.x},${wv.z}@${wv.insideFootprints.join('|') || 'street'}`); }
  log('2. after walking W 3 s in 4 directions (B view of A)', samples);
  const rIn = await a.evaluate(() => ({ rampageOk: window.__dr.hud.rampageOk, prompts: [...document.querySelectorAll('.prompt')].map((e) => e.textContent) }));
  log('2. can A rampage out at 2.44 m? hud', rIn);
  await a.screenshot({ path: `${OUT}/03-after-walking.png` });

  // ---------- 3. final-size rampage, two clients, production build
  await send(b, { t: 'dbg', c: 'tp', a: 1500, b: 0 }); await send(a, { t: 'dbg', c: 'grow', a: 12 }); await a.waitForTimeout(400); await send(a, { t: 'dbg', c: 'tp', a: 0, b: 0 }); await a.waitForTimeout(2500);
  const before = await st(a); log('3. before rampage: A h / destroyed / draw calls / tris', [before.snap.h, before.destroyed, before.draws, before.tris]);
  await a.keyboard.press('KeyG'); await a.waitForTimeout(300);
  for (let i = 0; i < 12; i++) { await a.evaluate((yaw) => { const g = window.__dr.game; g.camYaw = yaw; g.camPitch = -0.3; }, i * 0.9); await a.keyboard.down('KeyW'); await a.waitForTimeout(1200); await a.keyboard.up('KeyW'); }
  await a.waitForTimeout(2500);
  const ids = (p) => p.evaluate(() => [...window.__dr.game.destroyed].sort((x, y) => x - y));
  const idsA = await ids(a), idsB = await ids(b);
  log('3. destroyed on A / on B / identical sets', [idsA.length, idsB.length, JSON.stringify(idsA) === JSON.stringify(idsB)]);
  log('3. any destroyed building NOT shorter than the giant', await a.evaluate(() => { const g = window.__dr.game; const h = g.debugState().snap.h; return [...g.destroyed].filter((id) => !(g.world.buildings[id].h < h)).length; }));
  const rub = () => { const g = window.__dr.game; const r = g.city.rubble; let h = 2166136261 >>> 0, verts = 0; for (const m of r.children) { const p = m.geometry.getAttribute('position').array; verts += p.length / 3; for (let i = 0; i < p.length; i += 7) { h ^= Math.round(p[i] * 100) & 0xffff; h = Math.imul(h, 16777619) >>> 0; } } return { meshes: r.children.length, verts, fnv: h.toString(16) }; };
  const rubA = await a.evaluate(rub), rubB = await b.evaluate(rub); log('3. rubble A', rubA); log('3. rubble B', rubB);
  const after = await st(a); log('3. after: A destroyed / draw calls / tris', [after.destroyed, after.draws, after.tris]);
  await a.screenshot({ path: `${OUT}/04-final-size-rampage-A.png` });
  // reconnect with a big destroyed list
  const t0 = Date.now(); await b.evaluate(() => window.__dr.net.dropForTest()); await b.waitForTimeout(400);
  await wait(b, () => window.__dr.net.status === 'online' && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000); const dt = Date.now() - t0; await b.waitForTimeout(1500);
  const idsB2 = await ids(b); log('3. B reconnected in ms / destroyed on B / same set as A now', [dt, idsB2.length, JSON.stringify(idsB2) === JSON.stringify(await ids(a))]);
  log('3. rubble B after reconnect', await b.evaluate(rub)); log('3. rubble A now', await a.evaluate(rub));
  await b.screenshot({ path: `${OUT}/05-B-after-reconnect.png` });
} catch (e) { console.log('SCRIPT ERROR', e?.stack ?? e); } finally { await browser.close(); }
