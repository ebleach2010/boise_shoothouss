// Session 16: key presses made while the socket is down are queued and replayed after the reconnect.
import { launch, mk, st, send, wait, shot, startMatch, issues, log } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { viewport: { width: 640, height: 360 }, quality: 'low' });
await startMatch(a, [], { bots: 1 }); await a.waitForTimeout(1500);
const s0 = await st(a); log('before: in taxi', s0.vh >= 0, 'lights', s0.hud.lights, 'engine', s0.hud.engine);
// hold the socket down for ~3 s by blocking reconnects, press keys meanwhile
await a.evaluate(() => { const n = window.__dr.net; n.__connect = n.connect.bind(n); n.connect = () => {}; n.dropForTest(); });
await a.waitForTimeout(600);
log('offline status', await a.evaluate(() => window.__dr.hud.net));
await a.keyboard.press('KeyL'); await a.waitForTimeout(150); await a.keyboard.press('KeyL'); await a.waitForTimeout(150); await a.keyboard.press('KeyL'); await a.waitForTimeout(150); await a.keyboard.press('KeyE'); await a.waitForTimeout(300);
log('queued while offline:', await a.evaluate(() => window.__dr.net.queue.map((q) => q.t + ':' + (q.a ?? ''))));
await a.evaluate(() => { const n = window.__dr.net; n.connect = n.__connect; n.connect(); });
await a.waitForFunction(() => window.__dr.hud.net === 'online' && !!window.__dr.game.debugState().snap, null, { timeout: 20000 }); await a.waitForTimeout(1500);
const s1 = await st(a); log('after reconnect: in taxi', s1.vh >= 0, 'lights', s1.hud.lights, 'engine', s1.hud.engine);
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
