// Live two-client audit of world / interiors / rampage / health packs / inventory replication.
// Needs: server on :2606 with DEBUG_HOOKS=1, client on :5106.  Run: NODE_PATH=$(npm root -g) node live.mjs
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const OUT = '/tmp/claude-0/s/403591834359/scratchpad/audit/world/shots';
const URL = process.env.CLIENT_URL ?? 'http://localhost:5106';
const log = (k, v) => console.log(String(k).padEnd(58), typeof v === 'string' ? v : JSON.stringify(v));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
  const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, destroyed: s.destroyed }; });
  const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
  const wait = (p, fn, arg, timeout = 20000) => p.waitForFunction(fn, arg, { timeout });
  const a = await mk('A'), b = await mk('B', { ...(devices['iPhone 13 landscape'] ?? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }) });
  await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
  const code = (await a.textContent('[data-testid=code]')).trim();
  await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
  await b.tap('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")'); await a.click('text=START GAME');
  for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
  await a.waitForTimeout(1500);
  await a.evaluate(() => { window.__dr.game.input.enabled = true; });
  log('quality A / B', [await a.evaluate(() => JSON.parse(localStorage.getItem('dr.settings.v1') ?? '{}').quality ?? '(default high: not touch)'), await b.evaluate(() => JSON.parse(localStorage.getItem('dr.settings.v1') ?? '{}').quality ?? '(default medium: touch)')]);

  // ---------- 1. interiors are generated identically on both clients (compare with the node/server hash)
  const hashFn = async () => { const w = window.__dr.game.world; let s = '', n = 0; for (const bl of w.buildings) if (bl.doorEdges) { s += JSON.stringify(w.getInterior(bl)); n++; } const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return { n, hash: [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 16) }; };
  log('1. interior hash client A', await a.evaluate(hashFn)); log('1. interior hash client B', await b.evaluate(hashFn));
  log('1. wire messages that carry interiors', await a.evaluate(() => Object.keys(window.__dr.game.init ?? {})));

  // ---------- 2. a six-inch player inside a restaurant; furniture collides on the server
  await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await b.evaluate(() => window.__dr.net.send({ t: 'act', a: 'exit' })); await a.waitForTimeout(500);
  const door = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (!bl.doorEdges || bl.cat !== 'restaurant') continue; const it = w.getInterior(bl); const c = it.boxes.find((x) => x.kind === 'counter'); if (!c) continue; const d = Math.hypot(bl.cx, bl.cz); if (!best || d < best.d) best = { d, bl, it, c }; } const dr = best.it.doors[0]; return { id: best.bl.id, name: best.bl.name ?? '', cat: best.bl.cat, x: dr.x - dr.nx * 1.0, z: dr.z - dr.nz * 1.0, nx: dr.nx, nz: dr.nz, boxes: best.it.boxes.length, kinds: [...new Set(best.it.boxes.map((x) => x.kind))], counter: { x: best.c.x, z: best.c.z, hu: best.c.hu, hv: best.c.hv, ux: best.c.ux, uz: best.c.uz, h: best.c.h } }; });
  log('2. target interior', door);
  await send(a, { t: 'dbg', c: 'tp', a: door.x, b: door.z }); await a.waitForTimeout(1000);
  await a.evaluate(([nx, nz]) => { const g = window.__dr.game; g.camYaw = Math.atan2(nx, nz); g.camPitch = 0.1; }, [door.nx, door.nz]); await a.waitForTimeout(1500);
  let sa = await st(a), sb = await st(b);
  log('2. server pos of A inside building? (A view / B view of A)', [await a.evaluate(([id, x, z]) => { const w = window.__dr.game.world; return w.pointInBuilding(w.buildings[id], x, z); }, [door.id, sa.snap.x, sa.snap.z]), await b.evaluate(([id, you]) => { const g = window.__dr.game; const p = g.debugState().players.find((q) => q.id === you); return g.world.pointInBuilding(g.world.buildings[id], p.s.x, p.s.z); }, [door.id, sa.you])]);
  log('2. interior meshes built on client A (city.interiors.size)', await a.evaluate(() => window.__dr.game.city.interiors.size));
  await a.screenshot({ path: `${OUT}/01-interior-restaurant.png` });
  // teleport onto the counter: the server must push us out of the box
  await send(a, { t: 'dbg', c: 'tp', a: door.counter.x, b: door.counter.z }); await a.waitForTimeout(900); sa = await st(a);
  const local = ((c, x, z) => { const dx = x - c.x, dz = z - c.z; return [Math.abs(dx * c.ux + dz * c.uz) - c.hu, Math.abs(-dx * c.uz + dz * c.ux) - c.hv]; })(door.counter, sa.snap.x, sa.snap.z);
  log('2. tp onto counter -> server pos outside counter box? (penetration u,v; >0 = outside on that axis)', local.map((v) => +v.toFixed(3)));
  log('2. characters in scene (players map size) = NPC count + players', await a.evaluate(() => window.__dr.game.players.size));

  // ---------- 3. health packs + inventory replication
  await send(a, { t: 'dbg', c: 'give' }); await send(a, { t: 'dbg', c: 'hp', a: 10 }); await a.waitForTimeout(700); sa = await st(a); sb = await st(b);
  log('3. after give+hp10: A snap {hp,mh,hk,inv,gr,mg,rs}', { hp: sa.snap.hp, mh: sa.snap.mh, hk: sa.snap.hk, inv: sa.snap.inv, gr: sa.snap.gr, mg: sa.snap.mg, rs: sa.snap.rs });
  const aOnB = sb.players.find((p) => p.id === sa.you).s; log('3. what B receives about A (everyone gets everyone\'s inventory)', { hp: aOnB.hp, hk: aOnB.hk, inv: aOnB.inv, gr: aOnB.gr, mg: aOnB.mg, rs: aOnB.rs });
  log('3. HUD chip before heal', await a.evaluate(() => document.querySelector('.chip')?.textContent ?? null));
  await a.keyboard.press('KeyH'); await a.waitForTimeout(700); sa = await st(a); log('3. press H -> hp, hk', [sa.snap.hp, sa.snap.hk]);
  log('3. HUD chip after heal', await a.evaluate(() => document.querySelector('.chip')?.textContent ?? null));
  // a client cannot grant itself health or packs
  await send(b, { t: 'act', a: 'heal' }); await send(b, { t: 'act', a: 'sethp', v: 9999 }); await send(b, { t: 'act', a: 'buy', v: 1 }); await send(b, { t: 'dbg', c: 'hp', a: 55 }); await b.waitForTimeout(600); sb = await st(b);
  await send(b, { t: 'act', a: 'heal' }); await b.waitForTimeout(500); log('3. B (0 packs) hp55 then heal intent -> hp, hk', [(await st(b)).snap.hp, (await st(b)).snap.hk]);

  // ---------- 4. HUD / DOM: anything economy- or status-related on screen?
  const hudKeys = await a.evaluate(() => Object.keys(window.__dr.hud)); log('4. HudState keys', hudKeys.join(','));
  const text = await a.evaluate(() => document.body.innerText); const re = /\$|cash|money|shop|buy|price|bandage|bleed|wound|drunk|alcohol|energy|shield|crate|loot/i;
  log('4. HUD text matches economy/status regex?', re.test(text) ? text.match(re)[0] : false);

  // ---------- 5. rampage: authority, id+seed sync, rubble
  await send(a, { t: 'dbg', c: 'grow', a: 7 }); await send(a, { t: 'dbg', c: 'tp', a: -40, b: 60 }); await a.waitForTimeout(1500);
  const target = await a.evaluate(() => { const g = window.__dr.game; const w = g.world; let best = null; for (const bl of w.buildings) { if (bl.h >= 19 || bl.area < 150) continue; const d = Math.hypot(bl.cx - g.me.x, bl.cz - g.me.z); if (!best || d < best.d) best = { d, id: bl.id, x: bl.cx, z: bl.cz, h: bl.h, cat: bl.cat, ent: !!bl.doorEdges }; } return best; });
  const tall = await a.evaluate(() => { const g = window.__dr.game; const w = g.world; let best = null; for (const bl of w.buildings) { if (bl.h < 25) continue; const d = Math.hypot(bl.cx - g.me.x, bl.cz - g.me.z); if (!best || d < best.d) best = { d, id: bl.id, x: bl.cx, z: bl.cz, h: bl.h }; } return best; });
  log('5. short target / tall target', [target, tall]);
  const walkTo = async (t, ms) => { for (let i = 0; i < ms / 200; i++) { await a.evaluate(([x, z]) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(x - g.me.x), -(z - g.me.z)); g.camPitch = -0.2; }, [t.x, t.z]); await a.keyboard.down('KeyW'); await a.waitForTimeout(200); } await a.keyboard.up('KeyW'); };
  // B (six inches) forges a destroy event and holds the rampage bit: nothing may happen
  await send(b, { t: 'ev', e: { k: 'destroy', b: target.id, seed: 1, by: 1 } }); await send(b, { t: 'act', a: 'destroy', v: target.id });
  await send(b, { t: 'in', s: 999999, mx: 0, my: 1, yw: 0, pt: 0, b: 4, th: 0, st: 0 }); await b.waitForTimeout(500);
  log('5. forged destroy / tiny rampage bit -> destroyed on A, B; B rampage flag', [(await st(a)).destroyed, (await st(b)).destroyed, !!((await st(b)).snap.f & 4)]);
  await walkTo(target, 2400); log('5. rampage OFF, walked into short building -> destroyed', (await st(a)).destroyed);
  await a.keyboard.press('KeyG'); await a.waitForTimeout(300); await walkTo(target, 3200); await a.waitForTimeout(900);
  const ids = (p) => p.evaluate(() => [...window.__dr.game.destroyed].sort((x, y) => x - y));
  const idsA = await ids(a), idsB = await ids(b); log('5. rampage ON -> destroyed ids A', idsA); log('5.                destroyed ids B', idsB);
  log('5. every destroyed building shorter than the giant (19.5 m)?', await a.evaluate(() => { const g = window.__dr.game; return [...g.destroyed].map((id) => g.world.buildings[id].h); }));
  // rubble: same static mesh on both clients (different quality presets)?
  const rub = () => { const g = window.__dr.game; const r = g.city.rubble; let h = 2166136261 >>> 0, verts = 0; for (const m of r.children) { const p = m.geometry.getAttribute('position').array; verts += p.length / 3; for (let i = 0; i < p.length; i++) { h ^= Math.round(p[i] * 100) & 0xffff; h = Math.imul(h, 16777619) >>> 0; } } return { meshes: r.children.length, verts, fnv: h.toString(16) }; };
  log('5. rubble on A', await a.evaluate(rub)); log('5. rubble on B', await b.evaluate(rub));
  await a.screenshot({ path: `${OUT}/02-rampage-rubble-A.png` }); await b.screenshot({ path: `${OUT}/03-rampage-B-view.png` });
  // tiny B can stand in the rubble footprint (no collision), and a taller building still blocks A
  const first = await a.evaluate((id) => { const b = window.__dr.game.world.buildings[id]; return { x: b.cx, z: b.cz }; }, idsA[0]);
  await send(b, { t: 'dbg', c: 'tp', a: first.x, b: first.z }); await b.waitForTimeout(800); sb = await st(b);
  log('5. B tp to centre of destroyed footprint -> offset from requested (m)', +Math.hypot(sb.snap.x - first.x, sb.snap.z - first.z).toFixed(3));
  await send(b, { t: 'dbg', c: 'tp', a: first.x + 400, b: first.z + 300 }); await b.waitForTimeout(400);
  await walkTo(tall, 5000); log(`5. taller building (${tall.h} m) blocks the 19.5 m giant (inside?)`, await a.evaluate((id) => { const g = window.__dr.game; return g.world.pointInBuilding(g.world.buildings[id], g.me.x, g.me.z); }, tall.id));
  const nA = (await st(a)).destroyed;
  // reconnect: destroyed list comes back through MatchInit
  await b.evaluate(() => window.__dr.net.dropForTest()); await b.waitForTimeout(400);
  await wait(b, () => window.__dr.net.status === 'online' && window.__dr.game.debugState().running, null, 15000); await b.waitForTimeout(1500);
  log('5. after B reconnects: destroyed A / B, rubble on B', [nA, (await st(b)).destroyed, await b.evaluate(rub)]);
  log('5. A rubble now', await a.evaluate(rub));
} catch (e) { console.log('SCRIPT ERROR', e?.stack ?? e); } finally { await browser.close(); }
