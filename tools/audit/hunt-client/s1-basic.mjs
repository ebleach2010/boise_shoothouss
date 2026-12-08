// Session 1: menu/lobby/start screens on desktop + phone; taxi start; on foot at 0.15 m; HUD at 3 viewport sizes; console errors.
import { launch, mk, phoneOpts, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A');
const b = await mk(browser, 'B', phoneOpts());
await shot(a, 's1-00-menu-desktop'); await shot(b, 's1-00-menu-phone');
// settings + how-to panels on the menu (phone)
await b.locator('text=SETTINGS').click(); await b.waitForTimeout(200); await shot(b, 's1-01-settings-phone'); await b.locator('text=DONE').click();
await b.locator('text=HOW TO PLAY').click(); await b.waitForTimeout(200); await shot(b, 's1-02-howto-phone');
const howBox = await b.evaluate(() => { const c = document.querySelector('.card.how'); const r = c.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, sh: c.scrollHeight, ch: c.clientHeight, vh: innerHeight }; });
log('howto phone box', howBox);
await b.locator('text=GOT IT').click();
await a.click('text=SETTINGS'); await a.waitForTimeout(200); await shot(a, 's1-01-settings-desktop'); await a.click('text=DONE');
const code = await startMatch(a, [b]);
log('code', code);
await a.waitForTimeout(2500);
await shot(a, 's1-03-taxi-desktop'); await shot(b, 's1-03-taxi-phone');
let sa = await st(a), sb = await st(b);
log('A start', { x: sa.x, z: sa.z, h: sa.h, vh: sa.vh, cam: sa.cam, fps: sa.hud.fps, draws: sa.draws, tris: sa.tris });
log('B start', { x: sb.x, z: sb.z, h: sb.h, vh: sb.vh, cam: sb.cam, fps: sb.hud.fps, touch: sb.hud.touch });
// exit taxi on both
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await a.waitForTimeout(1200);
await shot(a, 's1-04-foot-desktop');
// phone: USE button
const useVis = await b.evaluate(() => { const e = document.querySelector('.t-use'); return e ? { disp: getComputedStyle(e).display, txt: e.innerText } : null; });
log('phone USE button', useVis);
await b.locator('.t-use').tap(); await wait(b, () => window.__dr.game.debugState().vh < 0).catch(() => log('B: tap USE did not exit vehicle')); await b.waitForTimeout(1200);
await shot(b, 's1-04-foot-phone');
// resize A to 800x450 and capture, then 844x390 (non-touch)
await a.setViewportSize({ width: 800, height: 450 }); await a.waitForTimeout(800); await shot(a, 's1-05-foot-800x450');
await a.setViewportSize({ width: 844, height: 390 }); await a.waitForTimeout(800); await shot(a, 's1-05-foot-844x390-desktop');
await a.setViewportSize({ width: 1280, height: 720 }); await a.waitForTimeout(500);
// tab scoreboard
await a.keyboard.down('Tab'); await a.waitForTimeout(400); await shot(a, 's1-06-scores-desktop'); await a.keyboard.up('Tab');
// stats overlay
await a.evaluate(() => { const s = JSON.parse(localStorage.getItem('dr.settings.v1') || '{}'); });
log('A mem', await mem(a)); log('B mem', await mem(b));
log('issues', issues);
await browser.close();
