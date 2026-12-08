import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5107'; const log = (...a) => console.log(...a);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const mk = async (name, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => log(`[${name}] PAGE ERROR:`, e.message)); await page.goto(URL); return page; };
const a = await mk('A'); const b = await mk('B', { ...devices['iPhone 13 landscape'] });
await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]'); const code = (await a.textContent('[data-testid=code]')).trim();
await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]'); await b.tap('text=READY UP');
await a.click('text=START GAME');
for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
await a.waitForTimeout(1500);
// in-page instrumentation: timestamps taken inside the page, so Playwright round-trip time does not pollute them
await a.evaluate(() => { const g = window.__dr.game, net = window.__dr.net, hud = window.__dr.hud; const T = (window.__t = { key: {}, sent: {}, snap: {}, hud: {}, frames: [], want: null });
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyL' || e.code === 'KeyX') T.key[e.code] = performance.now(); }, true);
  const raw = net.send.bind(net); net.send = (m) => { if (m.t === 'act' && (m.a === 'lights' || m.a === 'engine')) T.sent[m.a] = performance.now(); return raw(m); };
  net.on((m) => { if (m.t !== 'snap' || !T.want) return; const v = m.v.find((v) => v.i === g.myVeh); if (v && !!(v.f & 2) === T.want.l && !!(v.f & 1) === T.want.e && !T.snap.at) T.snap.at = performance.now(); });
  setInterval(() => { if (T.want && !T.hud.at && hud.lights === T.want.l && hud.engine === T.want.e) T.hud.at = performance.now(); }, 5);
  let last = performance.now(); const f = (t) => { T.frames.push(t - last); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f); });
await a.evaluate(() => { window.__dr.game.input.enabled = true; });
await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW');
for (let trial = 0; trial < 6; trial++) {
  await a.evaluate(() => { const T = window.__t, h = window.__dr.hud; T.key = {}; T.sent = {}; T.snap = {}; T.hud = {}; T.frames.length = 0; T.want = { l: !h.lights, e: !h.engine }; });
  const n0 = Date.now(); await a.keyboard.press('KeyL'); const n1 = Date.now(); await a.keyboard.press('KeyX'); const n2 = Date.now();
  await a.waitForTimeout(400); const e0 = Date.now(); const at400 = await a.evaluate(() => { const T = window.__t, h = window.__dr.hud; return { ok: h.lights === T.want.l && h.engine === T.want.e, now: performance.now() }; }); const e1 = Date.now();
  await a.waitForFunction(() => !!window.__t.hud.at, null, { timeout: 10000 }).catch(() => {});
  const r = await a.evaluate(() => { const T = window.__t; const t0 = T.key.KeyL; const f = [...T.frames].sort((x, y) => x - y); return { keyX: T.key.KeyX - t0, sentL: T.sent.lights - t0, sentE: T.sent.engine - t0, snap: T.snap.at - T.key.KeyX, hud: T.hud.at - T.key.KeyX, frameMed: f[f.length >> 1], frameMax: f.at(-1) }; });
  log(`[toggle ${trial}] in-page ms: keydown L -> keydown X ${r.keyX?.toFixed(0)}; from keydown X: matching snapshot received +${r.snap?.toFixed(0)}, HUD updated +${r.hud?.toFixed(0)}; frame time median ${r.frameMed?.toFixed(0)} max ${r.frameMax?.toFixed(0)} | node side: press L took ${n1 - n0} ms, press X took ${n2 - n1} ms, evaluate round trip ${e1 - e0} ms | stock-style read at 400 ms after presses: ${at400.ok ? 'PASS' : 'FAIL'}`);
  await a.waitForTimeout(600);
}
// mouse look handler with pointer lock, driven by an in-page event that carries movementX (headless CDP mouse moves may report 0 movement under pointer lock)
await a.evaluate(() => { const h = window.__dr.hud; if (!h.engine) return; }); await a.keyboard.press('KeyE'); await a.waitForFunction(() => window.__dr.game.debugState().vh < 0, null, { timeout: 8000 }).catch(() => log('exit failed'));
await a.mouse.click(640, 360); await a.waitForTimeout(600);
const ml = await a.evaluate(async () => { const g = window.__dr.game; const locked = document.pointerLockElement === document.getElementById('game'); const y0 = g.camYaw; window.dispatchEvent(new MouseEvent('mousemove', { movementX: 100, movementY: 0 })); await new Promise((r) => setTimeout(r, 400)); return { locked, dyaw: g.camYaw - y0 }; });
log(`[mouse look] pointer locked=${ml.locked}; in-page mousemove with movementX=100 -> camYaw change ${ml.dyaw.toFixed(3)} rad (expected -0.22)`);
await browser.close(); process.exit(0);
