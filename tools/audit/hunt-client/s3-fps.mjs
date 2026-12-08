// Session 3: real frame rate vs HUD FPS readout, input rate, slow-motion below 10 fps, in-page action->HUD latency.
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
for (const cfg of [{ name: 'high-1280x720', quality: 'high', viewport: { width: 1280, height: 720 } }, { name: 'low-640x360', quality: 'low', viewport: { width: 640, height: 360 } }]) {
  const a = await mk(browser, cfg.name, { quality: cfg.quality, stats: true, viewport: cfg.viewport });
  await startMatch(a, [], { bots: 1 });
  await a.waitForTimeout(2000);
  await a.evaluate(() => {
    const g = window.__dr.game, n = window.__dr.net; window.__m = { raf: 0, ins: 0, t0: performance.now() };
    const loop = () => { window.__m.raf++; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    const os = n.send.bind(n); n.send = (m) => { if (m.t === 'in') window.__m.ins++; return os(m); };
  });
  await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await a.waitForTimeout(500);
  // open spot: walk straight along the road the taxi faced
  const s0 = await st(a); const t0 = Date.now();
  await a.evaluate(() => { window.__m = { ...window.__m, raf: 0, ins: 0, t0: performance.now() }; });
  await a.keyboard.down('KeyW'); await a.waitForTimeout(6000);
  const m = await a.evaluate(() => { const d = (performance.now() - window.__m.t0) / 1000; return { secs: d, rafFps: window.__m.raf / d, inputsPerSec: window.__m.ins / d, hudFps: window.__dr.hud.fps, statsText: document.querySelector('.stats')?.textContent }; });
  await a.keyboard.up('KeyW'); await a.waitForTimeout(600);
  const s1 = await st(a); const dist = Math.hypot(s1.snap.x - s0.snap.x, s1.snap.z - s0.snap.z);
  const expect = 4.6 * Math.pow(0.1524 / 1.7, 0.62);
  log(`[${cfg.name}] real rAF fps=${m.rafFps.toFixed(1)}  HUD fps=${m.hudFps}  stats="${m.statsText}"  inputs/s=${m.inputsPerSec.toFixed(1)} (server tick 30)  walked ${dist.toFixed(2)} m in ${m.secs.toFixed(1)} s = ${(dist / m.secs).toFixed(2)} m/s (design speed ${expect.toFixed(2)} m/s)`);
  await shot(a, `s3-stats-${cfg.name}`);
  // in-page latency: key event -> hud flag flips
  await a.keyboard.press('KeyE'); await a.waitForTimeout(1500); // back in the taxi (if still in reach)
  const inVeh = (await st(a)).vh >= 0; log(`[${cfg.name}] back in taxi: ${inVeh}`);
  if (inVeh) {
    const lat = [];
    for (let i = 0; i < 6; i++) {
      await a.evaluate(() => { window.__lat = null; const v0 = window.__dr.hud.lights; const h = (e) => { if (e.code !== 'KeyL') return; window.removeEventListener('keydown', h, true); const t0 = performance.now(); const iv = setInterval(() => { if (window.__dr.hud.lights !== v0) { clearInterval(iv); window.__lat = performance.now() - t0; } }, 4); }; window.addEventListener('keydown', h, true); });
      await a.keyboard.press('KeyL'); await a.waitForFunction(() => window.__lat !== null, null, { timeout: 5000 }).catch(() => {});
      lat.push(await a.evaluate(() => window.__lat));
    }
    log(`[${cfg.name}] in-page keydown(L) -> hud.lights flip latency ms: ${lat.map((x) => x === null ? 'LOST' : x.toFixed(0)).join(', ')}`);
  }
  await a.__ctx.close();
}
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
