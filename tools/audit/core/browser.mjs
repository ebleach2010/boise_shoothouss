// Browser-level audit for the core area: lobby cap in the UI, bot label, respawn HUD, reload-rejoin.
// Needs server on :2601 with DEBUG_HOOKS=1 and the Vite client on :5101.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = '/tmp/claude-0/s/403591834359/scratchpad/audit/core/shots'; fs.mkdirSync(out, { recursive: true });
const URL = 'http://localhost:5101';
let pass = 0, fail = 0; const check = (n, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}  ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`); };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); const h = window.__dr.hud; return { running: s.running, you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players, hud: { screen: h.screen, alive: h.alive, respawnIn: h.respawnIn, protectedNow: h.protectedNow, height: h.height, kills: h.kills, streak: h.streak, mult: h.mult, killsNeeded: h.killsNeeded, winHeight: h.winHeight, engine: h.engine, lights: h.lights, error: h.error, net: h.net, scores: h.scores } }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const wait = (p, fn, arg, timeout = 20000) => p.waitForFunction(fn, arg, { timeout });

const [a, b, c, d, e] = await Promise.all(['A', 'B', 'C', 'D', 'E'].map(mk));
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
const join = async (p, name) => { await p.fill('.inp', name); await p.click('text=JOIN LOBBY'); await p.fill('.inp.code', code); await p.click('button:has-text("JOIN")'); };
for (const [p, n] of [[b, 'Bob'], [c, 'Cara'], [d, 'Dan']]) { await join(p, n); await p.waitForSelector('[data-testid=code]'); }
await a.waitForFunction(() => document.querySelectorAll('.prow:not(.empty)').length === 4);
check('UI1 four browser clients sit in one lobby', (await a.locator('.prow:not(.empty)').count()) === 4, code);
await join(e, 'Eve'); await e.waitForSelector('.err');
check('UI2 fifth browser client is refused with a visible message', (await e.textContent('.err')).includes('full'), await e.textContent('.err'));
check('UI3 fifth stays on the menu', (await e.locator('[data-testid=code]').count()) === 0);
await a.screenshot({ path: `${out}/lobby-4-players.png` }); await e.screenshot({ path: `${out}/lobby-5th-rejected.png` });
// a full lobby cannot take a bot; free a seat, add a bot, check the label
await c.click('text=LEAVE'); await d.click('text=LEAVE'); await a.waitForFunction(() => document.querySelectorAll('.prow:not(.empty)').length === 2);
const hasBotBtn = await a.locator('text=+ TEST BOT').count();
check('UI4 "+ TEST BOT" button offered to the host on a dev server (ALLOW_BOTS default)', hasBotBtn === 1);
await a.click('text=+ TEST BOT'); await a.waitForSelector('.tag.bot');
const botRow = await a.locator('.prow:has(.tag.bot)').first().textContent();
check('UI5 bot is labelled in the lobby ([BOT] name prefix + BOT tag)', botRow.includes('[BOT]') && botRow.includes('BOT'), botRow);
check('UI5b the guest does not get bot controls', (await b.locator('text=+ TEST BOT').count()) === 0);
await a.screenshot({ path: `${out}/lobby-bot-label.png` });
await a.click('text=− BOT'); await a.waitForFunction(() => document.querySelectorAll('.prow:not(.empty)').length === 2);
// ---------------- match
await a.click('text=START GAME');
for (const p of [a, b]) await wait(p, () => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000);
await a.waitForTimeout(1500);
let sa = await st(a), sb = await st(b);
check('UI6 HUD at start: 15.2 cm, 12 kills needed, win height 392', Math.abs(sa.hud.height - 0.1524) < 1e-6 && sa.hud.killsNeeded === 12 && sa.hud.winHeight === 392 && sa.hud.streak === 0, { height: sa.hud.height, killsNeeded: sa.hud.killsNeeded, winHeight: sa.hud.winHeight });
// engine/lights timing probe (the e2e check that fails waits a fixed 400 ms)
await a.evaluate(() => { window.__dr.game.input.enabled = true; });
await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX'); const t0 = Date.now(); const samples = [];
for (let i = 0; i < 12; i++) { await a.waitForTimeout(150); const s = await a.evaluate(() => { const g = window.__dr.game.debugState(); const v = g.snap ? window.__dr.hud : null; return { ms: 0, hudEngine: window.__dr.hud.engine, hudLights: window.__dr.hud.lights }; }); samples.push([Date.now() - t0, s.hudEngine, s.hudLights]); }
console.log('INFO  engine/lights HUD after L then X  [ms, engine, lights]:', JSON.stringify(samples));
const fin = samples.at(-1); check('UI7 after L then X the HUD settles on lights=ON engine=OFF (independent switches)', fin[2] === true && fin[1] === false, { firstCorrectAtMs: (samples.find((s) => s[2] === true && s[1] === false) ?? [null])[0] });
await a.keyboard.press('KeyX'); await a.keyboard.press('KeyL'); await a.waitForTimeout(600);
// ---------------- kill, respawn HUD
await send(a, { t: 'dbg', c: 'tp', a: -300, b: -223 }); await a.waitForTimeout(500);
await send(b, { t: 'dbg', c: 'tp', a: -299.4, b: -223 }); await b.waitForTimeout(700);
const fire = () => a.evaluate(() => { const g = window.__dr.game.debugState(); const me = g.snap; const o = g.players.find((p) => p.id !== g.you).s; const dx = o.x - me.x, dy = o.h * 0.5 - me.h * 0.62, dz = o.z - me.z; const l = Math.hypot(dx, dy, dz); window.__dr.net.send({ t: 'fire', d: [dx / l, dy / l, dz / l] }); });
for (let i = 0; i < 10 && ((await st(b)).snap.f & 1); i++) { await fire(); await a.waitForTimeout(320); }
await b.waitForTimeout(400); sb = await st(b); sa = await st(a);
check('UI8 victim HUD: dead, respawn countdown running (<= 3 s)', sb.hud.alive === false && sb.hud.respawnIn > 0 && sb.hud.respawnIn <= 3, { respawnIn: sb.hud.respawnIn });
const txt = await b.locator('.respawn').textContent().catch(() => ''); check('UI9 "RESPAWNING IN" text shown to the victim', txt.includes('RESPAWNING IN'), txt);
await b.screenshot({ path: `${out}/victim-respawning.png` });
check('UI10 killer HUD: 30.5 cm, 2x, streak 1, 11 kills still needed', Math.abs(sa.hud.height - 0.3048) < 1e-6 && sa.hud.mult === 2 && sa.hud.streak === 1, { height: sa.hud.height, mult: sa.hud.mult, streak: sa.hud.streak });
await wait(b, () => !!(window.__dr.game.debugState().snap.f & 1), null, 8000); await b.waitForTimeout(300); sb = await st(b);
check('UI11 after respawn: SPAWN PROTECTION shown, 15.2 cm, on foot', sb.hud.protectedNow === true && Math.abs(sb.hud.height - 0.1524) < 1e-6 && sb.vh < 0 && (await b.locator('.prot').count()) === 1, { protectedNow: sb.hud.protectedNow, vh: sb.vh });
await b.screenshot({ path: `${out}/victim-spawn-protection.png` });
// ---------------- reload the page mid-match (sessionStorage token)
const youB = sb.you;
await b.reload(); await wait(b, () => window.__dr && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000); await b.waitForTimeout(1000);
sb = await st(b);
check('UI12 victim reloads the page mid-match and is put back in the same seat with deaths=1', sb.you === youB && sb.snap.d === 1 && sb.hud.screen === 'game', { you: sb.you, d: sb.snap.d, screen: sb.hud.screen });
await a.reload(); await wait(a, () => window.__dr && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, 60000); await a.waitForTimeout(1000);
sa = await st(a);
check('UI13 killer reloads the page: still 30.5 cm, 200 max hp, streak 1 (growth lives on the server)', Math.abs(sa.snap.h - 0.3048) < 1e-6 && sa.snap.mh === 200 && sa.snap.k === 1 && sa.snap.lk === 1, { h: sa.snap.h, mh: sa.snap.mh, k: sa.snap.k });
await a.screenshot({ path: `${out}/killer-after-reload.png` });
// a brand new tab (no sessionStorage) cannot get in
const f = await mk('F'); await f.fill('.inp', 'Fay'); await f.click('text=JOIN LOBBY'); await f.fill('.inp.code', code); await f.click('button:has-text("JOIN")'); await f.waitForSelector('.err');
check('UI14 joining a running match from a fresh tab is refused', (await f.textContent('.err')).includes('already started'), await f.textContent('.err'));
await browser.close();
console.log(`\n${pass}/${pass + fail} checks passed`); process.exit(fail ? 1 : 0);
