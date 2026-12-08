// Measures how long the client HUD takes to reflect an engine/headlight toggle, following the exact steps of
// tools/e2e/two-clients.mjs up to the failing check. Fresh browser contexts per iteration (first headlight use per page).
// Usage: CLIENT_URL=http://localhost:5102 node toggle.mjs <iterations> [extraWaitMsBeforeToggle]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const URL = process.env.CLIENT_URL ?? 'http://localhost:5102';
const N = Number(process.argv[2] ?? 3);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const out = [];
for (let it = 0; it < N; it++) {
  const mk = async (opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts }); const page = await ctx.newPage(); page.on('pageerror', (e) => console.log('PAGE ERROR', e.message)); await page.goto(URL); return page; };
  const a = await mk(), b = await mk({ ...devices['iPhone 13 landscape'] });
  await a.fill('.inp', 'Alice'); await a.click('text=CREATE LOBBY'); await a.waitForSelector('[data-testid=code]');
  const code = (await a.textContent('[data-testid=code]')).trim();
  await b.fill('.inp', 'Bob'); await b.tap('text=JOIN LOBBY'); await b.fill('.inp.code', code); await b.tap('button:has-text("JOIN")'); await b.waitForSelector('[data-testid=code]');
  await b.tap('text=READY UP'); await a.waitForSelector('.tag.ok:has-text("READY")');
  await a.click('text=START GAME');
  for (const p of [a, b]) await p.waitForFunction(() => window.__dr.game.debugState().running && !!window.__dr.game.debugState().snap, null, { timeout: 60000 });
  await a.waitForTimeout(1500);
  await a.evaluate(() => {
    const g = window.__dr.game; const T = (window.__T = { keys: [], renders: [], huds: [], snaps: [], frames: [] });
    const r = g.renderer; const orig = r.render.bind(r);
    r.render = (s, c) => { const t0 = performance.now(); orig(s, c); T.renders.push([t0, performance.now() - t0, r.info.programs ? r.info.programs.length : -1]); };
    const oh = g.updateHud.bind(g); g.updateHud = (...x) => { oh(...x); T.huds.push([performance.now(), window.__dr.hud.lights, window.__dr.hud.engine]); };
    const os = g.onSnapshot.bind(g); g.onSnapshot = (s) => { os(s); const v = s.v.find((q) => q.i === g.myVeh); T.snaps.push([performance.now(), v ? v.f : -1]); };
    window.addEventListener('keydown', (e) => T.keys.push([performance.now(), 'down', e.code]), true);
    window.addEventListener('keyup', (e) => T.keys.push([performance.now(), 'up', e.code]), true);
    g.input.enabled = true;
  });
  await a.keyboard.down('KeyW'); await a.waitForTimeout(2500); await a.keyboard.up('KeyW');
  await a.waitForTimeout(400); await b.evaluate(() => window.__dr.game.debugState().x);
  const n0 = Date.now();
  await a.keyboard.press('KeyL'); await a.keyboard.press('KeyX');
  const n1 = Date.now();
  await a.waitForTimeout(400);
  const n2 = Date.now();
  const at400 = await a.evaluate(() => ({ t: performance.now(), lights: window.__dr.hud.lights, engine: window.__dr.hud.engine, fps: window.__dr.hud.fps }));
  const n3 = Date.now();
  await a.waitForTimeout(3000);
  const T = await a.evaluate(() => window.__T);
  const kx = T.keys.filter((k) => k[2] === 'KeyX'); const tDown = kx.find((k) => k[1] === 'down')[0], tUp = kx.find((k) => k[1] === 'up')[0];
  const tL = T.keys.find((k) => k[2] === 'KeyL' && k[1] === 'down')[0];
  const snap = T.snaps.find((s) => s[0] >= tL && s[1] === 2); const hud = T.huds.find((h) => h[0] >= tL && h[1] === true && h[2] === false);
  const rendersBetween = T.renders.filter((r) => r[0] + r[1] >= tL && r[0] <= (hud ? hud[0] : Infinity)).map((r) => Math.round(r[1]));
  const before = T.renders.filter((r) => r[0] < tL).slice(-15).map((r) => r[1]); const avgBefore = before.reduce((x, y) => x + y, 0) / before.length;
  const progBefore = T.renders.filter((r) => r[0] < tL).slice(-1)[0]?.[2], progAfter = T.renders.slice(-1)[0]?.[2];
  const res = {
    it, wouldPassE2E: at400.lights === true && at400.engine === false, hudAtCheck: { lights: at400.lights, engine: at400.engine }, fpsHud: at400.fps,
    msKeyLtoSnapWithBoth: snap ? Math.round(snap[0] - tL) : null, msKeyXupToHud: hud ? Math.round(hud[0] - tUp) : null, msKeyLtoHud: hud ? Math.round(hud[0] - tL) : null,
    checkEvaluatedMsAfterKeyXup: Math.round(at400.t - tUp), avgRenderMsBefore: Math.round(avgBefore), renderMsFromKeyToHud: rendersBetween, programs: [progBefore, progAfter],
    nodeMs: { press: n1 - n0, sleep: n2 - n1, evalRoundTrip: n3 - n2 },
  };
  out.push(res); console.log(JSON.stringify(res)); { const ev = []; for (const k of T.keys) ev.push([k[0], "key " + k[1] + " " + k[2]]); let lf = null; for (const s of T.snaps) { if (s[1] !== lf) { ev.push([s[0], "snap veh flags=" + s[1] + " (1=engine,2=lights)"]); lf = s[1]; } } let lh = ""; for (const h of T.huds) { const d = h[1] + "/" + h[2]; if (d !== lh) { ev.push([h[0], "hud lights/engine=" + d]); lh = d; } } for (const r of T.renders) if (r[1] > 40) ev.push([r[0], "render() call START, blocked " + Math.round(r[1]) + " ms, programs after=" + r[2]]); ev.push([at400.t, "E2E CHECK WOULD READ HUD HERE"]); ev.sort((x, y) => x[0] - y[0]); const i0 = ev.findIndex((e) => e[1] === "key down KeyL"); for (const e of ev.slice(Math.max(0, i0 - 2))) console.log("   " + String(Math.round(e[0] - tL)).padStart(6) + " ms  " + e[1]); const fr = T.renders.filter((r) => r[0] > tL - 1500 && r[0] < tL + 2500).map((r) => Math.round(r[0] - tL)); console.log("   frame start times rel. KeyL:", fr.join(" ")); }
  await a.context().close(); await b.context().close();
}
await browser.close();
const fails = out.filter((o) => !o.wouldPassE2E).length;
console.log(`\n${fails}/${out.length} iterations would FAIL the e2e check "engine and headlights toggle independently" (HUD read ~400 ms after the key presses)`);
