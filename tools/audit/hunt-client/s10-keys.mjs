// Session 10: keyboard edge cases, in-game settings, wheel under settings, keys held across "return to lobby", double-tap cover on touch.
import { launch, mk, st, send, wait, shot, startMatch, tp, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { viewport: { width: 640, height: 360 }, quality: 'low' });
const b = await mk(browser, 'B', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, quality: 'low' });
await startMatch(a, [b]);
await a.waitForTimeout(1000);
// ---------- T1: Tab auto-repeat
await a.evaluate(() => { window.__k = []; window.addEventListener('keydown', (e) => window.__k.push(`${e.code}${e.repeat ? '(repeat)' : ''}:prevented=${e.defaultPrevented}`)); });
const act = () => a.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName}.${e.className}` : null; });
log('T1 focus before Tab:', await act());
await a.keyboard.down('Tab'); for (let i = 0; i < 4; i++) { await a.waitForTimeout(40); await a.keyboard.down('Tab'); }
await a.waitForTimeout(100);
log('T1 Tab held (1 press + 4 auto-repeats): events', await a.evaluate(() => window.__k), '| focus now:', await act(), '| scoreboard shown:', await a.evaluate(() => window.__dr.game.showingScores()));
await shot(a, 's10-01-tab-held-focus');
await a.keyboard.up('Tab'); await a.waitForTimeout(100);
const f1 = await act();
await a.keyboard.press('Enter'); await a.waitForTimeout(300);
log('T1 after releasing Tab focus =', f1, '; pressing Enter -> settings panel open =', await a.evaluate(() => !!document.querySelector('.overlay .card')));
await shot(a, 's10-02-enter-after-tab');
if (await a.evaluate(() => !!document.querySelector('.overlay .card'))) { await a.click('text=DONE'); }
await a.evaluate(() => document.activeElement?.blur?.());
// Space on a focused gear button (handbrake key while driving)
await a.evaluate(() => document.querySelector('.gear').focus()); await a.keyboard.press('Space'); await a.waitForTimeout(250);
log('T1b gear focused, Space pressed -> settings open =', await a.evaluate(() => !!document.querySelector('.overlay .card')));
if (await a.evaluate(() => !!document.querySelector('.overlay .card'))) await a.click('text=DONE');
await a.evaluate(() => document.activeElement?.blur?.());
// ---------- T2: Tab down, window loses focus (Alt+Tab), keyup never arrives
await a.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', altKey: true, bubbles: true, cancelable: true })); window.dispatchEvent(new Event('blur')); });
await a.waitForTimeout(300);
log('T2 after keydown Tab(+Alt) then window blur: scoreboard still shown =', await a.evaluate(() => window.__dr.game.showingScores()), '| DOM .scores present =', await a.evaluate(() => !!document.querySelector('.scores')));
await shot(a, 's10-03-scores-stuck-after-blur');
await a.keyboard.press('Tab'); await a.waitForTimeout(150);
// ---------- T4: wheel over the open settings panel (on foot)
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await a.waitForTimeout(400);
await a.evaluate(() => { window.__sent = []; const n = window.__dr.net; const o = n.send.bind(n); n.send = (m) => { if (m.t === 'act') window.__sent.push(JSON.stringify(m)); return o(m); }; });
const w0 = (await st(a)).snap.w;
await a.click('.gear'); await a.waitForSelector('.overlay .card');
const cardBox = await a.evaluate(() => { const c = document.querySelector('.overlay .card'); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, sh: c.scrollHeight, ch: c.clientHeight }; });
await a.mouse.move(cardBox.x, cardBox.y); await a.mouse.wheel(0, 120); await a.waitForTimeout(500);
log('T4 wheel over open settings card (scrollH/clientH', cardBox.sh, cardBox.ch, '): weapon index', w0, '->', (await st(a)).snap.w, '| act msgs sent:', await a.evaluate(() => window.__sent));
// movement keys while settings open
const p0 = await st(a); await a.keyboard.down('KeyW'); await a.waitForTimeout(1200); await a.keyboard.up('KeyW'); const p1 = await st(a);
log('T4b W held 1.2 s while settings open: moved', Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(2), 'm');
await shot(a, 's10-04-settings-ingame-640x360');
// ---------- T5: switch quality LOW -> HIGH in-game
const r0 = await a.evaluate(() => { const g = window.__dr.game; return { aa: g.renderer.getContextAttributes().antialias, pr: g.renderer.getPixelRatio(), spots: g.spots.length, cityQ: g.city.q, far: g.camera.far }; });
await a.click('.overlay .card >> text=HIGH'); await a.waitForTimeout(600);
const r1 = await a.evaluate(() => { const g = window.__dr.game; return { aa: g.renderer.getContextAttributes().antialias, pr: g.renderer.getPixelRatio(), spots: g.spots.length, cityQ: g.city.q, far: g.camera.far, stored: JSON.parse(localStorage.getItem('dr.settings.v1')).quality }; });
log('T5 quality low->high in match: before', r0, 'after', r1);
// sliders + invert + stats checkbox
await a.locator('.overlay .card input[type=checkbox]').nth(1).check(); await a.waitForTimeout(300);
log('T5 stats overlay visible after ticking box (behind settings):', await a.evaluate(() => document.querySelector('.stats')?.textContent ?? null));
await a.click('text=DONE'); await a.waitForTimeout(200);
await shot(a, 's10-05-after-settings-high');
// ---------- T3: W held while the host returns everyone to the lobby; released in the lobby; next match
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh >= 0, null, 8000).catch(() => log('T3: could not re-enter taxi (not near)'));
await a.keyboard.down('KeyW'); await a.waitForTimeout(300);
await send(a, { t: 'lobby' }); await a.waitForFunction(() => window.__dr.hud.screen === 'lobby', null, { timeout: 10000 });
await a.waitForTimeout(300); await a.keyboard.up('KeyW'); await a.waitForTimeout(200);
log('T3 in lobby after releasing W: input.enabled', await a.evaluate(() => window.__dr.game.input.enabled), 'keys still held in Input:', await a.evaluate(() => [...window.__dr.game.input.keys]));
await b.locator('button:has-text("READY")').first().tap().catch(async () => { log('B ready tap failed; buttons:', await b.evaluate(() => [...document.querySelectorAll('button')].map((x) => x.textContent))); });
await a.waitForTimeout(400);
await a.click('text=START GAME');
for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
await a.waitForTimeout(3000);
const s3 = await st(a); const i3 = await a.evaluate(() => { const i = window.__dr.game.input; return { my: i.my, throttle: i.throttle, keys: [...i.keys] }; });
log('T3 next match, NO key pressed: input', i3, 'vh', s3.vh, 'taxi speed m/s', s3.speed.toFixed(2), 'hud mph', s3.hud.speedMph?.toFixed?.(1));
await shot(a, 's10-06-next-match-ghost-throttle');
log('T5b next match after HIGH selected: ', await a.evaluate(() => { const g = window.__dr.game; return { aa: g.renderer.getContextAttributes().antialias, pr: g.renderer.getPixelRatio(), spots: g.spots.length, interiors: g.city.q.interiors }; }));
await a.keyboard.press('KeyW');
// ---------- T6: touch double-tap cover (B)
const cdp = await b.__ctx.newCDPSession(b);
const tap = async (x, y, hold = 40) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }); await new Promise((r) => setTimeout(r, hold)); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x, y, id: 1 }] }); };
await b.locator('.t-use').tap(); await wait(b, () => window.__dr.game.debugState().vh < 0, null, 8000).catch(() => log('B exit failed'));
const wall = await b.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (bl.doorEdges || bl.h < 3) continue; const d = Math.hypot(bl.cx - g.me.x, bl.cz - g.me.z); if (d > 400) continue; for (let e = 0; e < bl.n; e++) { const ed = w.edge(bl, e); if (ed.len < 6 || ed.len > 30) continue; const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * 0.3, z = ed.az + ed.tz * ed.len / 2 + ed.nz * 0.3; if (w.buildingAt(x, z)) continue; if (!best || d < best.d) best = { d, x, z, nx: ed.nx, nz: ed.nz }; } } return best; });
await tp(b, wall.x, wall.z); await b.waitForTimeout(800); await setCam(b, Math.atan2(wall.nx, wall.nz), -0.05); await b.waitForTimeout(500);
await b.evaluate(() => { window.__pd = []; document.getElementById('touch').addEventListener('pointerdown', (e) => window.__pd.push([Math.round(performance.now()), e.target.id || e.target.className, e.pointerId]), true); });
log('T6 near wall: hud.nearWall', (await st(b)).hud.nearWall, 'cover btn', await b.evaluate(() => getComputedStyle(document.querySelector('.t-cover')).display));
await tap(520, 120); await new Promise((r) => setTimeout(r, 90)); await tap(520, 120);
await b.waitForTimeout(600);
const pd = await b.evaluate(() => window.__pd); const sB = await st(b);
log('T6 double tap at (520,120): pointerdowns', pd, 'gap ms', pd.length >= 2 ? pd[1][0] - pd[0][0] : null, '-> hud.cover', sB.hud.cover, 'wantCover', await b.evaluate(() => window.__dr.game.wantCover), 'lastTap/lookId', await b.evaluate(() => [window.__dr.game.input.lastTap | 0, window.__dr.game.input.lookId]));
await shot(b, 's10-07-B-doubletap-cover');
// COVER button
if (!sB.hud.cover) { await b.locator('.t-cover').tap(); await b.waitForTimeout(600); log('T6b COVER button tap -> hud.cover', (await st(b)).hud.cover); }
// ---------- T7: in-game settings on the phone: can the card be scrolled by touch, is DONE reachable
await b.locator('.gear').tap(); await b.waitForSelector('.overlay .card');
const m = await b.evaluate(() => { const c = document.querySelector('.overlay .card'); const r = c.getBoundingClientRect(); const d = c.querySelector('.btn.primary').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, sh: c.scrollHeight, ch: c.clientHeight, doneTop: d.top, doneBottom: d.bottom }; });
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: m.left + 40, y: m.bottom - 60, id: 1 }] });
for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: m.left + 40, y: m.bottom - 60 - 20 * i, id: 1 }] }); await b.waitForTimeout(16); }
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: m.left + 40, y: m.bottom - 260, id: 1 }] }); await b.waitForTimeout(500);
log('T7 in-game settings card on 844x390:', m, 'scrollTop after touch swipe:', await b.evaluate(() => document.querySelector('.overlay .card').scrollTop));
await shot(b, 's10-08-B-settings-scrolled');
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
