// Session 9: reconnect (dropForTest) + page reload mid-match: does the player get control back?
import { launch, mk, st, send, wait, shot, startMatch, tp, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { viewport: { width: 640, height: 360 }, quality: 'low' });
const b = await mk(browser, 'B', { viewport: { width: 640, height: 360 }, quality: 'low' });
await startMatch(a, [b]);
const q = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { seq: g.seq, sq: s.snap?.sq, pend: g.pending.length, vh: s.vh, cli: [+s.x.toFixed(2), +s.z.toFixed(2)], srv: s.snap ? [+s.snap.x.toFixed(2), +s.snap.z.toFixed(2)] : null, yawSrv: s.snap?.yaw ?? s.snap?.y, net: window.__dr.hud.net, screen: window.__dr.hud.screen, loading: window.__dr.hud.loading, fps: window.__dr.hud.fps, running: s.running }; });
const moveTest = async (p, label, ms = 3000) => {
  const s0 = await q(p); await p.keyboard.down('KeyW'); await p.waitForTimeout(ms); const s1 = await q(p); await p.keyboard.up('KeyW'); await p.waitForTimeout(300);
  const d = Math.hypot(s1.srv[0] - s0.srv[0], s1.srv[1] - s0.srv[1]); const dc = Math.hypot(s1.cli[0] - s0.cli[0], s1.cli[1] - s0.cli[1]);
  log(`${label}: held W ${ms} ms -> server moved ${d.toFixed(2)} m, client moved ${dc.toFixed(2)} m | seq ${s0.seq}->${s1.seq} server-acked sq ${s0.sq}->${s1.sq} pending ${s1.pend} vh ${s1.vh} fps ${s1.fps}`);
  return d;
};
// both leave their taxi and walk a bit (baseline)
for (const p of [a, b]) { await p.keyboard.press('KeyE'); await wait(p, () => window.__dr.game.debugState().vh < 0); }
await a.waitForTimeout(500);
await moveTest(a, 'A baseline before drop'); await moveTest(b, 'B baseline');
await a.waitForTimeout(12000);
const pre = await q(a); log('A before drop', pre);
const gpu0 = await mem(a);
// ---- drop A's socket
await a.evaluate(() => { window.__trace = []; const t0 = performance.now(); window.__ti = setInterval(() => { const h = window.__dr.hud; const k = `${h.net}|${h.screen}|${h.loading}|run=${window.__dr.game.debugState().running}`; const tr = window.__trace; if (!tr.length || tr[tr.length - 1][1] !== k) tr.push([Math.round(performance.now() - t0), k]); }, 20); window.__dr.net.dropForTest(); });
await a.waitForTimeout(250); await shot(a, 's9-01-A-reconnecting');
// press L and E while offline (queued "act" messages?)
const lightsBefore = (await st(a)).hud.lights;
await a.waitForFunction(() => window.__dr.hud.net === 'online' && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 30000 });
await a.waitForTimeout(800);
log('A reconnect trace (ms, net|screen|loading|running):', await a.evaluate(() => { clearInterval(window.__ti); return window.__trace; }));
const post = await q(a); log('A after reconnect', post);
log('A gpu before/after reconnect', { geos: gpu0.geos, heapMB: gpu0.heapMB }, await mem(a).then((m) => ({ geos: m.geos, heapMB: m.heapMB })));
await shot(a, 's9-02-A-after-reconnect');
const d1 = await moveTest(a, 'A right after reconnect');
// can A turn? yaw is carried by the same input message
const yaw0 = await a.evaluate(() => { const g = window.__dr.game; g.camYaw += 1.5; return g.players.get(g.you).s.yaw ?? null; });
await a.waitForTimeout(800);
log('A server yaw before/after turning the camera by 1.5 rad:', yaw0, await a.evaluate(() => { const g = window.__dr.game; return g.players.get(g.you).s; }).then((s) => JSON.stringify(s).slice(0, 220)));
const d1b = await moveTest(b, 'B control (never dropped)');
// how long until A can move again? wait until client seq exceeds the pre-drop server seq
const need = Math.max(0, pre.sq - (await q(a)).seq); log(`A needs ${need} more input ticks (${(need / 30).toFixed(1)} s at 30 Hz) before its seq passes the server's last seq ${pre.sq}`);
await a.waitForFunction((n) => window.__dr.game.seq > n + 15, pre.sq, { timeout: 120000, polling: 200 }).catch(() => log('A seq never caught up within 120 s'));
const d2 = await moveTest(a, 'A after its seq passed the old server seq');
log(`RESULT reconnect: frozen right after reconnect=${d1 < 0.3}, moves again once seq catches up=${d2 > 0.5}`);
// ---- page reload mid-match on B
const preB = await q(b);
await b.reload();
const okB = await b.waitForFunction(() => window.__dr && window.__dr.hud.screen === 'game' && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 30000 }).then(() => true, () => false);
log('B after reload: back in the match =', okB, okB ? await q(b) : await b.evaluate(() => ({ screen: window.__dr?.hud.screen, error: window.__dr?.hud.error })));
await b.waitForTimeout(500); await shot(b, 's9-03-B-after-reload');
if (okB) { const d3 = await moveTest(b, 'B right after page reload'); log(`RESULT reload: frozen=${d3 < 0.3} (server seq before reload ${preB.sq})`); }
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
