// Skeptic browser run: FOUR independent Chromium contexts in one match against the production client bundle.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:2621';
const out = '/tmp/claude-0/s/403591834359/scratchpad/audit/verify-core/shots'; fs.mkdirSync(out, { recursive: true });
const say = (n, v) => console.log(`${n}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 800, height: 450 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => { errors.push(`[${name}] ${e.message}`); console.log(`[${name}] PAGE ERROR: ${e.message}`); }); page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${name}] console: ${m.text()}`); }); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const s = window.__dr.game.debugState(); const h = window.__dr.hud; return { you: s.you, x: s.x, z: s.z, h: s.h, vh: s.vh, snap: s.snap, players: s.players.map((q) => ({ id: q.id, x: q.x, z: q.z, s: q.s })), running: s.running, hud: { screen: h.screen, victory: h.victory, fps: h.fps, height: h.height, feed: h.feed.map((f) => f.text + ' | ' + (f.sub ?? '')), net: h.net, alive: h.alive, lobbyPhase: h.lobby?.phase, host: h.lobby?.host } }; });
const send = (p, m) => p.evaluate((m) => window.__dr.net.send(m), m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const names = ['Ann', 'Bo', 'Cy', 'Di']; const pages = [];
for (const n of names) pages.push(await mk(n));
const [a, b, c, d] = pages;
await a.fill('.inp', 'Ann'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
const code = (await a.textContent('[data-testid=code]')).trim();
for (const [i, p] of [b, c, d].entries()) { await p.fill('.inp', names[i + 1]); await p.click('text=JOIN LOBBY'); await p.fill('.inp.code', code); await p.click('button:has-text("JOIN")'); await p.waitForSelector('[data-testid=code]'); }
say('B1 lobby rows on each of 4 clients', await Promise.all(pages.map((p) => p.locator('.prow:not(.empty)').count())));
await a.click('text=START GAME');
const t0 = Date.now();
for (const p of pages) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 90000 });
say('B1 all four in the match after ms', Date.now() - t0);
await sleep(2500);
let S = await Promise.all(pages.map(st));
say('B1 each client: you, in taxi, height, players seen, fps', S.map((s) => [s.you, s.vh >= 0, s.h, s.players.filter((q) => q.s).length, s.hud.fps]));
// do all four clients agree on where everybody is? (server snapshot positions as held by each client)
let worst = 0; for (let id = 0; id < 4; id++) { const pos = S.map((s) => s.players.find((q) => q.id === id)?.s); for (const p of pos) for (const q of pos) if (p && q) worst = Math.max(worst, Math.hypot(p.x - q.x, p.z - q.z)); }
say('B1 worst disagreement between clients about any player position (m)', +worst.toFixed(3));
await a.screenshot({ path: `${out}/4p-01-start-A.png` });

// B2 A drives; the other three see it
await a.evaluate(() => { window.__dr.game.input.enabled = true; });
const ax0 = S[0].x, az0 = S[0].z;
await a.keyboard.down('KeyW'); await sleep(3000); await a.keyboard.up('KeyW'); await sleep(800);
S = await Promise.all(pages.map(st));
say('B2 A drove (own client) m; as seen by B, C, D m', [+Math.hypot(S[0].x - ax0, S[0].z - az0).toFixed(1), ...S.slice(1).map((s) => { const q = s.players.find((q) => q.id === S[0].you); return +Math.hypot(q.x - ax0, q.z - az0).toFixed(1); })]);

// B3 A kills B on foot; everyone sees the growth
await send(a, { t: 'act', a: 'exit' }); await send(b, { t: 'act', a: 'exit' }); await sleep(600);
S = await Promise.all(pages.map(st));
await send(b, { t: 'dbg', c: 'tp', a: S[0].snap.x + 1.0, b: S[0].snap.z }); await sleep(700);
for (let i = 0; i < 14; i++) {
  S = await Promise.all(pages.map(st)); const A = S[0].snap, B = S[0].players.find((q) => q.id === S[1].you).s; if (B.d >= 1) break;
  const dx = B.x - A.x, dy = B.h * 0.5 - A.h * 0.62, dz = B.z - A.z, l = Math.hypot(dx, dy, dz);
  await send(a, { t: 'fire', d: [dx / l, dy / l, dz / l] }); await sleep(330); if (A.mg <= 1) { await send(a, { t: 'act', a: 'reload' }); await sleep(1400); }
}
await sleep(700); S = await Promise.all(pages.map(st));
say('B3 A height as seen by A, B, C, D', S.map((s) => s.players.find((q) => q.id === S[0].you).s.h));
say('B3 B deaths as seen by A, B, C, D', S.map((s) => s.players.find((q) => q.id === S[1].you).s.d));
say('B3 kill feed on A, B, C, D', S.map((s) => s.hud.feed));

// B4 giant with rampage OFF standing still: is it stable?
await send(a, { t: 'dbg', c: 'grow', a: 11 }); await sleep(400);
const track = []; for (let i = 0; i < 12; i++) { const s = await st(c); const q = s.players.find((q) => q.id === S[0].you).s; track.push([Math.round(q.x), Math.round(q.z)]); await sleep(250); }
let path = 0; for (let i = 1; i < track.length; i++) path += Math.hypot(track[i][0] - track[i - 1][0], track[i][1] - track[i - 1][1]);
say('B4 A is 312 m, rampage OFF, no keys pressed. A position sampled every 250 ms by client C', track); say('B4 distance A travelled in 3 s without input (m)', Math.round(path));
await a.screenshot({ path: `${out}/4p-02-giant-312m-A.png` }); await c.screenshot({ path: `${out}/4p-03-giant-312m-seen-by-C.png` });

// B5 win by stomping, seen by all four
await a.keyboard.press('KeyG'); await sleep(300);
for (let i = 0; i < 25; i++) { const s = await st(a); if (s.hud.victory) break; await send(b, { t: 'dbg', c: 'tp', a: s.snap.x + 20, b: s.snap.z }); await a.keyboard.down('KeyW'); await sleep(400); await a.keyboard.up('KeyW'); }
await sleep(1200); S = await Promise.all(pages.map(st));
say('B5 victory object on A, B, C, D', S.map((s) => s.hud.victory && [s.hud.victory.name, s.hud.victory.height, s.hud.victory.you]));
await a.screenshot({ path: `${out}/4p-04-victory-A.png` }); await d.screenshot({ path: `${out}/4p-05-victory-D.png` });

// B6 the HOST reloads the page on the victory screen
await a.reload(); await a.waitForFunction(() => window.__dr.game.debugState().running, null, { timeout: 60000 }).catch(() => {}); await sleep(3000);
const sa = await st(a);
say('B6 host reloaded after the win: screen, running, victory, lobby phase, PLAY AGAIN visible, RETURN TO LOBBY visible', [sa.hud.screen, sa.running, sa.hud.victory, sa.hud.lobbyPhase, await a.locator('text=PLAY AGAIN').count(), await a.locator('text=RETURN TO LOBBY').count()]);
await a.screenshot({ path: `${out}/4p-06-host-after-reload.png` });
say('B6 guest D still shows', [(await st(d)).hud.victory?.name, await d.locator('text=Waiting for the host').count()]);
say('page/console errors', errors);
await browser.close();
