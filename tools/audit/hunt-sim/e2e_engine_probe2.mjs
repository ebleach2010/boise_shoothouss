// Non-intrusive instrumented replay of the e2e step "engine and headlights toggle independently" (no extra timers in the page).
// Timestamps (ms after the KeyL keydown reached page JS): act messages sent, first snapshot processed with the new flags, HUD object updated, and the moment the test's read ran.
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5141'; const TRIALS = Number(process.env.TRIALS ?? 12); const WAIT = Number(process.env.WAIT ?? 400);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const a = await mk('A'), b = await mk('B', { ...devices['iPhone 13 landscape'] });
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.tap('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(1500);
await a.evaluate(() => {
  const P = (window.__probe = {}); const g = window.__dr.game, net = window.__dr.net, hud = window.__dr.hud;
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyL') { for (const k of Object.keys(P)) delete P[k]; Object.assign(P, { t0: performance.now(), wantL: !hud.lights, wantE: !hud.engine, frames: 0 }); } if (e.code === 'KeyX' && P.t0) P.xDown = performance.now() - P.t0; }, true);
  const send = net.send.bind(net); net.send = (m) => { if (P.t0 && m.t === 'act') P['sent_' + m.a] ??= performance.now() - P.t0; return send(m); };
  net.on((m) => { if (!P.t0 || m.t !== 'snap') return; const v = m.v.find((x) => x.i === g.myVeh); if (!v) return; const now = performance.now() - P.t0; if (P.snapL == null && !!(v.f & 2) === P.wantL) P.snapL = now; if (P.snapE == null && !!(v.f & 1) === P.wantE) P.snapE = now; });
  const uh = g.updateHud.bind(g); g.updateHud = (...args) => { uh(...args); if (!P.t0) return; const now = performance.now() - P.t0; if (P.hudL == null && hud.lights === P.wantL) P.hudL = now; if (P.hudE == null && hud.engine === P.wantE) P.hudE = now; };
  const fr = g.frame.bind(g); g.frame = (t) => { if (P.t0) P.frames++; return fr(t); };
});
await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW'); await a.waitForTimeout(400);
const f = (v) => (v == null ? '  n/a' : String(Math.round(v)).padStart(5)); let wouldFail = 0; const lat = [];
console.log(`trial | act sent L / X | snapshot processed L / X | HUD updated L / X | test read at | verdict | fps`);
for (let i = 0; i < TRIALS; i++) {
  const before = await a.evaluate(() => ({ l: window.__dr.hud.lights, e: window.__dr.hud.engine }));
  await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX'); await a.waitForTimeout(WAIT);
  const at = await a.evaluate(() => ({ l: window.__dr.hud.lights, e: window.__dr.hud.engine, fps: window.__dr.hud.fps, t: performance.now() - window.__probe.t0 }));
  await a.waitForTimeout(2000);
  const p = await a.evaluate(() => ({ ...window.__probe }));
  const ok = at.l === !before.l && at.e === !before.e; if (!ok) wouldFail++; lat.push(Math.max(p.hudL ?? 9999, p.hudE ?? 9999) - (p.sent_engine ?? 0));
  console.log(`${String(i + 1).padStart(5)} | ${f(p.sent_lights)} ${f(p.sent_engine)}    | ${f(p.snapL)} ${f(p.snapE)}              | ${f(p.hudL)} ${f(p.hudE)}       | ${f(at.t)}        | ${ok ? 'PASS' : 'FAIL lights=' + at.l + ' engine=' + at.e} | ${at.fps}`);
}
lat.sort((x, y) => x - y);
console.log(`\n${wouldFail}/${TRIALS} trials would have FAILED the assertion with a ${WAIT} ms wait. HUD latency after the engine act was sent: min ${Math.round(lat[0])} ms, median ${Math.round(lat[lat.length >> 1])} ms, max ${Math.round(lat[lat.length - 1])} ms`);
await browser.close();
