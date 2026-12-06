// Skeptic probe 3: is the baseline e2e FAIL "engine and headlights toggle independently" a gameplay bug or a test race?
// Server truth is read from an independent raw WebSocket (player B), which does not depend on A's render-blocked main thread.
import { launch, startMatch, save, sleep } from './lib.mjs';
const browser = await launch(); const out = { trials: [], exact: [] };
const { page, B } = await startMatch(browser, { quality: 'high', showStats: false });
await page.evaluate(() => { window.__dr.game.input.enabled = true; }); await sleep(2000);
const you = await page.evaluate(() => window.__dr.game.debugState().you);
const vehOfA = () => { const s = B.lastSnap; const p = s.p.find((q) => q.i === you); return s.v.find((v) => v.i === p.vh); };
const truth = () => { const v = vehOfA(); return { engine: !!(v.f & 1), lights: !!(v.f & 2) }; };
const hud = () => page.evaluate(() => ({ engine: window.__dr.hud.engine, lights: window.__dr.hud.lights }));
const waitTruth = async (key, want, t0, max = 5000) => { while (Date.now() - t0 < max) { if (truth()[key] === want) return Date.now() - t0; await sleep(4); } return -1; };
const waitHud = async (key, want, t0, max = 6000) => { while (Date.now() - t0 < max) { const h = await hud(); if (h[key] === want) return Date.now() - t0; } return -1; };
// (1) single presses: time from the key press call to (a) the server snapshot carrying the new flag at B, (b) A's HUD showing it
for (let i = 0; i < 12; i++) {
  const key = i % 2 ? 'engine' : 'lights'; const code = i % 2 ? 'KeyX' : 'KeyL'; const want = !truth()[key];
  const t0 = Date.now(); const pr = page.keyboard.press(code); const [serverMs] = await Promise.all([waitTruth(key, want, t0), pr]); const pressMs = Date.now() - t0;
  const hudMs = await waitHud(key, want, t0);
  out.trials.push({ code, want, serverSeenAtBMs: serverMs, pressCallReturnedMs: pressMs, hudMs }); await sleep(300);
}
console.log('trials', JSON.stringify(out.trials));
// (2) the test's exact sequence (tools/e2e/two-clients.mjs:43-44): press L, press X, wait 400 ms, read hud
for (let i = 0; i < 8; i++) {
  // normalise to engine ON, lights OFF (the state the test starts from)
  for (let g = 0; g < 4; g++) { const t = truth(); if (t.engine && !t.lights) break; if (!t.engine) await page.keyboard.press('KeyX'); if (t.lights) await page.keyboard.press('KeyL'); await sleep(900); }
  await waitHud('lights', false, Date.now()); await waitHud('engine', true, Date.now()); await sleep(500);
  const before = truth();
  await page.keyboard.press('KeyL'); await page.keyboard.press('KeyX'); await page.waitForTimeout(400);
  const h = await hud(); const tr = truth(); const t0 = Date.now();
  const hudCatchUpMs = await (async () => { while (Date.now() - t0 < 6000) { const x = await hud(); if (x.lights === true && x.engine === false) return Date.now() - t0; } return -1; })();
  out.exact.push({ before, hudAt400: h, serverTruthAt400: tr, testWouldPass: h.lights === true && h.engine === false, serverCorrect: tr.lights === true && tr.engine === false, hudCorrectAfterExtraMs: hudCatchUpMs });
}
console.log('exact', JSON.stringify(out.exact));
out.summary = { serverLatencyMs: out.trials.map((t) => t.serverSeenAtBMs), hudLatencyMs: out.trials.map((t) => t.hudMs), exactTestPass: out.exact.filter((e) => e.testWouldPass).length + '/' + out.exact.length, exactServerCorrect: out.exact.filter((e) => e.serverCorrect).length + '/' + out.exact.length, hudEventuallyCorrect: out.exact.filter((e) => e.hudCorrectAfterExtraMs >= 0).length + '/' + out.exact.length };
console.log('summary', JSON.stringify(out.summary));
save('v3-toggle', out); B.close(); await browser.close(); console.log('done');
