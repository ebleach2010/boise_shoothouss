// Session 14: projectile mesh leak, rubble has no collision (tiny player inside a rubble block), stats overlay overlap, touch double-tap cover (burst).
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { viewport: { width: 640, height: 360 }, quality: 'low', stats: true });
const b = await mk(browser, 'B', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, quality: 'low', stats: true });
await startMatch(a, [b]);
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0, null, 15000);
await b.locator('.t-use').tap(); await wait(b, () => window.__dr.game.debugState().vh < 0, null, 15000);
// ---- 3. stats overlay vs HUD panel
const ov = (p) => p.evaluate(() => { const r = (s) => document.querySelector(s)?.getBoundingClientRect(); const x = (p, q) => p && q ? { w: Math.round(Math.min(p.right, q.right) - Math.max(p.left, q.left)), h: Math.round(Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)) } : null; const s = r('.stats'), hp = r('.hpanel'), fd = r('.feed'); return { vw: innerWidth, vh: innerHeight, stats: s && [Math.round(s.left), Math.round(s.top), Math.round(s.right), Math.round(s.bottom)], hpanel: hp && [Math.round(hp.left), Math.round(hp.top), Math.round(hp.right), Math.round(hp.bottom)], overlapStatsHpanel: x(s, hp) }; });
for (const [w, h] of [[1280, 720], [800, 450], [844, 390], [640, 360]]) { await a.setViewportSize({ width: w, height: h }); await a.waitForTimeout(500); const o = await ov(a); log(`stats overlay ${w}x${h}:`, o, o.overlapStatsHpanel && o.overlapStatsHpanel.w > 0 && o.overlapStatsHpanel.h > 0 ? 'OVERLAPS HUD PANEL' : 'clear'); if (w === 844) await shot(a, 's14-01-stats-overlap-844x390'); if (w === 800) await shot(a, 's14-01-stats-overlap-800x450'); }
log('stats overlay touch 844x390:', await ov(b)); await shot(b, 's14-01-stats-touch-844x390');
// ---- 1. projectile meshes
await send(a, { t: 'dbg', c: 'give' }); await a.waitForTimeout(400);
const fireN = async (digit, n, gap) => { await a.keyboard.press(digit); await a.waitForTimeout(500); await setCam(a, 0.3, 0.9); for (let i = 0; i < n; i++) { await a.evaluate(() => { const g = window.__dr.game.input; g.fire = true; g.firePressed = true; }); await a.waitForTimeout(150); await a.evaluate(() => { window.__dr.game.input.fire = false; }); await a.waitForTimeout(gap); if ((await st(a)).snap.mg === 0) { await a.keyboard.press('KeyR'); await a.waitForTimeout(2600); } } };
const g0 = await mem(a);
let seen = 0; await a.evaluate(() => { window.__maxProj = 0; window.__projIds = new Set(); window.__dr.net.on((m) => { if (m.t === 'snap') for (const p of m.pr) window.__projIds.add(p[0]); }); });
await fireN('Digit6', 4, 900); await a.waitForTimeout(4000);
const g1 = await mem(a); const n1 = await a.evaluate(() => window.__projIds.size);
await fireN('Digit7', 6, 1300); await a.waitForTimeout(5000);
const g2 = await mem(a); const n2 = await a.evaluate(() => window.__projIds.size);
log(`projectile leak: geometries ${g0.geos} -> after ${n1} grenades ${g1.geos} -> after ${n2 - n1} rockets ${g2.geos}; live projectiles now ${await a.evaluate(() => window.__dr.game.projs.size)}; scene children ${g0.sceneChildren} -> ${g2.sceneChildren}`);
// ---- 2. rubble: no collision; tiny player inside a block
const tgt = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (bl.h < 6 || bl.h > 14 || bl.area < 300 || bl.area > 1500) continue; for (let e = 0; e < bl.n; e++) { const ed = w.edge(bl, e); if (ed.len < 12) continue; const mx = ed.ax + ed.tx * ed.len / 2, mz = ed.az + ed.tz * ed.len / 2; let free = true; for (const d of [8, 16, 24, 32, 40]) if (w.buildingAt(mx + ed.nx * d, mz + ed.nz * d)) { free = false; break; } if (!free) continue; const dd = Math.hypot(bl.cx, bl.cz); if (!best || dd < best.dd) best = { dd, id: bl.id, cx: bl.cx, cz: bl.cz, mx, mz, nx: ed.nx, nz: ed.nz }; } } return best; });
await tp(a, tgt.mx + tgt.nx * 30, tgt.mz + tgt.nz * 30); await a.waitForTimeout(1200); await grow(a, 7); await a.waitForTimeout(1200);
await setCam(a, Math.atan2(tgt.nx, tgt.nz), -0.05); await a.keyboard.press('KeyG'); await a.waitForTimeout(300);
await a.keyboard.down('KeyW'); await a.waitForFunction(() => window.__dr.game.debugState().destroyed > 0, null, { timeout: 30000, polling: 50 }).catch(() => log('nothing destroyed')); await a.keyboard.up('KeyW'); await a.waitForTimeout(3500);
await b.waitForFunction(() => window.__dr.game.city.rubble.children.length > 0, null, { timeout: 5000 }).catch(() => log('B has no rubble'));
const blk = await b.evaluate(() => { const g = window.__dr.game; const mesh = g.city.rubble.children[0]; const pos = mesh.geometry.getAttribute('position'); let best = null; for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (!best || y > best.y) best = { y, i }; }
  // the tallest vertex belongs to a box top: average the top-face vertices at that height that are within 6 m
  let sx = 0, sz = 0, n = 0; const bx = pos.getX(best.i), bz = pos.getZ(best.i); for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i) - best.y) < 1e-4 && Math.hypot(pos.getX(i) - bx, pos.getZ(i) - bz) < 9) { sx += pos.getX(i); sz += pos.getZ(i); n++; }
  return { topY: +best.y.toFixed(2), x: sx / n, z: sz / n, n, verts: pos.count, id: [...g.destroyed][0] }; });
log('tallest rubble block on B:', blk);
await tp(b, blk.x, blk.z); await b.waitForTimeout(1500);
const sb = await st(b);
log(`B (h=${sb.h.toFixed(2)} m) teleported to the centre of a rubble block ${blk.topY} m tall: server pos`, [sb.snap.x.toFixed(2), sb.snap.z.toFixed(2)], 'wanted', [blk.x.toFixed(2), blk.z.toFixed(2)], '-> standing inside the block =', Math.hypot(sb.snap.x - blk.x, sb.snap.z - blk.z) < 0.3);
await shot(b, 's14-02-B-inside-rubble-block');
// what A (looking down at the rubble) sees of B
await a.evaluate((d) => { const g = window.__dr.game; g.camYaw = Math.atan2(-(d.x - g.camera.position.x), -(d.z - g.camera.position.z)); g.camPitch = Math.atan2(0 - g.camera.position.y, Math.hypot(d.x - g.camera.position.x, d.z - g.camera.position.z)); }, blk); await a.waitForTimeout(1200);
await a.setViewportSize({ width: 1280, height: 720 }); await a.waitForTimeout(1500); await shot(a, 's14-03-A-view-of-rubble-with-B-inside');
// ---- 4. double tap (burst, no awaits between the four touch commands)
const cdp = await b.__ctx.newCDPSession(b);
const wall = await b.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (bl.doorEdges || bl.h < 3 || g.destroyed.has(bl.id)) continue; const d = Math.hypot(bl.cx - g.me.x, bl.cz - g.me.z); if (d > 400) continue; for (let e = 0; e < bl.n; e++) { const ed = w.edge(bl, e); if (ed.len < 6 || ed.len > 30) continue; const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * 0.3, z = ed.az + ed.tz * ed.len / 2 + ed.nz * 0.3; if (w.buildingAt(x, z)) continue; if (!best || d < best.d) best = { d, x, z, nx: ed.nx, nz: ed.nz }; } } return best; });
await tp(b, wall.x, wall.z); await b.waitForTimeout(900); await setCam(b, Math.atan2(wall.nx, wall.nz), -0.05); await b.waitForTimeout(600);
await b.evaluate(() => { window.__pd = []; document.getElementById('touch').addEventListener('pointerdown', (e) => window.__pd.push(Math.round(performance.now())), true); });
for (let attempt = 0; attempt < 3; attempt++) {
  const T = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const p1 = [{ x: 520, y: 120, id: 1 }];
  await Promise.all([T('touchStart', p1), T('touchEnd', p1), T('touchStart', p1), T('touchEnd', p1)]);
  await b.waitForTimeout(700);
  const pd = await b.evaluate(() => window.__pd.splice(0)); const s = await st(b);
  log(`double-tap attempt ${attempt}: pointerdown gap ${pd.length >= 2 ? pd[1] - pd[0] : 'n/a'} ms (${pd.length} downs), nearWall ${s.hud.nearWall} -> in cover ${s.hud.cover}`);
  if (s.hud.cover) { await shot(b, 's14-04-B-doubletap-cover'); break; }
}
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
