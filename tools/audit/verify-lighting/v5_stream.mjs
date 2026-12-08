// Skeptic probe 5: chunk streaming over more round trips than the prior auditor's three; does anything grow without bound?
import { launch, startMatch, settle, save, sleep } from './lib.mjs';
const browser = await launch(); const out = { trips: [] };
const { page, B, send } = await startMatch(browser, { quality: 'high' });
const stat = () => page.evaluate(() => { const g = window.__dr.game; const r = g.renderer; let built = 0; for (const c of g.city.chunks.values()) if (c.group) built++; return { active: g.city.activeChunks, built, geometries: r.info.memory.geometries, textures: r.info.memory.textures, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576), rootChildren: g.city.root.children.length, interiors: g.city.interiors.size }; });
const P = [[216.189, -89.545], [-700, 300]];
for (let i = 0; i < 16; i++) { const p = P[i % 2]; await send({ t: 'dbg', c: 'tp', a: p[0], b: p[1] }); await sleep(700); await settle(page, 60000); const s = await stat(); out.trips.push({ i, at: i % 2 ? 'far' : 'near', ...s }); console.log('trip', JSON.stringify(out.trips.at(-1))); }
const near = out.trips.filter((t) => t.at === 'near'), far = out.trips.filter((t) => t.at === 'far');
out.summary = { nearGeometries: near.map((t) => t.geometries), farGeometries: far.map((t) => t.geometries), nearBuilt: near.map((t) => t.built), farBuilt: far.map((t) => t.built), heapMB: out.trips.map((t) => t.heapMB) };
console.log('summary', JSON.stringify(out.summary)); save('v5-stream', out); B.close(); await browser.close(); console.log('done');
