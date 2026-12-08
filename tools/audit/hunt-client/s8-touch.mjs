// Session 8: touch controls via real (CDP) touch events on an 844x390 touch context. Host = this phone + 1 bot.
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const b = await mk(browser, 'P', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, quality: 'low' });
const cdp = await b.__ctx.newCDPSession(b);
const pts = new Map();
const flush = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...pts.entries()].map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 8, radiusY: 8, force: 1 })) });
const down = async (id, x, y) => { pts.set(id, { x, y }); await flush('touchStart'); };
const move = async (id, x, y, steps = 4) => { const p = pts.get(id); const x0 = p.x, y0 = p.y; for (let i = 1; i <= steps; i++) { pts.set(id, { x: x0 + (x - x0) * i / steps, y: y0 + (y - y0) * i / steps }); await flush('touchMove'); await b.waitForTimeout(30); } };
const up = async (id) => { const p = pts.get(id); if (!p) return; pts.delete(id); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: p.x, y: p.y, id }] }); };
const upAll = async () => { for (const id of [...pts.keys()]) await up(id); };
const inp = () => b.evaluate(() => { const i = window.__dr.game.input; return { mx: +i.mx.toFixed(2), my: +i.my.toFixed(2), fire: i.fire, throttle: +i.throttle.toFixed(2), steer: +i.steer.toFixed(2), brake: i.brake, touchThrottle: +i.touchThrottle.toFixed(2), touchBrake: i.touchBrake, stickId: i.stickId, lookId: i.lookId, thrId: i.thrId, driving: i.driving }; });
const rect = (sel) => b.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom, disp: getComputedStyle(e).display }; }, sel);
const tapSel = async (sel, id = 9) => { const r = await rect(sel); await down(id, r.x, r.y); await b.waitForTimeout(80); await up(id); await b.waitForTimeout(150); };

// menu on a phone: tap flow through real touches
await b.fill('.inp', 'Thumbs'); await b.locator('text=CREATE LOBBY').tap(); await b.waitForSelector('[data-testid=code]');
await b.locator('text=+ TEST BOT').tap(); await b.waitForTimeout(300); await shot(b, 's8-00-lobby-844x390');
await b.locator('text=START GAME').tap();
await wait(b, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000); await b.waitForTimeout(1500);
log('touch flag', await b.evaluate(() => ({ IS_TOUCH: window.__dr.hud.touch, touchDisp: getComputedStyle(document.getElementById('touch')).display })));
await shot(b, 's8-01-drive-844x390');
// overlapping buttons while driving
const names = ['.t-use', '.t-lights', '.t-engine', '.t-brake', '.t-thr', '.gear', '.t-stick'];
const rs = {}; for (const n of names) rs[n] = await rect(n);
const overlap = (p, q) => p && q && p.disp !== 'none' && q.disp !== 'none' && p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
const ov = []; for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (overlap(rs[names[i]], rs[names[j]])) { const p = rs[names[i]], q = rs[names[j]]; ov.push(`${names[i]} x ${names[j]} (${Math.round(Math.min(p.right, q.right) - Math.max(p.left, q.left))}x${Math.round(Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top))} px)`); }
log('DRIVING: overlapping touch targets (bounding boxes):', ov);
// which element actually receives a tap in the overlap zone of USE and LAMPS?
if (rs['.t-use'] && rs['.t-lights']) { const ox = (Math.max(rs['.t-use'].left, rs['.t-lights'].left) + Math.min(rs['.t-use'].right, rs['.t-lights'].right)) / 2, oy = (Math.max(rs['.t-use'].top, rs['.t-lights'].top) + Math.min(rs['.t-use'].bottom, rs['.t-lights'].bottom)) / 2; log(`element at overlap centre (${ox.toFixed(0)},${oy.toFixed(0)}):`, await b.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [ox, oy])); }

// ---- e. driving: throttle slider at ~50 %
const thr = await rect('.t-thr');
await down(1, thr.x, thr.top + thr.h * 0.5); await b.waitForTimeout(1500);
let i1 = await inp(); let s = await st(b); log('throttle held at 50%:', i1, 'speed', s.speed.toFixed(2), 'hud mph', s.hud.speedMph.toFixed(1));
await move(1, thr.x, thr.top + thr.h * 0.9); await b.waitForTimeout(300); log('throttle dragged to 10%:', (await inp()).throttle);
// steer with the left stick while holding gas (multi-touch)
await down(2, 120, 265); await move(2, 170, 265); await b.waitForTimeout(700); i1 = await inp(); log('stick right while gas held (multi-touch):', i1);
await up(2); await b.waitForTimeout(200); log('after releasing stick:', await inp());
// ---- f. exit the taxi while the gas finger is still down, then lift the finger, re-enter
await up(1); { const br0 = await rect('.t-brake'); await down(7, br0.x, br0.y); await b.waitForFunction(() => Math.abs(window.__dr.game.debugState().speed) < 0.3, null, { timeout: 15000 }).catch(() => {}); await up(7); }
await down(1, thr.x, thr.top + thr.h * 0.3); await b.waitForTimeout(250);
log('gas at 70% before exit:', (await inp()).touchThrottle);
await tapSel('.t-use', 5); await wait(b, () => window.__dr.game.debugState().vh < 0, null, 8000).catch(() => log('exit via USE tap failed'));
await b.waitForTimeout(400);
await up(1); await b.waitForTimeout(400);
log('on foot after lifting the gas finger (slider hidden):', await inp(), 'thr display', (await rect('.t-thr'))?.disp);
await shot(b, 's8-02-foot-844x390');
await tapSel('.t-use', 5); await wait(b, () => window.__dr.game.debugState().vh >= 0, null, 8000).catch(() => log('re-enter via USE tap failed'));
await b.waitForTimeout(1500);
i1 = await inp(); s = await st(b); log('RE-ENTERED taxi with no finger on the screen:', i1, 'speed', s.speed.toFixed(2));
await shot(b, 's8-03-reenter');
// clean: tap the slider once to reset, brake
await down(1, thr.x, thr.bottom - 4); await b.waitForTimeout(100); await up(1); await b.waitForTimeout(200);
// brake held then exit
const br = await rect('.t-brake'); await down(3, br.x, br.y); await b.waitForTimeout(500); log('brake held:', await inp());
await tapSel('.t-use', 5); await wait(b, () => window.__dr.game.debugState().vh < 0, null, 8000).catch(() => {});
await up(3); await b.waitForTimeout(400);
log('after exit with BRAKE finger held then lifted:', await inp());

// ---- on foot: a. stick  b. look  c. fire  d. both
const ov2 = []; const names2 = ['.t-fire', '.t-reload', '.t-swap', '.t-flash', '.t-use', '.t-cover', '.t-rampage', '.t-heal', '.gear', '.br', '.prompts', '.bl'];
const r2 = {}; for (const n of names2) r2[n] = await rect(n);
for (let i = 0; i < names2.length; i++) for (let j = i + 1; j < names2.length; j++) if (overlap(r2[names2[i]], r2[names2[j]])) ov2.push(`${names2[i]} x ${names2[j]}`);
log('ON FOOT: overlapping boxes:', ov2);
let s0 = await st(b);
await down(1, 120, 265); await move(1, 120, 205); await b.waitForTimeout(1500);
i1 = await inp(); s = await st(b); log('stick up 60px:', i1, 'moved', Math.hypot(s.x - s0.x, s.z - s0.z).toFixed(2), 'm');
const yaw0 = (await st(b)).camYaw;
await down(2, 520, 150); await move(2, 620, 130, 6); await b.waitForTimeout(200);
log('look drag 100px while moving: yaw delta', ((await st(b)).camYaw - yaw0).toFixed(3), 'input', await inp());
await up(2); await b.waitForTimeout(100);
const fire = await rect('.t-fire'); const mg0 = (await st(b)).snap.mg;
await down(2, fire.x, fire.y); await b.waitForTimeout(700); const yaw1 = (await st(b)).camYaw; await move(2, fire.x - 60, fire.y - 10, 6); await b.waitForTimeout(300);
i1 = await inp(); s = await st(b); log('FIRE held + dragged while stick held:', i1, 'mag', mg0, '->', s.snap.mg, 'yaw delta from drag', (s.camYaw - yaw1).toFixed(3));
await up(2); await b.waitForTimeout(200); await up(1); await b.waitForTimeout(300);
await b.waitForTimeout(300); log('all fingers up:', await inp());
// SWAP / RELOAD / LIGHT
await tapSel('.t-flash'); await b.waitForTimeout(700); log('LIGHT tap -> flash flag', !!((await st(b)).snap.f & 2)); await tapSel('.t-flash');
await tapSel('.t-reload'); await b.waitForTimeout(500); log('RELOAD tap -> reloading', (await st(b)).hud.reloading, 'mag', (await st(b)).snap.mg);
await tapSel('.t-swap'); await b.waitForTimeout(700); log('SWAP tap -> weapon idx', (await st(b)).snap.w);
await shot(b, 's8-04-foot-blade');
// ---- g. double tap near a wall -> cover
const wall = await b.evaluate(() => { const g = window.__dr.game, w = g.world; let best = null; for (const bl of w.buildings) { if (bl.doorEdges || bl.h < 3) continue; const d = Math.hypot(bl.cx - g.me.x, bl.cz - g.me.z); if (d > 500) continue; for (let e = 0; e < bl.n; e++) { const ed = w.edge(bl, e); if (ed.len < 6) continue; const x = ed.ax + ed.tx * ed.len / 2 + ed.nx * 0.2, z = ed.az + ed.tz * ed.len / 2 + ed.nz * 0.2; if (w.buildingAt(x, z)) continue; if (!best || d < best.d) best = { d, x, z }; } } return best; });
await tp(b, wall.x, wall.z); await b.waitForTimeout(900);
log('near wall: COVER button', (await rect('.t-cover'))?.disp, 'hud.nearWall', (await st(b)).hud.nearWall);
await down(4, 500, 120); await b.waitForTimeout(60); await up(4); await b.waitForTimeout(120);
await down(4, 500, 120); await b.waitForTimeout(60); await up(4); await b.waitForTimeout(900);
log('double-tap right side -> in cover', (await st(b)).hud.cover); await shot(b, 's8-05-cover-844x390');
// with a pickup prompt + heal button: give health packs, damage self
await send(b, { t: 'dbg', c: 'give' }); await send(b, { t: 'dbg', c: 'hp', a: 40 }); await b.waitForTimeout(900);
const heal = await rect('.t-heal'), prompts = await rect('.prompts'), brr = await rect('.br');
log('HEAL button rect', heal, 'prompts rect', prompts, 'ammo (.br) rect', brr, 'overlap heal/prompts', overlap(heal, prompts), 'heal/.br', overlap(heal, brr));
await shot(b, 's8-06-heal-prompt-844x390');
// FIRE held while the context flips to driving (button gets hidden): is `fire` left stuck?
await tapSel('.t-cover').catch(() => {}); await b.waitForTimeout(300);
{ const sv = await b.evaluate(() => { const g = window.__dr.game; const v = [...g.vehicles.values()].find((v) => v.s && v.s.dr < 0); return v ? { x: v.x, z: v.z } : null; });
  if (sv) { await tp(b, sv.x + 1.6, sv.z); await b.waitForTimeout(900); const f2 = await rect('.t-fire'); await down(2, f2.x, f2.y); await b.waitForTimeout(300); log('FIRE finger down:', (await inp()).fire);
    await tapSel('.t-use', 5); await wait(b, () => window.__dr.game.debugState().vh >= 0, null, 8000).catch(() => log('enter via USE failed')); await b.waitForTimeout(400);
    log('in taxi, FIRE button display', (await rect('.t-fire'))?.disp, 'input', await inp()); await up(2); await b.waitForTimeout(300); log('finger lifted while FIRE hidden -> input.fire =', (await inp()).fire);
    await tapSel('.t-use', 5); await wait(b, () => window.__dr.game.debugState().vh < 0, null, 8000).catch(() => {}); await b.waitForTimeout(300); log('back on foot, no finger down -> input.fire =', (await inp()).fire); } }
// gear -> settings on touch
await tapSel('.gear'); await b.waitForTimeout(400); const setOpen = await b.evaluate(() => !!document.querySelector('.overlay .card')); log('gear tap opens settings', setOpen); await shot(b, 's8-07-settings-ingame-844x390');
const card = await b.evaluate(() => { const c = document.querySelector('.overlay .card'); if (!c) return null; const r = c.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, sh: c.scrollHeight, ch: c.clientHeight, vh: innerHeight }; }); log('settings card', card);
if (setOpen) { // can the card be scrolled by touch to reach DONE?
  await cdp.send('Input.synthesizeScrollGesture', { x: 422, y: 200, yDistance: -200, gestureSourceType: 'touch', speed: 800 }); await b.waitForTimeout(400);
  log('settings card scrollTop after a touch swipe', await b.evaluate(() => document.querySelector('.overlay .card').scrollTop));
  await b.locator('text=DONE').tap().catch(() => {}); await b.waitForTimeout(300);
}
// portrait
await b.setViewportSize({ width: 390, height: 844 }); await b.waitForTimeout(600); log('portrait: rotate overlay display', await b.evaluate(() => getComputedStyle(document.querySelector('.rotate')).display)); await shot(b, 's8-08-portrait');
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
