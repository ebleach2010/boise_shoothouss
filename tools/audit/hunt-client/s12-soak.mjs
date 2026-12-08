// Session 12: memory growth over ~4 minutes of play with 3 bots (forced GC before each sample).
import { createRequire } from 'node:module';
import { st, send, wait, shot, startMatch, tp, issues, log, URL } from './lib.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
await ctx.addInitScript(() => { localStorage.setItem('dr.settings.v1', JSON.stringify({ quality: 'low', showStats: true })); });
const a = await ctx.newPage();
a.on('pageerror', (e) => { issues.push('PAGEERROR ' + e.message); console.log('PAGEERROR', e.message); });
a.on('console', (m) => { if (m.type() === 'error') { issues.push('console.error ' + m.text()); } });
await a.goto(URL);
await startMatch(a, [], { bots: 3 });
const sample = async (label) => { const m = await a.evaluate(() => { if (window.gc) { window.gc(); window.gc(); } const g = window.__dr.game; const r = g.renderer; const pm = performance.memory; let nodes = 0; g.scene.traverse(() => nodes++); return { heapMB: +(pm.usedJSHeapSize / 1048576).toFixed(1), geos: r.info.memory.geometries, tex: r.info.memory.textures, programs: r.info.programs.length, sceneNodes: nodes, sceneChildren: g.scene.children.length, projs: g.projs.size, pending: g.pending.length, pickObjs: [...g.pickups.values()].filter((p) => p.obj).length, builtChunks: [...g.city.chunks.values()].filter((c) => c.group).length, interiors: g.city.interiors.size, rubble: g.city.rubble.children.length, destroyed: g.destroyed.size, fps: window.__dr.hud.fps, h: +g.me.h.toFixed(2), dom: document.getElementsByTagName('*').length, feed: window.__dr.hud.feed.length, gc: !!window.gc }; }); log(label, m); return m; };
const t0 = Date.now(); const samples = [];
samples.push(await sample('t=0s'));
await a.keyboard.down('KeyW');
let n = 0;
while (Date.now() - t0 < 240000) {
  await a.waitForTimeout(2500); n++;
  // steer a bit, hop out / in, fire now and then: exercise effects, projectiles and audio
  if (n % 4 === 1) { await a.keyboard.down('KeyD'); await a.waitForTimeout(350); await a.keyboard.up('KeyD'); }
  if (n % 8 === 5) { await a.keyboard.press('KeyE'); await a.waitForTimeout(600); await a.evaluate(() => { const i = window.__dr.game.input; i.fire = true; i.firePressed = true; }); await a.waitForTimeout(900); await a.evaluate(() => { window.__dr.game.input.fire = false; }); await a.keyboard.press('KeyR'); await a.keyboard.press('KeyE'); }
  if (n % 8 === 0) samples.push(await sample(`t=${Math.round((Date.now() - t0) / 1000)}s`));
}
await a.keyboard.up('KeyW');
samples.push(await sample('end'));
const f = samples[1], l = samples[samples.length - 1]; const mins = (samples.length - 2) * 20 / 60;
log(`SOAK: heap ${f.heapMB} -> ${l.heapMB} MB, geometries ${f.geos} -> ${l.geos}, scene nodes ${f.sceneNodes} -> ${l.sceneNodes}, DOM ${f.dom} -> ${l.dom} over ~${mins.toFixed(1)} min`);
await shot(a, 's12-soak-end');
log('scores', (await st(a)).hud.scores?.map?.((s) => `${s.name} k${s.kills} d${s.deaths} h${s.height.toFixed(2)}`));
log('issues', issues.filter((i) => !i.includes('GPU stall')));
await browser.close();
