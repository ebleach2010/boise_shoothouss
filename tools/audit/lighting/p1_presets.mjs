// Probe 1: renderer state + light inventory + draw calls / triangles at match start, per quality preset.
import { launch, startMatch, settle, probe, shot, save, sleep } from './lib.mjs';
const browser = await launch(); const res = {};
const slim = (p) => { const { lights, ...rest } = p; return rest; };
for (const quality of ['low', 'medium', 'high']) {
  const m = await startMatch(browser, { quality });
  const { page, B, send } = m;
  await sleep(1500); await settle(page);
  const atStart = await probe(page);                                  // as spawned: in the taxi, engine on, lights off
  await shot(page, `p1-${quality}-01-match-start-taxi`);
  // same world position for every preset: on foot at the map origin (8th & Main), looking north
  await send({ t: 'act', a: 'exit' }); await sleep(500);
  await send({ t: 'dbg', c: 'tp', a: 0, b: 0 }); await sleep(600);
  await page.evaluate(() => { const g = window.__dr.game; g.camYaw = 0; g.camPitch = -0.05; });
  await sleep(800); await settle(page);
  const onFoot = await probe(page);
  await shot(page, `p1-${quality}-02-origin-on-foot`);
  // giant: whole city in view range -> worst case draw calls / triangles
  await send({ t: 'dbg', c: 'grow', a: 11 }); await sleep(1500); await settle(page, 180000);
  const giant = await probe(page);
  await shot(page, `p1-${quality}-03-giant-312m`);
  res[quality] = { atStart: slim(atStart), onFoot: slim(onFoot), giant: slim(giant), lightsAtStart: atStart.lights, errors: m.errors };
  console.log(quality, JSON.stringify({ start: { draws: atStart.draws, tris: atStart.tris, chunks: atStart.chunksActive, fps: atStart.hudFps, lights: atStart.lightsByType, buf: atStart.buffer, pr: atStart.pixelRatio, aa: atStart.antialias, far: atStart.camFar, fog: atStart.fog?.density, progs: atStart.programs, stats: atStart.statsText },
    foot: { draws: onFoot.draws, tris: onFoot.tris, chunks: onFoot.chunksActive, far: onFoot.camFar, fog: onFoot.fog?.density, interiors: onFoot.interiorMeshes, fps: onFoot.hudFps },
    giant: { draws: giant.draws, tris: giant.tris, chunks: giant.chunksActive, built: giant.chunksBuilt, total: giant.chunksTotal, far: giant.camFar, geos: giant.geometries, mem: giant.hudMem, fps: giant.hudFps } }));
  B.close(); await m.ctx.close();
}
save('p1-presets', res);
await browser.close();
