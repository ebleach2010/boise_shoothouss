// Session 13b: page reload while the victory screen is up (non-host, then host).
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, aimAt, fireOnce, issues, log } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { viewport: { width: 640, height: 360 }, quality: 'low' });
const b = await mk(browser, 'B', { viewport: { width: 640, height: 360 }, quality: 'low' });
const ui = (p) => p.evaluate(() => ({ screen: window.__dr.hud.screen, victory: !!window.__dr.hud.victory, error: window.__dr.hud.error, net: window.__dr.hud.net, phase: window.__dr.hud.lobby?.phase, host: window.__dr.hud.lobby?.host, you: window.__dr.hud.you, running: window.__dr.game.debugState().running, hasSnap: !!window.__dr.game.debugState().snap, buttons: [...document.querySelectorAll('button')].map((x) => x.textContent), victoryDom: !!document.querySelector('.victory'), scoresDom: !!document.querySelector('.scores') }));
await startMatch(a, [b]);
for (const p of [a, b]) { await p.keyboard.press('KeyE'); await wait(p, () => window.__dr.game.debugState().vh < 0, null, 15000); }
await a.waitForTimeout(4500); // spawn protection out
await grow(a, 11); await a.waitForTimeout(1500); await a.keyboard.press('Digit2'); await a.waitForTimeout(600);
for (let i = 0; i < 24 && !(await st(a)).hud.victory; i++) { if (i % 5 === 0) { const sa = await st(a); await tp(b, sa.snap.x + 40, sa.snap.z); await b.waitForTimeout(1200); } await aimAt(a, (await st(b)).you); await fireOnce(a, 600); }
log('victory reached:', !!(await st(a)).hud.victory, 'A h', (await st(a)).h.toFixed(1), 'B hp', (await st(b)).hud.hp);
await b.waitForFunction(() => !!window.__dr.hud.victory, null, { timeout: 10000 }).catch(() => {});
log('before reload: A', await ui(a), 'B', await ui(b));
await shot(b, 's13b-00-B-victory');
await b.reload(); await b.waitForFunction(() => window.__dr && window.__dr.hud.net === 'online', null, { timeout: 20000 }); await b.waitForTimeout(4000);
log('B (non-host) after reload at the victory screen', await ui(b));
await shot(b, 's13b-01-B-reload-at-victory');
await a.reload(); await a.waitForFunction(() => window.__dr && window.__dr.hud.net === 'online', null, { timeout: 20000 }); await a.waitForTimeout(4000);
log('A (host) after reload at the victory screen', await ui(a));
await shot(a, 's13b-02-A-host-reload-at-victory');
await a.keyboard.down('KeyW'); await a.waitForTimeout(1500); await a.keyboard.up('KeyW');
log('A can move?', await st(a).then((s) => ({ cli: [s.x.toFixed(1), s.z.toFixed(1)], srv: s.snap ? [s.snap.x.toFixed(1), s.snap.z.toFixed(1)] : null })));
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
