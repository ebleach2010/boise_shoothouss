// Session 2: prediction divergence on foot / taxi at speed / cover / entering an interior; engine+lights toggle latency.
import { launch, mk, phoneOpts, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem, sleep } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A');
const b = await mk(browser, 'B', phoneOpts());
await startMatch(a, [b]);
await a.waitForTimeout(1500);
// instrument reconcile on A: record correction magnitude every snapshot
await a.evaluate(() => {
  const g = window.__dr.game; window.__rec = []; window.__tag = 'idle';
  const orig = g.reconcile.bind(g);
  g.reconcile = function (ps, s) {
    const drv0 = g.myVeh >= 0; const ox = drv0 ? g.veh.x : g.me.x, oz = drv0 ? g.veh.z : g.me.z; const e0x = g.errX, e0z = g.errZ; const pend0 = g.pending.length; const mv0 = g.myVeh;
    orig(ps, s);
    const drv = g.myVeh >= 0; const nx = drv ? g.veh.x : g.me.x, nz = drv ? g.veh.z : g.me.z;
    const corr = Math.hypot(ox - nx, oz - nz); const tot = Math.hypot(ox - nx + e0x, oz - nz + e0z);
    window.__rec.push({ tag: window.__tag, t: performance.now(), corr, tot, snapped: tot > 1e-9 && g.errX === 0 && g.errZ === 0, veh: g.myVeh, modeChanged: mv0 !== g.myVeh, speed: g.veh.speed, pend0, pend: g.pending.length, srv: [ps.x, ps.z], cli: [nx, nz], lag: Math.hypot(ps.x - nx, ps.z - nz), cover: !!g.me.cover, fps: window.__dr.hud.fps });
  };
});
const tag = (t) => a.evaluate((t) => { window.__tag = t; }, t);
const summarize = async (t) => {
  const r = await a.evaluate((t) => window.__rec.filter((x) => x.tag === t), t);
  if (!r.length) { log(t, 'no samples'); return r; }
  const c = r.map((x) => x.corr).sort((p, q) => p - q); const q = (f) => c[Math.min(c.length - 1, Math.floor(c.length * f))];
  const maxSpeed = Math.max(...r.map((x) => Math.abs(x.speed)));
  log(`[${t}] n=${r.length} corr median=${q(0.5).toExponential(2)} p90=${q(0.9).toExponential(2)} max=${c[c.length - 1].toFixed(4)} m | snaps=${r.filter((x) => x.snapped && x.tot > 0.5).length} | maxLag(srv vs predicted)=${Math.max(...r.map((x) => x.lag)).toFixed(2)} | maxPending=${Math.max(...r.map((x) => x.pend0))} | maxSpeed=${maxSpeed.toFixed(1)} m/s | fps~${r[r.length - 1].fps}`);
  return r;
};

// ---- 0. engine / lights toggle latency (flaky e2e check)
await a.evaluate(() => { window.__dr.game.input.enabled = true; });
const lat = [];
for (let i = 0; i < 12; i++) {
  const key = i % 2 ? 'KeyX' : 'KeyL'; const field = i % 2 ? 'engine' : 'lights';
  const before = await a.evaluate((f) => window.__dr.hud[f], field); const t0 = Date.now();
  await a.keyboard.press(key);
  const ok = await a.waitForFunction(([f, v]) => window.__dr.hud[f] !== v, [field, before], { timeout: 4000, polling: 20 }).then(() => true, () => false);
  lat.push({ key, ok, ms: Date.now() - t0 });
}
log('toggle latency', lat.map((l) => `${l.key}:${l.ok ? l.ms + 'ms' : 'TIMEOUT'}`).join(' '));
// leave the taxi with engine on, lights on (6 toggles each -> back to initial: lights off, engine on)
log('after toggles hud', await a.evaluate(() => ({ engine: window.__dr.hud.engine, lights: window.__dr.hud.lights })));

// ---- 1. taxi at speed: hold W, small steering taps
await tag('taxi');
await a.keyboard.down('KeyW');
for (let i = 0; i < 14; i++) {
  await a.waitForTimeout(1000);
  if (i === 4) { await a.keyboard.down('KeyD'); await a.waitForTimeout(250); await a.keyboard.up('KeyD'); }
  if (i === 8) { await a.keyboard.down('KeyA'); await a.waitForTimeout(250); await a.keyboard.up('KeyA'); }
  const s = await st(a); if (i % 2 === 0) log(`taxi t=${i + 1}s speed=${s.speed.toFixed(1)} m/s hudMph=${s.hud.speedMph.toFixed(0)} pos=${s.x.toFixed(1)},${s.z.toFixed(1)} srv=${s.snap.x.toFixed(1)},${s.snap.z.toFixed(1)} chunks=${s.hud.chunks} fps=${s.hud.fps}`);
  if (i === 9) await shot(a, 's2-01-taxi-speed');
}
await a.keyboard.up('KeyW');
await a.keyboard.down('Space'); await a.waitForTimeout(2500); await a.keyboard.up('Space');
await tag('idle'); const taxiRec = await summarize('taxi');
const big = taxiRec.filter((x) => x.corr > 0.5).slice(0, 8); if (big.length) log('taxi large corrections', big.map((x) => ({ corr: +x.corr.toFixed(2), speed: +x.speed.toFixed(1), pend0: x.pend0, snapped: x.snapped })));
await shot(a, 's2-02-taxi-stopped');

// ---- 2. on foot: square walk with yaw changes
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await a.waitForTimeout(500);
// move to open road spot (current position is beside the taxi)
await tag('foot');
for (const [key, yaw] of [['KeyW', 0], ['KeyD', 0.8], ['KeyS', 1.6], ['KeyA', 2.4], ['KeyW', 3.2], ['KeyW', -1]]) {
  await setCam(a, yaw, -0.1); await a.keyboard.down(key); await a.waitForTimeout(1300); await a.keyboard.up(key);
}
await a.waitForTimeout(300); await tag('idle'); await summarize('foot');

// ---- 3. cover: find the nearest non-enterable building wall, teleport next to it, take cover, slide + peek
const wall = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (bl.doorEdges || bl.h < 3) continue; const d = Math.hypot(bl.cx - g.me.x, bl.cz - g.me.z); if (d > 400) continue; for (let e = 0; e < bl.n; e++) { const ed = w.edge(bl, e); if (ed.len < 6 || ed.len > 30) continue; const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * 0.3, z = ed.az + ed.tz * ed.len / 2 + ed.nz * 0.3; if (w.buildingAt(x, z)) continue; if (!best || d < best.d) best = { d, x, z, nx: ed.nx, nz: ed.nz, tx: ed.tx, tz: ed.tz, len: ed.len, id: bl.id }; } } return best; });
log('cover wall', wall);
await tp(a, wall.x, wall.z); await a.waitForTimeout(700);
await setCam(a, Math.atan2(wall.nx, wall.nz), -0.05); await a.waitForTimeout(300); // look at the wall (forward = -n)
await tag('cover');
await a.keyboard.press('KeyQ'); await a.waitForTimeout(600);
let s = await st(a); log('in cover?', { hudCover: s.hud.cover, snapCv: s.snap.cv, f: s.snap.f });
await shot(a, 's2-03-cover');
await a.keyboard.down('KeyD'); await a.waitForTimeout(2600); await a.keyboard.up('KeyD'); s = await st(a); log('after slide D', { cover: s.hud.cover, peek: s.hud.peek, cv: s.snap.cv, cli: [s.x, s.z], srv: [s.snap.x, s.snap.z] });
await a.keyboard.down('KeyA'); await a.waitForTimeout(5200); await a.keyboard.up('KeyA'); s = await st(a); log('after slide A', { cover: s.hud.cover, peek: s.hud.peek, cv: s.snap.cv, cli: [s.x, s.z], srv: [s.snap.x, s.snap.z] });
await shot(a, 's2-04-cover-peek');
await a.keyboard.press('KeyQ'); await a.waitForTimeout(400);
await tag('idle'); await summarize('cover');

// ---- 4. entering an interior through a door on foot
const door = await a.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (!bl.doorEdges) continue; const d = Math.hypot(bl.cx - g.me.x, bl.cz - g.me.z); if (!best || d < best.d) best = { d, bl }; } const it = w.getInterior(best.bl); const dr = it.doors[0]; return { id: best.bl.id, cat: best.bl.cat, name: best.bl.name ?? '', x: dr.x, z: dr.z, nx: dr.nx, nz: dr.nz, boxes: it.boxes.length, area: best.bl.area }; });
log('door', door);
await tp(a, door.x + door.nx * 1.2, door.z + door.nz * 1.2); await a.waitForTimeout(700);
await setCam(a, Math.atan2(door.nx, door.nz), 0.05); await a.waitForTimeout(300);
await shot(a, 's2-05-door-outside');
await tag('door');
await a.keyboard.down('KeyW'); await a.waitForTimeout(3500); await a.keyboard.up('KeyW');
await a.waitForTimeout(400); await tag('idle'); await summarize('door');
s = await st(a); const inside = await a.evaluate((id) => { const g = window.__dr.game; return g.world.pointInBuilding(g.world.buildings[id], g.me.x, g.me.z); }, door.id);
log('inside after walking through the door?', inside, { cli: [s.x, s.z], srv: [s.snap.x, s.snap.z] });
await shot(a, 's2-06-door-inside');
// walk around inside (furniture collisions)
await tag('indoor');
for (const [key, dy] of [['KeyW', 0.6], ['KeyD', 0], ['KeyW', -0.9], ['KeyA', 0.3], ['KeyS', 0]]) { await a.evaluate((d) => { window.__dr.game.camYaw += d; }, dy); await a.keyboard.down(key); await a.waitForTimeout(1500); await a.keyboard.up(key); }
await a.waitForTimeout(300); await tag('idle'); await summarize('indoor');
await shot(a, 's2-07-indoor');
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
