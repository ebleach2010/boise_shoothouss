// Session 11: growth -> chunk streaming pop, rampage -> collapse + rubble visuals on two clients, chunk dispose/rebuild keeps rubble, reload keeps rubble.
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { quality: 'high', stats: true });
const b = await mk(browser, 'B', { viewport: { width: 640, height: 360 }, quality: 'low' });
await startMatch(a, [b]);
for (const p of [a, b]) { await p.keyboard.press('KeyE'); await wait(p, () => window.__dr.game.debugState().vh < 0, null, 15000); }
// pick a target: lowish building (6..14 m), mid-sized, with open ground on one side
const tgt = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (bl.h < 6 || bl.h > 14 || bl.area < 300 || bl.area > 1500) continue; for (let e = 0; e < bl.n; e++) { const ed = w.edge(bl, e); if (ed.len < 12) continue; const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2; let free = true; for (const d of [8, 16, 24, 32, 40]) if (w.buildingAt(mx + ed.nx * d, mz + ed.nz * d)) { free = false; break; } if (!free) continue; const dd = Math.hypot(bl.cx, bl.cz); if (!best || dd < best.dd) best = { dd, id: bl.id, h: bl.h, area: bl.area, enterable: !!bl.doorEdges, cx: bl.cx, cz: bl.cz, mx, mz, nx: ed.nx, nz: ed.nz, name: bl.name ?? '' }; } } return best; });
log('target building', tgt);
const sx = tgt.mx + tgt.nx * 34, sz = tgt.mz + tgt.nz * 34;
await tp(a, sx, sz); await tp(b, tgt.mx + tgt.nx * 6, tgt.mz + tgt.nz * 6); await a.waitForTimeout(2500);
await setCam(a, Math.atan2(tgt.nx, tgt.nz), -0.05); await setCam(b, Math.atan2(tgt.nx, tgt.nz), 0.25); await a.waitForTimeout(1500);
await shot(a, 's11-01-A-small-before'); await shot(b, 's11-01-B-tiny-facing-target');
// ---- growth: sample chunk streaming per frame
await a.evaluate(() => { window.__ch = []; const g = window.__dr.game; const f = () => { window.__ch.push([Math.round(performance.now()), g.me.h, g.city.activeChunks, [...g.city.chunks.values()].filter((c) => c.group).length, +(g.camera.far).toFixed(0)]); window.__raf = requestAnimationFrame(f); }; f(); });
await grow(a, 7);
await a.waitForFunction(() => window.__dr.game.me.h > 15, null, { timeout: 10000, polling: 30 });
await shot(a, 's11-02-A-just-grown-19m');
await a.waitForTimeout(6000);
const ch = await a.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__ch; });
{ const i0 = ch.findIndex((r) => r[1] > 15); const t0 = ch[i0][0]; const final = ch[ch.length - 1]; const settle = ch.find((r, i) => i >= i0 && r[3] === final[3]); const totalChunks = await a.evaluate(() => window.__dr.game.city.chunks.size);
  log(`growth 0.15->19.5 m: built chunks before=${ch[i0 - 1]?.[3]} final=${final[3]} (of ${totalChunks} total), active final=${final[2]}; frames to settle=${ch.indexOf(settle) - i0}, time to settle=${settle[0] - t0} ms; far ${ch[i0 - 1]?.[4]} -> ${final[4]}`);
  log('per-frame (ms since growth, built chunks):', ch.slice(i0, i0 + 14).map((r) => `${r[0] - t0}:${r[3]}`).join(' ')); }
await shot(a, 's11-03-A-grown-settled');
// ---- rampage
await a.evaluate(() => { window.__ev = []; window.__dr.net.on((m) => { if (m.t === 'ev' && (m.e.k === 'destroy' || m.e.k === 'dmg' || m.e.k === 'kill')) window.__ev.push(m.e); }); });
await b.evaluate(() => { window.__ev = []; window.__dr.net.on((m) => { if (m.t === 'ev' && m.e.k === 'destroy') window.__ev.push(m.e); }); });
await a.keyboard.press('KeyG'); await a.waitForTimeout(500);
log('rampage on:', (await st(a)).hud.rampage, 'h', (await st(a)).h.toFixed(2));
await shot(a, 's11-04-A-rampage-on');
const d0 = (await st(a)).destroyed;
await a.keyboard.down('KeyW');
const hit = await a.waitForFunction((n) => window.__dr.game.debugState().destroyed > n, d0, { timeout: 25000, polling: 50 }).then(() => true, () => false);
await shot(a, 's11-05-A-collapse-t0'); await shot(b, 's11-05-B-collapse-t0');
await a.waitForTimeout(700); await a.keyboard.up('KeyW');
await shot(a, 's11-06-A-collapse-t1');
await a.waitForTimeout(4000);
const evA = await a.evaluate(() => window.__ev), evB = await b.evaluate(() => window.__ev);
log('destroyed something =', hit, '| A events', evA.slice(0, 6), '| B destroy events', evB.slice(0, 4));
log('A feed', (await st(a)).hud.feed, '| B feed', (await st(b)).hud.feed, '| B hp', (await st(b)).hud.hp);
// look back at the rubble from A (turn around / look down) and from B
const did = evA.find((e) => e.k === 'destroy')?.b ?? tgt.id; const db = await a.evaluate((id) => { const bl = window.__dr.game.world.buildings[id]; return { id, cx: bl.cx, cz: bl.cz, h: bl.h, area: bl.area, enterable: !!bl.doorEdges }; }, did);
log('destroyed building', db);
await a.evaluate((d) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(d.cx - g.me.x), -(d.cz - g.me.z)); g.camPitch = -0.45; }, db); await a.waitForTimeout(1500);
await shot(a, 's11-07-A-rubble-from-giant');
await b.evaluate((d) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(d.cx - g.me.x), -(d.cz - g.me.z)); g.camPitch = 0.1; }, db); await b.waitForTimeout(1000);
await shot(b, 's11-07-B-rubble-from-tiny');
log('rubble meshes A/B', await a.evaluate(() => window.__dr.game.city.rubble.children.length), await b.evaluate(() => window.__dr.game.city.rubble.children.length), '| destroyed sets A/B', (await st(a)).destroyed, (await st(b)).destroyed);
// B walks into the footprint (collision gone on both sides?)
await tp(b, db.cx, db.cz); await b.waitForTimeout(1200); const sb = await st(b);
log('B teleported to the centre of the destroyed footprint: client', [sb.x.toFixed(1), sb.z.toFixed(1)], 'server', [sb.snap.x.toFixed(1), sb.snap.z.toFixed(1)], 'expected', [db.cx.toFixed(1), db.cz.toFixed(1)]);
await setCam(b, 0.5, 0.05); await b.waitForTimeout(800); await shot(b, 's11-08-B-inside-rubble');
// ---- chunk dispose/rebuild keeps the building destroyed (B is tiny: view range small)
await tp(b, db.cx + 900, db.cz); await b.waitForTimeout(2500);
const built1 = await b.evaluate((id) => { const c = window.__dr.game.city; return { chunkHasGroup: !!c.chunkOf.get(id)?.group }; }, did);
await tp(b, db.cx + 14, db.cz + 14); await b.waitForTimeout(2500);
await b.evaluate((d) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(d.cx - g.me.x), -(d.cz - g.me.z)); g.camPitch = 0.15; }, db); await b.waitForTimeout(1200);
log('B far away: chunk of destroyed building still built =', built1.chunkHasGroup, '; after coming back built =', await b.evaluate((id) => !!window.__dr.game.city.chunkOf.get(id)?.group, did));
await shot(b, 's11-09-B-back-after-chunk-rebuild');
// ---- reload B: rubble restored from init.destroyed?
await b.reload(); await b.waitForFunction(() => window.__dr && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 30000 });
await b.waitForTimeout(1500);
await b.evaluate((d) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(d.cx - g.me.x), -(d.cz - g.me.z)); g.camPitch = 0.15; }, db); await b.waitForTimeout(1200);
log('B after reload: destroyed', (await st(b)).destroyed, 'rubble meshes', await b.evaluate(() => window.__dr.game.city.rubble.children.length));
await shot(b, 's11-10-B-after-reload');
// ---- flatten several more + giant view
await a.keyboard.down('KeyW'); await a.waitForTimeout(9000); await a.keyboard.up('KeyW');
log('A after 9 s more rampage: destroyed', (await st(a)).destroyed, 'mem', await mem(a));
await a.evaluate(() => { window.__dr.game.camPitch = -0.5; }); await a.waitForTimeout(1500); await shot(a, 's11-11-A-rampage-trail');
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
