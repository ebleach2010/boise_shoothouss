// Session 13: victory-screen edge cases: reload at the victory screen (non-host, host), PLAY AGAIN after the other human left, rejoin_failed mid-match.
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, aimAt, fireOnce, issues, log } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { viewport: { width: 640, height: 360 }, quality: 'low' });
const b = await mk(browser, 'B', { viewport: { width: 640, height: 360 }, quality: 'low' });
const ui = (p) => p.evaluate(() => ({ screen: window.__dr.hud.screen, victory: !!window.__dr.hud.victory, error: window.__dr.hud.error, net: window.__dr.hud.net, phase: window.__dr.hud.lobby?.phase, host: window.__dr.hud.lobby?.host, you: window.__dr.hud.you, running: window.__dr.game.debugState().running, buttons: [...document.querySelectorAll('button')].map((x) => x.textContent), victoryDom: !!document.querySelector('.victory'), errDom: document.querySelector('.err')?.textContent ?? null, netwarn: !!document.querySelector('.netwarn') }));
const win = async () => {
  for (const p of [a, b]) { if ((await st(p)).vh >= 0) { await p.keyboard.press('KeyE'); await wait(p, () => window.__dr.game.debugState().vh < 0, null, 15000); } }
  const sb = await st(b); await tp(a, sb.x + 3, sb.z + 3); await a.waitForTimeout(800);
  await grow(a, 11); await a.waitForTimeout(1500);
  await a.keyboard.press('Digit2'); await a.waitForTimeout(400);
  for (let i = 0; i < 20 && !(await st(a)).hud.victory; i++) { const s2 = await st(b); const s1 = await st(a); if (Math.hypot(s1.x - s2.x, s1.z - s2.z) > 60) { await tp(a, s2.x + 3, s2.z + 3); await a.waitForTimeout(600); } await aimAt(a, s2.you); await fireOnce(a, 600); }
  return (await st(a)).hud.victory;
};
await startMatch(a, [b]);
log('victory #1', !!(await win()));
await b.waitForFunction(() => !!window.__dr.hud.victory, null, { timeout: 10000 }).catch(() => {});
log('B at victory', await ui(b));
// ---- non-host reloads at the victory screen
await b.reload(); await b.waitForFunction(() => window.__dr && window.__dr.hud.net === 'online', null, { timeout: 20000 }); await b.waitForTimeout(3500);
log('B (non-host) after page reload at the victory screen', await ui(b));
await shot(b, 's13-01-B-reload-at-victory');
// ---- host reloads at the victory screen
await a.reload(); await a.waitForFunction(() => window.__dr && window.__dr.hud.net === 'online', null, { timeout: 20000 }); await a.waitForTimeout(3500);
log('A (host) after page reload at the victory screen', await ui(a));
await shot(a, 's13-02-A-host-reload-at-victory');
// can anything in the UI get them out? (keys)
await a.keyboard.press('Escape'); await a.keyboard.press('Enter'); await a.waitForTimeout(500);
log('A after Esc/Enter', await ui(a).then((u) => ({ screen: u.screen, buttons: u.buttons })));
// recover through the wire protocol (not available to a player)
await send(a, { t: 'lobby' }); await a.waitForFunction(() => window.__dr.hud.screen === 'lobby', null, { timeout: 10000 }).catch(() => log('could not return to lobby by message'));
await b.waitForFunction(() => window.__dr.hud.screen === 'lobby', null, { timeout: 10000 }).catch(() => log('B not in lobby'));
// ---- match 2: victory, then B leaves, host presses PLAY AGAIN
await b.click('button:has-text("READY")').catch(() => {}); await a.waitForTimeout(400);
await a.click('text=START GAME'); for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap && !window.__dr.hud.victory, null, 60000);
await a.waitForTimeout(1000);
log('victory #2', !!(await win()));
await b.waitForFunction(() => !!window.__dr.hud.victory, null, { timeout: 10000 }).catch(() => {});
await b.click('.victory >> text=LEAVE'); await b.waitForTimeout(800);
log('B after LEAVE', await ui(b).then((u) => ({ screen: u.screen, buttons: u.buttons })));
await a.waitForTimeout(500);
log('A lobby roster after B left', await a.evaluate(() => window.__dr.hud.lobby?.players.map((p) => p.name + (p.connected ? '' : '(dc)'))));
await a.click('.victory >> text=PLAY AGAIN'); await a.waitForTimeout(3000);
log('A 3 s after PLAY AGAIN with nobody else in the lobby', await ui(a).then((u) => ({ screen: u.screen, victory: u.victory, error: u.error, errDom: u.errDom, phase: u.phase })));
await shot(a, 's13-03-A-playagain-alone');
await a.click('.victory >> text=RETURN TO LOBBY'); await a.waitForFunction(() => window.__dr.hud.screen === 'lobby', null, { timeout: 10000 }).catch(() => log('RETURN TO LOBBY did nothing'));
log('A after RETURN TO LOBBY', await ui(a).then((u) => ({ screen: u.screen, buttons: u.buttons })));
// ---- rejoin_failed mid-match (slot gone: grace period expired / server restarted). Simulated by invalidating the token.
await a.click('text=+ TEST BOT'); await a.waitForTimeout(300); await a.click('text=START GAME');
await wait(a, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap && !window.__dr.hud.victory, null, 60000); await a.waitForTimeout(1500);
await a.evaluate(() => { window.__snaps = 0; window.__dr.net.on((m) => { if (m.t === 'snap') window.__snaps++; }); window.__dr.net.session.token = 'deadbeefdeadbeefdeadbeef'; window.__dr.net.dropForTest(); });
await a.waitForFunction(() => window.__dr.hud.net === 'online', null, { timeout: 20000 }); await a.waitForTimeout(3000);
const n0 = await a.evaluate(() => window.__snaps); await a.waitForTimeout(2000); const n1 = await a.evaluate(() => window.__snaps);
log('A after a failed rejoin mid-match:', await ui(a), `snapshots received in 2 s: ${n1 - n0}`);
await shot(a, 's13-04-A-rejoin-failed-frozen');
await a.keyboard.down('KeyW'); await a.waitForTimeout(1500); await a.keyboard.up('KeyW');
log('A W held 1.5 s: client pos', await st(a).then((s) => [s.x.toFixed(2), s.z.toFixed(2), 'speed', s.speed.toFixed(1)]));
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
