// Probe 6: chunk streaming lifecycle - are far chunks hidden, then disposed, and does GPU geometry count come back down?
import { launch, startMatch, settle, save, sleep } from './lib.mjs';
const browser = await launch(); const R = [];
const m = await startMatch(browser, { quality: 'medium', viewport: { width: 640, height: 360 } }); const { page, B, send } = m;
await sleep(1200); await send({ t: 'act', a: 'exit' }); await sleep(300);
const snap = (label) => page.evaluate((label) => { const g = window.__dr.game; let built = 0, hidden = 0; for (const c of g.city.chunks.values()) if (c.group) { built++; if (!c.group.visible) hidden++; } return { label, at: [Math.round(g.me.x), Math.round(g.me.z)], viewRange: Math.round(1.75 / g.scene.fog.density), chunksActive: g.city.activeChunks, chunksBuilt: built, chunksHiddenButKept: hidden, interiors: g.city.interiors.size, geometries: g.renderer.info.memory.geometries, textures: g.renderer.info.memory.textures, draws: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576) }; }, label);
for (const [label, x, z] of [['origin', 0, 0], ['900 m east', 900, 0], ['origin again', 0, 0], ['900 m west', -900, 0], ['origin 3rd time', 0, 0], ['900 m east again', 900, 0], ['origin 4th time', 0, 0]]) {
  await send({ t: 'dbg', c: 'tp', a: x, b: z }); await sleep(1200); await settle(page); const s = await snap(label); R.push(s); console.log(JSON.stringify(s));
}
save('p6-stream', R); B.close(); await browser.close(); console.log('done');
