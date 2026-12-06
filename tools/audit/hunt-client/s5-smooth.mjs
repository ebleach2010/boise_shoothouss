// Session 5: per-frame motion smoothness of the local player/camera (is the 30 Hz fixed step interpolated for rendering?)
import { launch, mk, st, send, wait, shot, startMatch, tp, grow, setCam, issues, log, mem } from './lib.mjs';
const browser = await launch();
const a = await mk(browser, 'A', { quality: 'low', viewport: { width: 320, height: 180 } });
await startMatch(a, [], { bots: 1 });
await a.waitForTimeout(1500);
const record = async (label, ms) => {
  await a.evaluate(() => { const g = window.__dr.game; window.__f = []; window.__recOn = true; const loop = (t) => { if (!window.__recOn) return; const c = g.camera.position; const me = g.players.get(g.you); window.__f.push([t, c.x, c.z, me ? me.char.group.getWorldPosition(new (c.constructor)()).x : 0, me ? me.char.group.getWorldPosition(new (c.constructor)()).z : 0]); requestAnimationFrame(loop); }; requestAnimationFrame(loop); });
  await a.waitForTimeout(ms);
  const f = await a.evaluate(() => { window.__recOn = false; return window.__f; });
  const dts = [], dc = [], dp = [];
  for (let i = 1; i < f.length; i++) { dts.push(f[i][0] - f[i - 1][0]); dc.push(Math.hypot(f[i][1] - f[i - 1][1], f[i][2] - f[i - 1][2])); dp.push(Math.hypot(f[i][3] - f[i - 1][3], f[i][4] - f[i - 1][4])); }
  const n = dts.length; const fps = 1000 * n / dts.reduce((x, y) => x + y, 0);
  const total = dp.reduce((x, y) => x + y, 0); const meanStep = total / n;
  const zero = dp.filter((d) => d < meanStep * 0.02).length; const dbl = dp.filter((d) => d > meanStep * 1.6).length;
  const sp = dp.map((d, i) => d / (dts[i] / 1000)); const mean = sp.reduce((x, y) => x + y, 0) / n; const sd = Math.sqrt(sp.reduce((x, y) => x + (y - mean) ** 2, 0) / n);
  log(`[${label}] frames=${n} real fps=${fps.toFixed(1)} mean speed=${mean.toFixed(2)} m/s; per-frame apparent speed stdev=${sd.toFixed(2)} (${(100 * sd / mean).toFixed(0)}% of mean); frames with NO movement while moving: ${zero}/${n} (${(100 * zero / n).toFixed(0)}%); frames with >1.6x the mean step: ${dbl}/${n} (${(100 * dbl / n).toFixed(0)}%)`);
  log(`   first 24 per-frame displacements (mm): ${dp.slice(5, 29).map((d) => (d * 1000).toFixed(0)).join(' ')}`);
};
// taxi: accelerate then record at speed
await a.keyboard.down('KeyW'); await a.waitForTimeout(3500);
await record('taxi, W held', 2500);
await a.keyboard.up('KeyW'); await a.keyboard.down('Space'); await a.waitForTimeout(2500); await a.keyboard.up('Space');
await a.keyboard.press('KeyE'); await wait(a, () => window.__dr.game.debugState().vh < 0); await a.waitForTimeout(600);
await a.keyboard.down('KeyW'); await a.waitForTimeout(700);
await record('on foot 0.15 m, W held', 2500);
await a.keyboard.up('KeyW');
await grow(a, 4); await a.waitForTimeout(1500);
await a.keyboard.down('KeyW'); await a.waitForTimeout(700);
await record('on foot 2.4 m, W held', 2500);
await a.keyboard.up('KeyW');
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
