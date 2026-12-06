// Session 7: kill feed + scoreboard correctness, posthumous grenade kill attribution, victory flow, Play Again, Return to Lobby. A=desktop host, B=844x390 touch, + 2 bots.
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem, aimAt, fireOnce } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A');
const b = await mk(browser, 'B', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
await startMatch(a, [b], { bots: 2 });
await a.waitForTimeout(1500);
const feedOf = (p) => p.evaluate(() => window.__dr.hud.feed.map((f) => ({ text: f.text, sub: f.sub, color: f.color })));
const scoresDom = (p) => p.evaluate(() => [...document.querySelectorAll('.scores tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim())));
const snapScores = (p) => p.evaluate(() => window.__dr.game.debugState().players.filter((q) => q.s).map((q) => ({ id: q.id, lk: q.s.lk, d: q.s.d, h: q.s.h, k: q.s.k })));
const exitTaxi = async (p) => { await send(p, { t: 'act', a: 'exit' }); await wait(p, () => window.__dr.game.debugState().vh < 0); };
await exitTaxi(a); await exitTaxi(b);
let sa = await st(a);
// move both far from the bots: use A's current position, B in front of A
const place = async () => { sa = await st(a); const fx = -Math.sin(sa.camYaw), fz = -Math.cos(sa.camYaw); await tp(b, sa.x + fx * 1.2, sa.z + fz * 1.2); await b.waitForFunction(([x, z]) => { const s = window.__dr.game.debugState().snap; return Math.hypot(s.x - x, s.z - z) < 0.6; }, [sa.x + fx * 1.2, sa.z + fz * 1.2], { timeout: 8000 }).catch(() => log('tp B: not confirmed')); await a.waitForTimeout(700); };
const killB = async (max = 14) => { for (let i = 0; i < max && ((await st(b)).snap.f & 1); i++) { await aimAt(a); await fireOnce(a, 450); } await a.waitForTimeout(700); };
// ---- 1. plain pistol kill
await place(); await killB();
sa = await st(a); let sb = await st(b);
log('after kill 1: A', { h: sa.snap.h, k: sa.snap.k, lk: sa.snap.lk }, 'B', { alive: !!(sb.snap.f & 1), d: sb.snap.d });
log('feed A', await feedOf(a)); log('feed B', await feedOf(b));
await shot(a, 's7-01-kill1-A'); await shot(b, 's7-01-kill1-B-phone');
await a.keyboard.down('Tab'); await a.waitForTimeout(600); log('scoreboard DOM (A)', await scoresDom(a), 'snapshot', await snapScores(a)); await shot(a, 's7-02-scores-A'); await a.keyboard.up('Tab');
await wait(b, () => !!(window.__dr.game.debugState().snap.f & 1), null, 15000);
// ---- 2. grenade thrown at own feet kills thrower (listed first) and the other player: who is credited in the feed?
await send(a, { t: 'dbg', c: 'give' }); await a.waitForTimeout(300);
await place();
await send(a, { t: 'dbg', c: 'hp', a: 1 }); await send(b, { t: 'dbg', c: 'hp', a: 1 });
await a.keyboard.press('Digit6'); await a.waitForTimeout(500);
sa = await st(a); log('A weapon index (5=grenade)', sa.snap.w, 'grenades', sa.snap.gr, 'hp', sa.snap.hp, 'B hp', (await st(b)).snap.hp);
await a.evaluate(() => { window.__ev = []; window.__dr.net.on((m) => { if (m.t === 'ev' && (m.e.k === 'kill' || m.e.k === 'boom' || m.e.k === 'dmg')) window.__ev.push(m.e); }); });
await setCam(a, sa.camYaw, -1.2); await a.waitForTimeout(300);
await fireOnce(a, 500);
await a.waitForTimeout(4500);
log('server events after the grenade', await a.evaluate(() => window.__ev));
log('feed A after grenade', await feedOf(a));
await shot(a, 's7-03-grenade-feed-A');
sa = await st(a); sb = await st(b); log('after grenade: A', { k: sa.snap.k, lk: sa.snap.lk, d: sa.snap.d, h: sa.snap.h }, 'B', { d: sb.snap.d });
await wait(a, () => !!(window.__dr.game.debugState().snap.f & 1), null, 15000); await wait(b, () => !!(window.__dr.game.debugState().snap.f & 1), null, 15000);
// ---- 3. victory: A at 312 m kills B once with the blade
await grow(a, 11); await a.waitForTimeout(1500); sa = await st(a);
await tp(b, sa.snap.x + 40, sa.snap.z); await b.waitForTimeout(1500);
await a.keyboard.press('Digit2'); await a.waitForTimeout(600);
for (let i = 0; i < 14 && !(await st(a)).hud.victory; i++) { await aimAt(a, (await st(b)).you); await fireOnce(a, 600); }
sa = await st(a); sb = await st(b);
log('victory A', sa.hud.victory, 'victory B', sb.hud.victory);
await a.waitForTimeout(2500);
await shot(a, 's7-04-victory-A'); await shot(b, 's7-04-victory-B-phone');
log('victory scoreboard DOM (B phone)', await scoresDom(b), 'snapshot', await snapScores(b));
const vb = await b.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const q = e.getBoundingClientRect(); return { top: Math.round(q.top), bottom: Math.round(q.bottom), left: Math.round(q.left), right: Math.round(q.right) }; }; return { scores: r('.scores'), vtitle: r('.vtitle'), vsub: r('.vsub'), vstats: r('.vstats'), row: r('.victory .row'), feed: r('.feed'), hpanel: r('.hpanel'), vh: innerHeight, vw: innerWidth, touchDisplay: getComputedStyle(document.getElementById('touch')).display }; });
log('victory layout rects (B 844x390)', vb);
log('B sees buttons:', await b.evaluate(() => [...document.querySelectorAll('.victory button, .victory .dim')].map((e) => e.textContent)));
log('A sees buttons:', await a.evaluate(() => [...document.querySelectorAll('.victory button, .victory .dim')].map((e) => e.textContent)));
// ---- 4. PLAY AGAIN
const m0 = await mem(a);
await a.click('text=PLAY AGAIN');
for (const p of [a, b]) await wait(p, () => { const g = window.__dr.game; const s = g.debugState(); return s.running && !!s.snap && !window.__dr.hud.victory && s.snap.h < 1; }, null, 40000);
await a.waitForTimeout(2500);
sa = await st(a); sb = await st(b);
log('after PLAY AGAIN: A', { h: sa.snap.h, vh: sa.vh, lk: sa.snap.lk, d: sa.snap.d, hp: sa.snap.hp, mh: sa.snap.mh, destroyed: sa.destroyed, feed: sa.hud.feed, victory: sa.hud.victory, screen: sa.hud.screen, banner: sa.hud.banner, weapon: sa.snap.w, inv: sa.snap.inv }, 'B', { h: sb.snap.h, vh: sb.vh, lk: sb.snap.lk, d: sb.snap.d });
await shot(a, 's7-05-playagain-A'); await shot(b, 's7-05-playagain-B-phone');
log('mem before/after PLAY AGAIN (A)', m0, await mem(a));
// camera state carried over? (camDist / pitch from the giant)
log('A camera after PLAY AGAIN', await a.evaluate(() => { const g = window.__dr.game; return { camDist: g.camDist, camPitch: g.camPitch, near: g.camera.near, far: g.camera.far }; }));
// ---- 5. win again -> RETURN TO LOBBY
await exitTaxi(a); await exitTaxi(b);
await grow(a, 11); await a.waitForTimeout(1500); sa = await st(a);
await tp(b, sa.snap.x + 40, sa.snap.z); await b.waitForTimeout(1500);
await a.keyboard.press('Digit2'); await a.waitForTimeout(600);
for (let i = 0; i < 14 && !(await st(a)).hud.victory; i++) { await aimAt(a, (await st(b)).you); await fireOnce(a, 600); }
log('victory #2', (await st(a)).hud.victory);
await a.waitForTimeout(1200);
await a.click('text=RETURN TO LOBBY');
await a.waitForSelector('[data-testid=code]', { timeout: 15000 }); await b.waitForSelector('[data-testid=code]', { timeout: 15000 });
await a.waitForTimeout(800);
log('lobby after return (A)', await a.evaluate(() => ({ screen: window.__dr.hud.screen, players: window.__dr.hud.lobby.players.map((p) => `${p.name}:${p.ready ? 'ready' : 'not'}:${p.connected ? 'conn' : 'disc'}`), running: window.__dr.game.running, touchDisplay: getComputedStyle(document.getElementById('touch')).display })));
await shot(a, 's7-06-lobby-A'); await shot(b, 's7-06-lobby-B-phone');
log('B #touch display in lobby', await b.evaluate(() => getComputedStyle(document.getElementById('touch')).display));
// start a third match from the lobby
await a.click('text=START GAME');
for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 40000);
await a.waitForTimeout(1500);
log('third match started', { A: (await st(a)).snap.h, B: (await st(b)).snap.h });
log('mem after 3 matches (A)', await mem(a));
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
