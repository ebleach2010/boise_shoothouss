// Session 15 (LAST): server unreachable from the menu; server restart mid-match.
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { launch, mk, st, send, wait, shot, startMatch, issues, log, S } from './lib.mjs';
const kill = () => { try { execSync('fuser -k 2642/tcp', { stdio: 'ignore' }); } catch {} };
const start = () => { const out = fs.openSync(S + '/server2.log', 'a'); const c = spawn('npx', ['tsx', 'server/src/index.ts'], { cwd: '/home/user/boise_shoothouss', env: { ...process.env, PORT: '2642', DEBUG_HOOKS: '1' }, detached: true, stdio: ['ignore', out, out] }); c.unref(); };
const up = async () => { for (let i = 0; i < 60; i++) { try { const r = await fetch('http://localhost:2642/'); if (r.status) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; };
const browser = await launch();
const a = await mk(browser, 'A', { viewport: { width: 640, height: 360 }, quality: 'low' });
const m = await mk(browser, 'M', { viewport: { width: 640, height: 360 }, quality: 'low' });
const ui = (p) => p.evaluate(() => ({ screen: window.__dr.hud.screen, net: window.__dr.hud.net, error: window.__dr.hud.error, loading: window.__dr.hud.loading, texts: [...document.querySelectorAll('.dim, .err, .netwarn')].map((e) => e.textContent).filter(Boolean), buttons: [...document.querySelectorAll('button')].map((x) => x.textContent).filter(Boolean) }));
await startMatch(a, [], { bots: 1 }); await a.waitForTimeout(1500);
// ---- server goes away
kill(); await a.waitForTimeout(2500);
log('A mid-match, server down 2.5 s:', await ui(a)); await shot(a, 's15-01-A-server-down');
// menu page: try to create a lobby while the server is unreachable
await m.fill('.inp', 'Mona'); await m.click('text=CREATE LOBBY'); await m.waitForTimeout(700);
log('M menu 0.7 s after CREATE LOBBY (server down):', await ui(m));
await m.waitForTimeout(4000);
log('M menu 4.7 s after CREATE LOBBY (server down):', await ui(m)); await shot(m, 's15-02-M-menu-server-down');
await m.click('text=CREATE LOBBY'); await m.click('text=CREATE LOBBY'); await m.waitForTimeout(500);
log('M queued messages after 3 clicks:', await m.evaluate(() => window.__dr.net.queue.map((q) => q.t)));
// ---- server comes back (fresh process: all lobbies gone)
start(); log('server back:', await up());
await a.waitForFunction(() => window.__dr.hud.net === 'online', null, { timeout: 30000 }).catch(() => log('A never came back online'));
await a.waitForTimeout(3000);
log('A after the server restarted (its lobby no longer exists):', await ui(a)); await shot(a, 's15-03-A-after-server-restart');
await m.waitForFunction(() => window.__dr.hud.net === 'online', null, { timeout: 30000 }).catch(() => log('M never came back online'));
await m.waitForTimeout(2500);
log('M after the server came back:', await ui(m), 'lobby code', await m.evaluate(() => window.__dr.hud.lobby?.code ?? null)); await shot(m, 's15-04-M-after-server-back');
// reload A: what does a stuck player get after F5?
await a.reload(); await a.waitForTimeout(3000); log('A after F5:', await ui(a));
log('issues', issues.filter((i) => !i.includes('GPU stall')).map((s) => s.slice(0, 160)).slice(0, 12), 'count', issues.filter((i) => !i.includes('GPU stall')).length);
await browser.close();
