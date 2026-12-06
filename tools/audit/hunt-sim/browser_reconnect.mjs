// Real browser clients: does a player who auto-reconnects still move? (server on 2641, client on 5141)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5141';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name) => { const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const st = (p) => p.evaluate(() => { const g = window.__dr.game; const s = g.debugState(); return { x: s.x, z: s.z, vh: s.vh, sx: s.snap?.x, sz: s.snap?.z, sq: s.snap?.sq, seq: g.seq, pending: g.pending.length, fps: window.__dr.hud.fps, net: window.__dr.net.status }; });
const a = await mk('A'), b = await mk('B');
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.click('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.click('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.click('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await b.waitForTimeout(1000); await b.keyboard.press('KeyE'); await b.waitForFunction(() => window.__dr.game.debugState().vh < 0); await b.waitForTimeout(500);
const walk = async (ms) => { const s0 = await st(b); await b.keyboard.down('KeyW'); await b.waitForTimeout(ms); await b.keyboard.up('KeyW'); await b.waitForTimeout(500); const s1 = await st(b); return { server: Math.hypot(s1.sx - s0.sx, s1.sz - s0.sz), local: Math.hypot(s1.x - s0.x, s1.z - s0.z), s1 }; };
const PRE = Number(process.env.PRE_MS ?? 12000);
let r = await walk(PRE); console.log(`before drop: walked ${PRE} ms -> server moved ${r.server.toFixed(2)} m; client seq=${r.s1.seq}, server acked sq=${r.s1.sq}, fps=${r.s1.fps}`);
await b.evaluate(() => window.__dr.net.dropForTest()); await b.waitForTimeout(300);
await b.waitForFunction(() => window.__dr.net.status === 'online' && window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 15000 }); await b.waitForTimeout(1500);
let s = await st(b); console.log(`after auto-reconnect: net=${s.net}, client seq restarted at ${s.seq}, server still at sq=${s.sq}`);
r = await walk(3000); console.log(`AFTER RECONNECT: held W for 3 s -> server position moved ${r.server.toFixed(3)} m, client-side position moved ${r.local.toFixed(3)} m (client seq=${r.s1.seq}, server sq=${r.s1.sq}, pending=${r.s1.pending})  <-- expected ~3 m`);
const need = (r.s1.sq - r.s1.seq) / 30; console.log(`   player stays frozen for about ${need.toFixed(1)} more seconds (until client seq passes ${r.s1.sq})`);
if (need < 25) { await b.waitForTimeout(need * 1000 + 1500); r = await walk(2000); console.log(`   after waiting that long: held W for 2 s -> server moved ${r.server.toFixed(2)} m (client seq=${r.s1.seq}, server sq=${r.s1.sq})`); }
await browser.close();
